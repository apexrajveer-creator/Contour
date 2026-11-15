//! DJ-style mix of two songs: find the best transition (phrase-aligned, vocals not clashing, energy
//! matched), match tempo and key, and perform the transition with the stems: bass swap on the downbeat,
//! vocal handoff, drum blend, filter sweeps and echo tails. Returns the audio plus the exact fade curves
//! and two-band waveforms around the transition, so the interface draws what you hear.
use crate::{analysis::SongAnalysis, stretch, Stereo, SR};

/// One song, as separated for Mashup: the full mix, its vocals, and its music stems
/// ("drums", "bass", "other", or a single "instrumental").
pub struct Song<'a> {
    pub mix: &'a Stereo,
    pub vocals: &'a Stereo,
    pub stems: Vec<(String, &'a Stereo)>,
    pub an: &'a SongAnalysis,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style { Auto, Smooth, Club, Drop, Echo }

impl Style {
    fn default_bars(self) -> usize { match self { Style::Smooth => 16, Style::Club | Style::Auto => 8, Style::Drop => 4, Style::Echo => 2 } }
}

/// The chosen transition.
#[derive(Clone, Debug, serde::Serialize)]
pub struct Plan {
    pub style: Style,
    pub bars: usize,
    /// Where the transition starts in song A, and where song B is entered (both in each song's own seconds).
    pub a_out: f64,
    pub b_in: f64,
    /// B's playback speed (its tempo matched to A's) and its key shift in semitones.
    pub speed: f64,
    pub semitones: f32,
    /// Seconds per bar at A's tempo.
    pub bar: f64,
    /// Every phrase start in song A where a transition could begin (for moving it by hand).
    pub a_phrases: Vec<f64>,
    pub note: String,
}

/// A fade curve: which song, which stem, and (output seconds, gain 0…1) points.
#[derive(Clone, Debug, serde::Serialize)]
pub struct Curve { pub side: char, pub stem: String, pub points: Vec<(f64, f32)> }

#[derive(Clone, Debug, serde::Serialize)]
pub struct Rendered {
    pub plan: Plan,
    /// Output timeline: the transition starts, the bass swaps (or the drop lands), and it ends.
    pub start: f64,
    pub swap: f64,
    pub end: f64,
    pub duration: f64,
    pub curves: Vec<Curve>,
    /// Waveforms around the transition (`view` seconds of output), for each song: full range and bass.
    pub view: (f64, f64),
    pub a_full: Vec<f32>,
    pub a_low: Vec<f32>,
    pub b_full: Vec<f32>,
    pub b_low: Vec<f32>,
    #[serde(skip)]
    pub audio: Stereo,
}

// ───────────────────────── small DSP pieces ─────────────────────────
#[derive(Clone, Copy, Default)]
struct Bq { b: [f64; 3], a: [f64; 2], z: [[f64; 2]; 2] }
impl Bq {
    fn set(&mut self, f: f64, high: bool) {
        let w = 2.0 * std::f64::consts::PI * f.clamp(10.0, 18_000.0) / SR as f64;
        let (c, al) = (w.cos(), w.sin() / (2.0 * std::f64::consts::FRAC_1_SQRT_2));
        let a0 = 1.0 + al;
        let b = if high { [(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0] } else { [(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0] };
        self.b = [b[0] / a0, b[1] / a0, b[2] / a0];
        self.a = [-2.0 * c / a0, (1.0 - al) / a0];
    }
    #[inline]
    fn run(&mut self, ch: usize, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[ch][0];
        self.z[ch][0] = self.b[1] * x - self.a[0] * y + self.z[ch][1];
        self.z[ch][1] = self.b[2] * x - self.a[1] * y;
        y
    }
}
fn lowpass(x: &Stereo, f: f64) -> Stereo {
    let mut q = Bq::default(); q.set(f, false);
    let mut o: Stereo = [vec![0.0; x[0].len()], vec![0.0; x[0].len()]];
    for c in 0..2 { for i in 0..x[c].len() { o[c][i] = q.run(c, x[c][i] as f64) as f32; } }
    o
}
fn len(x: &Stereo) -> usize { x[0].len() }
fn seg(x: &Stereo, a: usize, b: usize) -> Stereo { let (a, b) = (a.min(len(x)), b.min(len(x))); [x[0][a..b].to_vec(), x[1][a..b].to_vec()] }
fn rms(x: &Stereo, a: usize, b: usize) -> f32 {
    let (a, b) = (a.min(len(x)), b.min(len(x)));
    if b <= a { return 0.0; }
    let mut s = 0.0f64; let mut n = 0;
    let mut i = a; while i < b { let v = 0.5 * (x[0][i] + x[1][i]) as f64; s += v * v; n += 1; i += 8; }
    ((s / n.max(1) as f64).sqrt()) as f32
}
/// Gain from a piecewise-linear curve of (bar, gain) points, flat beyond the ends.
fn gain_at(pts: &[(f64, f32)], x: f64) -> f32 {
    if pts.is_empty() { return 1.0; }
    if x <= pts[0].0 { return pts[0].1; }
    for w in pts.windows(2) {
        if x <= w[1].0 { let t = ((x - w[0].0) / (w[1].0 - w[0].0).max(1e-9)) as f32; let t = t * t * (3.0 - 2.0 * t); return w[0].1 + (w[1].1 - w[0].1) * t; }
    }
    pts[pts.len() - 1].1
}

// ───────────────────────── analysis: bars, phrases, vocals, energy ─────────────────────────
fn bars_of(an: &SongAnalysis, secs: f64) -> Vec<f64> {
    if an.downbeats.len() >= 4 { return an.downbeats.clone(); }
    if an.beats.len() >= 8 { return an.beats.iter().step_by(4).copied().collect(); }
    let bar = 240.0 / an.bpm.max(40.0);
    (0..).map(|k| k as f64 * bar).take_while(|t| *t < secs).collect()
}
/// Which bar (0…7) phrases start on: the offset whose bars carry the biggest changes in energy.
fn phrase_phase(energy: &[f32]) -> usize {
    let nov: Vec<f32> = (0..energy.len()).map(|i| if i == 0 { 0.0 } else { ((energy[i] + 1e-4).ln() - (energy[i - 1] + 1e-4).ln()).abs() }).collect();
    (0..8).max_by(|&a, &b| {
        let s = |k: usize| nov.iter().enumerate().filter(|(i, _)| i % 8 == k).map(|(_, v)| *v).sum::<f32>();
        s(a).total_cmp(&s(b))
    }).unwrap_or(0)
}
struct Profile { bars: Vec<f64>, energy: Vec<f32>, voc: Vec<f32>, phase: usize, bar: f64 }
fn profile(s: &Song) -> Profile {
    let secs = len(s.mix) as f64 / SR as f64;
    let bars = bars_of(s.an, secs);
    let at = |t: f64| ((t * SR as f64) as usize).min(len(s.mix));
    let energy: Vec<f32> = bars.iter().enumerate().map(|(i, &t)| rms(s.mix, at(t), at(*bars.get(i + 1).unwrap_or(&secs)))).collect();
    let vref = if s.an.vocal_rms > 1e-4 { s.an.vocal_rms } else { energy.iter().copied().fold(0.0, f32::max) * 0.5 + 1e-4 };
    let voc: Vec<f32> = bars.iter().enumerate().map(|(i, &t)| (rms(s.vocals, at(t), at(*bars.get(i + 1).unwrap_or(&secs))) / vref).min(1.0)).collect();
    let bar = if bars.len() > 2 { (bars[bars.len() - 1] - bars[0]) / (bars.len() - 1) as f64 } else { 240.0 / s.an.bpm.max(40.0) };
    Profile { phase: phrase_phase(&energy), bars, energy, voc, bar }
}
fn mean(v: &[f32]) -> f32 { if v.is_empty() { 0.0 } else { v.iter().sum::<f32>() / v.len() as f32 } }

/// Camelot-wheel compatibility of two keys (0 = same key or relative, 1 = a fifth away, more = clash).
fn key_cost(a: (u8, bool), b: (u8, bool)) -> f32 {
    let rel = |k: (u8, bool)| if k.1 { k } else { ((k.0 + 9) % 12, true) }; // compare as the relative minor
    let (ra, rb) = (rel(a), rel(b));
    let d = ((ra.0 as i32 - rb.0 as i32).rem_euclid(12)) as i32;
    match d { 0 => 0.0, 5 | 7 => 1.0, _ => 2.5 }
}
/// The DJ's Camelot code for a key, e.g. A minor = 8A, C major = 8B.
pub fn camelot(key: u8, minor: bool) -> String {
    let major_num = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // C, C#, D… (B side)
    let n = if minor { major_num[((key + 3) % 12) as usize] } else { major_num[key as usize] };
    format!("{n}{}", if minor { 'A' } else { 'B' })
}

// ───────────────────────── planning ─────────────────────────
pub fn plan(a: &Song, b: &Song, style: Style, bars: Option<usize>, a_out_near: Option<f64>) -> Plan {
    let (pa, pb) = (profile(a), profile(b));
    let (dur_a, dur_b) = (len(a.mix) as f64 / SR as f64, len(b.mix) as f64 / SR as f64);
    // tempo: B follows A (allowing half and double time)
    let r0 = a.an.bpm.max(1.0) / b.an.bpm.max(1.0);
    let speed = [r0, r0 * 2.0, r0 / 2.0].into_iter().min_by(|x, y| (x - 1.0).abs().total_cmp(&(y - 1.0).abs())).unwrap();
    let tempo_ok = (0.84..=1.19).contains(&speed);
    let mut note = String::new();
    let style = match style {
        Style::Auto => if !tempo_ok { Style::Echo } else if a.an.bpm < 100.0 { Style::Smooth } else { Style::Club },
        s if !tempo_ok && s != Style::Echo => { note = "The tempos are too far apart to blend, so this is an echo-out.".into(); Style::Echo }
        s => s,
    };
    let speed = if tempo_ok { speed } else { 1.0 };
    let l = bars.unwrap_or(style.default_bars()).clamp(1, 32);
    // key: the smallest shift (up to 2 semitones) that makes B compatible with A
    let (ka, kb) = ((a.an.key, a.an.minor), (b.an.key, b.an.minor));
    let semitones = (-2i32..=2).min_by(|&x, &y| {
        let c = |s: i32| key_cost(ka, (((kb.0 as i32 + s).rem_euclid(12)) as u8, kb.1)) + 0.3 * s.abs() as f32;
        c(x).total_cmp(&c(y))
    }).unwrap_or(0);
    let semitones = if key_cost(ka, kb) <= 0.0 { 0 } else { semitones } as f32;
    // phrase starts
    let phrases = |p: &Profile| -> Vec<usize> { (0..p.bars.len()).filter(|i| (*i + 8 - p.phase) % 8 == 0).collect() };
    let (na, nb) = (pa.bars.len(), pb.bars.len());
    let a_cands: Vec<usize> = phrases(&pa).into_iter().filter(|&i| pa.bars[i] > dur_a * 0.4 && i + l + 1 < na).collect();
    let a_cands = if a_cands.is_empty() { (na / 2..na.saturating_sub(l + 1)).collect() } else { a_cands };
    let b_cands: Vec<usize> = phrases(&pb).into_iter().filter(|&j| pb.bars[j] < dur_b * 0.55 && j + l + 1 < nb).collect();
    let b_cands = if b_cands.is_empty() { vec![0] } else { b_cands };
    let span = |v: &[f32], i: usize, n: usize| mean(&v[i.min(v.len())..(i + n).min(v.len())]);
    let score_a = |i: usize| -> f64 {
        let out_voc = span(&pa.voc, i, l) as f64;
        let before = span(&pa.voc, i.saturating_sub(2), 2) as f64;
        match style {
            Style::Echo => 0.6 * before + 0.3 * (1.0 - out_voc) + 0.25 * (i as f64 / na as f64),
            Style::Drop => 0.4 * (1.0 - out_voc) + 0.3 * (i as f64 / na as f64),
            _ => 0.55 * (1.0 - out_voc) + 0.3 * (i as f64 / na as f64),
        }
    };
    let score_b = |j: usize| -> f64 {
        let in_voc = span(&pb.voc, j, l) as f64;
        let e = span(&pb.energy, j, l) as f64 / (mean(&pb.energy) as f64 + 1e-6);
        match style {
            Style::Drop => { let jump = (span(&pb.energy, j, 4) as f64 + 1e-6).ln() - (span(&pb.energy, j.saturating_sub(4), 4) as f64 + 1e-6).ln(); 0.6 * jump + 0.3 * span(&pb.voc, j, 4) as f64 }
            _ => 0.5 * (1.0 - in_voc) + 0.2 * e.min(1.2) - 0.25 * (j as f64 / nb as f64),
        }
    };
    let ea = |i: usize| span(&pa.energy, i, l) as f64 + 1e-6;
    let eb = |j: usize| span(&pb.energy, j, l) as f64 + 1e-6;
    let a_pick: Vec<usize> = match a_out_near {
        Some(t) => vec![*a_cands.iter().min_by(|&&x, &&y| (pa.bars[x] - t).abs().total_cmp(&(pa.bars[y] - t).abs())).unwrap()],
        None => a_cands.clone(),
    };
    let mut best = (f64::NEG_INFINITY, a_pick[0], b_cands[0]);
    for &i in &a_pick {
        for &j in &b_cands {
            let s = score_a(i) + score_b(j) - 0.3 * (ea(i).ln() - eb(j).ln()).abs();
            if s > best.0 { best = (s, i, j); }
        }
    }
    Plan { style, bars: l, a_out: pa.bars[best.1], b_in: pb.bars[best.2], speed, semitones, bar: pa.bar,
        a_phrases: a_cands.iter().map(|&i| pa.bars[i]).collect(), note }
}

// ───────────────────────── the transition, per style ─────────────────────────
/// (stem, curve in bars from the transition start) for each side. B's curves start when B starts.
fn curves_for(style: Style, l: f64) -> (Vec<(&'static str, Vec<(f64, f32)>)>, Vec<(&'static str, Vec<(f64, f32)>)>) {
    let h = l / 2.0;
    match style {
        Style::Smooth | Style::Club | Style::Auto => {
            let soft = if style == Style::Smooth { 1.0 } else { 0.0 };
            (vec![
                ("bass", vec![(0.0, 1.0), (h, 1.0), (h + 0.06, 0.0)]),
                ("drums", vec![(0.0, 1.0), (h - soft * l * 0.15, 1.0), (h + l * 0.25, 0.0)]),
                ("other", vec![(0.0, 1.0), (l * 0.25, 1.0), (l, 0.0)]),
                ("vocals", vec![(0.0, 1.0), (l * (0.2 + 0.1 * soft), 0.0)]),
            ], vec![
                ("bass", vec![(0.0, 0.0), (h, 0.0), (h + 0.06, 1.0)]),
                ("drums", vec![(0.0, 0.0), (l * (0.4 + 0.1 * soft), 1.0)]),
                ("other", vec![(0.0, 0.0), (l * 0.2, 0.25), (l * 0.75, 1.0)]),
                ("vocals", vec![(0.0, 0.0), (l - 0.5, 0.0), (l, 1.0)]),
            ])
        }
        Style::Drop => (
            ["bass", "drums", "other", "vocals"].iter().map(|s| (*s, vec![(0.0, 1.0), (l, 1.0), (l + 0.03, 0.0)])).collect(),
            ["bass", "drums", "other", "vocals"].iter().map(|s| (*s, vec![(l, 1.0)])).collect(),
        ),
        Style::Echo => (vec![
            ("bass", vec![(0.0, 1.0), (0.75, 0.0)]), ("drums", vec![(0.0, 1.0), (0.75, 0.0)]),
            ("other", vec![(0.0, 1.0), (0.75, 0.0)]), ("vocals", vec![(0.0, 1.0), (1.0, 0.0)]),
        ], vec![
            ("bass", vec![(0.0, 0.0), (0.5, 1.0)]), ("drums", vec![(0.0, 0.0), (0.5, 1.0)]),
            ("other", vec![(0.0, 0.0), (0.5, 1.0)]), ("vocals", vec![(0.0, 1.0)]),
        ]),
    }
}

/// The four stems of a song (vocals, drums, bass, other), splitting the bass out of a lone
/// instrumental with a crossover; plus the residual, so the stems always sum to the original mix.
fn four(s: &Song) -> Vec<(String, Stereo)> {
    let get = |id: &str| s.stems.iter().find(|(n, _)| n == id).map(|(_, a)| (*a).clone());
    let mut out: Vec<(String, Stereo)> = vec![("vocals".into(), s.vocals.clone())];
    match (get("drums"), get("bass"), get("other")) {
        (Some(d), Some(b), Some(o)) => { out.push(("drums".into(), d)); out.push(("bass".into(), b)); out.push(("other".into(), o)); }
        _ => {
            let inst = get("instrumental").unwrap_or_else(|| crate::sub(s.mix, s.vocals));
            let low = lowpass(&lowpass(&inst, 150.0), 150.0);
            out.push(("bass".into(), low.clone()));
            out.push(("other".into(), crate::sub(&inst, &low)));
        }
    }
    // residual: what the stems miss, carried with "other" so nothing is lost
    let mut sum: Stereo = [vec![0.0; len(s.mix)], vec![0.0; len(s.mix)]];
    for (_, a) in &out { for c in 0..2 { for (i, v) in a[c].iter().enumerate().take(len(s.mix)) { sum[c][i] += v; } } }
    let res = crate::sub(s.mix, &sum);
    if let Some(o) = out.iter_mut().find(|(n, _)| n == "other") { for c in 0..2 { for (i, v) in res[c].iter().enumerate() { if i < o.1[c].len() { o.1[c][i] += v; } } } }
    out
}

/// Song B's four stems at the mix's tempo and key, kept between renders. Stretching them is nearly
/// all of a mix's cost, and it depends only on the tempo and key match — not on the style, the
/// length or where the transition sits — so trying those out re-renders in a fraction of a second.
#[derive(Default)]
pub struct StretchCache {
    key: Option<(u64, u64, u32)>,
    stems: Vec<(String, Stereo)>,
}

impl StretchCache {
    /// Forget the stretched stems (frees their memory).
    pub fn clear(&mut self) {
        *self = StretchCache::default();
    }
    /// Whether a render with this plan would reuse the stretched stems.
    pub fn holds(&self, b: &Song, plan: &Plan) -> bool {
        self.key == Some((stretch::fingerprint(b.mix), plan.speed.to_bits(), plan.semitones.to_bits()))
    }
    fn stems(&mut self, b: &Song, plan: &Plan) -> &[(String, Stereo)] {
        if !self.holds(b, plan) {
            self.clear(); // release the old stems before making the new ones
            let (names, raw): (Vec<String>, Vec<Stereo>) = four(b).into_iter().unzip();
            let refs: Vec<&Stereo> = raw.iter().collect();
            let stretched = stretch::speed_key_many(&refs, plan.speed, plan.semitones);
            self.stems = names.into_iter().zip(stretched).collect();
            self.key = Some((stretch::fingerprint(b.mix), plan.speed.to_bits(), plan.semitones.to_bits()));
        }
        &self.stems
    }
}

pub fn render(a: &Song, b: &Song, plan: &Plan) -> Rendered {
    render_cached(a, b, plan, &mut StretchCache::default())
}

/// [`render`], reusing (and refreshing) song B's stretched stems in `cache`.
pub fn render_cached(a: &Song, b: &Song, plan: &Plan, cache: &mut StretchCache) -> Rendered {
    let sr = SR as f64;
    let l = plan.bars as f64;
    let bar = plan.bar;
    let t0 = plan.a_out;
    let i0 = (t0 * sr) as usize;
    let b_start = if plan.style == Style::Drop { t0 + l * bar } else { t0 };
    let bi = (b_start * sr) as usize;
    let (ca, cb) = curves_for(plan.style, l);
    // Song A's stems and song B's stretched stems are prepared side by side.
    let (a4, b4) = std::thread::scope(|sc| {
        let a4 = sc.spawn(|| four(a));
        let b4 = cache.stems(b, plan);
        (a4.join().expect("stem worker"), b4)
    });
    // B enters at `b_in`: that moment of the stretched stems (which run at B's matched tempo).
    let b_from = (((plan.b_in * sr) as usize) as f64 / plan.speed.clamp(0.25, 4.0)).round() as usize;
    let blen = b4.iter().map(|(_, s)| len(s).saturating_sub(b_from)).max().unwrap_or(0);
    let a_end = (i0 + ((l + 2.0) * bar * sr) as usize).min(len(a.mix));
    let total = (bi + blen).max(a_end);
    let mut a_side: Stereo = [vec![0.0; total], vec![0.0; total]];
    let mut b_side: Stereo = [vec![0.0; total], vec![0.0; total]];
    // song A: untouched before the transition, then each stem follows its curve (high-pass sweep on drums and other)
    for c in 0..2 { a_side[c][..i0.min(total)].copy_from_slice(&a.mix[c][..i0.min(total)]); }
    let sweep_to = match plan.style { Style::Drop => 2400.0, Style::Echo => 300.0, _ => 900.0 };
    for (name, s) in &a4 {
        let pts = ca.iter().find(|(n, _)| n == name).map(|(_, p)| p.clone()).unwrap_or_default();
        let mut hp = Bq::default();
        let swept = name == "drums" || name == "other";
        let mut k = i0;
        while k < a_end {
            let x = (k - i0) as f64 / sr / bar;
            let g = gain_at(&pts, x);
            if swept { hp.set(20.0 * (sweep_to / 20.0f64).powf((x / l.max(1.0)).clamp(0.0, 1.0)), true); }
            for j in k..(k + 128).min(a_end).min(len(s)) {
                for c in 0..2 { let v = if swept { hp.run(c, s[c][j] as f64) as f32 } else { s[c][j] }; a_side[c][j] += v * g; }
            }
            k += 128;
        }
    }
    // the echo tail: A's last vocal bar into a tempo-synced delay (Echo style, and a touch for Smooth)
    if matches!(plan.style, Style::Echo | Style::Smooth) {
        if let Some((_, v)) = a4.iter().find(|(n, _)| n == "vocals") {
            let d = (0.75 * bar / 4.0 * sr) as usize; // a dotted eighth
            let (fb, wet) = if plan.style == Style::Echo { (0.55, 0.8) } else { (0.35, 0.35) };
            let from = i0; let send_end = (i0 + (bar * sr) as usize).min(len(v));
            let tail_end = (send_end + (4.0 * bar * sr) as usize).min(total);
            let mut line = [vec![0.0f32; d.max(1)], vec![0.0f32; d.max(1)]];
            for j in from..tail_end {
                for c in 0..2 {
                    let w = j % d.max(1);
                    let input = if j < send_end { v[c][j] } else { 0.0 };
                    let y = line[c][w];
                    line[c][w] = input + y * fb;
                    a_side[c][j] += y * wet;
                }
            }
        }
    }
    // song B: from its entry, each stem follows its curve
    for (name, s) in b4 {
        let pts = cb.iter().find(|(n, _)| n == name).map(|(_, p)| p.clone()).unwrap_or_default();
        for j in 0..len(s).saturating_sub(b_from) {
            let o = bi + j;
            if o >= total { break; }
            let x = (o as f64 / sr - t0) / bar;
            let g = if x > l + 1.0 { 1.0 } else { gain_at(&pts, x) };
            for c in 0..2 { b_side[c][o] += s[c][b_from + j] * g; }
        }
    }
    // the mix, kept clear of clipping
    let mut audio: Stereo = [vec![0.0; total], vec![0.0; total]];
    let mut peak = 0.0f32;
    for c in 0..2 { for i in 0..total { let v = a_side[c][i] + b_side[c][i]; audio[c][i] = v; peak = peak.max(v.abs()); } }
    if peak > 0.98 { let g = 0.98 / peak; for c in 0..2 { for v in audio[c].iter_mut() { *v *= g; } } }
    // what the interface draws: curves in output seconds, and waveforms around the transition
    let to_out = |x: f64| t0 + x * bar;
    let curves: Vec<Curve> = ca.iter().map(|(n, p)| Curve { side: 'a', stem: (*n).into(), points: p.iter().map(|(x, g)| (to_out(*x), *g)).collect() })
        .chain(cb.iter().map(|(n, p)| Curve { side: 'b', stem: (*n).into(), points: p.iter().map(|(x, g)| (to_out(*x), *g)).collect() })).collect();
    let end = t0 + (l + if plan.style == Style::Drop { 0.0 } else { 0.0 }) * bar;
    let swap = match plan.style { Style::Drop => t0 + l * bar, Style::Echo => t0 + 0.75 * bar, _ => t0 + l / 2.0 * bar };
    let view = ((t0 - 8.0 * bar).max(0.0), (end + 8.0 * bar).min(total as f64 / sr));
    let cols = 720usize;
    let wave = |x: &Stereo| -> (Vec<f32>, Vec<f32>) {
        let (a0, a1) = ((view.0 * sr) as usize, (view.1 * sr) as usize);
        let low = lowpass(&lowpass(&seg(x, a0, a1), 200.0), 200.0);
        let n = (a1 - a0).max(1);
        let col = |y: &Stereo, k: usize| { let (s, e) = (k * n / cols, ((k + 1) * n / cols).max(k * n / cols + 1)); let mut m = 0.0f32; for i in s..e.min(len(y)) { m = m.max(y[0][i].abs().max(y[1][i].abs())); } m };
        let full = seg(x, a0, a1);
        ((0..cols).map(|k| col(&full, k)).collect(), (0..cols).map(|k| col(&low, k)).collect())
    };
    let (a_full, a_low) = wave(&a_side);
    let (b_full, b_low) = wave(&b_side);
    Rendered { plan: plan.clone(), start: t0, swap, end, duration: total as f64 / sr, curves, view, a_full, a_low, b_full, b_low, audio }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A synthetic song: a kick on every beat, a bass note on each bar, and a "vocal" in chosen bars.
    fn song(bpm: f64, bars: usize, vocal_bars: std::ops::Range<usize>, bass_hz: f32) -> (Stereo, Stereo, SongAnalysis) {
        let beat = 60.0 / bpm; let n = (bars as f64 * 4.0 * beat * SR as f64) as usize;
        let mut mix: Stereo = [vec![0.0; n], vec![0.0; n]]; let mut voc: Stereo = [vec![0.0; n], vec![0.0; n]];
        for i in 0..n {
            let t = i as f64 / SR as f64; let ph = (t / beat).fract();
            let kick = if ph < 0.05 { 0.5 * (1.0 - ph / 0.05) as f32 } else { 0.0 };
            let bass = 0.2 * (2.0 * std::f32::consts::PI * bass_hz * t as f32).sin();
            let bar = (t / (4.0 * beat)) as usize;
            let v = if vocal_bars.contains(&bar) { 0.15 * (2.0 * std::f32::consts::PI * 440.0 * t as f32).sin() } else { 0.0 };
            for c in 0..2 { mix[c][i] = kick + bass + v; voc[c][i] = v; }
        }
        let beats: Vec<f64> = (0..bars * 4).map(|k| k as f64 * beat).collect();
        let downbeats: Vec<f64> = beats.iter().step_by(4).copied().collect();
        let an = SongAnalysis { bpm, beats, downbeats, key: 9, minor: true, key_confidence: 1.0, vocal_start: 0.0, vocal_rms: 0.1 };
        (mix, voc, an)
    }
    #[test]
    fn camelot_codes() {
        assert_eq!(camelot(9, true), "8A"); // A minor
        assert_eq!(camelot(0, false), "8B"); // C major
        assert_eq!(camelot(7, false), "9B"); // G major
    }
    #[test]
    fn the_transition_is_phrase_aligned_and_avoids_vocals() {
        let (ma, va, aa) = song(120.0, 64, 8..40, 55.0); // A: vocals until bar 40, then an instrumental outro
        let (mb, vb, ab) = song(120.0, 64, 16..60, 82.4); // B: an instrumental intro until bar 16
        let a = Song { mix: &ma, vocals: &va, stems: vec![], an: &aa };
        let b = Song { mix: &mb, vocals: &vb, stems: vec![], an: &ab };
        let p = plan(&a, &b, Style::Club, None, None);
        let bar = 2.0;
        let a_bar = (p.a_out / bar).round() as usize;
        assert!(a_bar >= 40, "A should go out after its vocals end, went out at bar {a_bar}");
        assert!((p.b_in / bar).round() as usize + 8 <= 16, "B should come in on its intro, came in at {:.1}s", p.b_in);
        assert!((p.speed - 1.0).abs() < 1e-9 && p.semitones == 0.0);
    }
    #[test]
    fn the_bass_is_never_doubled_after_the_swap() {
        let (ma, va, aa) = song(120.0, 48, 0..20, 55.0);
        let (mb, vb, ab) = song(120.0, 48, 20..40, 82.4);
        let a = Song { mix: &ma, vocals: &va, stems: vec![], an: &aa };
        let b = Song { mix: &mb, vocals: &vb, stems: vec![], an: &ab };
        let p = plan(&a, &b, Style::Club, Some(8), None);
        let r = render(&a, &b, &p);
        let at = |t: f64| (t * SR as f64) as usize;
        // a bar after the swap, only B's bass (82 Hz) should remain: A's 55 Hz must be gone
        let x = seg(&r.audio, at(r.swap + 0.5), at(r.swap + 1.5));
        let tone = |f: f64| { let (mut s, mut c) = (0.0f64, 0.0f64); for (i, v) in x[0].iter().enumerate() { let w = 2.0 * std::f64::consts::PI * f * i as f64 / SR as f64; s += *v as f64 * w.sin(); c += *v as f64 * w.cos(); } (s * s + c * c).sqrt() / x[0].len() as f64 };
        assert!(tone(55.0) < tone(82.4) * 0.1, "A's bass {} vs B's {}", tone(55.0), tone(82.4));
        assert!(r.duration > p.a_out + 8.0 * 2.0);
    }
    #[test]
    fn a_second_render_reuses_the_stretched_song_and_sounds_the_same() {
        let (ma, va, aa) = song(120.0, 40, 0..16, 55.0);
        let (mb, vb, ab) = song(112.0, 40, 16..32, 82.4); // a different tempo: B must be stretched
        let a = Song { mix: &ma, vocals: &va, stems: vec![], an: &aa };
        let b = Song { mix: &mb, vocals: &vb, stems: vec![], an: &ab };
        let p = plan(&a, &b, Style::Club, Some(8), None);
        assert!((p.speed - 120.0 / 112.0).abs() < 1e-6);
        let mut cache = StretchCache::default();
        assert!(!cache.holds(&b, &p));
        let t = std::time::Instant::now();
        let first = render_cached(&a, &b, &p, &mut cache);
        let cold = t.elapsed();
        assert!(cache.holds(&b, &p));
        // same plan again: identical audio, without stretching
        let t = std::time::Instant::now();
        let again = render_cached(&a, &b, &p, &mut cache);
        let warm = t.elapsed();
        assert!(first.audio[0] == again.audio[0] && first.audio[1] == again.audio[1]);
        assert!(warm < cold, "warm {warm:?} vs cold {cold:?}");
        // a different style and length keeps the tempo match, so the cache still applies
        let p2 = plan(&a, &b, Style::Smooth, Some(4), None);
        assert!(cache.holds(&b, &p2));
        let r2 = render_cached(&a, &b, &p2, &mut cache);
        assert!(r2.duration > 0.0);
        // and the cached render equals a from-scratch one
        let fresh = render(&a, &b, &p2);
        assert!(fresh.audio[0] == r2.audio[0]);
        // B arrives in time: its kicks land on A's beat grid after the transition
        let at = |t: f64| (t * SR as f64) as usize;
        let beat = 0.5;
        let start = at(first.end + 4.0 * beat);
        let mut worst = 0.0f64;
        for k in 0..8 {
            let from = start + at(k as f64 * beat) - at(0.1);
            let w = &first.audio[0][from..from + at(0.2)];
            let peak = w.iter().enumerate().max_by(|x, y| x.1.abs().total_cmp(&y.1.abs())).map(|(i, _)| i).unwrap_or(0);
            let t_peak = (from + peak) as f64 / SR as f64;
            let off = ((t_peak - first.start) / beat).fract();
            worst = worst.max(off.min(1.0 - off) * beat);
        }
        assert!(worst < 0.03, "B's beats are {:.0} ms off A's grid", worst * 1000.0);
    }
    #[test]
    fn far_tempos_fall_back_to_an_echo_out() {
        let (ma, va, aa) = song(128.0, 40, 0..10, 55.0);
        let (mb, vb, ab) = song(92.0, 40, 10..30, 82.4);
        let a = Song { mix: &ma, vocals: &va, stems: vec![], an: &aa };
        let b = Song { mix: &mb, vocals: &vb, stems: vec![], an: &ab };
        let p = plan(&a, &b, Style::Club, None, None);
        assert_eq!(p.style, Style::Echo);
        assert!(!p.note.is_empty());
    }
}
