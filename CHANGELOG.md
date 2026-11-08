# Changelog

## 1.5.0: Studio grows up

**Studio**
- Smooth zoom and scroll: the wheel over the waveforms zooms around the mouse and glides between levels; Shift+wheel or a sideways swipe moves along the timeline.
- The Mixer: a channel strip for every stem (fader, meter, pan, mute, solo, Sound) and a master strip, opened from the transport over the timeline.
- One-click mastering on the master strip: Balanced, Bright, Warm, Punchy, Loud and Streaming, heard live and rendered identically on export.
- Automation for every control: a lane's curve can drive Volume, Pan, Space or any Sound control (EQ, compression, drive, chorus, width, echo); it plays back live and renders into exports.
- The Sound drawer is a full channel: low cut, three-band EQ, compressor (threshold, ratio, attack, release, make-up), gate, de-esser, drive, chorus, echo and width, in four tabs. Every effect is built twice (engine and live preview) and verified to match.
- 29 presets with plain-language descriptions, including Pop, Bollywood, Ballad, Rap, Sufi, Doubled and Telephone for vocals; the first five show, the rest wait behind More.
- Recent songs and projects at the foot of the export panel; Close song (Ctrl+W) returns every mode to a blank state.

**Search song**
- Find a song on YouTube from inside Contour (Simple, Studio, Mashup and Sing) and open it in one click, with the best available audio. First use asks you to accept short terms.

**Sing**
- Party mode: add singers, each with a colour; parts are shared out automatically (the chorus is everyone); every singer is graded on their own lines.
- Instruments no longer become notes: the melody Sing scores against is cleaned using the lyrics, the strength of the voice and the instrumental stem.
- Fairer grading: full credit within 80 cents, timing slack of 0.12 s, and gentler grade thresholds.
- Lyrics are about eight times faster, run on the GPU when they can, and are remembered per song; singing starts only once they are ready.
- Word timing follows note changes as well as loudness, so legato singing lines up.

**Look and feel**
- Album colours (Settings, Appearance; off by default): the song's cover, or its sound, re-colours the whole interface, black and white for black-and-white covers, with a subtle corner light.
- A custom icon set drawn to match the logo, with morphs (play and pause, record and stop, maximise and restore).
- Fluid motion throughout: nothing pops in or out; buttons press softly; results count up.
- Contour-styled tooltips; a reworked export list; the gradient wordmark while music plays.

**Reliability**
- Contour now ships its own DirectML runtime, fixing GPU separation on installed copies; GPU problems show one plain sentence and fall back to the CPU for the rest of the session.

**Installer**
- A themed installer with the wave icon, the halftone and an Echelon credit.

## 1.0.0: first release

**Separation**
- On-device stem separation with Mel-Band RoFormer (flagship), UVR-MDX-Net and HT-Demucs (4- and 6-stem); lead/backing vocals and de-reverb.
- GPU acceleration via DirectML (any DirectX 12 GPU) with automatic CPU fallback and recovery from GPU resets; optional CUDA build.
- Models download once, verified by SHA-256; the installer fetches the core set so the app works offline.

**Simple:** drop a song, pick a goal, switch stems on and off, export.

**Studio**
- Lanes with mute, solo, level, pan and volume curves; null test; loop from the ruler.
- Non-destructive clips: split, move, trim, fade, duplicate, copy and paste; automatic crossfades; box select; Alt-drag precision; snapping; undo and redo.
- The per-stem Sound drawer: presets, Level to +12 dB, Space, Warmth, Clarity, Punch and Width, heard live and rendered identically on export; Level out; a safety limiter.
- Recording onto new lanes; add any audio file as a lane; reorder, rename and resize lanes.

**Mashup:** beat-grid and key matching, four lanes (both vocals, both bands), fast re-renders.

**Sing**
- Lyrics transcribed on-device with Whisper large-v3-turbo, timed to the sung syllables, shown in an Apple Music style.
- Live pitch, gentle per-line scoring, grades and personal bests.
- Tune it (melody or key, natural to robotic, vibrato kept); import takes with automatic alignment; save your version.

**Everywhere**
- The new wave icon across Windows (taskbar, Start, installer), the app header and the setup screen.
- A three-column header: long song titles truncate cleanly and never touch the mode tabs; no default scrollbars anywhere.
- Projects with automatic recovery; exports never overwrite; a command palette (Ctrl+K); remembered settings and window position; taskbar progress; pause when headphones are unplugged.
- A layout audited from 980 × 640 to 1920 × 1080.
