//! UVR MDX-Net spectrogram-mask models (Voc_FT, Kim_Vocal_2, Inst_HQ_3, KARA_2, Reverb_HQ, …).

use crate::{envelope, stft::Stft, Spectrum, Stereo, Tick};
use anyhow::{anyhow, Result};
use ort::{session::Session, value::TensorRef};
use std::sync::atomic::{AtomicUsize, Ordering};

pub const HOP: usize = 1024;

/// A finished stretch, in input-sample coordinates.
pub struct ChunkView {
    pub from: usize,
    pub to: usize,
    pub bin0: usize,
    pub window: Option<(usize, usize)>,
    pub primary: Vec<f32>,
    pub residual: Vec<f32>,
    pub spectrum: Option<Spectrum>,
}
pub type MdxSink<'a> = Option<&'a (dyn Fn(ChunkView) + Sync)>;

pub struct Mdx {
    session: Session,
    stft: Stft,
    dim_f: usize,
    dim_t: usize,
    chunk: usize,
    trim: usize,
    input_name: &'static str,
    output_name: &'static str,
    pub batch: usize,
    /// On a GPU: grow or shrink the batch so each dispatch stays well under Windows' ~2 s GPU
    /// watchdog (TDR), measured from real dispatch times. `None` on CPU.
    pub max_batch: Option<usize>,
}

/// Target time for one GPU dispatch: a fraction of the 2 s Windows watchdog.
const DISPATCH_TARGET_MS: f64 = 450.0;

#[derive(Clone, Copy, Debug)]
pub struct MdxOptions {
    /// Fraction of each chunk shared with its neighbour (0..0.95).
    pub overlap: f32,
    /// Also run the polarity-inverted spectrogram and average (UVR "denoise").
    pub denoise: bool,
    /// Also run with left/right swapped and average (test-time augmentation).
    pub swap: bool,
}

/// Picks how many chunks go to the GPU per dispatch, from measured dispatch times, while a song
/// is being separated (so the very first song already runs at the batch its GPU can sustain).
///
/// The first dispatch at each batch size is ignored: it includes one-off shader / kernel
/// compilation for that tensor shape. Growth is at most ×2 per step so an estimate from small
/// batches can never jump straight to a dispatch that overruns the watchdog; shrinking is immediate.
pub struct BatchTuner {
    max: usize,
    seen: Vec<usize>,
    steady: Vec<f64>,
}

impl BatchTuner {
    pub fn new(max: usize) -> Self {
        BatchTuner { max: max.max(1), seen: Vec::new(), steady: Vec::new() }
    }

    /// Record one dispatch of `batch` chunks that took `ms_per_chunk` each. Returns the batch size
    /// to use from now on, or `None` to keep the current one.
    pub fn observe(&mut self, batch: usize, current: usize, ms_per_chunk: f64) -> Option<usize> {
        if !self.seen.contains(&batch) {
            self.seen.push(batch);
            return None;
        }
        self.steady.push(ms_per_chunk.max(0.01));
        let mut recent: Vec<f64> = self.steady.iter().rev().take(5).copied().collect();
        recent.sort_by(|a, b| a.total_cmp(b));
        let per_chunk = recent[recent.len() / 2];
        let want = ((DISPATCH_TARGET_MS / per_chunk).floor() as usize).clamp(1, self.max);
        // Grow relative to the size that was actually dispatched: groups formed before the last
        // change are still in flight, and a size nobody has timed yet must not be doubled again.
        let next = if want > current { want.min(batch.max(1) * 2).max(current) } else { want };
        (next != current).then_some(next)
    }
}

/// Everything the chunking pipeline needs besides the model itself.
struct Plan<'a> {
    stft: &'a Stft,
    dim_f: usize,
    dim_t: usize,
    chunk: usize,
    trim: usize,
    batch: usize,
    max_batch: Option<usize>,
}

impl Mdx {
    pub fn new(session: Session, n_fft: usize, dim_f: usize, dim_t: usize, batch: usize) -> Self {
        Self::with_io(session, n_fft, HOP, dim_f, dim_t, batch, "input", "output")
    }

    /// Any spectrogram-in, spectrogram-out model (MDX-Net, RoFormer) with its own hop and tensor names.
    #[allow(clippy::too_many_arguments)]
    pub fn with_io(session: Session, n_fft: usize, hop: usize, dim_f: usize, dim_t: usize, batch: usize, input_name: &'static str, output_name: &'static str) -> Self {
        let chunk = hop * (dim_t - 1);
        Mdx { session, stft: Stft::new(n_fft, hop, dim_f), dim_f, dim_t, chunk, trim: n_fft / 2, input_name, output_name, batch: batch.max(1), max_batch: None }
    }

    /// Threads for the spectrogram stages that run beside the model (see [`crate::runtime::dsp_workers`]).
    pub fn set_dsp_workers(&mut self, workers: usize) {
        self.stft.set_workers(workers);
    }

    /// Separate the model's primary stem from `mix` (any length, 44.1 kHz stereo).
    pub fn demix(&mut self, mix: &Stereo, opt: MdxOptions, tick: Tick, sink: MdxSink) -> Result<Stereo> {
        if !opt.swap {
            return self.demix_once(mix, opt, tick, sink);
        }
        let a = self.demix_once(mix, opt, &mut |f| tick(f * 0.5), sink)?;
        let swapped: Stereo = [mix[1].clone(), mix[0].clone()];
        let b = self.demix_once(&swapped, opt, &mut |f| tick(0.5 + f * 0.5), sink)?;
        Ok([0, 1].map(|c| a[c].iter().zip(&b[1 - c]).map(|(x, y)| 0.5 * (x + y)).collect()))
    }

    fn demix_once(&mut self, mix: &Stereo, opt: MdxOptions, tick: Tick, sink: MdxSink) -> Result<Stereo> {
        let plan = Plan { stft: &self.stft, dim_f: self.dim_f, dim_t: self.dim_t, chunk: self.chunk, trim: self.trim, batch: self.batch, max_batch: self.max_batch };
        let names = (self.input_name, self.output_name);
        let (dim_f, dim_t) = (self.dim_f, self.dim_t);
        let session = &mut self.session;
        let (out, batch) = demix_with(&plan, mix, opt, tick, sink, &mut |specs, count| infer(session, names, specs, count, dim_f, dim_t));
        self.batch = batch;
        out
    }
}

/// The chunked separation pipeline around any spectrogram model (`run(specs, count)` returns the
/// model's output for `count` stacked spectrograms). Returns the result and the batch size the
/// run settled on.
///
/// Three stages: spectrograms for the next batch and waveforms for the previous one are computed
/// on other cores while the model runs, so the CPU/GPU running the model never waits.
fn demix_with(plan: &Plan, mix: &Stereo, opt: MdxOptions, tick: Tick, sink: MdxSink, run: &mut dyn FnMut(&[f32], usize) -> Result<Vec<f32>>) -> (Result<Stereo>, usize) {
    let n = mix[0].len();
    let (chunk, trim, dim_f, dim_t) = (plan.chunk, plan.trim, plan.dim_f, plan.dim_t);
    let stft = plan.stft;
    let gen_size = chunk - 2 * trim;
    let pad = gen_size + trim - n % gen_size;
    let total = trim + n + pad;
    let padded: Stereo = [0, 1].map(|c| {
        let mut v = vec![0.0f32; total];
        v[trim..trim + n].copy_from_slice(&mix[c]);
        v
    });
    let overlap = opt.overlap.clamp(0.0, 0.95);
    let step = (((1.0 - overlap) * chunk as f32) as usize).max(1);
    let mut starts: Vec<usize> = (0..=total - chunk).step_by(step).collect();
    if *starts.last().unwrap() != total - chunk {
        starts.push(total - chunk);
    }
    let window: Vec<f32> = if overlap == 0.0 {
        vec![1.0; chunk]
    } else {
        let d = (chunk + (1 - chunk % 2) - 1) as f32;
        (0..chunk).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / d).cos()).collect()
    };
    let spec_len = 4 * dim_f * dim_t;
    let starts_ref = &starts;
    let chunks_total = starts.len();
    // The batch size is shared with the spectrogram thread, which reads it as it forms each group:
    // a change made after a dispatch reaches the GPU a couple of groups later.
    let batch_now = AtomicUsize::new(plan.batch.max(1));
    let batch_ref = &batch_now;
    let mut tuner = plan.max_batch.map(BatchTuner::new);
    if let Err(e) = tick(0.0) {
        return (Err(e), plan.batch);
    }

    let result = std::thread::scope(|scope| -> Result<Stereo> {
        let (in_tx, in_rx) = std::sync::mpsc::sync_channel::<(Vec<usize>, Vec<f32>)>(2);
        let (out_tx, out_rx) = std::sync::mpsc::sync_channel::<(Vec<usize>, Vec<f32>, Option<Spectrum>)>(2);
        let padded = &padded;
        let window = &window;
        scope.spawn(move || {
            let mut at = 0usize;
            while at < starts_ref.len() {
                let size = batch_ref.load(Ordering::Relaxed).clamp(1, starts_ref.len() - at);
                let g: Vec<usize> = starts_ref[at..at + size].to_vec();
                at += size;
                let mut input = vec![0.0f32; g.len() * spec_len];
                for (i, &s) in g.iter().enumerate() {
                    stft.forward([&padded[0][s..s + chunk], &padded[1][s..s + chunk]], dim_t, &mut input[i * spec_len..(i + 1) * spec_len]);
                }
                if in_tx.send((g, input)).is_err() {
                    break;
                }
            }
        });
        let consumer = scope.spawn(move || {
            let mut acc: Stereo = [vec![0.0; total], vec![0.0; total]];
            let mut div = vec![0.0f32; total];
            let (mut k, mut finalised) = (0usize, 0usize);
            for (g, out, mut spec) in out_rx {
                for (i, &s) in g.iter().enumerate() {
                    let wave = stft.inverse(&out[i * spec_len..(i + 1) * spec_len], dim_t, chunk);
                    for c in 0..2 {
                        for ((a, w), win) in acc[c][s..s + chunk].iter_mut().zip(&wave[c]).zip(window) {
                            *a += w * win;
                        }
                    }
                    for (d, win) in div[s..s + chunk].iter_mut().zip(window) {
                        *d += win;
                    }
                    // Everything before the next window's start can receive no more contributions:
                    // report that stretch as finished.
                    if let Some(sink) = sink {
                        let next = starts_ref.get(k + 1).copied();
                        let upto = next.unwrap_or(total);
                        let (from, to) = (finalised.saturating_sub(trim).min(n), upto.saturating_sub(trim).min(n));
                        if to > from {
                            let at = |c: usize, i: usize| acc[c][i + trim] / (div[i + trim] + 1e-8);
                            let (bin0, primary) = envelope(from, to, n, |i| at(0, i).abs().max(at(1, i).abs()));
                            let (_, residual) = envelope(from, to, n, |i| (padded[0][i + trim] - at(0, i)).abs().max((padded[1][i + trim] - at(1, i)).abs()));
                            let window = next.map(|w| (w.saturating_sub(trim).min(n), (w + chunk).saturating_sub(trim).min(n)));
                            sink(ChunkView { from, to, bin0, window, primary, residual, spectrum: spec.take() });
                        }
                        finalised = upto;
                    }
                    k += 1;
                }
            }
            (acc, div)
        });
        let mut done = 0usize;
        let mut failure: Option<anyhow::Error> = None;
        for (g, mut input) in in_rx.iter() {
            let b = g.len();
            let started = std::time::Instant::now();
            let step_result = (|| -> Result<(Vec<f32>, Option<Spectrum>)> {
                let mut out = run(&input, b)?;
                let spec: Option<Spectrum> = None;
                if opt.denoise {
                    // UVR "denoise": average with the negated prediction of the negated input.
                    input.iter_mut().for_each(|x| *x = -*x);
                    let neg = run(&input, b)?;
                    for (x, y) in out.iter_mut().zip(&neg) {
                        *x = 0.5 * *x - 0.5 * y;
                    }
                }
                Ok((out, spec))
            })();
            match step_result {
                Ok((out, spec)) => {
                    if out.len() != b * spec_len {
                        failure = Some(anyhow!("the model returned {} values for {b} chunks (expected {})", out.len(), b * spec_len));
                        break;
                    }
                    let passes = if opt.denoise { 2.0 } else { 1.0 };
                    if let Some(t) = tuner.as_mut() {
                        let per_chunk = started.elapsed().as_secs_f64() * 1000.0 / (b as f64 * passes);
                        if let Some(next) = t.observe(b, batch_now.load(Ordering::Relaxed), per_chunk) {
                            batch_now.store(next, Ordering::Relaxed);
                        }
                    }
                    done += b;
                    let _ = out_tx.send((g, out, spec));
                    if let Err(e) = tick(done as f32 / chunks_total as f32) {
                        failure = Some(e);
                        break;
                    }
                }
                Err(e) => {
                    failure = Some(e);
                    break;
                }
            }
        }
        drop(in_rx);
        drop(out_tx);
        let (acc, div) = consumer.join().map_err(|_| anyhow!("separation worker stopped unexpectedly"))?;
        if let Some(e) = failure {
            return Err(e);
        }
        Ok([0, 1].map(|c| acc[c][trim..trim + n].iter().zip(&div[trim..trim + n]).map(|(a, d)| a / (d + 1e-8)).collect()))
    });
    // A failed run keeps the batch it started with (GPU recovery resets it separately).
    let batch = if result.is_ok() { batch_now.load(Ordering::Relaxed) } else { plan.batch };
    (result, batch)
}

fn infer(session: &mut Session, names: (&str, &str), specs: &[f32], count: usize, dim_f: usize, dim_t: usize) -> Result<Vec<f32>> {
    // The input is borrowed, not copied: ONNX Runtime reads straight from the spectrogram buffer.
    let tensor = TensorRef::from_array_view(([count, 4, dim_f, dim_t], specs)).map_err(|e| anyhow!("tensor: {e}"))?;
    let out = session.run(ort::inputs![names.0 => tensor]).map_err(|e| anyhow!("inference failed: {e}"))?;
    let (_, data) = out[names.1].try_extract_tensor::<f32>().map_err(|e| anyhow!("{e}"))?;
    Ok(data.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(n: usize) -> Stereo {
        let ch = |seed: f32| -> Vec<f32> { (0..n).map(|i| 0.4 * (i as f32 * 0.021 + seed).sin() + 0.2 * (i as f32 * 0.0033 * (1.0 + seed)).sin() + 0.05 * ((i * 6151 % 997) as f32 / 997.0 - 0.5)).collect() };
        [ch(0.0), ch(1.3)]
    }

    /// Run the pipeline around a stand-in model.
    fn demix(stft: &Stft, dim_t: usize, batch: usize, max_batch: Option<usize>, overlap: f32, mix: &Stereo, model: &mut dyn FnMut(&[f32], usize) -> Result<Vec<f32>>) -> (Stereo, usize, Vec<usize>) {
        let plan = Plan { stft, dim_f: stft.dim_f, dim_t, chunk: stft.hop * (dim_t - 1), trim: stft.n_fft / 2, batch, max_batch };
        let mut sizes = Vec::new();
        let mut run = |specs: &[f32], count: usize| {
            sizes.push(count);
            model(specs, count)
        };
        let (out, settled) = demix_with(&plan, mix, MdxOptions { overlap, denoise: false, swap: false }, &mut |_| Ok(()), None, &mut run);
        (out.expect("demix"), settled, sizes)
    }

    #[test]
    fn a_pass_through_model_returns_the_mix() {
        let stft = Stft::new(1024, 256, 513).with_workers(3);
        let mix = song(60_000);
        let (out, _, _) = demix(&stft, 48, 1, None, 0.5, &mix, &mut |s, _| Ok(s.to_vec()));
        let err = (0..2).flat_map(|c| mix[c].iter().zip(&out[c]).map(|(a, b)| (a - b).abs()).collect::<Vec<_>>()).fold(0f32, f32::max);
        assert!(err < 2e-4, "max error {err}");
        assert_eq!(out[0].len(), mix[0].len());
    }

    #[test]
    fn batch_size_and_threads_never_change_the_result() {
        let mix = song(90_000);
        // a "model" that is not the identity, so chunk order and placement matter
        let mut model = |s: &[f32], count: usize| -> Result<Vec<f32>> {
            let item = s.len() / count;
            Ok(s.iter().enumerate().map(|(i, v)| v * (0.5 + 0.25 * (((i % item) % 7) as f32 / 7.0))).collect())
        };
        let one = Stft::new(1024, 256, 384);
        let (reference, _, sizes) = demix(&one, 40, 1, None, 0.25, &mix, &mut model);
        assert!(sizes.iter().all(|s| *s == 1));
        for (batch, workers) in [(2usize, 1usize), (3, 4), (8, 2)] {
            let st = Stft::new(1024, 256, 384).with_workers(workers);
            let (out, _, sizes) = demix(&st, 40, batch, None, 0.25, &mix, &mut model);
            assert!(sizes.iter().any(|s| *s > 1), "batch {batch} was never used: {sizes:?}");
            for c in 0..2 {
                assert!(reference[c].iter().zip(&out[c]).all(|(a, b)| a.to_bits() == b.to_bits()), "batch {batch}, {workers} workers changed the audio");
            }
        }
    }

    #[test]
    fn the_batch_grows_during_the_first_song_on_a_fast_gpu() {
        let mix = song(400_000);
        let stft = Stft::new(1024, 256, 384);
        let mut model = |s: &[f32], _: usize| -> Result<Vec<f32>> { Ok(s.to_vec()) }; // instant: far under the dispatch target
        let (out, settled, sizes) = demix(&stft, 40, 1, Some(4), 0.5, &mix, &mut model);
        assert_eq!(settled, 4, "sizes used: {sizes:?}");
        assert!(sizes.contains(&2) && sizes.contains(&4), "sizes used: {sizes:?}");
        let (reference, _, _) = demix(&stft, 40, 1, None, 0.5, &mix, &mut model);
        for c in 0..2 {
            assert!(reference[c].iter().zip(&out[c]).all(|(a, b)| a.to_bits() == b.to_bits()));
        }
    }

    #[test]
    fn the_tuner_ignores_warm_up_grows_by_doubling_and_shrinks_at_once() {
        let mut t = BatchTuner::new(8);
        assert_eq!(t.observe(1, 1, 5000.0), None, "the first dispatch at a size includes compilation");
        assert_eq!(t.observe(1, 1, 20.0), Some(2), "450 / 20 allows 8, but growth is one doubling at a time");
        assert_eq!(t.observe(2, 2, 900.0), None, "first dispatch at the new size");
        assert_eq!(t.observe(2, 2, 20.0), Some(4));
        assert_eq!(t.observe(4, 4, 20.0), None);
        assert_eq!(t.observe(4, 4, 20.0), Some(8));
        // a group formed before the last change arrives late: it must not trigger another doubling
        let mut lag = BatchTuner::new(8);
        lag.observe(1, 1, 20.0);
        assert_eq!(lag.observe(1, 1, 20.0), Some(2));
        assert_eq!(lag.observe(1, 2, 20.0), None);
        // the card slows right down (thermal throttling, another app): back off immediately
        let mut slow = BatchTuner::new(8);
        slow.observe(8, 8, 1.0);
        assert_eq!(slow.observe(8, 8, 300.0), Some(1));
        // a weak GPU stays at one chunk per dispatch
        let mut weak = BatchTuner::new(2);
        weak.observe(1, 1, 1.0);
        assert_eq!(weak.observe(1, 1, 400.0), None);
    }

    #[test]
    fn a_failing_model_stops_the_job_and_keeps_the_batch() {
        let stft = Stft::new(1024, 256, 384);
        let plan = Plan { stft: &stft, dim_f: 384, dim_t: 40, chunk: 256 * 39, trim: 512, batch: 2, max_batch: Some(4) };
        let mut calls = 0;
        let mut run = |s: &[f32], _: usize| -> Result<Vec<f32>> {
            calls += 1;
            if calls == 3 { anyhow::bail!("device removed") } else { Ok(s.to_vec()) }
        };
        let (out, batch) = demix_with(&plan, &song(300_000), MdxOptions { overlap: 0.5, denoise: false, swap: false }, &mut |_| Ok(()), None, &mut run);
        assert!(out.unwrap_err().to_string().contains("device removed"));
        assert_eq!(batch, 2);
    }
}
