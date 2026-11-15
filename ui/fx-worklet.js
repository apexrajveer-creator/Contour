// Contour · mixing effects for the live preview. A line-for-line twin of engine/src/fx.rs, so what you
// hear while dragging is what an export renders (checked against the engine on the same test signal).
'use strict';
const FX_SR = typeof sampleRate === 'number' ? sampleRate : 44100;

class Biquad {
  constructor(b, a) { this.b0 = b[0] / a[0]; this.b1 = b[1] / a[0]; this.b2 = b[2] / a[0]; this.a1 = a[1] / a[0]; this.a2 = a[2] / a[0]; this.z1 = [0, 0]; this.z2 = [0, 0]; }
  static lowShelf(f, db) {
    const a = Math.pow(10, db / 40), w = (2 * Math.PI * f) / FX_SR, c = Math.cos(w), alpha = (Math.sin(w) / 2) * Math.SQRT2, s = 2 * Math.sqrt(a) * alpha;
    return new Biquad([a * (a + 1 - (a - 1) * c + s), 2 * a * (a - 1 - (a + 1) * c), a * (a + 1 - (a - 1) * c - s)], [a + 1 + (a - 1) * c + s, -2 * (a - 1 + (a + 1) * c), a + 1 + (a - 1) * c - s]);
  }
  static highShelf(f, db) {
    const a = Math.pow(10, db / 40), w = (2 * Math.PI * f) / FX_SR, c = Math.cos(w), alpha = (Math.sin(w) / 2) * Math.SQRT2, s = 2 * Math.sqrt(a) * alpha;
    return new Biquad([a * (a + 1 + (a - 1) * c + s), -2 * a * (a - 1 + (a + 1) * c), a * (a + 1 + (a - 1) * c - s)], [a + 1 - (a - 1) * c + s, 2 * (a - 1 - (a + 1) * c), a + 1 - (a - 1) * c - s]);
  }
  static highPass(f, q) {
    const w = (2 * Math.PI * f) / FX_SR, c = Math.cos(w), alpha = Math.sin(w) / (2 * q);
    return new Biquad([(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + alpha, -2 * c, 1 - alpha]);
  }
  static lowPass(f, q) {
    const w = (2 * Math.PI * f) / FX_SR, c = Math.cos(w), alpha = Math.sin(w) / (2 * q);
    return new Biquad([(1 - c) / 2, 1 - c, (1 - c) / 2], [1 + alpha, -2 * c, 1 - alpha]);
  }
  static peaking(f, q, db) {
    const a = Math.pow(10, db / 40), w = (2 * Math.PI * f) / FX_SR, c = Math.cos(w), alpha = Math.sin(w) / (2 * q);
    return new Biquad([1 + alpha * a, -2 * c, 1 - alpha * a], [1 + alpha / a, -2 * c, 1 - alpha / a]);
  }
  run(ch, x) { const y = this.b0 * x + this.z1[ch]; this.z1[ch] = this.b1 * x - this.a1 * y + this.z2[ch]; this.z2[ch] = this.b2 * x - this.a2 * y; return y; }
}

const coef = seconds => 1 - Math.exp(-1 / (Math.max(1e-5, seconds) * FX_SR));
const CHORUS_LEN = 4096, FLANGE_LEN = 1024, WOBBLE_LEN = 2048, PHASER_STAGES = 4;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const NEUTRAL_FX = { warmth: 0, clarity: 0, punch: 0, width: 0.5, space: 0, gate: -90, lowcut: 0, eq_low: 0, eq_mid: 0, eq_mid_f: 1000, eq_high: 0, deess: 0,
  comp: 0, comp_ratio: 4, comp_attack: 10, comp_release: 120, comp_makeup: 0, drive: 0, chorus: 0, delay_ms: 0, delay_fb: 0.35, delay_mix: 0.25, delay_pong: 0, filter: 0, phaser: 0, flanger: 0, tremolo: 0, trem_hz: 4, autopan: 0, crush: 0, wobble: 0 };

/** Every per-stem effect in signal order: mirrors `process_stem` line for line. Filter states,
 *  envelopes and delay lines survive setting changes, so moving a slider never clicks. */
class StemDsp {
  constructor() {
    this.cbuf = [new Float64Array(CHORUS_LEN), new Float64Array(CHORUS_LEN)];
    this.dLen = Math.floor(FX_SR) + 2;
    this.dbuf = null; // the one-second echo line is allocated only once echo is switched on
    this.n = 0; this.env = 0; this.gEnv = 0; this.deEnv = 0; this.cEnv = 0; this.gGain = null;
    // creative effects: buffers are allocated the first time each effect is switched on
    this.crHeld = [0, 0]; this.phA = [0, 0]; this.phLast = [0, 0]; this.flLast = [0, 0];
    this.phX = [new Float64Array(PHASER_STAGES), new Float64Array(PHASER_STAGES)]; this.phY = [new Float64Array(PHASER_STAGES), new Float64Array(PHASER_STAGES)];
    this.fbuf = null; this.wbuf = null;
    this.set({});
  }
  set(raw) {
    const p = { ...NEUTRAL_FX, ...raw };
    const keep = (a, b) => { if (a) { b.z1 = a.z1; b.z2 = a.z2; } return b; };
    const w = clamp(+p.warmth || 0, 0, 1), c = clamp(+p.clarity || 0, -1, 1), k = clamp(+p.punch || 0, 0, 1);
    this.wd = clamp(p.width ?? 0.5, 0, 1);
    this.neutral = Math.abs(w) < 1e-4 && Math.abs(c) < 1e-4 && Math.abs(k) < 1e-4 && Math.abs(this.wd - 0.5) < 1e-4
      && p.gate <= -89 && p.lowcut < 1 && Math.abs(p.eq_low) < 1e-3 && Math.abs(p.eq_mid) < 1e-3 && Math.abs(p.eq_high) < 1e-3
      && p.deess < 1e-4 && p.comp > -0.01 && p.drive < 1e-4 && p.chorus < 1e-4 && p.delay_ms < 1
      && Math.abs(p.filter) < 0.01 && p.phaser < 1e-4 && p.flanger < 1e-4 && p.tremolo < 1e-4 && p.autopan < 1e-4 && p.crush < 1e-4 && p.wobble < 1e-4;
    // tone
    this.warm = keep(this.warm, Biquad.lowShelf(220, 6 * w));
    this.pres = keep(this.pres, Biquad.peaking(3200, 0.9, c > 0 ? 4 * c : 1.5 * c));
    this.air = keep(this.air, Biquad.highShelf(8000, c > 0 ? 4 * c : 9 * c));
    this.eql = clamp(+p.eq_low, -15, 15); this.eqm = clamp(+p.eq_mid, -15, 15); this.eqh = clamp(+p.eq_high, -15, 15);
    this.loSh = keep(this.loSh, Biquad.lowShelf(120, this.eql));
    this.midPk = keep(this.midPk, Biquad.peaking(clamp(+p.eq_mid_f, 150, 8000), 1, this.eqm));
    this.hiSh = keep(this.hiSh, Biquad.highShelf(6000, this.eqh));
    this.lowcut = clamp(+p.lowcut, 0, 600);
    this.hp = keep(this.hp, Biquad.highPass(Math.max(10, this.lowcut), Math.SQRT1_2));
    // gate
    this.gateOn = p.gate > -89; this.gateThr = clamp(+p.gate, -90, 0);
    this.gAtt = coef(0.001); this.gRel = coef(0.08); this.gOpen = coef(0.002); this.gClose = coef(0.06);
    // a fresh stream starts with the gate closed, like the engine; switching it on mid-play keeps it open (no cut-out)
    if (this.gGain === null) this.gGain = 1;
    if (!this.gateOn) this.gGain = 1; else if (this.n === 0) this.gGain = 0;
    // de-esser
    this.de = clamp(+p.deess, 0, 1);
    this.ess = keep(this.ess, Biquad.highPass(5500, Math.SQRT1_2));
    this.deThr = -20 - 25 * this.de; this.deAtt = coef(0.001); this.deRel = coef(0.06);
    // Punch
    this.k = k; this.thr = -8 - 22 * k; this.ratio = 1 + 3 * k;
    this.makeup = Math.pow(10, (k > 0 ? Math.min(9, -this.thr * (1 - 1 / this.ratio) * 0.5) : 0) / 20);
    this.att = coef(0.008); this.rel = coef(0.12);
    // compressor
    this.compOn = p.comp < -0.01; this.cThr = clamp(+p.comp, -60, 0); this.cRatio = clamp(+p.comp_ratio, 1, 20);
    this.cAtt = coef(+p.comp_attack / 1000); this.cRel = coef(+p.comp_release / 1000); this.cMakeup = Math.pow(10, clamp(+p.comp_makeup, 0, 24) / 20);
    // saturation
    this.drive = clamp(+p.drive, 0, 1); this.pre = 1 + 9 * this.drive; this.dmix = Math.min(1, this.drive * 1.5); this.norm = Math.tanh(this.pre);
    // chorus
    this.ch = clamp(+p.chorus, 0, 1); this.cBase = 0.015 * FX_SR; this.cDepth = 0.004 * FX_SR; this.cRate = 0.9;
    // echo
    const dms = clamp(+p.delay_ms, 0, 1000);
    this.dOn = dms >= 1; this.dN = clamp(Math.round((dms * FX_SR) / 1000), 1, this.dLen - 1);
    this.dFb = clamp(+p.delay_fb, 0, 0.9); this.dMix = clamp(+p.delay_mix, 0, 1);
    if (this.dOn && !this.dbuf) this.dbuf = [new Float64Array(this.dLen), new Float64Array(this.dLen)];
    this.pong = p.delay_pong > 0.5;
    // DJ filter: left of centre a low-pass closes from 20 kHz to 200 Hz, right a high-pass opens from 20 Hz to 4 kHz
    this.flt = clamp(+p.filter, -1, 1);
    const fa = Math.abs(this.flt);
    this.fbq = keep(this.fbq, this.flt < 0 ? Biquad.lowPass(20000 * Math.pow(0.01, fa), 0.9 + 0.8 * fa) : Biquad.highPass(20 * Math.pow(200, fa), 0.9 + 0.8 * fa));
    // crush: hold each sample for longer and round it to fewer bits
    this.cr = clamp(+p.crush, 0, 1); this.crHold = 1 + Math.floor(this.cr * 24); this.crQ = Math.pow(2, 15 - 12 * this.cr); this.crMix = Math.min(1, this.cr * 2);
    this.ph = clamp(+p.phaser, 0, 1);
    this.fl = clamp(+p.flanger, 0, 1);
    if (this.fl > 0 && !this.fbuf) this.fbuf = [new Float64Array(FLANGE_LEN), new Float64Array(FLANGE_LEN)];
    this.wb = clamp(+p.wobble, 0, 1);
    if (this.wb > 0 && !this.wbuf) this.wbuf = [new Float64Array(WOBBLE_LEN), new Float64Array(WOBBLE_LEN)];
    this.tr = clamp(+p.tremolo, 0, 1); this.trHz = clamp(+p.trem_hz, 0.05, 20); this.ap = clamp(+p.autopan, 0, 1);
  }
  process(inL, inR, outL, outR) {
    if (this.neutral) { outL.set(inL); outR.set(inR); this.n += inL.length; return; }
    const x = [0, 0];
    for (let j = 0; j < inL.length; j++) {
      const i = this.n++;
      x[0] = inL[j]; x[1] = inR[j];
      if (this.gateOn) {
        const lvl = Math.max(Math.abs(x[0]), Math.abs(x[1]));
        this.gEnv += (lvl > this.gEnv ? this.gAtt : this.gRel) * (lvl - this.gEnv);
        const target = 20 * Math.log10(Math.max(1e-9, this.gEnv)) > this.gateThr ? 1 : 0;
        this.gGain += (target > this.gGain ? this.gOpen : this.gClose) * (target - this.gGain);
        x[0] *= this.gGain; x[1] *= this.gGain;
      }
      for (let c2 = 0; c2 < 2; c2++) {
        let v = x[c2];
        if (this.lowcut >= 1) v = this.hp.run(c2, v);
        v = this.air.run(c2, this.pres.run(c2, this.warm.run(c2, v)));
        if (this.eql !== 0) v = this.loSh.run(c2, v);
        if (this.eqm !== 0) v = this.midPk.run(c2, v);
        if (this.eqh !== 0) v = this.hiSh.run(c2, v);
        x[c2] = v;
      }
      if (this.de > 0) {
        const h0 = this.ess.run(0, x[0]), h1 = this.ess.run(1, x[1]);
        const lvl = Math.max(Math.abs(h0), Math.abs(h1));
        this.deEnv += (lvl > this.deEnv ? this.deAtt : this.deRel) * (lvl - this.deEnv);
        const db = 20 * Math.log10(Math.max(1e-9, this.deEnv));
        const g = Math.pow(10, (db > this.deThr ? (this.deThr - db) * 0.75 : 0) / 20);
        x[0] = x[0] - h0 + h0 * g; x[1] = x[1] - h1 + h1 * g;
      }
      if (this.k > 0) {
        const lvl = Math.max(Math.abs(x[0]), Math.abs(x[1]));
        this.env += (lvl > this.env ? this.att : this.rel) * (lvl - this.env);
        const db = 20 * Math.log10(Math.max(1e-9, this.env));
        const gr = db > this.thr ? (this.thr - db) * (1 - 1 / this.ratio) : 0;
        const g = Math.pow(10, gr / 20) * this.makeup;
        x[0] *= g; x[1] *= g;
      }
      if (this.compOn) {
        const lvl = Math.max(Math.abs(x[0]), Math.abs(x[1]));
        this.cEnv += (lvl > this.cEnv ? this.cAtt : this.cRel) * (lvl - this.cEnv);
        const db = 20 * Math.log10(Math.max(1e-9, this.cEnv));
        const gr = db > this.cThr ? (this.cThr - db) * (1 - 1 / this.cRatio) : 0;
        const g = Math.pow(10, gr / 20) * this.cMakeup;
        x[0] *= g; x[1] *= g;
      }
      if (this.drive > 0) for (let c2 = 0; c2 < 2; c2++) x[c2] = x[c2] * (1 - this.dmix) + (Math.tanh(this.pre * x[c2]) / this.norm) * this.dmix;
      const tau = 2 * Math.PI;
      if (this.cr > 0) {
        if (i % this.crHold === 0) for (let c2 = 0; c2 < 2; c2++) this.crHeld[c2] = Math.floor(x[c2] * this.crQ + 0.5) / this.crQ;
        for (let c2 = 0; c2 < 2; c2++) x[c2] = x[c2] * (1 - this.crMix) + this.crHeld[c2] * this.crMix;
      }
      if (Math.abs(this.flt) >= 0.01) for (let c2 = 0; c2 < 2; c2++) x[c2] = this.fbq.run(c2, x[c2]);
      if (this.ph > 0) {
        // four all-pass stages swept between 300 Hz and 3 kHz, with a little feedback
        if (i % 16 === 0) for (let c2 = 0; c2 < 2; c2++) {
          const sweep = 0.5 + 0.5 * Math.sin((tau * 0.35 * i) / FX_SR + c2 * 0.6);
          const t = Math.tan((Math.PI * 300 * Math.pow(10, sweep)) / FX_SR);
          this.phA[c2] = (t - 1) / (t + 1);
        }
        for (let c2 = 0; c2 < 2; c2++) {
          const a = this.phA[c2], px = this.phX[c2], py = this.phY[c2];
          let v = x[c2] + 0.5 * this.ph * this.phLast[c2];
          for (let st = 0; st < PHASER_STAGES; st++) { const y = a * v + px[st] - a * py[st]; px[st] = v; py[st] = y; v = y; }
          this.phLast[c2] = v;
          x[c2] = (x[c2] + this.ph * v) / (1 + 0.3 * this.ph);
        }
      }
      if (this.fl > 0) {
        const wpos = i % FLANGE_LEN;
        for (let c2 = 0; c2 < 2; c2++) {
          this.fbuf[c2][wpos] = x[c2] + 0.6 * this.fl * this.flLast[c2];
          const d = (0.0015 + 0.0012 * Math.sin((tau * 0.22 * i) / FX_SR + c2 * (Math.PI / 2))) * FX_SR;
          const rp = i - d;
          if (rp >= 0) {
            const i0 = Math.floor(rp), fr = rp - i0;
            const a = this.fbuf[c2][i0 % FLANGE_LEN], b = this.fbuf[c2][(i0 + 1) % FLANGE_LEN];
            const y = a + (b - a) * fr;
            this.flLast[c2] = y;
            x[c2] = (x[c2] + this.fl * y) / (1 + 0.4 * this.fl);
          }
        }
      }
      if (this.ch > 0) {
        const ph = (2 * Math.PI * this.cRate * i) / FX_SR;
        for (let c2 = 0; c2 < 2; c2++) {
          const wpos = i % CHORUS_LEN;
          this.cbuf[c2][wpos] = x[c2];
          const d = this.cBase + this.cDepth * Math.sin(ph + c2 * (Math.PI / 2));
          const rp = i - d;
          if (rp >= 0) {
            const i0 = Math.floor(rp), fr = rp - i0;
            const a = this.cbuf[c2][i0 % CHORUS_LEN], b = this.cbuf[c2][(i0 + 1) % CHORUS_LEN];
            const y = a + (b - a) * fr;
            x[c2] = (x[c2] + this.ch * 0.7 * y) / (1 + 0.35 * this.ch);
          }
        }
      }
      if (this.wb > 0) {
        // the whole signal through a slowly drifting delay: pitch wow, plus a faster flutter
        const wpos = i % WOBBLE_LEN, t = i / FX_SR;
        const d = (0.006 + this.wb * (0.0018 * Math.sin(tau * 0.7 * t) + 0.0002 * Math.sin(tau * 6.3 * t))) * FX_SR;
        for (let c2 = 0; c2 < 2; c2++) {
          this.wbuf[c2][wpos] = x[c2];
          const rp = i - d;
          if (rp >= 0) {
            const i0 = Math.floor(rp), fr = rp - i0;
            const a = this.wbuf[c2][i0 % WOBBLE_LEN], b = this.wbuf[c2][(i0 + 1) % WOBBLE_LEN];
            x[c2] = a + (b - a) * fr;
          } else x[c2] = 0;
        }
      }
      if (this.dOn) {
        const wpos = i % this.dLen, rpos = (wpos + this.dLen - this.dN) % this.dLen;
        if (this.pong) {
          // the echo is fed in mono on the left and crosses sides on every repeat
          const yl = this.dbuf[0][rpos], yr = this.dbuf[1][rpos];
          this.dbuf[0][wpos] = (x[0] + x[1]) * 0.5 + yr * this.dFb;
          this.dbuf[1][wpos] = yl * this.dFb;
          x[0] += this.dMix * yl; x[1] += this.dMix * yr;
        } else for (let c2 = 0; c2 < 2; c2++) {
          const y = this.dbuf[c2][rpos];
          this.dbuf[c2][wpos] = x[c2] + y * this.dFb;
          x[c2] += this.dMix * y;
        }
      }
      if (this.tr > 0 || this.ap > 0) {
        const lfo = (tau * this.trHz * i) / FX_SR;
        if (this.tr > 0) { const g = 1 - this.tr * (0.5 - 0.5 * Math.cos(lfo)); x[0] *= g; x[1] *= g; }
        if (this.ap > 0) { const a = (this.ap * Math.sin(lfo) + 1) * (Math.PI / 4); x[0] *= Math.cos(a) * Math.SQRT2; x[1] *= Math.sin(a) * Math.SQRT2; }
      }
      const m = (x[0] + x[1]) * 0.5, s = (x[0] - x[1]) * 0.5 * 2 * this.wd;
      outL[j] = m + s; outR[j] = m - s;
    }
  }
}

/** Freeverb: mirrors `reverb`. Wet output only. */
class FreeverbDsp {
  constructor() {
    const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], APS = [556, 441, 341, 225], SPREAD = 23;
    this.ch = [0, 1].map(c => ({
      combs: COMBS.map(d => ({ buf: new Float64Array(d + (c ? SPREAD : 0)), idx: 0, store: 0 })),
      aps: APS.map(d => ({ buf: new Float64Array(d + (c ? SPREAD : 0)), idx: 0 })),
    }));
  }
  process(inL, inR, outL, outR) {
    const ROOM = 0.84, DAMP = 0.3, IN_GAIN = 0.015, WET = 3;
    for (let c = 0; c < 2; c++) {
      const st = this.ch[c], out = c ? outR : outL;
      for (let i = 0; i < inL.length; i++) {
        const x = (inL[i] + inR[i]) * IN_GAIN;
        let acc = 0;
        for (const cb of st.combs) {
          const y = cb.buf[cb.idx];
          cb.store = y * (1 - DAMP) + cb.store * DAMP;
          cb.buf[cb.idx] = x + cb.store * ROOM;
          cb.idx = (cb.idx + 1) % cb.buf.length;
          acc += y;
        }
        for (const ap of st.aps) {
          const b = ap.buf[ap.idx];
          ap.buf[ap.idx] = acc + b * 0.5;
          acc = b - acc;
          ap.idx = (ap.idx + 1) % ap.buf.length;
        }
        out[i] = acc * WET;
      }
    }
  }
}

/** Safety limiter (−1 dBFS, 5 ms look-ahead): mirrors `limit(…, compensate = false)`. */
class LimiterDsp {
  constructor() {
    this.L = 220; this.ceil = 0.8912509; this.rel = 1 - Math.exp(-1 / (0.08 * FX_SR)); this.g = 1;
    const size = 512; this.size = size;
    this.bl = new Float64Array(size); this.br = new Float64Array(size); this.pk = new Float64Array(size);
    this.t = 0; this.q = new Int32Array(size); this.qh = 0; this.qt = 0; // monotonic queue of sample times
  }
  process(inL, inR, outL, outR) {
    const { L, size } = this;
    for (let i = 0; i < inL.length; i++) {
      const t = this.t++, slot = t % size, p = Math.max(Math.abs(inL[i]), Math.abs(inR[i]));
      this.bl[slot] = inL[i]; this.br[slot] = inR[i]; this.pk[slot] = p;
      while (this.qt > this.qh && this.pk[this.q[(this.qt - 1) % size] % size] <= p) this.qt--;
      this.q[this.qt % size] = t; this.qt++;
      while (this.qt > this.qh && this.q[this.qh % size] + L < t) this.qh++;
      const m = this.pk[this.q[this.qh % size] % size];
      const need = m > this.ceil ? this.ceil / m : 1;
      this.g = need < this.g ? need : this.g + (need - this.g) * this.rel;
      const src = t - L;
      if (src >= 0) { outL[i] = this.bl[src % size] * this.g; outR[i] = this.br[src % size] * this.g; } else { outL[i] = 0; outR[i] = 0; }
    }
  }
}

if (typeof registerProcessor === 'function') {
  const wrap = (name, make) => registerProcessor(name, class extends AudioWorkletProcessor {
    constructor() {
      super(); this.dsp = make();
      // {dispose: true} ends this processor for good (returning false lets the browser free it);
      // without it a disconnected processor would keep running on the audio thread forever
      this.port.onmessage = e => { if (e.data && e.data.dispose) { this.dead = true; this.dsp = null; } else this.dsp?.set?.(e.data); };
    }
    process(inputs, outputs) {
      if (this.dead) return false;
      const i = inputs[0], o = outputs[0];
      if (!o || !o[0]) return true;
      const inL = i && i[0] ? i[0] : new Float32Array(o[0].length), inR = i && i[1] ? i[1] : inL;
      this.dsp.process(inL, inR, o[0], o[1] || o[0]);
      return true;
    }
  });
  wrap('contour-stem-fx', () => new StemDsp());
  wrap('contour-reverb', () => new FreeverbDsp());
  wrap('contour-limiter', () => new LimiterDsp());
}
if (typeof module !== 'undefined') module.exports = { StemDsp, FreeverbDsp, LimiterDsp };
