<p align="center">
  <img src="assets/logo.svg" alt="Magic Motion Studio by Jisan" width="560">
</p>

# Magic Motion Studio by Jisan

**Slideshow video maker + photo/video magic motion effects, right in your browser.**
Developed by **Jisan Khan**.

Facebook: [@emonkhanjisan6](https://www.facebook.com/emonkhanjisan6)

🌐 **Live demo:** https://emonkhanjisan6-web.github.io/magic-motion-studio-by-Jisan/

Add unlimited photos, every image automatically gets a different animation,
set each image's duration, add background music, preview the full video, and
export a real **MP4 (H.264 + AAC)** — fast, locally in your browser. No paid
API, no cloud, no subscription. Your photos and audio never leave your computer.

**Upload photos. Auto animations. Add music. Export MP4.**

---

## Quick start (বাংলা)

1. Live demo link ta khulun, ba project download kore `index.html` browser e khulun (Chrome/Edge best).
2. **Slideshow Studio** tab e **Photo add koro** diye joto iccha photo add korun — proti photo te alada animation auto boshe jabe.
3. Timeline theke photo select kore **duration** (second), animation ar transition bodle nin. Chaile sobgulay ekbare duration/animation dite paren, ba total length/audio length er sathe auto-distribute korte paren.
4. **UPLOAD AUDIO** diye MP3/WAV/M4A/AAC/OGG music add korun. Waveform dekhabe; trim, start offset, volume, fade in/out set kora jay.
5. **Play** diye puro video preview dekhun — animation, transition, music sob shoho. Seek, previous/next scene, speed (0.5×–2×), fullscreen sob ase.
6. **Export** e preset (Fast / Balanced / High Quality), resolution (720p–4K), FPS (24/30/60) bache **Render MP4 Video** click korun. Progress e ashol frames, render FPS ar baki somoy dekhabe.
7. Render shesh hole **Download MP4** button ashbe — Facebook/YouTube e upload diye din!

## Slideshow Studio features

- 🖼️ **Unlimited images** — drag & drop or picker; timeline blocks sized by duration, drag to reorder, duplicate/delete, timeline zoom
- 🎞️ **40+ animations, auto-assigned** — every uploaded image automatically gets a *different* animation (shuffled cycle + per-scene variant so repeats never look identical), with an "Animation Applied" indicator per scene. Includes Cinematic Zoom In/Out, Ken Burns, 3D Parallax, Dolly Zoom, Pan Left/Right, Camera Push/Pull, Camera Rotation, Smooth Camera Shake, Motion Blur, Depth Motion, Glitch Motion, RGB Split, Light Leak, Film Grain, Flash Transition, Cross Dissolve, Cinematic Fade, and more. **Export is blocked if any scene has no animation.**
- 🔀 **8 transitions** — Crossfade, Slide, Wipe, Zoom, Blur, Dip to Black, Circle Reveal, Glitch Cut (per-scene, with duration)
- ⏱️ **Individual durations** — slider or exact seconds (up to 3600s per image), apply-to-all, auto-distribute to a total length, or fit to audio duration
- 🎵 **Background audio** — MP3/WAV/M4A/AAC/OGG upload, waveform, trim start/end, start offset, volume, fade in/out, loop-or-trim, replace/remove; preview plays it in sync
- ▶️ **Professional preview player** — play/pause/stop/restart, previous/next scene, timeline scrubbing, current/total time, fullscreen, 0.5×/1×/1.5×/2× speed. Preview renders at 480p/720p (never full 4K) using the *same* frame engine as export, so preview == export
- 🎬 **Export MP4 H.264 (yuv420p) + AAC** — 720p/1080p/2K/4K, 16:9 / 9:16 / 1:1, 24/30/60 FPS
- ⚡ **Render presets** — Fast (quick), Balanced (quality + speed), High Quality (maximum quality)
- 📊 **Real progress** — separate stages (asset preparation, frame generation, H.264 encoding, audio sync, finalizing/verification), actual %, frames done/total, measured render FPS, elapsed + ETA, and a working Cancel button
- 🔒 **100% private & local** — Blob URLs only, nothing uploads, works offline and from `file://`; if the repo is made private again the app still works locally

## Magic Effects mode

The original single photo/video effects studio is still here under the
**✨ Magic Effects** tab: 8 animated effects (Cinematic Zoom, Slow Pan, 3D
Tilt, Wave Dream, Glitch, Sparkle, Kaleidoscope, Neon Glow), speed/intensity
sliders, animated text overlay, WebM export and PNG snapshot.

## Why rendering is fast (the engine)

The classic slow browser pipeline — rendering every frame to a PNG/JPEG file
in ffmpeg.wasm's in-memory filesystem, then single-threaded WASM x264
re-reading and encoding them — copies gigabytes through memory and can take
30+ minutes for a 58-second video, stuck at 1%.

This app deliberately does **none** of that:

1. **Decode once.** Each image is decoded a single time to an `ImageBitmap`,
   downscaled to render size and cached (with eviction). No per-frame decode.
2. **Cheap frames.** Each frame is a deterministic `frame(t)` draw using only
   transform/alpha/filter/clip ops — shared by preview and export.
3. **Stream to the encoder.** Frames go straight into a **WebCodecs
   `VideoEncoder`** (H.264 `avc1`, yuv420p), which uses the browser/OS
   **hardware encoder when available**, with encoder backpressure
   (`encodeQueueSize`) so memory stays bounded and the UI stays responsive.
   Audio is encoded as **AAC** (`mp4a.40.2`) from the decoded PCM and muxed
   in sync. MP4 muxing is done locally by the vendored
   [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT, see
   `vendor/MP4-MUXER-LICENSE.txt`) — no CDN at runtime.
4. **Honest fallbacks.** If WebCodecs/H.264 is unavailable, it falls back to
   `MediaRecorder` (MP4 if supported, else WebM — never renamed) realtime
   recording, clearly labelled. The **Render engine** panel shows exactly
   what your browser supports; GPU acceleration is only claimed when the
   browser itself reports a power-efficient encode — having an RTX card does
   not automatically mean the browser encoder can use it.
5. **Verified output.** Before offering the download, the MP4 `ftyp` box and
   size are checked, and the codec/format is shown. See
   [BENCHMARK.md](BENCHMARK.md) for measured render times.

## Export notes

- Best in **Chrome / Edge** on desktop (WebCodecs H.264 + AAC). Firefox/Safari
  may use the MediaRecorder fallback; the app warns before export if audio
  cannot be included.
- 4K renders need more memory/time — preview always stays at 480p/720p, and
  the Fast preset is recommended for quick exports.
- Keep the tab open during rendering. Cancel stops the encoder and cleans up.

## Tech stack

- Plain **HTML, CSS, JavaScript** — no build step, no frameworks, no CDNs, no web fonts
- **Canvas 2D + OffscreenCanvas + ImageBitmap** for frame generation
- **WebCodecs** (`VideoEncoder`/`AudioEncoder`) + vendored **mp4-muxer** for MP4
- **Web Audio** (`decodeAudioData`, `OfflineAudioContext`) for waveform/trim/fades/sync
- Hosted free on **GitHub Pages** (`.nojekyll` included)

## Project structure

```
magic-motion-studio/
├── index.html          # App page (Slideshow Studio + Magic Effects tabs)
├── style.css           # Deep teal & gold theme
├── animations.js       # 40+ animations, 8 transitions, shared frame(t) engine
├── render-engine.js    # WebCodecs H.264/AAC export, presets, progress, fallbacks
├── slideshow.js        # Timeline, preview player, audio, export UI
├── app.js              # Magic Effects mode (original)
├── vendor/
│   ├── mp4-muxer.js            # MP4 muxer (MIT, Vanilagy)
│   └── MP4-MUXER-LICENSE.txt
├── assets/logo.svg
├── BENCHMARK.md        # Measured render benchmarks
├── .nojekyll
├── LICENSE             # MIT
└── README.md
```

## License

MIT License — Copyright (c) 2026 **Jisan Khan**. See [LICENSE](LICENSE).
Vendored mp4-muxer is MIT-licensed by its author; see
`vendor/MP4-MUXER-LICENSE.txt`.

Made with ❤️ by Jisan Khan · Facebook [@emonkhanjisan6](https://www.facebook.com/emonkhanjisan6)
