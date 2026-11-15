"""Gather every scored run into one Markdown table (vocals by default).

    python research/report.py runs/*/ --source vocals > results.md
"""
import argparse, json, os

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('runs', nargs='+'); ap.add_argument('--source', default='vocals')
    a = ap.parse_args()
    rows = []
    for r in a.runs:
        p = os.path.join(r, 'summary.json')
        if not os.path.exists(p): continue
        s = json.load(open(p)); m = s['summary'].get(a.source)
        if not m: continue
        rows.append((s['run'], s['tracks'], m, s.get('warm_realtime_factor_median')))
    rows.sort(key=lambda x: -x[2]['SDR']['value'])
    f = lambda m, k: f"{m[k]['value']:.2f} [{m[k]['ci95'][0]:.2f}, {m[k]['ci95'][1]:.2f}]"
    print(f"| Run | Tracks | {a.source} SDR (median) | SIR, bleed (median) | SAR | Global SDR (mean) | Speed (× real time) |")
    print("|---|---|---|---|---|---|---|")
    for name, n, m, rtf in rows:
        print(f"| {name} | {n} | {f(m, 'SDR')} | {f(m, 'SIR')} | {m['SAR']['value']:.2f} | {f(m, 'globalSDR')} | {f'{rtf:.2f}' if rtf else 'n/a'} |")

if __name__ == '__main__':
    main()
