"""Score a Contour benchmark run against MUSDB references.

Metrics (per source):
  * BSSEval v4 via museval (SiSEC 2018 protocol): SDR, SIR (interference = bleed), SAR (artefacts),
    ISR, on 1-second frames; median over frames per track, then median over tracks.
  * Global SDR (Music Demixing Challenge 2021/2023): 10·log10(Σ ref² / Σ (ref − est)²) per track.
Every summary comes with a 95 % bootstrap confidence interval over tracks.

    python research/evaluate.py data/musdb-7s-test runs/roformer
writes runs/roformer/scores.csv (per track) and runs/roformer/summary.json, and prints a table.
"""
import argparse, csv, json, os, warnings
import numpy as np
import soundfile as sf
import museval

TWO = ['vocals', 'accompaniment']
FOUR = ['vocals', 'drums', 'bass', 'other']

def load(p):
    x, sr = sf.read(p, dtype='float32', always_2d=True)
    return x, sr

def global_sdr(ref, est):
    num = np.sum(ref.astype(np.float64) ** 2) + 1e-8
    den = np.sum((ref.astype(np.float64) - est) ** 2) + 1e-8
    return 10 * np.log10(num / den)

def silence_energy(ref, est, sr, frame=0.5, thresh_db=-60.0):
    """PES and EPS (Schulze-Forster et al., 2019), in dB, lower is better.
    PES: mean energy of the estimate in frames where the reference is silent (bleed heard in silence).
    EPS: mean energy of the reference in frames where the estimate is silent (content wrongly removed).
    NaN when there are no such frames."""
    h = int(frame * sr); n = min(len(ref), len(est)) // h
    if n == 0: return float('nan'), float('nan')
    db = lambda x: 10 * np.log10(np.mean(x[:n * h].astype(np.float64).reshape(n, h, -1) ** 2, axis=(1, 2)) + 1e-12)
    r, e = db(ref), db(est)
    pes = float(np.mean(e[r < thresh_db])) if np.any(r < thresh_db) else float('nan')
    eps = float(np.mean(r[e < thresh_db])) if np.any(e < thresh_db) else float('nan')
    return pes, eps

def bootstrap_ci(values, stat=np.median, n=10000, seed=0):
    v = np.asarray([x for x in values if np.isfinite(x)])
    if len(v) < 2: return (float('nan'), float('nan'))
    rng = np.random.default_rng(seed)
    s = np.array([stat(v[rng.integers(0, len(v), len(v))]) for _ in range(n)])
    return (float(np.percentile(s, 2.5)), float(np.percentile(s, 97.5)))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dataset'); ap.add_argument('run')
    ap.add_argument('--sources', choices=['auto', 'two', 'four'], default='auto')
    a = ap.parse_args()
    tracks = sorted(d for d in os.listdir(a.run) if os.path.isdir(os.path.join(a.run, d)))
    rows = []
    for name in tracks:
        est_dir, ref_dir = os.path.join(a.run, name), os.path.join(a.dataset, name)
        have = {f[:-4] for f in os.listdir(est_dir) if f.endswith('.wav')}
        srcs = FOUR if (a.sources == 'four' or (a.sources == 'auto' and set(FOUR) <= have)) else TWO
        if a.sources == 'auto' and srcs == TWO and 'accompaniment' not in have and set(['drums', 'bass', 'other']) <= have:
            # a four-stem run scored as two stems: accompaniment = drums + bass + other
            pass
        refs, ests = [], []
        for s in srcs:
            r, sr = load(os.path.join(ref_dir, f'{s}.wav'))
            if s == 'accompaniment' and 'accompaniment' not in have:
                e = sum(load(os.path.join(est_dir, f'{k}.wav'))[0] for k in ('drums', 'bass', 'other'))
            else:
                e, _ = load(os.path.join(est_dir, f'{s}.wav'))
            n = min(len(r), len(e)); refs.append(r[:n]); ests.append(e[:n])
        n = min(len(x) for x in refs + ests)
        R, E = np.stack([x[:n] for x in refs]), np.stack([x[:n] for x in ests])
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            sdr, isr, sir, sar = museval.evaluate(R, E, win=sr, hop=sr)
        for k, s in enumerate(srcs):
            pes, eps = silence_energy(R[k], E[k], sr)
            rows.append({'track': name, 'source': s,
                         'SDR': float(np.nanmedian(sdr[k])), 'SIR': float(np.nanmedian(sir[k])), 'SAR': float(np.nanmedian(sar[k])), 'ISR': float(np.nanmedian(isr[k])),
                         'globalSDR': float(global_sdr(R[k], E[k])), 'PES': pes, 'EPS': eps})
    with open(os.path.join(a.run, 'scores.csv'), 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
    summary = {}
    for s in dict.fromkeys(r['source'] for r in rows):
        sub = [r for r in rows if r['source'] == s]
        summary[s] = {}
        for m in ('SDR', 'SIR', 'SAR', 'ISR', 'globalSDR', 'PES', 'EPS'):
            vals = [r[m] for r in sub]
            stat = np.nanmean if m == 'globalSDR' else np.nanmedian  # MDX reports the mean of global SDR
            lo, hi = bootstrap_ci(vals, stat=stat)
            summary[s][m] = {'value': float(stat(vals)), 'ci95': [lo, hi], 'n': int(np.sum(np.isfinite(vals)))}
    run_info = json.load(open(os.path.join(a.run, 'run.json'))) if os.path.exists(os.path.join(a.run, 'run.json')) else {}
    out = {'run': run_info.get('tag', os.path.basename(a.run.rstrip('/'))), 'dataset': a.dataset, 'tracks': len(tracks),
           'warm_realtime_factor_median': run_info.get('warm_realtime_factor_median'), 'backend': run_info.get('backend'), 'summary': summary}
    json.dump(out, open(os.path.join(a.run, 'summary.json'), 'w'), indent=2)
    rtf = out['warm_realtime_factor_median']
    print(f"\n{out['run']}  ({len(tracks)} tracks, backend {out['backend']}, " + (f"warm {rtf:.2f}× real time)" if rtf else "speed n/a)"))
    print(f"{'source':<14}{'SDR (median)':>22}{'SIR · bleed':>22}{'SAR':>9}{'global SDR (mean)':>24}{'PES (silence bleed)':>22}{'EPS':>9}")
    for s, m in summary.items():
        f = lambda k: f"{m[k]['value']:6.2f} [{m[k]['ci95'][0]:.2f}, {m[k]['ci95'][1]:.2f}]"
        pes = f"{m['PES']['value']:7.1f} (n={m['PES']['n']})" if m['PES']['n'] else '   n/a (no silence)'
        eps = f"{m['EPS']['value']:7.1f}" if m['EPS']['n'] else '    n/a'
        print(f"{s:<14}{f('SDR'):>22}{f('SIR'):>22}{m['SAR']['value']:9.2f}{f('globalSDR'):>24}{pes:>22}{eps:>9}")

if __name__ == '__main__':
    main()
