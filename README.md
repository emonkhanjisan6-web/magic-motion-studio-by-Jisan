<p align="center">
  <img src="assets/logo.svg" alt="Magic Motion Studio by Jisan" width="560">
</p>

# Magic Motion Studio by Jisan

**Photo & video magic motion effects, right in your browser.**
Developed by **Jisan Khan**.

Facebook: [@emonkhanjisan6](https://www.facebook.com/emonkhanjisan6)

🌐 **Live demo:** https://emonkhanjisan6-web.github.io/magic-motion-studio-by-Jisan/

Upload a photo or a video, pick a magic effect, add your text, and export a
ready-to-share video — no paid API, no cloud, no subscription. Everything runs
locally in your browser, so your photos and videos never leave your computer.

**Download once. Add magic motion. Export and share.**

---

## Quick start (বাংলা)

1. Live demo link ta khulun, ba ei project ta download kore `index.html` file ta browser e khulun.
2. **Photo / Video nao** box e nijer photo ba video drag kore din, ba click kore select korun. Kichu na dile demo scene diye try korte parben.
3. **Magic effect bacho** theke pochonder effect select korun — Cinematic Zoom, Sparkle, Neon Glow, aro onek.
4. **Speed** ar **Intensity** slider diye effect ta sajiye nin. Reels/Shorts er jonno size **9:16** select korun.
5. Chaile **Text overlay** te nijer lekha likhun, animation (Fade / Slide / Typewriter) bache nin.
6. **Export Video (WebM)** click korun, 3/5/10 second select kore video download korun. Facebook/YouTube e upload diye din!

## Features

- 📸 **Photo & video upload** — drag & drop or file picker, plus a built-in demo scene so it works instantly
- 🎬 **8 animated magic effects**
  - Cinematic Zoom (Ken Burns)
  - Slow Pan
  - 3D Tilt / Orbit with moving light sheen
  - Wave Dream
  - Glitch Pulse (RGB shift + slice glitch)
  - Sparkle Particles (gold & teal twinkling stars)
  - Kaleidoscope
  - Neon Glow / Color Flow
- 🎚️ **Speed & intensity sliders** for every effect
- 📐 **Aspect ratios** — 16:9 (YouTube), 9:16 (Reels / Shorts / TikTok), 1:1 (square post)
- ✍️ **Animated text overlay** — Fade, Slide, or Typewriter, with position and size controls
- 🎥 **Export video as WebM** (3 / 5 / 10 seconds) with progress bar, plus **PNG snapshot**
- ⛶ Play/pause and fullscreen preview
- 🔒 **100% private & offline** — no uploads, no server, no tracking; works from `file://` too
- 🎨 Deep teal & gold theme, matching JisAn StudioLab

## How to use

| Step | What to do |
|---|---|
| 1. Add media | Drag a photo/video onto the upload box, or click it to browse |
| 2. Pick an effect | Click any effect card; the preview updates live |
| 3. Tune it | Adjust Speed and Intensity; choose 16:9, 9:16, or 1:1 |
| 4. Add text | Type your text, pick an animation, position, and size |
| 5. Export | Choose 3/5/10s and click **Export Video (WebM)**, or save a PNG snapshot |

## Export notes

- Video export uses the browser's `MediaRecorder` + `canvas.captureStream`, producing a **WebM** file.
- Best support: **Chrome, Edge, and Firefox**. If your browser does not support recording, the app shows a message — you can still save a PNG snapshot.
- Export records the live preview in real time, so keep the tab open and visible while recording.
- WebM uploads fine to Facebook and YouTube. For WhatsApp/Instagram, convert to MP4 with any free converter if needed.
- Audio is not included in the export (effects + text only), so add music in Facebook/YouTube/CapCut after uploading.

## Tech stack

- Plain **HTML, CSS, and JavaScript** — no build step, no frameworks, no CDNs, no web fonts
- HTML5 **Canvas 2D** for all effects and the generated demo scene
- **MediaRecorder API** for WebM video export
- Hosted free on **GitHub Pages** (`.nojekyll` included)

## Project structure

```
magic-motion-studio/
├── index.html        # App page
├── style.css         # Deep teal & gold theme
├── app.js            # Effects engine, upload, export
├── assets/
│   └── logo.svg      # Magic Motion Studio logo
├── .nojekyll         # GitHub Pages: serve files as-is
├── LICENSE           # MIT
└── README.md
```

## License

MIT License — Copyright (c) 2026 **Jisan Khan**. See [LICENSE](LICENSE).

Made with ❤️ by Jisan Khan · Facebook [@emonkhanjisan6](https://www.facebook.com/emonkhanjisan6)
