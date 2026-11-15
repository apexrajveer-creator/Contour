"""Prepare MUSDB18 / MUSDB18-HQ for Contour's benchmark.

Writes one folder per track with mixture.wav and the reference stems (vocals, drums, bass, other)
plus accompaniment.wav (everything except vocals, for two-stem evaluation), all 32-bit float WAV.

    python research/prepare_musdb.py --root path/to/musdb18hq --out data/musdb18hq-test           # full dataset (WAV)
    python research/prepare_musdb.py --sample --out data/musdb-7s-test                             # official 7-second clips
"""
import argparse, os
import numpy as np
import soundfile as sf
import musdb

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', help='MUSDB18-HQ folder (contains train/ and test/)')
    ap.add_argument('--sample', action='store_true', help='download and use the official 7-second clips')
    ap.add_argument('--subset', default='test', choices=['test', 'train'])
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    if a.sample:
        db = musdb.DB(root=os.path.join(a.out, '_download'), download=True, subsets=a.subset)
    else:
        db = musdb.DB(root=a.root, is_wav=True, subsets=a.subset)
    os.makedirs(a.out, exist_ok=True)
    for t in db.tracks:
        d = os.path.join(a.out, t.name)
        os.makedirs(d, exist_ok=True)
        sf.write(os.path.join(d, 'mixture.wav'), t.audio.astype(np.float32), t.rate, subtype='FLOAT')
        for k in ('vocals', 'drums', 'bass', 'other'):
            sf.write(os.path.join(d, f'{k}.wav'), t.targets[k].audio.astype(np.float32), t.rate, subtype='FLOAT')
        acc = sum(t.targets[k].audio for k in ('drums', 'bass', 'other'))
        sf.write(os.path.join(d, 'accompaniment.wav'), acc.astype(np.float32), t.rate, subtype='FLOAT')
    print(f'{len(db.tracks)} tracks → {a.out}')

if __name__ == '__main__':
    main()
