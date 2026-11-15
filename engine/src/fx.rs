//! Mixing effects for everyone: four plain-language knobs per stem, a shared reverb, a safety limiter,
//! and "level out" (an automatic vocal rider).
//!
//! Every algorithm here is mirrored line for line in `ui/fx-worklet.js`, which runs the live preview
//! on the audio thread, so what you hear while dragging is what an export renders. The two are checked
//! against each other on the same test signal.
//!
//! - Warmth: low shelf at 220 Hz, 0 … +6 dB.
//! - Clarity (−1 … +1): presence peak at 3.2 kHz and an air shelf at 8 kHz; negative values darken.
//! - Punch: feed-forward compressor (threshold −8 … −30 dBFS, ratio 1 … 4, 8 ms / 120 ms) with
//!   half-compensating make-up gain.
//! - Width (0 … 1, 0.5 = as recorded): mid/side, side × 2·width.
//! - Space: post-fader send to one shared Freeverb.
//! - Creative effects: a one-knob DJ filter, phaser, flanger, tremolo, auto-pan, bit-crush, tape
//!   wobble and a ping-pong echo.
//! - Limiter: −1 dBFS ceiling, 5 ms look-ahead, 80 ms release; latency compensated in exports.

use crate::{Stereo, SR};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct FxParams {
    pub warmth: f32,
    pub clarity: f32,
    pub punch: f32,
    pub width: f32,
    pub space: f32,
    /// Noise gate threshold, dBFS (−90 = off).
    pub gate: f32,
    /// Low cut (high-pass) frequency, Hz (0 = off).
    pub lowcut: f32,
    /// EQ: low shelf at 120 Hz, peaking mid at `eq_mid_f`, high shelf at 6 kHz; dB.
    pub eq_low: f32,
    pub eq_mid: f32,
    pub eq_mid_f: f32,
    pub eq_high: f32,
    /// De-esser amount, 0 … 1.
    pub deess: f32,
    /// Compressor threshold, dBFS (0 = off), ratio, attack/release ms, make-up dB.
    pub comp: f32,
    pub comp_ratio: f32,
    pub comp_attack: f32,
    pub comp_release: f32,
    pub comp_makeup: f32,
    /// Saturation drive, 0 … 1.
    pub drive: f32,
    /// Chorus/doubler amount, 0 … 1.
    pub chorus: f32,
    /// Echo: time in ms (0 = off), feedback 0 … 0.9, mix 0 … 1.
    pub delay_ms: f32,
    pub delay_fb: f32,
    pub delay_mix: f32,
    /// Echo bounces between left and right (0 = off, 1 = on).
    pub delay_pong: f32,
    /// DJ filter, −1 … +1: left closes a low-pass (muffled), right opens a high-pass (thin). 0 = off.
    pub filter: f32,
    /// Phaser amount, 0 … 1.
    pub phaser: f32,
    /// Flanger amount, 0 … 1.
    pub flanger: f32,
    /// Tremolo depth, 0 … 1, and the rate (Hz) it shares with auto-pan.
    pub tremolo: f32,
    pub trem_hz: f32,
    /// Auto-pan depth, 0 … 1.
    pub autopan: f32,
    /// Bit-crush / sample-rate reduction, 0 … 1.
    pub crush: f32,
    /// Tape wobble (slow pitch drift and flutter), 0 … 1.
    pub wobble: f32,
}
impl Default for FxParams {
    fn default() -> Self {
        FxParams {
            warmth: 0.0, clarity: 0.0, punch: 0.0, width: 0.5, space: 0.0,
            gate: -90.0, lowcut: 0.0, eq_low: 0.0, eq_mid: 0.0, eq_mid_f: 1000.0, eq_high: 0.0, deess: 0.0,
            comp: 0.0, comp_ratio: 4.0, comp_attack: 10.0, comp_release: 120.0, comp_makeup: 0.0,
            drive: 0.0, chorus: 0.0, delay_ms: 0.0, delay_fb: 0.35, delay_mix: 0.25,
            delay_pong: 0.0, filter: 0.0, phaser: 0.0, flanger: 0.0, tremolo: 0.0, trem_hz: 4.0, autopan: 0.0, crush: 0.0, wobble: 0.0,
        }
    }
}
impl FxParams {
    /// No tonal change at all (the stem passes through untouched).
    pub fn is_neutral(&self) -> bool {
        self.warmth.abs() < 1e-4 && self.clarity.abs() < 1e-4 && self.punch.abs() < 1e-4 && (self.width - 0.5).abs() < 1e-4
            && self.gate <= -89.0 && self.lowcut < 1.0 && self.eq_low.abs() < 1e-3 && self.eq_mid.abs() < 1e-3 && self.eq_high.abs() < 1e-3
            && self.deess < 1e-4 && self.comp > -0.01 && self.drive < 1e-4 && self.chorus < 1e-4 && self.delay_ms < 1.0
            && self.filter.abs() < 0.01 && self.phaser < 1e-4 && self.flanger < 1e-4 && self.tremolo < 1e-4 && self.autopan < 1e-4
            && self.crush < 1e-4 && self.wobble < 1e-4
    }
    /// Send level into the shared reverb.
    pub fn send(&self) -> f32 {
        self.space.clamp(0.0, 1.0).powf(1.5)
    }
}

// ───────────────────────── filters (RBJ cookbook, transposed direct form II) ─────────────────────────

#[derive(Clone, Copy, Default)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: [f64; 2],
    z2: [f64; 2],
}
impl Biquad {
    fn new(b: [f64; 3], a: [f64; 3]) -> Self {
        Biquad { b0: b[0] / a[0], b1: b[1] / a[0], b2: b[2] / a[0], a1: a[1] / a[0], a2: a[2] / a[0], ..Default::default() }
    }
    fn low_shelf(f: f64, db: f64) -> Self {
        let a = 10f64.powf(db / 40.0);
        let w = 2.0 * std::f64::consts::PI * f / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() / 2.0 * 2f64.sqrt());
        let s = 2.0 * a.sqrt() * alpha;
        Self::new(
            [a * ((a + 1.0) - (a - 1.0) * c + s), 2.0 * a * ((a - 1.0) - (a + 1.0) * c), a * ((a + 1.0) - (a - 1.0) * c - s)],
            [(a + 1.0) + (a - 1.0) * c + s, -2.0 * ((a - 1.0) + (a + 1.0) * c), (a + 1.0) + (a - 1.0) * c - s],
        )
    }
    fn high_shelf(f: f64, db: f64) -> Self {
        let a = 10f64.powf(db / 40.0);
        let w = 2.0 * std::f64::consts::PI * f / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() / 2.0 * 2f64.sqrt());
        let s = 2.0 * a.sqrt() * alpha;
        Self::new(
            [a * ((a + 1.0) + (a - 1.0) * c + s), -2.0 * a * ((a - 1.0) + (a + 1.0) * c), a * ((a + 1.0) + (a - 1.0) * c - s)],
            [(a + 1.0) - (a - 1.0) * c + s, 2.0 * ((a - 1.0) - (a + 1.0) * c), (a + 1.0) - (a - 1.0) * c - s],
        )
    }
    fn high_pass(f: f64, q: f64) -> Self {
        let w = 2.0 * std::f64::consts::PI * f / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() / (2.0 * q));
        Self::new([(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha])
    }
    fn low_pass(f: f64, q: f64) -> Self {
        let w = 2.0 * std::f64::consts::PI * f / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() / (2.0 * q));
        Self::new([(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha])
    }
    fn peaking(f: f64, q: f64, db: f64) -> Self {
        let a = 10f64.powf(db / 40.0);
        let w = 2.0 * std::f64::consts::PI * f / SR as f64;
        let (c, alpha) = (w.cos(), w.sin() / (2.0 * q));
        Self::new([1.0 + alpha * a, -2.0 * c, 1.0 - alpha * a], [1.0 + alpha / a, -2.0 * c, 1.0 - alpha / a])
    }
    #[inline]
    fn run(&mut self, ch: usize, x: f64) -> f64 {
        let y = self.b0 * x + self.z1[ch];
        self.z1[ch] = self.b1 * x - self.a1 * y + self.z2[ch];
        self.z2[ch] = self.b2 * x - self.a2 * y;
        y
    }
}

/// Attack/release smoothing coefficient for a time constant in seconds.
fn coef(seconds: f64) -> f64 {
    1.0 - (-1.0 / (seconds.max(1e-5) * SR as f64)).exp()
}
const CHORUS_LEN: usize = 4096; // > 30 ms at 96 kHz
const FLANGE_LEN: usize = 1024; // > 5 ms
const WOBBLE_LEN: usize = 2048; // > 12 ms
const PHASER_STAGES: usize = 4;

/// Every per-stem effect, in signal order: gate, low cut, tone (Warmth, Clarity, three-band EQ),
/// de-esser, Punch, compressor, saturation, chorus, echo, width. The shared reverb is a send.
/// A processor whose settings can change mid-stream (filter states, envelopes and delay lines carry
/// on), exactly like the live preview, so automation renders the way it plays.
pub struct StemProc {
    neutral: bool,
    w: f64, c: f64, k: f64, wd: f64,
    warm: Biquad, pres: Biquad, air: Biquad,
    eql: f64, eqm: f64, eqh: f64,
    lo_sh: Biquad, mid_pk: Biquad, hi_sh: Biquad,
    lowcut: f64, hp: Biquad,
    gate_on: bool, gate_thr: f64, g_env: f64, g_gain: f64,
    de: f64, ess: Biquad, de_thr: f64, de_env: f64,
    thr: f64, ratio: f64, makeup: f64, env: f64,
    comp_on: bool, c_thr: f64, c_ratio: f64, c_att: f64, c_rel: f64, c_makeup: f64, c_env: f64,
    drive: f64, pre: f64, dmix: f64, norm: f64,
    ch: f64, cbuf: [Vec<f64>; 2],
    d_on: bool, d_len: usize, d_n: usize, d_fb: f64, d_mix: f64, dbuf: [Vec<f64>; 2],
    pong: bool,
    flt: f64, fbq: Biquad,
    cr: f64, cr_hold: usize, cr_q: f64, cr_mix: f64, cr_held: [f64; 2],
    ph: f64, ph_a: [f64; 2], ph_x: [[f64; PHASER_STAGES]; 2], ph_y: [[f64; PHASER_STAGES]; 2], ph_last: [f64; 2],
    fl: f64, fbuf: [Vec<f64>; 2], fl_last: [f64; 2],
    wb: f64, wbuf: [Vec<f64>; 2],
    tr: f64, tr_hz: f64, ap: f64,
    started: bool,
}
fn keep(old: &Biquad, mut new: Biquad) -> Biquad {
    new.z1 = old.z1;
    new.z2 = old.z2;
    new
}
impl StemProc {
    pub fn new(p: &FxParams) -> Self {
        let sr = SR as f64;
        let d_len = (sr as usize) + 2;
        let z = Biquad::default();
        let mut s = StemProc {
            neutral: true, w: 0.0, c: 0.0, k: 0.0, wd: 0.5,
            warm: z, pres: z, air: z, eql: 0.0, eqm: 0.0, eqh: 0.0, lo_sh: z, mid_pk: z, hi_sh: z, lowcut: 0.0, hp: z,
            gate_on: false, gate_thr: -90.0, g_env: 0.0, g_gain: 1.0,
            de: 0.0, ess: z, de_thr: 0.0, de_env: 0.0,
            thr: 0.0, ratio: 1.0, makeup: 1.0, env: 0.0,
            comp_on: false, c_thr: 0.0, c_ratio: 1.0, c_att: 0.0, c_rel: 0.0, c_makeup: 1.0, c_env: 0.0,
            drive: 0.0, pre: 1.0, dmix: 0.0, norm: 1.0,
            ch: 0.0, cbuf: [vec![0.0; CHORUS_LEN], vec![0.0; CHORUS_LEN]],
            d_on: false, d_len, d_n: 1, d_fb: 0.0, d_mix: 0.0, dbuf: [vec![0.0; d_len], vec![0.0; d_len]],
            pong: false,
            flt: 0.0, fbq: z,
            cr: 0.0, cr_hold: 1, cr_q: 32768.0, cr_mix: 0.0, cr_held: [0.0; 2],
            ph: 0.0, ph_a: [0.0; 2], ph_x: [[0.0; PHASER_STAGES]; 2], ph_y: [[0.0; PHASER_STAGES]; 2], ph_last: [0.0; 2],
            fl: 0.0, fbuf: [vec![0.0; FLANGE_LEN], vec![0.0; FLANGE_LEN]], fl_last: [0.0; 2],
            wb: 0.0, wbuf: [vec![0.0; WOBBLE_LEN], vec![0.0; WOBBLE_LEN]],
            tr: 0.0, tr_hz: 4.0, ap: 0.0,
            started: false,
        };
        s.set(p);
        s
    }
    /// New settings: coefficients change, every state carries on (no clicks).
    pub fn set(&mut self, p: &FxParams) {
        let sr = SR as f64;
        self.neutral = p.is_neutral();
        let (w, c, k, wd) = (p.warmth.clamp(0.0, 1.0) as f64, p.clarity.clamp(-1.0, 1.0) as f64, p.punch.clamp(0.0, 1.0) as f64, p.width.clamp(0.0, 1.0) as f64);
        self.w = w; self.c = c; self.k = k; self.wd = wd;
        self.warm = keep(&self.warm, Biquad::low_shelf(220.0, 6.0 * w));
        self.pres = keep(&self.pres, Biquad::peaking(3200.0, 0.9, if c > 0.0 { 4.0 * c } else { 1.5 * c }));
        self.air = keep(&self.air, Biquad::high_shelf(8000.0, if c > 0.0 { 4.0 * c } else { 9.0 * c }));
        self.eql = p.eq_low.clamp(-15.0, 15.0) as f64;
        self.eqm = p.eq_mid.clamp(-15.0, 15.0) as f64;
        self.eqh = p.eq_high.clamp(-15.0, 15.0) as f64;
        self.lo_sh = keep(&self.lo_sh, Biquad::low_shelf(120.0, self.eql));
        self.mid_pk = keep(&self.mid_pk, Biquad::peaking((p.eq_mid_f as f64).clamp(150.0, 8000.0), 1.0, self.eqm));
        self.hi_sh = keep(&self.hi_sh, Biquad::high_shelf(6000.0, self.eqh));
        self.lowcut = (p.lowcut as f64).clamp(0.0, 600.0);
        self.hp = keep(&self.hp, Biquad::high_pass(self.lowcut.max(10.0), std::f64::consts::FRAC_1_SQRT_2));
        let gate_on = p.gate > -89.0;
        // a fresh stream starts with the gate closed; switching it on later keeps it open (no cut-out)
        if !gate_on { self.g_gain = 1.0; } else if !self.started { self.g_gain = 0.0; }
        self.gate_on = gate_on;
        self.gate_thr = p.gate.clamp(-90.0, 0.0) as f64;
        self.de = p.deess.clamp(0.0, 1.0) as f64;
        self.ess = keep(&self.ess, Biquad::high_pass(5500.0, std::f64::consts::FRAC_1_SQRT_2));
        self.de_thr = -20.0 - 25.0 * self.de;
        self.thr = -8.0 - 22.0 * k;
        self.ratio = 1.0 + 3.0 * k;
        self.makeup = 10f64.powf(if k > 0.0 { (-self.thr * (1.0 - 1.0 / self.ratio) * 0.5).min(9.0) } else { 0.0 } / 20.0);
        self.comp_on = p.comp < -0.01;
        self.c_thr = (p.comp as f64).clamp(-60.0, 0.0);
        self.c_ratio = (p.comp_ratio as f64).clamp(1.0, 20.0);
        self.c_att = coef(p.comp_attack as f64 / 1000.0);
        self.c_rel = coef(p.comp_release as f64 / 1000.0);
        self.c_makeup = 10f64.powf((p.comp_makeup as f64).clamp(0.0, 24.0) / 20.0);
        self.drive = p.drive.clamp(0.0, 1.0) as f64;
        self.pre = 1.0 + 9.0 * self.drive;
        self.dmix = (self.drive * 1.5).min(1.0);
        self.norm = self.pre.tanh();
        self.ch = p.chorus.clamp(0.0, 1.0) as f64;
        let dms = (p.delay_ms as f64).clamp(0.0, 1000.0);
        self.d_on = dms >= 1.0;
        self.d_n = ((dms * sr / 1000.0).round() as usize).clamp(1, self.d_len - 1);
        self.d_fb = (p.delay_fb as f64).clamp(0.0, 0.9);
        self.d_mix = (p.delay_mix as f64).clamp(0.0, 1.0);
        self.pong = p.delay_pong > 0.5;
        // DJ filter: left of centre a low-pass closes from 20 kHz to 200 Hz, right a high-pass opens from 20 Hz to 4 kHz
        self.flt = (p.filter as f64).clamp(-1.0, 1.0);
        let fa = self.flt.abs();
        self.fbq = keep(&self.fbq, if self.flt < 0.0 { Biquad::low_pass(20000.0 * (0.01f64).powf(fa), 0.9 + 0.8 * fa) } else { Biquad::high_pass(20.0 * (200.0f64).powf(fa), 0.9 + 0.8 * fa) });
        // crush: hold each sample for longer and round it to fewer bits
        self.cr = p.crush.clamp(0.0, 1.0) as f64;
        self.cr_hold = 1 + (self.cr * 24.0).floor() as usize;
        self.cr_q = 2f64.powf(15.0 - 12.0 * self.cr);
        self.cr_mix = (self.cr * 2.0).min(1.0);
        self.ph = p.phaser.clamp(0.0, 1.0) as f64;
        self.fl = p.flanger.clamp(0.0, 1.0) as f64;
        self.wb = p.wobble.clamp(0.0, 1.0) as f64;
        self.tr = p.tremolo.clamp(0.0, 1.0) as f64;
        self.tr_hz = (p.trem_hz as f64).clamp(0.05, 20.0);
        self.ap = p.autopan.clamp(0.0, 1.0) as f64;
    }
    /// One stereo sample; `i` is the sample's index from the start of the stream.
    #[inline]
    pub fn tick(&mut self, mut x: [f64; 2], i: usize) -> [f64; 2] {
        self.started = true;
        if self.neutral { return x; }
        let sr = SR as f64;
        if self.gate_on {
            let lvl = x[0].abs().max(x[1].abs());
            self.g_env += (if lvl > self.g_env { coef(0.001) } else { coef(0.08) }) * (lvl - self.g_env);
            let target = if 20.0 * self.g_env.max(1e-9).log10() > self.gate_thr { 1.0 } else { 0.0 };
            self.g_gain += (if target > self.g_gain { coef(0.002) } else { coef(0.06) }) * (target - self.g_gain);
            x[0] *= self.g_gain;
            x[1] *= self.g_gain;
        }
        for c2 in 0..2 {
            let mut v = x[c2];
            if self.lowcut >= 1.0 { v = self.hp.run(c2, v); }
            v = self.air.run(c2, self.pres.run(c2, self.warm.run(c2, v)));
            if self.eql != 0.0 { v = self.lo_sh.run(c2, v); }
            if self.eqm != 0.0 { v = self.mid_pk.run(c2, v); }
            if self.eqh != 0.0 { v = self.hi_sh.run(c2, v); }
            x[c2] = v;
        }
        if self.de > 0.0 {
            let h = [self.ess.run(0, x[0]), self.ess.run(1, x[1])];
            let lvl = h[0].abs().max(h[1].abs());
            self.de_env += (if lvl > self.de_env { coef(0.001) } else { coef(0.06) }) * (lvl - self.de_env);
            let db = 20.0 * self.de_env.max(1e-9).log10();
            let g = 10f64.powf((if db > self.de_thr { (self.de_thr - db) * 0.75 } else { 0.0 }) / 20.0);
            x[0] = x[0] - h[0] + h[0] * g;
            x[1] = x[1] - h[1] + h[1] * g;
        }
        if self.k > 0.0 {
            let lvl = x[0].abs().max(x[1].abs());
            self.env += (if lvl > self.env { coef(0.008) } else { coef(0.120) }) * (lvl - self.env);
            let db = 20.0 * self.env.max(1e-9).log10();
            let gr = if db > self.thr { (self.thr - db) * (1.0 - 1.0 / self.ratio) } else { 0.0 };
            let g = 10f64.powf(gr / 20.0) * self.makeup;
            x[0] *= g;
            x[1] *= g;
        }
        if self.comp_on {
            let lvl = x[0].abs().max(x[1].abs());
            self.c_env += (if lvl > self.c_env { self.c_att } else { self.c_rel }) * (lvl - self.c_env);
            let db = 20.0 * self.c_env.max(1e-9).log10();
            let gr = if db > self.c_thr { (self.c_thr - db) * (1.0 - 1.0 / self.c_ratio) } else { 0.0 };
            let g = 10f64.powf(gr / 20.0) * self.c_makeup;
            x[0] *= g;
            x[1] *= g;
        }
        if self.drive > 0.0 {
            for c2 in 0..2 { x[c2] = x[c2] * (1.0 - self.dmix) + ((self.pre * x[c2]).tanh() / self.norm) * self.dmix; }
        }
        let tau = 2.0 * std::f64::consts::PI;
        if self.cr > 0.0 {
            if i % self.cr_hold == 0 {
                for c2 in 0..2 { self.cr_held[c2] = (x[c2] * self.cr_q + 0.5).floor() / self.cr_q; }
            }
            for c2 in 0..2 { x[c2] = x[c2] * (1.0 - self.cr_mix) + self.cr_held[c2] * self.cr_mix; }
        }
        if self.flt.abs() >= 0.01 {
            for c2 in 0..2 { x[c2] = self.fbq.run(c2, x[c2]); }
        }
        if self.ph > 0.0 {
            // four all-pass stages swept between 300 Hz and 3 kHz, with a little feedback
            if i % 16 == 0 {
                for c2 in 0..2 {
                    let sweep = 0.5 + 0.5 * (tau * 0.35 * i as f64 / sr + c2 as f64 * 0.6).sin();
                    let t = (std::f64::consts::PI * 300.0 * (10.0f64).powf(sweep) / sr).tan();
                    self.ph_a[c2] = (t - 1.0) / (t + 1.0);
                }
            }
            for c2 in 0..2 {
                let a = self.ph_a[c2];
                let mut v = x[c2] + 0.5 * self.ph * self.ph_last[c2];
                for st in 0..PHASER_STAGES {
                    let y = a * v + self.ph_x[c2][st] - a * self.ph_y[c2][st];
                    self.ph_x[c2][st] = v;
                    self.ph_y[c2][st] = y;
                    v = y;
                }
                self.ph_last[c2] = v;
                x[c2] = (x[c2] + self.ph * v) / (1.0 + 0.3 * self.ph);
            }
        }
        if self.fl > 0.0 {
            let wpos = i % FLANGE_LEN;
            for c2 in 0..2 {
                self.fbuf[c2][wpos] = x[c2] + 0.6 * self.fl * self.fl_last[c2];
                let d = (0.0015 + 0.0012 * (tau * 0.22 * i as f64 / sr + c2 as f64 * std::f64::consts::FRAC_PI_2).sin()) * sr;
                let rp = i as f64 - d;
                if rp >= 0.0 {
                    let i0 = rp.floor();
                    let fr = rp - i0;
                    let a = self.fbuf[c2][(i0 as usize) % FLANGE_LEN];
                    let b = self.fbuf[c2][(i0 as usize + 1) % FLANGE_LEN];
                    let y = a + (b - a) * fr;
                    self.fl_last[c2] = y;
                    x[c2] = (x[c2] + self.fl * y) / (1.0 + 0.4 * self.fl);
                }
            }
        }
        if self.ch > 0.0 {
            let (c_base, c_depth, c_rate) = (0.015 * sr, 0.004 * sr, 0.9);
            let ph = 2.0 * std::f64::consts::PI * c_rate * i as f64 / sr;
            for c2 in 0..2 {
                let wpos = i % CHORUS_LEN;
                self.cbuf[c2][wpos] = x[c2];
                let d = c_base + c_depth * (ph + c2 as f64 * std::f64::consts::FRAC_PI_2).sin();
                let rp = i as f64 - d;
                if rp >= 0.0 {
                    let i0 = rp.floor();
                    let fr = rp - i0;
                    let a = self.cbuf[c2][(i0 as usize) % CHORUS_LEN];
                    let b = self.cbuf[c2][(i0 as usize + 1) % CHORUS_LEN];
                    let y = a + (b - a) * fr;
                    x[c2] = (x[c2] + self.ch * 0.7 * y) / (1.0 + 0.35 * self.ch);
                }
            }
        }
        if self.wb > 0.0 {
            // the whole signal through a slowly drifting delay: pitch wow, plus a faster flutter
            let wpos = i % WOBBLE_LEN;
            let t = i as f64 / sr;
            let d = (0.006 + self.wb * (0.0018 * (tau * 0.7 * t).sin() + 0.0002 * (tau * 6.3 * t).sin())) * sr;
            for c2 in 0..2 {
                self.wbuf[c2][wpos] = x[c2];
                let rp = i as f64 - d;
                if rp >= 0.0 {
                    let i0 = rp.floor();
                    let fr = rp - i0;
                    let a = self.wbuf[c2][(i0 as usize) % WOBBLE_LEN];
                    let b = self.wbuf[c2][(i0 as usize + 1) % WOBBLE_LEN];
                    x[c2] = a + (b - a) * fr;
                } else {
                    x[c2] = 0.0;
                }
            }
        }
        if self.d_on {
            let wpos = i % self.d_len;
            let rpos = (wpos + self.d_len - self.d_n) % self.d_len;
            if self.pong {
                // the echo is fed in mono on the left and crosses sides on every repeat
                let (yl, yr) = (self.dbuf[0][rpos], self.dbuf[1][rpos]);
                self.dbuf[0][wpos] = (x[0] + x[1]) * 0.5 + yr * self.d_fb;
                self.dbuf[1][wpos] = yl * self.d_fb;
                x[0] += self.d_mix * yl;
                x[1] += self.d_mix * yr;
            } else {
                for c2 in 0..2 {
                    let y = self.dbuf[c2][rpos];
                    self.dbuf[c2][wpos] = x[c2] + y * self.d_fb;
                    x[c2] += self.d_mix * y;
                }
            }
        }
        if self.tr > 0.0 || self.ap > 0.0 {
            let lfo = tau * self.tr_hz * i as f64 / sr;
            if self.tr > 0.0 {
                let g = 1.0 - self.tr * (0.5 - 0.5 * lfo.cos());
                x[0] *= g;
                x[1] *= g;
            }
            if self.ap > 0.0 {
                let a = (self.ap * lfo.sin() + 1.0) * std::f64::consts::FRAC_PI_4;
                x[0] *= a.cos() * std::f64::consts::SQRT_2;
                x[1] *= a.sin() * std::f64::consts::SQRT_2;
            }
        }
        let (m, s) = ((x[0] + x[1]) * 0.5, (x[0] - x[1]) * 0.5 * 2.0 * self.wd);
        [m + s, m - s]
    }
}

pub fn process_stem(audio: &Stereo, p: &FxParams) -> Stereo {
    if p.is_neutral() {
        return audio.clone();
    }
    let mut proc = StemProc::new(p);
    let n = audio[0].len();
    let mut out: Stereo = [vec![0.0; n], vec![0.0; n]];
    for i in 0..n {
        let y = proc.tick([audio[0][i] as f64, audio[1][i] as f64], i);
        out[0][i] = y[0] as f32;
        out[1][i] = y[1] as f32;
    }
    out
}

/// Automation: for each control, a curve of (seconds, value in the control's own units).
pub type FxAuto = Vec<(String, Vec<[f64; 2]>)>;

/// A curve's value at `t` (straight lines between points, flat beyond the ends).
pub fn curve_at(pts: &[[f64; 2]], t: f64) -> f64 {
    match pts.len() {
        0 => 0.0,
        _ if t <= pts[0][0] => pts[0][1],
        _ => {
            for w in pts.windows(2) {
                if t <= w[1][0] { return w[0][1] + (w[1][1] - w[0][1]) * ((t - w[0][0]) / (w[1][0] - w[0][0]).max(1e-9)); }
            }
            pts[pts.len() - 1][1]
        }
    }
}
/// Set one control by name (the names used in projects and the interface).
pub fn set_control(p: &mut FxParams, key: &str, v: f64) {
    let v = v as f32;
    match key {
        "warmth" => p.warmth = v, "clarity" => p.clarity = v, "punch" => p.punch = v, "width" => p.width = v, "space" => p.space = v,
        "gate" => p.gate = v, "lowcut" => p.lowcut = v, "eq_low" => p.eq_low = v, "eq_mid" => p.eq_mid = v, "eq_mid_f" => p.eq_mid_f = v,
        "eq_high" => p.eq_high = v, "deess" => p.deess = v, "comp" => p.comp = v, "comp_ratio" => p.comp_ratio = v,
        "comp_attack" => p.comp_attack = v, "comp_release" => p.comp_release = v, "comp_makeup" => p.comp_makeup = v,
        "drive" => p.drive = v, "chorus" => p.chorus = v, "delay_ms" => p.delay_ms = v, "delay_fb" => p.delay_fb = v, "delay_mix" => p.delay_mix = v,
        "delay_pong" => p.delay_pong = v, "filter" => p.filter = v, "phaser" => p.phaser = v, "flanger" => p.flanger = v,
        "tremolo" => p.tremolo = v, "trem_hz" => p.trem_hz = v, "autopan" => p.autopan = v, "crush" => p.crush = v, "wobble" => p.wobble = v,
        _ => {} // volume and pan are applied by the mixer, not here
    }
}
/// The settings at time `t`: the base settings with every automated control at its curve's value.
pub fn params_at(base: &FxParams, auto: &FxAuto, t: f64) -> FxParams {
    let mut p = *base;
    for (k, pts) in auto { if !pts.is_empty() { set_control(&mut p, k, curve_at(pts, t)); } }
    p
}
/// The effects with automation: settings follow their curves, updated every 256 samples (~6 ms).
pub fn process_stem_auto(audio: &Stereo, base: &FxParams, auto: &FxAuto) -> Stereo {
    let auto: FxAuto = auto.iter().filter(|(k, pts)| !pts.is_empty() && !matches!(k.as_str(), "volume" | "pan" | "space")).cloned().collect();
    if auto.is_empty() {
        return process_stem(audio, base);
    }
    let n = audio[0].len();
    let mut proc = StemProc::new(&params_at(base, &auto, 0.0));
    let mut out: Stereo = [vec![0.0; n], vec![0.0; n]];
    let mut i = 0;
    while i < n {
        proc.set(&params_at(base, &auto, i as f64 / SR as f64));
        for j in i..(i + 256).min(n) {
            let y = proc.tick([audio[0][j] as f64, audio[1][j] as f64], j);
            out[0][j] = y[0] as f32;
            out[1][j] = y[1] as f32;
        }
        i += 256;
    }
    out
}
/// The reverb send level at time `t` (Space can be automated).
pub fn send_at(base: &FxParams, auto: &FxAuto, t: f64) -> f32 {
    match auto.iter().find(|(k, pts)| k == "space" && !pts.is_empty()) {
        Some((_, pts)) => (curve_at(pts, t) as f32).clamp(0.0, 1.0).powf(1.5),
        None => base.send(),
    }
}

// ───────────────────────── reverb (Freeverb) ─────────────────────────

const COMBS: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES: [usize; 4] = [556, 441, 341, 225];
const SPREAD: usize = 23;
const ROOM: f64 = 0.84; // feedback
const DAMP: f64 = 0.3;
const IN_GAIN: f64 = 0.015;
const WET: f64 = 3.0;

/// The shared reverb: input is the sum of every stem's send; output is the wet signal only.
pub fn reverb(input: &Stereo) -> Stereo {
    let n = input[0].len();
    let mut out: Stereo = [vec![0.0; n], vec![0.0; n]];
    for ch in 0..2 {
        let off = if ch == 1 { SPREAD } else { 0 };
        let mut combs: Vec<(Vec<f64>, usize, f64)> = COMBS.iter().map(|&d| (vec![0.0; d + off], 0usize, 0.0f64)).collect();
        let mut aps: Vec<(Vec<f64>, usize)> = ALLPASSES.iter().map(|&d| (vec![0.0; d + off], 0usize)).collect();
        for i in 0..n {
            let x = (input[0][i] as f64 + input[1][i] as f64) * IN_GAIN;
            let mut acc = 0.0;
            for (buf, idx, store) in combs.iter_mut() {
                let y = buf[*idx];
                *store = y * (1.0 - DAMP) + *store * DAMP;
                buf[*idx] = x + *store * ROOM;
                *idx = (*idx + 1) % buf.len();
                acc += y;
            }
            for (buf, idx) in aps.iter_mut() {
                let b = buf[*idx];
                buf[*idx] = acc + b * 0.5;
                acc = b - acc;
                *idx = (*idx + 1) % buf.len();
            }
            out[ch][i] = (acc * WET) as f32;
        }
    }
    out
}

// ───────────────────────── safety limiter ─────────────────────────

pub const CEILING: f32 = 0.891_250_9; // −1 dBFS
pub const LOOKAHEAD: usize = 220; // 5 ms at 44.1 kHz

/// Limit to −1 dBFS with a 5 ms look-ahead. Exports pass `compensate = true` to remove the look-ahead
/// delay; the live preview runs the same thing in real time (and so plays 5 ms late, everywhere alike).
pub fn limit(input: &Stereo, compensate: bool) -> Stereo {
    let n = input[0].len();
    let rel = 1.0 - (-1.0 / (0.080 * SR as f64)).exp();
    let peak: Vec<f64> = (0..n).map(|i| (input[0][i].abs().max(input[1][i].abs())) as f64).collect();
    let mut out: Stereo = [vec![0.0; n], vec![0.0; n]];
    let mut g = 1.0f64;
    let at = |i: usize| -> f64 { if i < n { peak[i] } else { 0.0 } };
    // sliding maximum over the look-ahead window (monotonic queue: O(1) per sample)
    let mut q: std::collections::VecDeque<usize> = std::collections::VecDeque::new();
    for t in 0..n + if compensate { LOOKAHEAD } else { 0 } {
        // sample t enters the look-ahead window; sample t − LOOKAHEAD leaves it and is output
        while q.back().map(|&j| at(j) <= at(t)).unwrap_or(false) { q.pop_back(); }
        q.push_back(t);
        while q.front().map(|&j| j + LOOKAHEAD < t).unwrap_or(false) { q.pop_front(); }
        let m = at(*q.front().unwrap());
        let need = if m > CEILING as f64 { CEILING as f64 / m } else { 1.0 };
        g = if need < g { need } else { g + (need - g) * rel };
        let src = t as isize - LOOKAHEAD as isize;
        let dst = if compensate { src } else { t as isize };
        if src >= 0 && (dst as usize) < n && dst >= 0 {
            out[0][dst as usize] = (input[0][src as usize] as f64 * g) as f32;
            out[1][dst as usize] = (input[1][src as usize] as f64 * g) as f32;
        }
    }
    out
}

// ───────────────────────── level out (automatic rider) ─────────────────────────

/// Even out loud and quiet passages, like a vocal rider: the 50 ms loudness, smoothed over ~0.4 s, is
/// brought toward the stem's typical (median) singing level, within −9 … +9 dB. Silence is left alone.
pub fn level(audio: &Stereo) -> Stereo {
    let hop = SR as usize / 20;
    let n = audio[0].len();
    let rms: Vec<f64> = (0..n.div_ceil(hop))
        .map(|k| {
            let (a, b) = (k * hop, ((k + 1) * hop).min(n));
            let s: f64 = (a..b).map(|i| { let m = 0.5 * (audio[0][i] + audio[1][i]) as f64; m * m }).sum();
            (s / (b - a).max(1) as f64).sqrt()
        })
        .collect();
    // smooth over 8 frames (≈ 0.4 s) so syllables aren't pumped
    let sm: Vec<f64> = (0..rms.len()).map(|k| { let (a, b) = (k.saturating_sub(4), (k + 5).min(rms.len())); rms[a..b].iter().sum::<f64>() / (b - a) as f64 }).collect();
    let top = sm.iter().cloned().fold(0.0, f64::max);
    if top <= 1e-6 { return audio.clone(); }
    let gate = top * 0.03; // −30 dB below the loudest part
    let mut voiced: Vec<f64> = sm.iter().cloned().filter(|v| *v > gate).collect();
    if voiced.is_empty() { return audio.clone(); }
    voiced.sort_by(|a, b| a.total_cmp(b));
    let target = voiced[voiced.len() / 2];
    let want: Vec<f64> = sm.iter().map(|v| if *v > gate { (20.0 * (target / v).log10()).clamp(-9.0, 9.0) } else { 0.0 }).collect();
    // glide between frames (attack 150 ms, release 400 ms in dB) and interpolate per sample
    let (att, rel) = (1.0 - (-1.0f64 / 3.0).exp(), 1.0 - (-1.0f64 / 8.0).exp());
    let mut cur = 0.0f64;
    let gdb: Vec<f64> = want.iter().map(|w| { cur += (if *w < cur { att } else { rel }) * (w - cur); cur }).collect();
    let mut out: Stereo = [vec![0.0; n], vec![0.0; n]];
    for i in 0..n {
        let f = i as f64 / hop as f64 - 0.5;
        let k = f.floor().max(0.0) as usize;
        let t = (f - k as f64).clamp(0.0, 1.0);
        let db = gdb[k.min(gdb.len() - 1)] * (1.0 - t) + gdb[(k + 1).min(gdb.len() - 1)] * t;
        let g = 10f64.powf(db / 20.0) as f32;
        out[0][i] = audio[0][i] * g;
        out[1][i] = audio[1][i] * g;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(hz: f32, secs: f32, amp: f32) -> Vec<f32> {
        (0..(secs * SR as f32) as usize).map(|i| amp * (2.0 * std::f32::consts::PI * hz * i as f32 / SR as f32).sin()).collect()
    }
    fn rms(x: &[f32]) -> f32 { (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt() }
    fn db(a: f32, b: f32) -> f32 { 20.0 * (a / b).log10() }

    #[test]
    fn neutral_settings_change_nothing() {
        let x = tone(440.0, 0.5, 0.3);
        let a: Stereo = [x.clone(), x];
        assert_eq!(process_stem(&a, &FxParams::default()), a);
    }
    #[test]
    fn warmth_lifts_lows_and_clarity_lifts_highs() {
        let lo = tone(80.0, 1.0, 0.1);
        let hi = tone(10000.0, 1.0, 0.1);
        let w = process_stem(&[lo.clone(), lo.clone()], &FxParams { warmth: 1.0, ..Default::default() });
        let c = process_stem(&[hi.clone(), hi.clone()], &FxParams { clarity: 1.0, ..Default::default() });
        let d = process_stem(&[hi.clone(), hi.clone()], &FxParams { clarity: -1.0, ..Default::default() });
        let tail = |v: &[f32]| rms(&v[v.len() / 2..]);
        let (gw, gc, gd) = (db(tail(&w[0]), tail(&lo)), db(tail(&c[0]), tail(&hi)), db(tail(&d[0]), tail(&hi)));
        assert!((gw - 6.0).abs() < 0.7, "warmth at 80 Hz: {gw:.2} dB");
        assert!(gc > 3.0 && gc < 6.5, "clarity at 10 kHz: {gc:.2} dB");
        assert!(gd < -6.0, "negative clarity darkens 10 kHz: {gd:.2} dB");
        let mid = tone(1000.0, 1.0, 0.1);
        let m = process_stem(&[mid.clone(), mid.clone()], &FxParams { warmth: 1.0, ..Default::default() });
        assert!(db(tail(&m[0]), tail(&mid)).abs() < 0.8, "1 kHz stays about the same with warmth");
    }
    #[test]
    fn punch_evens_out_loud_and_quiet() {
        let mut x = tone(200.0, 1.0, 0.05);
        x.extend(tone(200.0, 1.0, 0.8));
        let p = process_stem(&[x.clone(), x.clone()], &FxParams { punch: 1.0, ..Default::default() });
        let n = SR as usize;
        let before = db(rms(&x[n + n / 2..]), rms(&x[n / 2..n]));
        let after = db(rms(&p[0][n + n / 2..]), rms(&p[0][n / 2..n]));
        assert!(after < before - 8.0, "loud/quiet gap {before:.1} dB → {after:.1} dB");
    }
    #[test]
    fn width_narrows_and_widens() {
        let l = tone(300.0, 0.3, 0.3);
        let r = tone(300.0, 0.3, 0.1);
        let side = |a: &Stereo| rms(&a[0].iter().zip(&a[1]).map(|(x, y)| x - y).collect::<Vec<_>>());
        let a: Stereo = [l, r];
        let mono = process_stem(&a, &FxParams { width: 0.0, ..Default::default() });
        let wide = process_stem(&a, &FxParams { width: 1.0, ..Default::default() });
        assert!(side(&mono) < 1e-6, "width 0 is mono");
        assert!((side(&wide) / side(&a) - 2.0).abs() < 0.01, "width 1 doubles the stereo difference");
    }
    #[test]
    fn the_limiter_never_lets_a_sample_past_the_ceiling() {
        let mut x = tone(150.0, 1.0, 0.5);
        x.extend(tone(150.0, 0.2, 2.5)); // 8 dB over
        x.extend(tone(150.0, 1.0, 0.5));
        let y = limit(&[x.clone(), x.clone()], true);
        let peak = y[0].iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= CEILING + 1e-4, "peak {peak}");
        let quiet = rms(&y[0][(0.2 * SR as f32) as usize..(0.8 * SR as f32) as usize]);
        assert!((quiet / rms(&x[(0.2 * SR as f32) as usize..(0.8 * SR as f32) as usize]) - 1.0).abs() < 1e-3, "quiet parts untouched");
        // compensated: no delay
        let first = y[0].iter().position(|v| v.abs() > 0.1).unwrap();
        let first_in = x.iter().position(|v| v.abs() > 0.1).unwrap();
        assert_eq!(first, first_in);
    }
    #[test]
    fn reverb_is_a_decaying_tail() {
        let mut x = vec![0f32; SR as usize * 3];
        x[100] = 1.0;
        let y = reverb(&[x.clone(), x]);
        let e = |a: f32, b: f32| rms(&y[0][(a * SR as f32) as usize..(b * SR as f32) as usize]);
        assert!(e(0.05, 0.3) > 1e-3, "there is a tail");
        assert!(e(0.05, 0.3) > e(1.0, 1.25) * 3.0, "and it decays");
        assert!(y[0] != y[1], "and it is stereo");
    }
    #[test]
    fn level_out_evens_a_quiet_and_a_loud_phrase() {
        let mut x = tone(220.0, 2.0, 0.05); // quiet phrase (−20 dB)
        x.extend(vec![0.0; SR as usize / 2]);
        x.extend(tone(220.0, 2.0, 0.5)); // loud phrase
        let y = level(&[x.clone(), x.clone()]);
        let n = SR as usize;
        let (q, l) = (rms(&y[0][n / 2..3 * n / 2]), rms(&y[0][3 * n..4 * n]));
        let gap_before = db(rms(&x[3 * n..4 * n]), rms(&x[n / 2..3 * n / 2]));
        let gap_after = db(l, q);
        assert!(gap_after.abs() < gap_before.abs() - 8.0, "phrase gap {gap_before:.1} dB → {gap_after:.1} dB");
        assert!(y[0][2 * n + n / 4].abs() < 1e-6, "silence stays silent");
    }
}

#[cfg(test)]
mod automation_tests {
    use super::*;
    fn tone(n: usize) -> Stereo {
        let x: Vec<f32> = (0..n).map(|i| 0.3 * (i as f32 * 0.05).sin() + 0.2 * (i as f32 * 0.31).sin()).collect();
        [x.clone(), x]
    }
    #[test]
    fn a_flat_curve_is_the_same_as_the_setting() {
        let a = tone(20000);
        let base = FxParams { warmth: 0.2, ..Default::default() };
        let direct = process_stem(&a, &FxParams { drive: 0.5, eq_high: 4.0, ..base });
        let auto: FxAuto = vec![("drive".into(), vec![[0.0, 0.5], [1.0, 0.5]]), ("eq_high".into(), vec![[0.0, 4.0]])];
        let curved = process_stem_auto(&a, &base, &auto);
        let max = (0..2).flat_map(|c| direct[c].iter().zip(&curved[c]).map(|(x, y)| (x - y).abs())).fold(0f32, f32::max);
        assert!(max < 1e-6, "a flat curve differs from the setting by {max}");
    }
    #[test]
    fn a_curve_changes_the_sound_over_time() {
        let n = SR as usize * 2;
        let a = tone(n);
        // drive ramps from nothing to full over two seconds
        let auto: FxAuto = vec![("drive".into(), vec![[0.0, 0.0], [2.0, 1.0]])];
        let out = process_stem_auto(&a, &FxParams::default(), &auto);
        let diff = |from: usize| (from..from + 2000).map(|i| (out[0][i] - a[0][i]).abs()).sum::<f32>();
        assert!(diff(1000) < diff(n - 3000) * 0.1, "the end should be far more driven than the start");
    }
    #[test]
    fn the_reverb_send_follows_its_curve() {
        let base = FxParams { space: 0.2, ..Default::default() };
        let auto: FxAuto = vec![("space".into(), vec![[0.0, 0.0], [10.0, 1.0]])];
        assert!(send_at(&base, &auto, 0.0) < 1e-6);
        assert!((send_at(&base, &auto, 10.0) - 1.0).abs() < 1e-6);
        assert!((send_at(&base, &vec![], 3.0) - base.send()).abs() < 1e-6, "no curve: the drawer's setting");
    }
}
