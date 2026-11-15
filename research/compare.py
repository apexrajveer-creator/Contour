"""Compare two scored runs track by track (paired): median difference, bootstrap 95 % CI, and a
Wilcoxon signed-rank test, per source and metric. An improvement only counts when p < 0.05.

    python research/compare.py runs/baseline runs/candidate [--metric SDR SIR globalSDR]
"""
import argparse, csv
import numpy as np
from scipy.stats import wilcoxon

def read(run):
    with open(f'{run}/scores.csv') as f:
        return {(r['track'], r['source']): r for r in csv.DictReader(f)}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('baseline'); ap.add_argument('candidate')
    ap.add_argument('--metric', nargs='+', default=['SDR', 'SIR', 'globalSDR', 'PES'])
    # note: for PES and EPS lower is better
    a = ap.parse_args()
    A, B = read(a.baseline), read(a.candidate)
    keys = sorted(set(A) & set(B))
    print(f"{a.candidate}  vs  {a.baseline}   ({len({k[0] for k in keys})} paired tracks)")
    print(f"{'source':<14}{'metric':<11}{'median Δ (dB)':>15}{'95 % CI':>20}{'p (Wilcoxon)':>15}  verdict")
    rng = np.random.default_rng(0)
    for s in dict.fromkeys(k[1] for k in keys):
        for m in a.metric:
            d = np.array([float(B[k][m]) - float(A[k][m]) for k in keys if k[1] == s])
            d = d[np.isfinite(d)]
            if len(d) < 5: continue
            boots = [np.median(d[rng.integers(0, len(d), len(d))]) for _ in range(10000)]
            lo, hi = np.percentile(boots, [2.5, 97.5])
            p = wilcoxon(d).pvalue if np.any(d != 0) else 1.0
            up_is_good = m not in ('PES', 'EPS')
            verdict = ('better' if (np.median(d) > 0) == up_is_good else 'worse') if p < 0.05 else 'no significant difference'
            print(f"{s:<14}{m:<11}{np.median(d):>+15.2f}{f'[{lo:+.2f}, {hi:+.2f}]':>20}{p:>15.4f}  {verdict}")

if __name__ == '__main__':
    main()
