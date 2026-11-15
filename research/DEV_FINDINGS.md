# Development findings (not results)

Signals from development runs only: MUSDB18 7-second clips, first 12 test tracks (paired), one CPU
core, 3 GB RAM. Every claim here must be confirmed on full-length MUSDB18-HQ (`run_all.ps1`) before it
is reported anywhere. Vocals, two-stem separation. Comparisons: paired Wilcoxon signed-rank.

## 1. Scoring is validated

| Run | Vocals SDR | Vocals SIR | Global SDR | PES |
|---|---|---|---|---|
| Oracle (references as estimates) | ∞ | 201.7 | 114.3 | −83.6 |
| Mixture as every estimate | −4.61 | −4.64 | −5.20 | −17.3 |

The mixture baseline is symmetric (vocals −4.6 / accompaniment +4.6 dB), as it must be.

## 2. Overlap: a speed-quality curve (Voc FT)

| Overlap | Warm speed (× real time, this CPU) | Δ global SDR vs 25 % | p | Δ SDR (median of frames) |
|---|---|---|---|---|
| 50 % (preset "Balanced") | 0.23 | +0.02 | 0.064 | +0.01 (n.s.) |
| 25 % (preset "Fast") | 0.35 | baseline | | |
| 10 % | 0.34 | −0.03 | 0.002 | 0.00 (n.s.) |
| 0 % | 0.53 | −0.05 | 0.001 | 0.00 (n.s.) |

- "Balanced" costs ~35 % more time than "Fast" for no significant gain on any metric.
- 0 % overlap is ~50 % faster for −0.05 dB global SDR (significant, very small). Window seams can be
  audible while barely moving SDR: a listening test is required before changing defaults.
- On 7-second clips, MDX-Net's 5.9-second windows hide overlap's speed effect between 10 and 25 %;
  speed must be measured on full-length tracks.

## 3. The standard metrics are blind to bleed in silence

- BSSEval (median over frames) skips frames where the reference is silent; bleed in instrumental
  passages, which listeners notice most, barely affects SDR or SIR.
- The 7-second clips are 97 % singing (median); 29 of 50 are fully sung. Even oracle activity gating
  changed SDR/SIR by ~0 here.
- Added PES/EPS (Schulze-Forster et al., 2019) to measure it. Gating must be evaluated on full tracks.

## 4. Memory

- Voc FT holds ~2.6 GB resident, flat across tracks (no per-track growth).
- Mel-Band RoFormer exceeds 3 GB and was killed: peak memory is a target for optimisation.

## 5. Models and ensembles (25 % overlap)

| Configuration (vs Voc FT) | Δ SDR | Δ SIR (bleed) | Δ global SDR | Compute |
|---|---|---|---|---|
| Kim Vocal 2 alone | +0.03 (n.s.) | **−0.25 (p = 0.001)** | +0.03 (n.s.) | 1× |
| Mean of Voc FT and Kim Vocal 2 | +0.03 (n.s.) | **−0.13 (p = 0.001)** | +0.03 (p = 0.005) | 2× |
| 70 / 30 toward Voc FT | +0.02 (p = 0.03) | −0.08 (p = 0.001) | +0.02 (p = 0.002) | 2× |
| Per band (Kim below 2 kHz, Voc FT above) | +0.02 (n.s.) | −0.16 (p = 0.003) | +0.03 (p = 0.03) | 2× |

- Kim Vocal 2 matches Voc FT on overall quality but bleeds measurably more.
- Every combination including Kim Vocal 2 inherits extra bleed; weighting toward the cleaner model
  shrinks both the penalty and the gain. Ensembling two models of the same architecture is not worth
  2× compute. The candidate worth testing is RoFormer + Voc FT (different architectures, less
  correlated errors); it needs more than 3 GB of memory, so it runs on the full study.
- Ensembles were computed offline from saved estimates (equivalent to the engine's averaging): the
  two-model runs exceeded the sandbox's memory.

## 6. Lyrics-aware gating pipeline

- `contour-cli lyrics <vocals.wav...> -o <dir>` writes per-track word timings (JSON) on the chosen
  device; `postprocess.py gate --activity lyrics` consumes them. Verified end to end on one clip
  (fully sung: 100 % of the vocal kept, as it should be). Evaluation needs full-length tracks.

## Notes

- Whisper (lyrics) already ships quantised: 4-bit encoder, 8-bit decoder.
- Mel-Band RoFormer and HT-Demucs ship with half-precision (fp16) weights.
