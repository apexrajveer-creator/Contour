# Third-party notices

Contour's own code is MIT-licensed (see `LICENSE`). It includes or downloads the following
third-party components, which remain under their own licenses.

## Models (downloaded at runtime, pinned by URL and SHA-256 in `engine/src/models.rs`)

| Model | Source | License |
|---|---|---|
| UVR-MDX-Net Voc FT, Kim Vocal 2, Karaoke 2, Reverb HQ | Ultimate Vocal Remover project | MIT |
| HT-Demucs, HT-Demucs 6-stem | Meta AI Research (`facebookresearch/demucs`) | MIT |
| Mel-Band RoFormer (Kim), ONNX export | Kimberley Jensen et al.; ONNX by `phuongnse/mel-roformer-kim-onnx` | See the model card; confirm terms before commercial distribution |
| Whisper large-v3-turbo (4-bit encoder, 8-bit decoder), ONNX export | OpenAI; ONNX by `onnx-community/whisper-large-v3-turbo` | MIT |

## Bundled source

| Component | Location | License |
|---|---|---|
| Signalsmith Stretch, Signalsmith Linear | `engine/vendor/signalsmith/` | MIT (see the license files in that folder) |
| Bricolage Grotesque | `ui/fonts/` | SIL Open Font License 1.1 |

## Bundled web library

| Library | Source | License |
|---|---|---|
| Signalsmith Stretch (JS/WASM release 1.3.2, `ui/vendor/SignalsmithStretch.js`) | https://signalsmith-audio.co.uk/code/stretch/ | MIT, Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd. |

| ogl 1.0.11 (`ui/vendor/ogl.min.js`, the pieces the Library carousel uses) | https://github.com/oframe/ogl | The Unlicense |
| FlexCarousel (`ui/carousel.js`, ported to plain JavaScript) | https://reactbits.dev | MIT with Commons Clause (React Bits) |

## Bundled tools (Search song)

| Tool | Source | License |
|---|---|---|
| yt-dlp | https://github.com/yt-dlp/yt-dlp | The Unlicense (public domain) |
| FFmpeg (release essentials build) | https://www.gyan.dev/ffmpeg/builds/ · source: https://ffmpeg.org/download.html | GNU GPL v3; the license and source location are installed with Contour in `licenses/` |

Both are downloaded at build time by `scripts/fetch-tools.ps1` and installed next to the app. Contour runs them as separate programs.

## Libraries (via Cargo and npm)

Notable dependencies include ONNX Runtime (MIT, via the `ort` crate), Tauri (MIT / Apache-2.0),
Symphonia (MPL-2.0: source available at https://github.com/pdeljanov/Symphonia, used unmodified),
rubato (MIT), realfft and rustfft (MIT / Apache-2.0), flacenc (Apache-2.0), serde (MIT / Apache-2.0)
and ureq (MIT / Apache-2.0).

For a complete, current list with license texts, run:

```bash
cargo install cargo-about && cargo about generate about.hbs > licenses.html
```
