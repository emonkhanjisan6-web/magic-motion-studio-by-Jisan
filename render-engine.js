/* © 2026 Jisan Khan — MIT License. Facebook: @emonkhanjisan6. Keep this credit when redistributing. */
"use strict";
/*
 * Magic Motion Studio by Jisan — fast render engine.
 *
 * Why the old style of browser rendering takes 30+ minutes for a 58s video:
 * ffmpeg.wasm pipelines typically render every frame to a PNG/JPEG file in
 * MEMFS, then x264 (single-threaded WASM, often a slow preset) re-reads and
 * encodes them. That is thousands of full-res image encodes + memory copies
 * before encoding even starts, all on the main thread.
 *
 * This engine does none of that:
 *  - each image is decoded ONCE to an ImageBitmap at render size (cached);
 *  - frames are drawn with cheap transform/alpha/filter ops only;
 *  - frames stream straight into a WebCodecs VideoEncoder (H.264), which
 *    uses the browser/OS hardware encoder when available, and are muxed to
 *    MP4 in memory. No frame files, no intermediate conversions.
 *  - encoder backpressure (encodeQueueSize) + chunked yielding keep the UI
 *    responsive; progress comes from real frame/encoder counters.
 * Fallbacks (honestly labelled): MediaRecorder MP4, then WebM (realtime).
 */
(function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const yieldUI = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  const PRESETS = {
    fast: { label: "Fast", bitsPerPixel: 0.07, latencyMode: "realtime", audioBitrate: 128000 },
    balanced: { label: "Balanced", bitsPerPixel: 0.12, latencyMode: "quality", audioBitrate: 160000 },
    high: { label: "High Quality", bitsPerPixel: 0.2, latencyMode: "quality", audioBitrate: 192000 },
  };

  function bitrateFor(width, height, fps, preset) {
    const bpp = (PRESETS[preset] || PRESETS.balanced).bitsPerPixel;
    return Math.round(Math.min(50_000_000, Math.max(1_000_000, width * height * fps * bpp)));
  }

  /* H.264 codec strings from most to least capable; first supported wins. */
  const AVC_CANDIDATES = ["avc1.640034", "avc1.64002a", "avc1.640028", "avc1.64001f", "avc1.42001f"];

  async function probeVideoConfig(width, height, fps, preset) {
    if (typeof VideoEncoder === "undefined") return null;
    const bitrate = bitrateFor(width, height, fps, preset);
    for (const hardwareAcceleration of ["prefer-hardware", "no-preference"]) {
      for (const codec of AVC_CANDIDATES) {
        const config = {
          codec, width, height, bitrate,
          framerate: fps,
          hardwareAcceleration,
          latencyMode: (PRESETS[preset] || PRESETS.balanced).latencyMode,
          avc: { format: "avc" },
        };
        try {
          const res = await VideoEncoder.isConfigSupported(config);
          if (res.supported) return { config: res.config || config, codec, hardwareAcceleration };
        } catch (e) { /* try next */ }
      }
    }
    return null;
  }

  async function probeAudioConfig(sampleRate, channels, preset) {
    if (typeof AudioEncoder === "undefined") return null;
    const config = {
      codec: "mp4a.40.2",
      sampleRate, numberOfChannels: channels,
      bitrate: (PRESETS[preset] || PRESETS.balanced).audioBitrate,
    };
    try {
      const res = await AudioEncoder.isConfigSupported(config);
      return res.supported ? (res.config || config) : null;
    } catch (e) { return null; }
  }

  function mediaRecorderMime() {
    if (typeof MediaRecorder === "undefined") return null;
    const candidates = [
      "video/mp4;codecs=avc1.640028,mp4a.40.2",
      "video/mp4;codecs=avc1",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ];
    return candidates.find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } }) || null;
  }

  /*
   * Honest capability detection. "Hardware" is only claimed when the
   * browser's mediaCapabilities API reports the encode as power-efficient;
   * a discrete GPU in the PC does NOT automatically mean the browser
   * encoder can use it.
   */
  async function capabilities(width, height, fps) {
    const w = width || 1920, h = height || 1080, f = fps || 30;
    const caps = {
      webCodecs: typeof VideoEncoder !== "undefined",
      h264: false, h264Codec: null, hardwarePreferred: false,
      powerEfficient: null, smooth: null,
      aac: false,
      offscreenCanvas: typeof OffscreenCanvas !== "undefined",
      mediaRecorderMime: mediaRecorderMime(),
    };
    if (caps.webCodecs) {
      const probe = await probeVideoConfig(w, h, f, "fast");
      if (probe) {
        caps.h264 = true;
        caps.h264Codec = probe.codec;
        caps.hardwarePreferred = probe.hardwareAcceleration === "prefer-hardware";
      }
      caps.aac = !!(await probeAudioConfig(48000, 2, "balanced"));
    }
    if (navigator.mediaCapabilities && navigator.mediaCapabilities.encodingInfo) {
      try {
        const info = await navigator.mediaCapabilities.encodingInfo({
          type: "record",
          video: {
            contentType: 'video/mp4; codecs="avc1.640028"',
            width: w, height: h, bitrate: bitrateFor(w, h, f, "balanced"), framerate: f,
          },
        });
        caps.powerEfficient = !!info.powerEfficient;
        caps.smooth = !!info.smooth;
      } catch (e) { /* leave null = unknown */ }
    }
    return caps;
  }

  /* Render the audio track offline: exact duration, gain, fades, loop/trim. */
  async function renderAudioTrack(audio, totalSeconds) {
    const sampleRate = 48000;
    const frames = Math.max(1, Math.ceil(totalSeconds * sampleRate));
    const offline = new OfflineAudioContext(2, frames, sampleRate);
    const src = offline.createBufferSource();
    src.buffer = audio.buffer;
    const trimStart = Math.max(0, Math.min(audio.trimStart || 0, audio.buffer.duration - 0.05));
    const trimEnd = Math.max(trimStart + 0.05, Math.min(audio.trimEnd || audio.buffer.duration, audio.buffer.duration));
    const startOffset = Math.max(0, audio.startOffset || 0);
    src.loop = !!audio.loop;
    if (src.loop) { src.loopStart = trimStart; src.loopEnd = trimEnd; }
    const gain = offline.createGain();
    const vol = audio.volume == null ? 0.9 : audio.volume;
    const fadeIn = Math.min(audio.fadeIn || 0, totalSeconds / 2);
    const fadeOut = Math.min(audio.fadeOut || 0, totalSeconds / 2);
    gain.gain.setValueAtTime(fadeIn > 0 ? 0 : vol, 0);
    if (fadeIn > 0) gain.gain.linearRampToValueAtTime(vol, fadeIn);
    if (fadeOut > 0) {
      gain.gain.setValueAtTime(vol, Math.max(fadeIn, totalSeconds - fadeOut));
      gain.gain.linearRampToValueAtTime(0, totalSeconds);
    }
    src.connect(gain).connect(offline.destination);
    // start at the timeline offset, from the trim point; loop/trim to length
    src.start(startOffset, trimStart, Math.max(0.05, totalSeconds - startOffset));
    src.stop(totalSeconds);
    return offline.startRendering();
  }

  function makeCanvas(width, height) {
    if (typeof OffscreenCanvas !== "undefined") {
      const c = new OffscreenCanvas(width, height);
      return { canvas: c, ctx: c.getContext("2d", { alpha: false }) };
    }
    const c = document.createElement("canvas");
    c.width = width; c.height = height;
    return { canvas: c, ctx: c.getContext("2d", { alpha: false }) };
  }

  /*
   * exportVideo(opts) -> { blob, ext, path, frames, seconds, renderFps }
   * opts: {
   *   project, bitmaps, width, height, fps, preset,
   *   audio: {buffer, volume, fadeIn, fadeOut, loop} | null,
   *   onProgress(state), cancelToken: {cancelled:false}
   * }
   * state: {stage, overall, framesDone, totalFrames, encodedFrames,
   *         renderFps, elapsed, eta, path}
   */
  async function exportVideo(opts) {
    const { project, bitmaps, width, height, fps, preset } = opts;
    const onProgress = opts.onProgress || (() => {});
    const token = opts.cancelToken || { cancelled: false };
    const totalFrames = Math.max(1, Math.round(project.total * fps));
    const startedAt = performance.now();
    let framesDone = 0, encodedFrames = 0;
    let stage = "prepare";
    let stagePct = 0;
    let path = "webcodecs";

    const emit = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      const framePct = framesDone / totalFrames;
      const encodePct = encodedFrames / totalFrames;
      let overall;
      if (stage === "prepare") overall = stagePct * 0.05;
      else if (stage === "frames") overall = 0.05 + Math.min(framePct, encodePct + 0.15) * 0.85;
      else if (stage === "audio") overall = 0.9 + stagePct * 0.05;
      else if (stage === "finalize") overall = 0.95 + stagePct * 0.05;
      else overall = 1;
      const rate = elapsed > 0.5 ? framesDone / elapsed : 0;
      onProgress({
        stage, overall: Math.min(1, overall),
        framesDone, totalFrames, encodedFrames,
        framePct, encodePct,
        renderFps: rate,
        elapsed,
        eta: rate > 0 && framesDone < totalFrames ? (totalFrames - framesDone) / rate : 0,
        path,
      });
    };
    const checkCancel = () => { if (token.cancelled) throw new Error("cancelled"); };

    stage = "prepare"; stagePct = 0.4; emit();
    const probe = await probeVideoConfig(width, height, fps, preset);
    checkCancel();

    if (probe && typeof Mp4Muxer !== "undefined") {
      return exportWebCodecs();
    }
    path = "mediarecorder";
    return exportMediaRecorder();

    /* ---------------- WebCodecs + MP4 muxer ---------------- */
    async function exportWebCodecs() {
      path = "webcodecs";
      let audioTrack = null;
      let audioConfig = null;
      if (opts.audio && opts.audio.buffer) {
        audioConfig = await probeAudioConfig(48000, 2, preset);
        if (audioConfig) {
          stagePct = 0.7; emit();
          audioTrack = await renderAudioTrack(opts.audio, project.total);
        }
      }
      checkCancel();
      stagePct = 1; emit();

      const muxer = new Mp4Muxer.Muxer({
        target: new Mp4Muxer.ArrayBufferTarget(),
        video: { codec: "avc", width, height },
        audio: audioTrack ? { codec: "aac", sampleRate: 48000, numberOfChannels: 2 } : undefined,
        fastStart: "in-memory",
        firstTimestampBehavior: "offset",
      });

      let encoderError = null;
      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          muxer.addVideoChunk(chunk, meta);
          encodedFrames++;
          if (encodedFrames % 15 === 0 || encodedFrames === totalFrames) emit();
        },
        error: (e) => { encoderError = e; },
      });
      videoEncoder.configure(probe.config);

      const { canvas, ctx } = makeCanvas(width, height);
      ctx.imageSmoothingQuality = preset === "fast" ? "low" : preset === "high" ? "high" : "medium";
      stage = "frames"; emit();
      const frameDurationUs = Math.round(1_000_000 / fps);

      try {
        for (let i = 0; i < totalFrames; i++) {
          checkCancel();
          if (encoderError) throw encoderError;
          const t = i / fps;
          if (opts.bitmapProvider) await opts.bitmapProvider(t);
          window.MMAnimations.drawFrame(ctx, project, bitmaps, width, height, t);
          const frame = new VideoFrame(canvas, {
            timestamp: Math.round(i * 1_000_000 / fps),
            duration: frameDurationUs,
          });
          videoEncoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
          frame.close(); // release immediately — never accumulate frames
          framesDone = i + 1;
          // Backpressure: don't queue unbounded frames into the encoder.
          while (videoEncoder.encodeQueueSize > 8) {
            checkCancel();
            await sleep(2);
          }
          if (i % 30 === 29) { emit(); await yieldUI(); }
        }
        emit();
        await videoEncoder.flush();
        if (encoderError) throw encoderError;
        encodedFrames = totalFrames;
        emit();

        if (audioTrack) {
          stage = "audio"; stagePct = 0; emit();
          await encodeAudio(audioTrack, audioConfig, muxer, token, (pct) => { stagePct = pct; emit(); });
        }

        stage = "finalize"; stagePct = 0.4; emit();
        muxer.finalize();
        const buffer = muxer.target.buffer;
        // Verify: MP4 ftyp box must be present and size sane.
        const head = new Uint8Array(buffer.slice(0, 12));
        const ftyp = String.fromCharCode(head[4], head[5], head[6], head[7]);
        if (ftyp !== "ftyp" || buffer.byteLength < 1024) throw new Error("MP4 verification failed");
        stagePct = 1; stage = "done"; emit();

        const seconds = (performance.now() - startedAt) / 1000;
        return {
          blob: new Blob([buffer], { type: "video/mp4" }),
          ext: "mp4", path: "webcodecs",
          codec: probe.codec,
          hardwarePreferred: probe.hardwareAcceleration === "prefer-hardware",
          audioIncluded: !!audioTrack,
          audioDropped: !!(opts.audio && opts.audio.buffer && !audioTrack),
          frames: totalFrames, seconds,
          renderFps: totalFrames / seconds,
        };
      } finally {
        try { if (videoEncoder.state !== "closed") videoEncoder.close(); } catch (e) {}
      }
    }

    async function encodeAudio(track, config, muxer, token2, onPct) {
      let err = null;
      const encoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => { err = e; },
      });
      encoder.configure(config);
      const channels = 2;
      const total = track.length;
      const chunkFrames = 1024;
      const chData = [track.getChannelData(0), track.numberOfChannels > 1 ? track.getChannelData(1) : track.getChannelData(0)];
      try {
        for (let offset = 0; offset < total; offset += chunkFrames) {
          if (token2.cancelled) throw new Error("cancelled");
          if (err) throw err;
          const n = Math.min(chunkFrames, total - offset);
          const planar = new Float32Array(n * channels);
          planar.set(chData[0].subarray(offset, offset + n), 0);
          planar.set(chData[1].subarray(offset, offset + n), n);
          const data = new AudioData({
            format: "f32-planar",
            sampleRate: 48000,
            numberOfFrames: n,
            numberOfChannels: channels,
            timestamp: Math.round(offset / 48000 * 1_000_000),
            data: planar,
          });
          encoder.encode(data);
          data.close();
          while (encoder.encodeQueueSize > 16) await sleep(2);
          if ((offset / chunkFrames) % 40 === 0) onPct(offset / total);
        }
        await encoder.flush();
        if (err) throw err;
        onPct(1);
      } finally {
        try { if (encoder.state !== "closed") encoder.close(); } catch (e) {}
      }
    }

    /* ---------------- MediaRecorder fallback (realtime) ---------------- */
    async function exportMediaRecorder() {
      const mime = mediaRecorderMime();
      if (!mime) throw new Error("No supported video encoder in this browser. Please use Chrome or Edge.");
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d", { alpha: false });
      const stream = canvas.captureStream(fps);
      const tracks = [...stream.getVideoTracks()];

      let audioCtx = null, audioSource = null, audioIncluded = false;
      if (opts.audio && opts.audio.buffer) {
        try {
          const track = await renderAudioTrack(opts.audio, project.total);
          audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
          const dest = audioCtx.createMediaStreamDestination();
          audioSource = audioCtx.createBufferSource();
          audioSource.buffer = track;
          audioSource.connect(dest);
          tracks.push(...dest.stream.getAudioTracks());
          audioIncluded = true;
        } catch (e) { audioIncluded = false; }
      }

      const recorder = new MediaRecorder(new MediaStream(tracks), {
        mimeType: mime,
        videoBitsPerSecond: bitrateFor(width, height, fps, preset),
        audioBitsPerSecond: 160000,
      });
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const stopped = new Promise((r) => { recorder.onstop = r; });

      stage = "frames"; emit();
      const recStart = performance.now();
      recorder.start(250);
      if (audioSource) audioSource.start();
      try {
        await new Promise((resolve, reject) => {
          let providing = false;
          const tick = () => {
            if (token.cancelled) { reject(new Error("cancelled")); return; }
            const t = (performance.now() - recStart) / 1000;
            if (t >= project.total) { resolve(); return; }
            if (opts.bitmapProvider && !providing) {
              providing = true;
              opts.bitmapProvider(t + 0.5).catch(() => {}).finally(() => { providing = false; });
            }
            window.MMAnimations.drawFrame(ctx, project, bitmaps, width, height, t);
            framesDone = Math.min(totalFrames, Math.floor(t * fps));
            encodedFrames = framesDone;
            emit();
            requestAnimationFrame(tick);
          };
          tick();
        });
      } finally {
        try { if (audioSource) audioSource.stop(); } catch (e) {}
        if (recorder.state !== "inactive") recorder.stop();
        await stopped;
        if (audioCtx) audioCtx.close().catch(() => {});
        stream.getTracks().forEach((tr) => tr.stop());
      }
      checkCancel();
      stage = "finalize"; stagePct = 0.6; emit();
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      if (blob.size < 1024) throw new Error("Recording produced an empty file");
      framesDone = totalFrames; encodedFrames = totalFrames;
      stage = "done"; stagePct = 1; emit();
      const seconds = (performance.now() - startedAt) / 1000;
      return {
        blob,
        ext: mime.includes("mp4") ? "mp4" : "webm",
        path: "mediarecorder", mime,
        audioIncluded,
        audioDropped: !!(opts.audio && opts.audio.buffer && !audioIncluded),
        frames: totalFrames, seconds,
        renderFps: totalFrames / seconds,
      };
    }
  }

  window.MMRender = { PRESETS, bitrateFor, capabilities, probeVideoConfig, probeAudioConfig, mediaRecorderMime, exportVideo };
})();
