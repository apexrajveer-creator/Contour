"""Research post-processing on saved separations (no model inference needed).

Methods (each writes a new run folder that evaluate.py can score):

  gate      Activity gating: attenuate the vocal estimate where nobody sings, and return that energy to
            the accompaniment (accompaniment = mixture − vocals, so the stems still sum to the mix).
            --activity oracle   from the reference vocals (an upper bound on what gating can gain)
            --activity self     from the vocal estimate's own loudness (no extra information)
            --activity lyrics   from word timings (JSON per track: [[start, end], ...] in seconds)
  ensemble  Combine two runs: --mode mean (waveform average) or --mode band (STFT: run A below
            --split Hz, run B above, with a short crossfade between).
  consist   Mixture consistency: share the residual (mix − Σ stems) between the stems in proportion
            to their magnitude in each time-frequency bin.

    python research/postprocess.py gate --dataset D --run runs/max --out runs/max+gate-oracle --activity oracle
    python research/postprocess.py ensemble --dataset D --run runs/fast --run-b runs/max --out runs/ens-band --mode band --split 1000
"""
import argparse, json, os
import numpy as np
import soundfile as sf
from scipy.signal import stft, istft
from scipy.ndimage import uniform_filter1d, maximum_filter1d

SR = 44100
def load(p): return sf.read(p, dtype='float32', always_2d=True)[0]
def save(p, x): os.makedirs(os.path.dirname(p), exist_ok=True); sf.write(p, x.astype(np.float32), SR, subtype='FLOAT')
def tracks(run): return sorted(d for d in os.listdir(run) if os.path.isdir(os.path.join(run, d)) and os.path.exists(os.path.join(run, d, 'vocals.wav')))

def frame_db(x, hop):
    """Loudness per hop (dBFS), mono."""
    m = x.mean(axis=1); n = len(m) // hop
    e = np.sqrt(np.mean(m[:n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    return 20 * np.log10(e)

def activity(kind, ref_dir, est_vocals, lyrics_dir, name, hop, n):
    if kind == 'oracle':
        db = frame_db(load(os.path.join(ref_dir, 'vocals.wav')), hop)
        act = db > (np.max(db) - 40)           # within 40 dB of the loudest singing
    elif kind == 'self':
        db = frame_db(est_vocals, hop)
        act = db > (np.percentile(db, 90) - 25)  # near the estimate's own typical singing level
    else:
        jp = os.path.join(lyrics_dir, f'{name}.json')
        if not os.path.exists(jp): return np.ones(n, bool)  # no lyrics for this track: leave it ungated
        spans = json.load(open(jp))
        if isinstance(spans, dict): spans = spans.get('words') or spans.get('lines') or []  # contour-cli lyrics -o output
        spans = [(w[0], w[1]) for w in spans]
        t = (np.arange(n) + 0.5) * hop / SR
        act = np.zeros(n, bool)
        for a, b in spans: act |= (t >= a - 0.15) & (t <= b + 0.25)  # words, with a little breath room
    return act[:n] if len(act) >= n else np.pad(act, (0, n - len(act)))

def gate(a):
    hop = 1024  # ~23 ms
    for name in tracks(a.run):
        rd, ed, od = os.path.join(a.dataset, name), os.path.join(a.run, name), os.path.join(a.out, name)
        mix, voc = load(os.path.join(rd, 'mixture.wav')), load(os.path.join(ed, 'vocals.wav'))
        L = min(len(mix), len(voc)); mix, voc = mix[:L], voc[:L]
        n = L // hop + 1
        act = activity(a.activity, rd, voc, a.lyrics, name, hop, n).astype(np.float32)
        act = maximum_filter1d(act, size=int(0.12 * SR / hop) * 2 + 1)        # hold briefly so consonants survive
        g = a.floor + (1 - a.floor) * uniform_filter1d(act, size=5)             # smooth the edges (~100 ms)
        gain = np.interp(np.arange(L), (np.arange(n) + 0.5) * hop, g).astype(np.float32)[:, None]
        v = voc * gain
        save(os.path.join(od, 'vocals.wav'), v); save(os.path.join(od, 'accompaniment.wav'), mix - v)

def ensemble(a):
    for name in sorted(set(tracks(a.run)) & set(tracks(a.run_b))):
        rd = os.path.join(a.dataset, name)
        mix = load(os.path.join(rd, 'mixture.wav'))
        A, B = load(os.path.join(a.run, name, 'vocals.wav')), load(os.path.join(a.run_b, name, 'vocals.wav'))
        L = min(len(mix), len(A), len(B)); mix, A, B = mix[:L], A[:L], B[:L]
        if a.mode == 'mean':
            v = a.weight * A + (1 - a.weight) * B
        else:
            nper = 4096
            out = []
            for c in range(2):
                f, _, SA = stft(A[:, c], SR, nperseg=nper); _, _, SB = stft(B[:, c], SR, nperseg=nper)
                w = np.clip((f - a.split * 0.8) / (a.split * 0.4), 0, 1)[:, None]  # crossfade over ±20 % of the split
                _, x = istft(SA * (1 - w) + SB * w, SR, nperseg=nper)
                out.append(x[:L])
            v = np.stack(out, axis=1)
        save(os.path.join(a.out, name, 'vocals.wav'), v); save(os.path.join(a.out, name, 'accompaniment.wav'), mix - v)

def consist(a):
    nper = 4096
    for name in tracks(a.run):
        rd = os.path.join(a.dataset, name)
        mix = load(os.path.join(rd, 'mixture.wav'))
        V, Acc = load(os.path.join(a.run, name, 'vocals.wav')), load(os.path.join(a.run, name, 'accompaniment.wav'))
        L = min(len(mix), len(V), len(Acc)); mix, V, Acc = mix[:L], V[:L], Acc[:L]
        outv, outa = [], []
        for c in range(2):
            _, _, M = stft(mix[:, c], SR, nperseg=nper); _, _, SV = stft(V[:, c], SR, nperseg=nper); _, _, SA = stft(Acc[:, c], SR, nperseg=nper)
            R = M - SV - SA; wv = np.abs(SV) / (np.abs(SV) + np.abs(SA) + 1e-9)
            _, v = istft(SV + wv * R, SR, nperseg=nper); _, acc = istft(SA + (1 - wv) * R, SR, nperseg=nper)
            outv.append(v[:L]); outa.append(acc[:L])
        save(os.path.join(a.out, name, 'vocals.wav'), np.stack(outv, 1)); save(os.path.join(a.out, name, 'accompaniment.wav'), np.stack(outa, 1))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('method', choices=['gate', 'ensemble', 'consist'])
    ap.add_argument('--dataset', required=True); ap.add_argument('--run', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--run-b'); ap.add_argument('--mode', default='mean', choices=['mean', 'band'])
    ap.add_argument('--weight', type=float, default=0.5); ap.add_argument('--split', type=float, default=1000)
    ap.add_argument('--activity', default='oracle', choices=['oracle', 'self', 'lyrics']); ap.add_argument('--lyrics')
    ap.add_argument('--floor', type=float, default=0.03, help='gate: gain where nobody sings (0.03 ≈ −30 dB)')
    a = ap.parse_args()
    {'gate': gate, 'ensemble': ensemble, 'consist': consist}[a.method](a)
    json.dump({'tag': os.path.basename(a.out.rstrip('/')), 'derived_from': [a.run] + ([a.run_b] if a.run_b else []), 'method': a.method, 'args': vars(a)},
              open(os.path.join(a.out, 'run.json'), 'w'), indent=2)
    print('wrote', a.out)

if __name__ == '__main__':
    main()
