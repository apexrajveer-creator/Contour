//! STFT / iSTFT matching the UVR MDX-Net front end (periodic Hann, centred reflect padding,
//! frequency bins truncated to `dim_f`, channels laid out `[L.re, L.im, R.re, R.im]`).
//!
//! Both directions fan their FFTs out over a few threads. On a GPU the model answers faster than
//! one core can prepare and unpack spectrograms, so these stages — not the graphics card — would
//! otherwise set the pace. Every frame is computed exactly as before and overlap-added in the same
//! order, so the output is bit-identical to the single-threaded transform (see the tests).

use realfft::{num_complex::Complex32, ComplexToReal, RealFftPlanner, RealToComplex};
use std::sync::{Arc, Mutex};

pub struct Stft {
    pub n_fft: usize,
    pub hop: usize,
    pub dim_f: usize,
    win: Vec<f32>,
    r2c: Arc<dyn RealToComplex<f32>>,
    c2r: Arc<dyn ComplexToReal<f32>>,
    /// Threads used per transform (1 = everything on the caller's thread).
    workers: usize,
    /// Overlap-add normalisation (the summed squared window) for the last `dim_t` used: it only
    /// depends on the frame count, so it is computed once instead of once per chunk.
    env: Mutex<Option<(usize, Arc<Vec<f32>>)>>,
}

/// A destination shared between worker threads that write disjoint elements.
#[derive(Clone, Copy)]
struct SharedOut(*mut f32, usize);
// SAFETY: the pointer is only used for writes to indices that no other thread touches (each
// worker owns a distinct set of (channel, frame) columns), and the buffer outlives the scope.
unsafe impl Send for SharedOut {}
unsafe impl Sync for SharedOut {}
impl SharedOut {
    #[inline(always)]
    unsafe fn put(self, i: usize, v: f32) {
        debug_assert!(i < self.1);
        unsafe { *self.0.add(i) = v };
    }
}

/// Split `0..n` into at most `parts` contiguous ranges of near-equal size.
fn ranges(n: usize, parts: usize) -> Vec<(usize, usize)> {
    let parts = parts.clamp(1, n.max(1));
    (0..parts).map(|p| (p * n / parts, (p + 1) * n / parts)).filter(|(a, b)| b > a).collect()
}

impl Stft {
    pub fn new(n_fft: usize, hop: usize, dim_f: usize) -> Self {
        let mut planner = RealFftPlanner::<f32>::new();
        let win = (0..n_fft)
            .map(|i| 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / n_fft as f32).cos()))
            .collect();
        Stft { n_fft, hop, dim_f, win, r2c: planner.plan_fft_forward(n_fft), c2r: planner.plan_fft_inverse(n_fft), workers: 1, env: Mutex::new(None) }
    }

    /// Use up to `workers` threads per transform. The result does not depend on this number.
    pub fn with_workers(mut self, workers: usize) -> Self {
        self.workers = workers.clamp(1, 16);
        self
    }

    pub fn set_workers(&mut self, workers: usize) {
        self.workers = workers.clamp(1, 16);
    }

    pub fn workers(&self) -> usize {
        self.workers
    }

    /// Forward transform of a stereo chunk (`len == hop * (dim_t - 1)`) into `dst`
    /// (`len == 4 * dim_f * dim_t`).
    pub fn forward(&self, ch: [&[f32]; 2], dim_t: usize, dst: &mut [f32]) {
        let (n, h, f, t) = (self.n_fft, self.n_fft / 2, self.dim_f, dim_t);
        let len = ch[0].len();
        assert!(dst.len() >= 4 * f * t, "spectrogram buffer too small");
        assert!(len > 0 && ch[1].len() == len);
        // Centred, reflect-padded copies of both channels.
        let padded: [Vec<f32>; 2] = [0, 1].map(|c| {
            let x = ch[c];
            let mut p = vec![0.0f32; len + n];
            p[h..h + len].copy_from_slice(x);
            for i in 0..h {
                p[h - 1 - i] = x[(i + 1).min(len - 1)];
                p[h + len + i] = x[len.saturating_sub(2 + i)];
            }
            p
        });
        let out = SharedOut(dst.as_mut_ptr(), dst.len());
        let job = |c: usize, k0: usize, k1: usize| {
            let mut frame = self.r2c.make_input_vec();
            let mut spec = self.r2c.make_output_vec();
            let mut scratch = self.r2c.make_scratch_vec();
            let (re_off, im_off) = ((2 * c) * f * t, (2 * c + 1) * f * t);
            let x = &padded[c];
            for k in k0..k1 {
                let s = k * self.hop;
                for ((o, v), w) in frame.iter_mut().zip(&x[s..s + n]).zip(&self.win) {
                    *o = v * w;
                }
                self.r2c.process_with_scratch(&mut frame, &mut spec, &mut scratch).expect("fft");
                for (b, z) in spec.iter().take(f).enumerate() {
                    // SAFETY: column `k` of channel `c` belongs to this job alone, and
                    // `im_off + (f - 1) * t + k < 4 * f * t <= dst.len()` (asserted above).
                    unsafe {
                        out.put(re_off + b * t + k, z.re);
                        out.put(im_off + b * t + k, z.im);
                    }
                }
            }
        };
        let per_channel = self.workers.div_ceil(2);
        let jobs: Vec<(usize, usize, usize)> = (0..2).flat_map(|c| ranges(t, per_channel).into_iter().map(move |(a, b)| (c, a, b))).collect();
        run_jobs(self.workers, &jobs, |&(c, a, b)| job(c, a, b));
    }

    /// The summed squared window over `t` frames (plus a floor), shared between calls.
    fn envelope(&self, t: usize) -> Arc<Vec<f32>> {
        let mut slot = self.env.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((frames, env)) = slot.as_ref() {
            if *frames == t {
                return env.clone();
            }
        }
        let n = self.n_fft;
        let mut env = vec![1e-8f32; (t - 1) * self.hop + n];
        for k in 0..t {
            for (e, w) in env[k * self.hop..k * self.hop + n].iter_mut().zip(&self.win) {
                *e += w * w;
            }
        }
        let env = Arc::new(env);
        *slot = Some((t, env.clone()));
        env
    }

    /// Inverse transform of one spectrogram (`4 * dim_f * dim_t`) back to a stereo chunk.
    pub fn inverse(&self, src: &[f32], dim_t: usize, len: usize) -> [Vec<f32>; 2] {
        let (n, h, f, t) = (self.n_fft, self.n_fft / 2, self.dim_f, dim_t);
        let total = (t - 1) * self.hop + n;
        let env = self.envelope(t);
        let scale = 1.0 / n as f32;
        if self.workers <= 1 {
            // One thread: overlap-add each frame as it is produced (no intermediate rows).
            let mut spec = self.c2r.make_input_vec();
            let mut frame = self.c2r.make_output_vec();
            let mut scratch = self.c2r.make_scratch_vec();
            let bins = f.min(spec.len());
            let last = spec.len() - 1;
            return [0, 1].map(|c| {
                let mut y = vec![0.0f32; total];
                let (re_off, im_off) = ((2 * c) * f * t, (2 * c + 1) * f * t);
                for k in 0..t {
                    for (b, z) in spec.iter_mut().enumerate() {
                        *z = if b < bins { Complex32::new(src[re_off + b * t + k], src[im_off + b * t + k]) } else { Complex32::new(0.0, 0.0) };
                    }
                    spec[0].im = 0.0;
                    spec[last].im = 0.0;
                    self.c2r.process_with_scratch(&mut spec, &mut frame, &mut scratch).expect("ifft");
                    for ((o, v), w) in y[k * self.hop..k * self.hop + n].iter_mut().zip(&frame).zip(&self.win) {
                        *o += v * scale * w;
                    }
                }
                (0..len).map(|i| y[h + i] / env[h + i]).collect()
            });
        }
        // Stage 1 (parallel): every frame's inverse FFT, windowed, into its own row.
        let mut frames: [Vec<f32>; 2] = [vec![0.0f32; t * n], vec![0.0f32; t * n]];
        {
            let per_channel = self.workers.div_ceil(2);
            let mut jobs: Vec<(usize, usize, &mut [f32])> = Vec::new();
            let [left, right] = &mut frames;
            for (c, rows) in [(0usize, &mut left[..]), (1usize, &mut right[..])] {
                let mut rest = rows;
                for (a, b) in ranges(t, per_channel) {
                    let (mine, tail) = rest.split_at_mut((b - a) * n);
                    rest = tail;
                    jobs.push((c, a, mine));
                }
            }
            let work = |c: usize, k0: usize, rows: &mut [f32]| {
                let mut spec = self.c2r.make_input_vec();
                let mut frame = self.c2r.make_output_vec();
                let mut scratch = self.c2r.make_scratch_vec();
                let (re_off, im_off) = ((2 * c) * f * t, (2 * c + 1) * f * t);
                let bins = f.min(spec.len());
                let last = spec.len() - 1;
                for (j, row) in rows.chunks_exact_mut(n).enumerate() {
                    let k = k0 + j;
                    for (b, z) in spec.iter_mut().enumerate() {
                        *z = if b < bins { Complex32::new(src[re_off + b * t + k], src[im_off + b * t + k]) } else { Complex32::new(0.0, 0.0) };
                    }
                    spec[0].im = 0.0;
                    spec[last].im = 0.0;
                    self.c2r.process_with_scratch(&mut spec, &mut frame, &mut scratch).expect("ifft");
                    for ((o, v), w) in row.iter_mut().zip(&frame).zip(&self.win) {
                        *o = v * scale * w;
                    }
                }
            };
            run_jobs_mut(self.workers, jobs, |(c, k0, rows)| work(c, k0, rows));
        }
        // Stage 2: overlap-add in frame order (the same order as ever, so sums match bit for bit).
        let ola = |rows: &[f32]| -> Vec<f32> {
            let mut y = vec![0.0f32; total];
            for (k, row) in rows.chunks_exact(n).enumerate() {
                for (o, v) in y[k * self.hop..k * self.hop + n].iter_mut().zip(row) {
                    *o += v;
                }
            }
            (0..len).map(|i| y[h + i] / env[h + i]).collect()
        };
        std::thread::scope(|s| {
            let right = s.spawn(|| ola(&frames[1]));
            let left = ola(&frames[0]);
            [left, right.join().expect("stft worker")]
        })
    }
}

/// Run `f` over `jobs` on up to `workers` threads (the caller's thread takes a share).
fn run_jobs<T: Sync>(workers: usize, jobs: &[T], f: impl Fn(&T) + Sync) {
    if workers <= 1 || jobs.len() <= 1 {
        jobs.iter().for_each(f);
        return;
    }
    let next = std::sync::atomic::AtomicUsize::new(0);
    let run = || loop {
        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        match jobs.get(i) {
            Some(j) => f(j),
            None => break,
        }
    };
    std::thread::scope(|s| {
        for _ in 1..workers.min(jobs.len()) {
            s.spawn(run);
        }
        run();
    });
}

/// `run_jobs` for jobs that own mutable data (each job is handed to exactly one thread).
fn run_jobs_mut<T: Send>(workers: usize, jobs: Vec<T>, f: impl Fn(T) + Sync) {
    if workers <= 1 || jobs.len() <= 1 {
        jobs.into_iter().for_each(f);
        return;
    }
    let count = jobs.len();
    let queue = Mutex::new(jobs.into_iter());
    let run = || loop {
        let job = queue.lock().unwrap_or_else(|p| p.into_inner()).next();
        match job {
            Some(j) => f(j),
            None => break,
        }
    };
    std::thread::scope(|s| {
        for _ in 1..workers.min(count) {
            s.spawn(run);
        }
        run();
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signal(len: usize, seed: f32) -> Vec<f32> {
        (0..len).map(|i| ((i as f32 * 0.013 + seed).sin() + 0.4 * (i as f32 * 0.171 * (1.0 + seed)).sin() + 0.1 * ((i * 7919 % 1013) as f32 / 1013.0 - 0.5))).collect()
    }

    #[test]
    fn threaded_transforms_match_single_threaded_bit_for_bit() {
        for (n_fft, hop, dim_f, dim_t) in [(2048usize, 441usize, 1025usize, 61usize), (1024, 256, 384, 47)] {
            let len = hop * (dim_t - 1);
            let (l, r) = (signal(len, 0.0), signal(len, 1.7));
            let one = Stft::new(n_fft, hop, dim_f);
            let mut a = vec![0f32; 4 * dim_f * dim_t];
            one.forward([&l, &r], dim_t, &mut a);
            let back = one.inverse(&a, dim_t, len);
            for workers in [2usize, 3, 5, 8] {
                let many = Stft::new(n_fft, hop, dim_f).with_workers(workers);
                let mut b = vec![0f32; 4 * dim_f * dim_t];
                many.forward([&l, &r], dim_t, &mut b);
                assert!(a.iter().zip(&b).all(|(x, y)| x.to_bits() == y.to_bits()), "forward differs with {workers} workers");
                let back2 = many.inverse(&b, dim_t, len);
                for c in 0..2 {
                    assert!(back[c].iter().zip(&back2[c]).all(|(x, y)| x.to_bits() == y.to_bits()), "inverse differs with {workers} workers");
                }
            }
        }
    }

    #[test]
    fn a_full_band_round_trip_returns_the_signal() {
        let (n_fft, hop, dim_t) = (2048usize, 441usize, 101usize);
        let len = hop * (dim_t - 1);
        let (l, r) = (signal(len, 0.3), signal(len, 2.1));
        let st = Stft::new(n_fft, hop, n_fft / 2 + 1).with_workers(4);
        let mut spec = vec![0f32; 4 * (n_fft / 2 + 1) * dim_t];
        st.forward([&l, &r], dim_t, &mut spec);
        let back = st.inverse(&spec, dim_t, len);
        let err = l.iter().zip(&back[0]).chain(r.iter().zip(&back[1])).map(|(a, b)| (a - b).abs()).fold(0f32, f32::max);
        assert!(err < 1e-4, "round-trip error {err}");
    }

    #[test]
    fn the_overlap_add_envelope_is_reused_and_follows_the_frame_count() {
        let st = Stft::new(1024, 256, 513);
        let a = st.envelope(40);
        assert!(Arc::ptr_eq(&a, &st.envelope(40)));
        assert_eq!(st.envelope(41).len(), 40 * 256 + 1024);
    }
}
