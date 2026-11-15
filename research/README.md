# Contour separation research

Measured, reproducible claims about separation quality (especially **bleed**) and speed.

## Protocol

**Dataset.** MUSDB18-HQ test set (50 professionally mixed songs, 44.1 kHz WAV). During development we
use MUSDB18's official 7-second clips (same 50 songs); every published number comes from the full
tracks. Prepare either with `prepare_musdb.py`.

**Metrics** (per source, `evaluate.py`):
- **SDR, SIR, SAR, ISR**: BSSEval v4 (`museval`), 1-second frames, median over frames per track, then
  median over tracks (SiSEC 2018 protocol). **SIR is the bleed measure**: how much of the other
  sources remains in an estimate. Higher is cleaner.
- **Global SDR**: 10·log10(Σ ref² / Σ (ref − est)²) per track, mean over tracks (Music Demixing
  Challenge 2021/2023).
- Every summary carries a 95 % bootstrap confidence interval over tracks.

**Comparisons** (`compare.py`): paired by track; median difference, bootstrap 95 % CI and a Wilcoxon
signed-rank test. A change is an improvement only if p < 0.05.

**Speed**: `contour-cli bench` records compute time per track in one engine session. The first track
includes model loading and is reported as cold; we report the median warm real-time factor
(seconds of audio per second of compute) with the backend, CPU and GPU.

**Raw estimates.** `bench` saves model output as 32-bit float with no limiting or normalisation, so
scores reflect the models, not the app's output stage.

## Running it

```
python research/prepare_musdb.py --root path/to/musdb18hq --out data/musdb18hq-test
contour-cli bench data/musdb18hq-test -o runs/max -q max --stems 2 --device directml --tag "max"
python research/evaluate.py data/musdb18hq-test runs/max
python research/postprocess.py gate --dataset data/musdb18hq-test --run runs/max --out runs/max+gate-self --activity self
python research/evaluate.py data/musdb18hq-test runs/max+gate-self
python research/compare.py runs/max runs/max+gate-self
```

## Methods under study

1. **Activity gating (lyrics-aware bleed suppression).** Attenuate the vocal estimate where nobody
   sings and return that energy to the accompaniment (stems still sum to the mixture). Activity from:
   the reference (oracle, an upper bound), the estimate itself (no extra information), or the word
   timings Contour already computes for Sing (Whisper large-v3-turbo).
2. **Ensembles.** Waveform averaging, and per-band combination (each model where it is strongest).
3. **Mixture consistency.** Redistribute the residual (mix − Σ stems) by time-frequency magnitude.
4. **Speed.** Half precision, chunk length and overlap, against SDR (a speed-quality curve).

## Threats to validity (address before publishing)

- **Training-data overlap.** Some public models may have been trained on data that includes
  MUSDB18 test songs; that inflates scores. Document each model's training data, and confirm results
  on a dataset the models have not seen (e.g. MoisesDB) before claiming anything.
- **Clip length.** 7-second clips under-represent long silences and song structure (which matters for
  gating). Development numbers are signals, never results.
- **Oracle upper bounds** show headroom only; they are never reported as achievable performance.
- **Multiple comparisons.** Many configurations are tried; correct p-values (e.g. Holm) when reporting.
- **Hardware.** Speed depends on the machine; always report CPU, GPU, driver and backend.

## Reproducibility

Record for every run: Contour version (`run.json` has it), model checksums (the engine verifies
SHA-256 on download), dataset version, hardware, and the exact command lines.
