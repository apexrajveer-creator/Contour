# Changelog

## Unreleased — speed pass

**Separation**
- GPU first, and it stays that way: one failed GPU job no longer pins the rest of the session to the CPU. The next job tries the GPU again; only two failed jobs in a row bench it until restart.
- Warm start: the first model loads in the background as soon as a song is imported, so Separate no longer begins with the GPU compiling the graph.
- The GPU batch size is tuned while the first song runs (previously only from the second song on), growing one doubling at a time under the Windows watchdog limit.
- STFT and inverse STFT run on several threads beside the model (up to 8 on a GPU). Output is bit-identical to before.
- No copies of the whole song on the way in or out of a model; RoFormer input is used in place.
- CPU sessions flush subnormal floats (quiet tails no longer slow down).
- Core ML keeps its compiled models on disk, one folder per model (`CONTOUR_NO_COREML_CACHE=1` turns this off).

**Studio: effects**
- A new **Effects** tab in every stem's Sound drawer: a one-knob DJ **Filter** (left muffles, right thins), **Phaser**, **Flanger**, **Crush** (bit-crush), **Wobble** (tape drift), **Tremolo** and **Auto-pan** with a shared Rate.
- **Ping-pong** echo in the Space tab.
- **In time with the song:** one click sets the echo to a 1/4, 1/8, dotted 1/8 or 1/16 note, and the tremolo / auto-pan rate to a bar, 1/4, 1/8 or 1/16, from the song's detected tempo.
- Nine effect presets on every stem: Underwater, Vinyl, 8-bit, Swirl, Jet, Pulse, Spin, Ping-pong, Thin radio.
- Filter, Phaser, Flanger, Crush, Wobble, Tremolo and Auto-pan can be drawn as curves over time (Curves), e.g. a filter sweep into a chorus.
- Every effect exists in both the export engine (`engine/src/fx.rs`) and the live preview (`ui/fx-worklet.js`); `contour-cli fxcheck` writes reference files for both the old and new chains.
- **Beat grid:** Studio reads the song's tempo map: bar numbers on the ruler, clips snap to beats, and **Click** is a metronome on the song's real beats.

**Motion**
- One motion language: every transition and animation in both stylesheets now uses a shared set of five durations (90, 140, 220, 340, 520 ms) and four curves (`--t-*`, `--ease-*` in `style.css`). About 70 one-off curves and timings are gone. Meters and playheads keep their linear tracking.
- Scripted animations (mode switches, dialogs, toasts, dropdowns, the Sound drawer, the downloader) use the same values.
- Zoom and timeline scrolling glide by elapsed time, so they take the same time on 60 and 144 Hz displays. The view glides to the playhead when playback turns the page.
- Anything that appears by being un-hidden now rises in the same way; frosted panels rise without fading.

**Mixing**
- DJ mix: song B's four stems are stretched in parallel and kept, so changing style, length or position re-renders without stretching again.
- Mashup: the vocal and song A's music are warped in parallel and kept; level and nudge changes skip the stretcher.

## 1.5.0: Studio grows up

**Studio**
- Smooth zoom and scroll: the wheel over the waveforms zooms around the mouse and glides between levels; Shift+wheel or a sideways swipe moves along the timeline.
- The Mixer: a channel strip for every stem (fader, meter, pan, mute, solo, Sound) and a master strip, opened from the transport over the timeline.
- One-click mastering on the master strip: Balanced, Bright, Warm, Punchy, Loud and Streaming, heard live and rendered identically on export.
- Automation for every control: a lane's curve can drive Volume, Pan, Space or any Sound control (EQ, compression, drive, chorus, width, echo); it plays back live and renders into exports.
- The Sound drawer is a full channel: low cut, three-band EQ, compressor (threshold, ratio, attack, release, make-up), gate, de-esser, drive, chorus, echo and width, in four tabs. Every effect is built twice (engine and live preview) and verified to match.
- 29 presets with plain-language descriptions, including Pop, Bollywood, Ballad, Rap, Sufi, Doubled and Telephone for vocals; the first five show, the rest wait behind More.
- Recent songs and projects at the foot of the export panel; Close song (Ctrl+W) returns every mode to a blank state.

**Mix**
- Mashup gains Mix: two songs mixed like a DJ. Contour finds the best transition (phrase-aligned, vocals not clashing, energy matched), matches the tempo and a compatible key (Camelot wheel), and performs it with the stems: bass swap on the downbeat, vocal handoff with echo tails, drum blend and filter sweeps. Styles: Smooth, Club, Drop swap, Echo out, or Auto. The transition stage shows both songs stacked with every stem's fade curve; preview the transition, move it a phrase earlier or later, and export the mix.

**Library**
- Every song you've opened or downloaded, with its cover (embedded art, the YouTube thumbnail, or a tile in the song's own colour), as a bending glass carousel or a gallery (switch any time; the gallery takes over below four songs). A liquid-glass search bar filters as you type and offers a YouTube search when nothing matches. Import folder adds a whole album (with Disc subfolders) in track order. Ctrl+L, the header button, or Recent → See all.

**Speed and key**
- Make any song faster or slower (50 to 150%) without changing its pitch, or higher or lower (up to 12 semitones) without changing its speed, from the song's info line. Powered by Signalsmith Stretch, heard live and rendered the same way on export; Sing's target notes follow the key.

**Export**
- Save as MP3 (320, 256 or 192 kbps), for stems and mixes.

**Reliability**
- MP3 export works (the 320, 256 and 192 kbps options were rejected by the export command).
- No web-browser behaviour: no right-click browser menu, reload, print or back navigation.
- Search song no longer reports "Download failed" when the song actually downloaded (a failed cover-art step, or a title in a non-Latin script, could trip it).
- Diagnostics: errors are written to a log, crashes are captured, and Settings → Help → Copy diagnostics prepares a bug report.

**Performance**
- Fixed playback that gradually stuttered in long sessions: each play left audio processors running in the background; they are now shut down properly.

**Search song**
- Find a song on YouTube from inside Contour (Simple, Studio, Mashup and Sing) and open it in one click, with the best available audio. First use asks you to accept short terms.

**Sing**
- Cleaner target notes: the melody comes from the lead singer only (backing vocals and harmonies are removed in the background), and notes are segmented the way a singer hears them, so vibrato, slides and consonants no longer break them into stray fragments; gaps between words make no notes.
- More reliable lyrics: lines Whisper is unsure of are dropped one by one, known inventions ("Thanks for watching", subscribe prompts, subtitle credits, in English, Hindi and Urdu) and lines over silence are removed, and runaway repeats are capped.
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
