# Render Benchmark — Magic Motion Studio by Jisan

Measured 2026-12-30 with an automated headless-Chrome test (puppeteer-core
driving chrome-headless-shell 159) against the app served locally. These are
real measured numbers, not estimates.

## Test project

- **58.0-second** slideshow: 12 generated 1280×720 images × 4.833s each
- Mixed auto-assigned animations (Pan, Camera Push, Bounce, Glitch, Slide In,
  Fade Zoom, 3D Parallax, Blur Focus, Rotate, Film Grain, Flip Reveal…)
  with transitions between scenes
- 58s generated WAV music track loaded (waveform/trim path exercised)
- Export: **Fast preset, 30 FPS, WebCodecs H.264** (`avc1.640034`), 1740 frames

## Results (two runs; shared-vCPU variance is significant)

| Export | Frames | Run 1 | Run 2 | Render FPS | Output |
|---|---|---|---|---|---|
| 720p30 (1280×720) | 1740 | **49.2s** | 55.4s | 31–35 fps | MP4, 9.8 MB |
| 1080p30 (1920×1080) | 1740 | **106.4s** | 123.5s | 14–16 fps | MP4, ~20 MB |

For comparison, the old ffmpeg.wasm frame-file style pipeline was reported
taking **30+ minutes** (stuck at 1%) for a ~58s video. Even on this weak
headless VM the new engine is roughly **15–35× faster**, and it never sits at
a fake 1% — progress is real frame/encoder counters.

## Stage profile (same machine, 1740 frames)

| Stage | 720p | 1080p |
|---|---|---|
| Frame generation only (canvas draw, no encode) | 20.2s | 45.6s |
| H.264 encode only (blank frames) | 18.4s | 42.9s |

Frame generation and software encoding cost about the same here; pipelined
together with VideoFrame copies they produce the totals above.

## Test environment (important context)

- Headless Chrome shell on a shared VM: AMD EPYC vCPU, 4 reported cores
  (shared/throttled), **no GPU, no hardware encoder**
  (`hardwareAcceleration: "no-preference"`, mediaCapabilities did not report
  power-efficient encoding)
- The headless shell also lacks the proprietary **AAC** encoder, so the
  benchmark MP4s contain the H.264 video track only; the app detected this
  and warned instead of silently dropping audio. Desktop Chrome/Edge
  normally include AAC (`mp4a.40.2`) and a hardware H.264 encoder.
- On a normal Windows PC with Chrome and a discrete GPU (e.g. RTX), the
  hardware encoder + GPU canvas rasterization are expected to be several
  times faster than these numbers — but that is an expectation, not a
  measurement. The app's Render Engine panel reports what your browser
  actually supports.

## Output verification

- `ffprobe` on the 1080p output: `codec_name=h264`, 1920×1080, 30/1 fps,
  `duration=58.000000`, 20,062,169 bytes
- MP4 structure: `ftyp` at offset 4, `moov`/`mvhd` present (mvhd duration
  58000/1000 = 58.0s), `avc1`/`avcC` video track, `mdat` present
- `ffmpeg` decoded the first 30 frames of the 720p output with no errors
- (VLC/CapCut were not run; standard H.264-in-MP4 structure above is what
  those players require.)

## Functional tests run (same automated session, zero page errors)

- 20 images added → all 20 auto-assigned animations, 20 distinct, no
  consecutive repeats, 20 distinct variants
- 80 images total added → all animated (no count limit)
- Individual durations incl. a 300s scene; totals updated correctly
- 58s WAV audio decoded; waveform shown; preview advanced in real time,
  next/previous scene seek landed on scene boundaries, canvas non-blank
- Export correctly **blocked** with a clear message when a scene's animation
  was removed, then restored
- Magic Effects tab still initializes and renders (non-blank canvas)
