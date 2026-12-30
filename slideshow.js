/* © 2026 Jisan Khan — MIT License. Facebook: @emonkhanjisan6. Keep this credit when redistributing. */
"use strict";
/*
 * Magic Motion Studio by Jisan — Slideshow Studio.
 * Timeline of images, each with its own duration + auto-assigned animation +
 * transition, background audio with waveform/trim/offset, a professional
 * preview player, and fast MP4 export via MMRender (WebCodecs H.264).
 * Preview and export share MMAnimations.drawFrame(project, t) — preview is
 * exactly what renders.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const ANIM = window.MMAnimations;
  const RENDER = window.MMRender;
  const VALID_ANIMS = new Set(ANIM.ANIMATIONS.map((a) => a.id).filter((id) => id !== "none"));
  const AUTO_POOL = ANIM.ANIMATIONS.map((a) => a.id).filter((id) => id !== "none");
  const DEFAULT_TRANSITIONS = ["crossfade", "slide", "zoom", "wipe", "blur", "circle", "dip-black", "glitch-cut"];

  const state = {
    scenes: [],          // {id,file,name,thumbUrl,duration,animation,transition,transitionDuration,seed}
    selectedId: null,
    audio: null,         // {file,name,url,buffer,duration,peaks}
    playing: false,
    time: 0,             // preview playhead seconds
    speed: 1,
    lastTs: null,
    previewW: 854, previewH: 480,
    bitmapCache: new Map(), // key sceneId@WxH -> ImageBitmap
    previewBitmaps: [],
    previewBitmapKey: "",
    preset: "fast",
    rendering: false,
    cancelToken: null,
    caps: null,
    pxPerSec: 26,
    animDeck: [],
    previewedFull: false,
  };
  let sceneSeq = 0;

  const stage = $("ssStage");
  const ctx = stage.getContext("2d", { alpha: false });
  const audioEl = new Audio();
  audioEl.preload = "auto";

  /* ---------------- helpers ---------------- */
  const fmtTime = (s) => {
    s = Math.max(0, s || 0);
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return m + ":" + String(sec).padStart(2, "0");
  };
  const fmtDur = (s) => (Math.round(s * 10) / 10).toFixed(1) + "s";
  function setStatus(msg) { $("ssStatus").textContent = msg; }
  function project() {
    return ANIM.buildProject(state.scenes.map((s) => ({
      duration: s.duration, animation: s.animation,
      transition: s.transition, transitionDuration: s.transitionDuration, variant: s.variant || 0,
    })));
  }
  function totalDuration() { return state.scenes.reduce((a, s) => a + s.duration, 0); }
  function selectedScene() { return state.scenes.find((s) => s.id === state.selectedId) || null; }
  function animLabel(id) { const a = ANIM.ANIMATIONS.find((x) => x.id === id); return a ? a.label : id; }

  /* Auto-animation deck: shuffled cycle, never repeats the previous pick. */
  function nextAutoAnimation(prevId) {
    if (!state.animDeck.length) {
      state.animDeck = [...AUTO_POOL];
      for (let i = state.animDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.animDeck[i], state.animDeck[j]] = [state.animDeck[j], state.animDeck[i]];
      }
      if (state.animDeck[state.animDeck.length - 1] === prevId && state.animDeck.length > 1) {
        [state.animDeck[0], state.animDeck[state.animDeck.length - 1]] =
          [state.animDeck[state.animDeck.length - 1], state.animDeck[0]];
      }
    }
    return state.animDeck.pop();
  }
  function assignAnimations(scenes, regenerate) {
    let prev = regenerate ? null : (state.scenes.length ? state.scenes[state.scenes.length - 1].animation : null);
    for (const s of scenes) {
      s.animation = nextAutoAnimation(prev);
      prev = s.animation;
    }
  }

  /* ---------------- bitmap cache (decode once, downscale to render size) ---------------- */
  async function getBitmap(scene, W, H) {
    const key = scene.id + "@" + W + "x" + H;
    if (state.bitmapCache.has(key)) return state.bitmapCache.get(key);
    let bmp = await createImageBitmap(scene.file);
    const coverScale = Math.max(W / bmp.width, H / bmp.height);
    if (coverScale < 0.66) {
      // Downscale once to just above render size; per-frame draws stay cheap
      // and memory stays bounded even for 4K projects with many photos.
      const tw = Math.max(2, Math.round(bmp.width * coverScale * 1.15));
      const th = Math.max(2, Math.round(bmp.height * coverScale * 1.15));
      try {
        const small = await createImageBitmap(bmp, { resizeWidth: tw, resizeHeight: th, resizeQuality: "high" });
        bmp.close();
        bmp = small;
      } catch (e) { /* keep full bitmap */ }
    }
    // Cap cache: keep at most ~3 size buckets per scene set.
    if (state.bitmapCache.size > Math.max(24, state.scenes.length * 3)) {
      for (const [k, v] of state.bitmapCache) {
        if (!k.endsWith("@" + W + "x" + H)) { try { v.close(); } catch (e) {} state.bitmapCache.delete(k); }
      }
    }
    state.bitmapCache.set(key, bmp);
    return bmp;
  }
  async function getBitmaps(W, H, onProgress) {
    const out = [];
    for (let i = 0; i < state.scenes.length; i++) {
      out.push(await getBitmap(state.scenes[i], W, H));
      if (onProgress) onProgress((i + 1) / state.scenes.length);
    }
    return out;
  }
  function dropSceneBitmaps(sceneId) {
    for (const [k, v] of [...state.bitmapCache]) {
      if (k.startsWith(sceneId + "@")) { try { v.close(); } catch (e) {} state.bitmapCache.delete(k); }
    }
  }

  /* ---------------- scenes / timeline UI ---------------- */
  function addScenes(files) {
    const images = [...files].filter((f) => f.type.startsWith("image/"));
    if (!images.length) { setStatus("⚠️ Sudhu photo file dao (JPG/PNG/WebP)."); return []; }
    const added = images.map((file) => ({
      id: "scene-" + (++sceneSeq),
      file, name: file.name,
      thumbUrl: URL.createObjectURL(file),
      duration: 4,
      animation: null, // assigned below — every image MUST get one
      transition: DEFAULT_TRANSITIONS[(sceneSeq - 1) % DEFAULT_TRANSITIONS.length],
      transitionDuration: 0.8,
    }));
    assignAnimations(added, false);
    added.forEach((sc, i) => { sc.variant = state.scenes.length + i + 1; });
    state.scenes.push(...added);
    if (!state.selectedId) state.selectedId = added[0].id;
    refreshAll();
    setStatus("✅ " + added.length + " photo add hoise — sobgulay alada animation auto boshe gese. Preview diye dekho, tarpor Export koro.");
    return added;
  }

  function removeScene(id) {
    const i = state.scenes.findIndex((s) => s.id === id);
    if (i < 0) return;
    URL.revokeObjectURL(state.scenes[i].thumbUrl);
    dropSceneBitmaps(id);
    state.scenes.splice(i, 1);
    if (state.selectedId === id) state.selectedId = state.scenes.length ? state.scenes[Math.min(i, state.scenes.length - 1)].id : null;
    refreshAll();
  }
  function duplicateScene(id) {
    const i = state.scenes.findIndex((s) => s.id === id);
    if (i < 0) return;
    const src = state.scenes[i];
    const copy = Object.assign({}, src, {
      id: "scene-" + (++sceneSeq),
      thumbUrl: URL.createObjectURL(src.file),
      animation: nextAutoAnimation(src.animation),
    });
    state.scenes.splice(i + 1, 0, copy);
    state.selectedId = copy.id;
    refreshAll();
  }
  function moveScene(id, dir) {
    const i = state.scenes.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= state.scenes.length) return;
    [state.scenes[i], state.scenes[j]] = [state.scenes[j], state.scenes[i]];
    refreshAll();
  }

  function renderTimeline() {
    const strip = $("ssTimeline");
    strip.innerHTML = "";
    if (!state.scenes.length) {
      strip.innerHTML = '<p class="timeline-empty">Ekhono kono photo nai. Niche theke photo add koro 👇</p>';
    }
    state.scenes.forEach((scene, i) => {
      const block = document.createElement("div");
      block.className = "scene-block" + (scene.id === state.selectedId ? " selected" : "");
      block.style.width = Math.max(72, scene.duration * state.pxPerSec) + "px";
      block.draggable = true;
      block.dataset.id = scene.id;
      const valid = VALID_ANIMS.has(scene.animation);
      block.innerHTML =
        '<img alt="">' +
        '<div class="scene-meta">' +
          '<span class="scene-num">#' + (i + 1) + '</span>' +
          '<span class="scene-dur">' + fmtDur(scene.duration) + '</span>' +
        '</div>' +
        '<div class="scene-anim" title="' + (valid ? animLabel(scene.animation) : "No animation") + '">' +
          (valid ? "🎞️ " + animLabel(scene.animation) : "⚠️ No animation") + '</div>' +
        '<div class="scene-actions">' +
          '<button type="button" data-act="left" title="Move left">◀</button>' +
          '<button type="button" data-act="dup" title="Duplicate">⧉</button>' +
          '<button type="button" data-act="del" title="Delete">🗑</button>' +
          '<button type="button" data-act="right" title="Move right">▶</button>' +
        '</div>' +
        '<span class="anim-dot ' + (valid ? "ok" : "missing") + '" title="' + (valid ? "Animation Applied" : "Animation Missing") + '"></span>';
      const thumb = block.querySelector("img");
      thumb.loading = "lazy"; thumb.decoding = "async"; thumb.src = scene.thumbUrl;
      block.addEventListener("click", (e) => {
        const act = e.target.dataset && e.target.dataset.act;
        if (act === "left") moveScene(scene.id, -1);
        else if (act === "right") moveScene(scene.id, 1);
        else if (act === "dup") duplicateScene(scene.id);
        else if (act === "del") removeScene(scene.id);
        else { state.selectedId = scene.id; refreshAll(); seekToScene(i); }
      });
      block.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", scene.id);
        e.dataTransfer.effectAllowed = "move";
      });
      block.addEventListener("dragover", (e) => { e.preventDefault(); block.classList.add("drag-target"); });
      block.addEventListener("dragleave", () => block.classList.remove("drag-target"));
      block.addEventListener("drop", (e) => {
        e.preventDefault();
        block.classList.remove("drag-target");
        const dragId = e.dataTransfer.getData("text/plain");
        const from = state.scenes.findIndex((s) => s.id === dragId);
        const to = state.scenes.findIndex((s) => s.id === scene.id);
        if (from < 0 || to < 0 || from === to) return;
        const [moved] = state.scenes.splice(from, 1);
        state.scenes.splice(to, 0, moved);
        refreshAll();
      });
      strip.appendChild(block);

      if (i < state.scenes.length - 1) {
        const badge = document.createElement("div");
        badge.className = "transition-badge";
        badge.title = "Transition: " + scene.transition + " (" + fmtDur(scene.transitionDuration) + ")";
        badge.textContent = "⇄";
        strip.appendChild(badge);
      }
    });
    $("ssTotalDuration").textContent = state.scenes.length
      ? state.scenes.length + " scenes · total " + fmtTime(totalDuration()) + " (" + fmtDur(totalDuration()) + ")"
      : "";
    drawAudioTrack();
  }

  function refreshScenePanel() {
    const scene = selectedScene();
    const idx = state.scenes.findIndex((s) => s.id === state.selectedId);
    $("ssSelectedLabel").textContent = scene
      ? "Scene #" + (idx + 1) + " — " + scene.name
      : "Timeline theke ekta photo select koro.";
    const valid = scene && VALID_ANIMS.has(scene.animation);
    $("ssAnimStatus").textContent = scene
      ? (valid ? "✅ Animation Applied: " + animLabel(scene.animation) : "⚠️ Animation Missing — export hobe na, animation bacho!")
      : "";
    $("ssAnimStatus").className = "anim-status " + (valid ? "ok" : "missing");
    if (scene) {
      $("ssDuration").value = Math.min(60, scene.duration);
      $("ssDurationNum").value = scene.duration;
      $("ssDurationOut").textContent = fmtDur(scene.duration);
      $("ssAnimation").value = scene.animation || "zoom-in";
      $("ssTransition").value = scene.transition;
      $("ssTransitionDur").value = scene.transitionDuration;
      $("ssTransitionDurOut").textContent = fmtDur(scene.transitionDuration);
    }
  }

  function refreshWorkflow() {
    const hasScenes = state.scenes.length > 0;
    const allAnim = hasScenes && state.scenes.every((s) => VALID_ANIMS.has(s.animation));
    const done = {
      images: hasScenes,
      animations: allAnim,
      durations: hasScenes,
      audio: !!state.audio,
      preview: state.previewedFull,
      export: false,
    };
    document.querySelectorAll("#ssWorkflow li").forEach((li) => {
      li.classList.toggle("done", !!done[li.dataset.step]);
    });
  }

  function refreshExportInfo() {
    const { w, h } = exportSize();
    const fps = Number($("ssFps").value);
    const total = totalDuration();
    const frames = Math.round(total * fps);
    const bitrate = RENDER.bitrateFor(w, h, fps, state.preset);
    $("ssExportInfo").textContent = state.scenes.length
      ? w + "×" + h + " · " + fps + " FPS · " + frames + " frames · ~" +
        (bitrate / 1e6).toFixed(1) + " Mbps H.264 (yuv420p) + AAC · preset " +
        RENDER.PRESETS[state.preset].label
      : "Photo add korle export info ekhane dekhabe.";
    const warn = $("ssExportWarn");
    const missing = state.scenes.filter((s) => !VALID_ANIMS.has(s.animation)).length;
    let msg = "";
    if (missing) msg = "⚠️ " + missing + " scene e animation nai — animation na dile export hobe na.";
    else if (h >= 2160 && state.scenes.length > 60) msg = "⚠️ 4K + onek photo: render hobe, kintu memory beshi lagte pare. Problem hole 1080p try koro.";
    else if (h >= 2160) msg = "ℹ️ 4K render ektu somoy nibe — preview 480p/720p tei cholbe, final export 4K hobe.";
    else if (state.audio && state.caps && !state.caps.webCodecs) msg = "ℹ️ Ei browser e WebCodecs nai — fallback realtime recording hobe, audio shoho.";
    else if (state.audio && state.caps && state.caps.webCodecs && !state.caps.aac) msg = "⚠️ Ei browser e AAC audio encoding nai — MP4 te audio nao thakte pare.";
    warn.textContent = msg;
    warn.hidden = !msg;
  }

  function exportSize() {
    const res = Number($("ssResolution").value);
    const aspect = $("ssAspect").value;
    if (aspect === "9:16") return { w: res, h: Math.round(res * 16 / 9 / 2) * 2 };
    if (aspect === "1:1") return { w: res, h: res };
    return { w: Math.round(res * 16 / 9 / 2) * 2, h: res };
  }

  function refreshAll() {
    renderTimeline();
    refreshScenePanel();
    refreshWorkflow();
    refreshExportInfo();
    updateTransport();
    state.previewBitmapKey = ""; // force preview bitmap refresh
  }

  /* ---------------- preview player ---------------- */
  function previewSize() {
    const res = Number($("ssPreviewRes").value);
    const aspect = $("ssAspect").value;
    if (aspect === "9:16") return { w: res, h: Math.round(res * 16 / 9 / 2) * 2 };
    if (aspect === "1:1") return { w: res, h: res };
    return { w: Math.round(res * 16 / 9 / 2) * 2, h: res };
  }

  async function ensurePreviewBitmaps() {
    const { w, h } = previewSize();
    if (stage.width !== w || stage.height !== h) { stage.width = w; stage.height = h; }
    state.previewW = w; state.previewH = h;
    if (!state.scenes.length) { state.previewBitmaps = []; return; }
    // Only decode the current + next scene: unlimited image counts stay
    // memory-safe. The bitmap cache evicts older size buckets.
    const idx = currentSceneIndex();
    const needed = [idx, Math.min(idx + 1, state.scenes.length - 1)];
    const key = w + "x" + h + ":" + needed.join(",");
    if (key === state.previewBitmapKey) return;
    state.previewBitmapKey = key;
    if (state.previewBitmaps.length !== state.scenes.length) {
      state.previewBitmaps = new Array(state.scenes.length);
    }
    for (const i of needed) {
      state.previewBitmaps[i] = await getBitmap(state.scenes[i], w, h);
    }
  }

  function audioTimeFor(t) {
    if (!state.audio) return null;
    const offset = Number($("ssAudioOffset").value) || 0;
    const trimStart = Number($("ssTrimStart").value) || 0;
    const trimEnd = Number($("ssTrimEnd").value) || state.audio.duration;
    const trimDur = Math.max(0.05, trimEnd - trimStart);
    const local = t - offset;
    if (local < 0) return null;
    if ($("ssAudioLoop").checked) return trimStart + (local % trimDur);
    return local <= trimDur ? trimStart + local : null;
  }

  function syncAudio() {
    if (!state.audio) return;
    const at = audioTimeFor(state.time);
    if (!state.playing || at == null) {
      if (!audioEl.paused) audioEl.pause();
      return;
    }
    audioEl.volume = Number($("ssVolume").value) / 100;
    audioEl.playbackRate = state.speed;
    if (Math.abs(audioEl.currentTime - at) > 0.35) {
      try { audioEl.currentTime = at; } catch (e) {}
    }
    if (audioEl.paused) audioEl.play().catch(() => {});
  }

  function updateTransport() {
    const total = totalDuration();
    $("ssTimeNow").textContent = fmtTime(state.time);
    $("ssTimeTotal").textContent = fmtTime(total);
    $("ssSeek").value = total > 0 ? Math.round(state.time / total * 1000) : 0;
    $("ssPlayBtn").textContent = state.playing ? "⏸ Pause" : "▶ Play";
    const proj = project();
    let label = "No scenes yet";
    if (state.scenes.length) {
      let idx = state.scenes.length - 1;
      for (let i = 0; i < state.scenes.length; i++) {
        if (state.time < proj.starts[i] + state.scenes[i].duration) { idx = i; break; }
      }
      label = "Scene " + (idx + 1) + " / " + state.scenes.length + " · " + animLabel(state.scenes[idx].animation);
    }
    $("ssSceneIndicator").textContent = label;
  }

  async function drawPreview() {
    await ensurePreviewBitmaps();
    if (!state.scenes.length) {
      ctx.fillStyle = "#06222a";
      ctx.fillRect(0, 0, stage.width, stage.height);
      ctx.fillStyle = "#9fc4bd";
      ctx.font = "600 " + Math.round(stage.width * 0.028) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Photo add koro — preview ekhane cholbe 🎬", stage.width / 2, stage.height / 2);
      return;
    }
    ANIM.drawFrame(ctx, project(), state.previewBitmaps, stage.width, stage.height, state.time);
  }

  async function previewLoop(ts) {
    if (state.lastTs == null) state.lastTs = ts;
    const dt = Math.min((ts - state.lastTs) / 1000, 0.1);
    state.lastTs = ts;
    if (state.playing && state.scenes.length) {
      state.time += dt * state.speed;
      const total = totalDuration();
      if (state.time >= total) {
        state.time = total;
        state.playing = false;
        state.previewedFull = true;
        refreshWorkflow();
        setStatus("✅ Preview shesh — puro video ta dekha hoise. Ekhon Export koro 🎬");
      }
      syncAudio();
      updateTransport();
    }
    await drawPreview();
    requestAnimationFrame(previewLoop);
  }

  function setPlaying(play) {
    if (play && !state.scenes.length) { setStatus("Age photo add koro, tarpor Play dao."); return; }
    if (play && state.time >= totalDuration() - 0.01) state.time = 0;
    state.playing = play;
    syncAudio();
    updateTransport();
  }
  function seekTo(t) {
    state.time = Math.max(0, Math.min(t, totalDuration()));
    syncAudio();
    updateTransport();
  }
  function seekToScene(i) {
    const proj = project();
    if (proj.starts[i] != null) seekTo(proj.starts[i] + 0.001);
  }
  function currentSceneIndex() {
    const proj = project();
    for (let i = 0; i < state.scenes.length; i++) {
      if (state.time < proj.starts[i] + state.scenes[i].duration) return i;
    }
    return Math.max(0, state.scenes.length - 1);
  }

  /* ---------------- audio ---------------- */
  const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg)$/i;
  async function loadAudio(file) {
    if (!file) return;
    if (!AUDIO_EXT.test(file.name) && !file.type.startsWith("audio/")) {
      setStatus("⚠️ Ei audio format support kore na. MP3, WAV, M4A, AAC ba OGG file dao.");
      return;
    }
    setStatus("🎵 Audio load hocche: " + file.name + " …");
    try {
      const buf = await file.arrayBuffer();
      const actx = new (window.AudioContext || window.webkitAudioContext)();
      const decoded = await actx.decodeAudioData(buf.slice(0));
      actx.close().catch(() => {});
      if (state.audio) URL.revokeObjectURL(state.audio.url);
      const url = URL.createObjectURL(file);
      state.audio = {
        file, name: file.name, url,
        buffer: decoded, duration: decoded.duration,
        peaks: computePeaks(decoded, 240),
      };
      audioEl.src = url;
      $("ssAudioName").textContent = file.name;
      $("ssAudioInfo").textContent = "🎵 " + file.name + " · duration " + fmtTime(decoded.duration) +
        " (" + fmtDur(decoded.duration) + ") · " + decoded.sampleRate + " Hz";
      $("ssTrimStart").value = 0;
      $("ssTrimStart").max = decoded.duration;
      $("ssTrimEnd").value = Math.round(decoded.duration * 10) / 10;
      $("ssTrimEnd").max = decoded.duration;
      $("ssWaveform").hidden = false;
      $("ssAudioTrack").hidden = false;
      drawWaveform();
      refreshAll();
      setStatus("✅ Audio ready: " + file.name + " (" + fmtTime(decoded.duration) + ") — preview te video er sathe bajbe.");
    } catch (e) {
      setStatus("⚠️ Audio file ta porte parlam na — onno MP3/WAV file try koro.");
    }
  }
  function computePeaks(buffer, bars) {
    const ch = buffer.getChannelData(0);
    const block = Math.floor(ch.length / bars) || 1;
    const peaks = new Float32Array(bars);
    for (let i = 0; i < bars; i++) {
      let max = 0;
      const start = i * block;
      for (let j = 0; j < block; j += Math.max(1, Math.floor(block / 64))) {
        const v = Math.abs(ch[start + j] || 0);
        if (v > max) max = v;
      }
      peaks[i] = max;
    }
    return peaks;
  }
  function drawWaveformCanvas(canvas, peaks, trimStart, trimEnd, duration) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 600;
    const h = canvas.height;
    canvas.width = w * dpr;
    const g = canvas.getContext("2d");
    g.scale(dpr, 1);
    g.fillStyle = "#0a232b";
    g.fillRect(0, 0, w, h);
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const t = (i / peaks.length) * duration;
      const inTrim = t >= trimStart && t <= trimEnd;
      g.fillStyle = inTrim ? "#2ee6c8" : "rgba(159,196,189,0.35)";
      const bh = Math.max(2, peaks[i] * (h - 8));
      g.fillRect(i * barW + 0.5, (h - bh) / 2, Math.max(1, barW - 1), bh);
    }
  }
  function drawWaveform() {
    if (!state.audio) return;
    drawWaveformCanvas($("ssWaveform"), state.audio.peaks,
      Number($("ssTrimStart").value) || 0,
      Number($("ssTrimEnd").value) || state.audio.duration,
      state.audio.duration);
  }
  function drawAudioTrack() {
    const track = $("ssAudioTrack");
    if (!state.audio) { track.hidden = true; return; }
    track.hidden = false;
    drawWaveformCanvas($("ssAudioTrackCanvas"), state.audio.peaks,
      Number($("ssTrimStart").value) || 0,
      Number($("ssTrimEnd").value) || state.audio.duration,
      state.audio.duration);
  }
  function removeAudio() {
    if (state.audio) URL.revokeObjectURL(state.audio.url);
    state.audio = null;
    audioEl.pause();
    audioEl.removeAttribute("src");
    $("ssAudioName").textContent = "Kono audio nai";
    $("ssAudioInfo").textContent = "";
    $("ssWaveform").hidden = true;
    $("ssAudioTrack").hidden = true;
    refreshAll();
    setStatus("Audio bad deya hoise.");
  }
  function audioForExport() {
    if (!state.audio) return null;
    return {
      buffer: state.audio.buffer,
      volume: Number($("ssVolume").value) / 100,
      fadeIn: Number($("ssFadeIn").value) || 0,
      fadeOut: Number($("ssFadeOut").value) || 0,
      loop: $("ssAudioLoop").checked,
      trimStart: Number($("ssTrimStart").value) || 0,
      trimEnd: Number($("ssTrimEnd").value) || state.audio.duration,
      startOffset: Number($("ssAudioOffset").value) || 0,
    };
  }

  /* ---------------- export ---------------- */
  function setStageUI(state2) {
    const order = ["prepare", "frames", "encode", "audio", "finalize"];
    const current = state2.stage === "frames" ? "frames" : state2.stage;
    document.querySelectorAll(".stage-list li").forEach((li) => {
      const key = li.dataset.stage;
      const label = li.querySelector(".stage-state");
      let pct = null;
      if (key === "prepare") pct = state2.stage === "prepare" ? state2.overall / 0.05 : 1;
      else if (key === "frames") pct = state2.framePct;
      else if (key === "encode") pct = state2.encodePct;
      else if (key === "audio") pct = state2.stage === "audio" ? null : (["finalize", "done"].includes(state2.stage) ? 1 : 0);
      else if (key === "finalize") pct = state2.stage === "done" ? 1 : state2.stage === "finalize" ? 0.5 : 0;
      const active = (key === current) || (key === "encode" && state2.stage === "frames");
      li.classList.toggle("active", !!active && pct < 1);
      li.classList.toggle("done", pct >= 1);
      label.textContent = pct == null ? "…" : Math.round(Math.min(1, Math.max(0, pct)) * 100) + "%";
    });
    $("ssOverallBar").style.width = (state2.overall * 100).toFixed(1) + "%";
    $("ssOverallPct").textContent = Math.round(state2.overall * 100) + "%";
    $("ssProgressFrames").textContent = state2.framesDone + " / " + state2.totalFrames + " frames";
    $("ssProgressStats").textContent =
      "Render speed: " + state2.renderFps.toFixed(1) + " fps · Elapsed: " + fmtTime(state2.elapsed) +
      (state2.eta > 0 ? " · Baki: ~" + fmtTime(state2.eta) : "") +
      " · Engine: " + (state2.path === "webcodecs" ? "WebCodecs H.264" : "MediaRecorder (realtime fallback)");
  }

  async function exportNow(overrides) {
    const o = overrides || {};
    if (state.rendering) return null;
    if (!state.scenes.length) { setStatus("⚠️ Age photo add koro, tarpor export koro."); return null; }
    const missing = state.scenes.filter((s) => !VALID_ANIMS.has(s.animation));
    if (missing.length) {
      setStatus("⛔ Export blocked: " + missing.length + " scene e animation nai. Proti photo te animation thakte hobe — 'Regenerate All Animations' click koro.");
      refreshExportInfo();
      return null;
    }
    const size = o.width && o.height ? { w: o.width, h: o.height } : exportSize();
    const fps = o.fps || Number($("ssFps").value);
    const preset = o.preset || state.preset;

    state.rendering = true;
    state.cancelToken = { cancelled: false };
    setPlaying(false);
    $("ssExportBtn").disabled = true;
    $("ssExportBtn").textContent = "⏺ Rendering…";
    $("ssCancelBtn").hidden = false;
    $("ssProgressPanel").hidden = false;
    $("ssDownloadSlot").innerHTML = "";
    setStatus("🎬 Rendering shuru — " + size.w + "×" + size.h + " @ " + fps + "fps, " +
      RENDER.PRESETS[preset].label + " preset. Tab ta khola rakho, UI responsive thakbe.");

    try {
      // Stream bitmaps scene-by-scene (current + next only) so projects
      // with hundreds of images never hold every bitmap in memory.
      const proj = project();
      const bitmaps = new Array(state.scenes.length);
      const loaded = new Set();
      const bitmapProvider = async (t) => {
        let idx = state.scenes.length - 1;
        for (let i = 0; i < state.scenes.length; i++) {
          if (t < proj.starts[i] + state.scenes[i].duration) { idx = i; break; }
        }
        for (const i of [idx, Math.min(idx + 1, state.scenes.length - 1)]) {
          if (!bitmaps[i]) { bitmaps[i] = await getBitmap(state.scenes[i], size.w, size.h); loaded.add(i); }
        }
        for (const i of [...loaded]) {
          if (i < idx - 1) { bitmaps[i] = undefined; loaded.delete(i); }
        }
      };
      await bitmapProvider(0);
      setStageUI({ stage: "prepare", overall: 0.05, framesDone: 0, totalFrames: Math.round(totalDuration() * fps), framePct: 0, encodePct: 0, renderFps: 0, elapsed: 0, eta: 0, path: "webcodecs" });
      if (state.cancelToken.cancelled) throw new Error("cancelled");
      const result = await RENDER.exportVideo({
        project: proj, bitmaps, bitmapProvider,
        width: size.w, height: size.h, fps, preset,
        audio: audioForExport(),
        cancelToken: state.cancelToken,
        onProgress: setStageUI,
      });
      const url = URL.createObjectURL(result.blob);
      const name = "magic-motion-studio-" + size.h + "p-" + fps + "fps." + result.ext;
      const slot = $("ssDownloadSlot");
      slot.innerHTML = "";
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.className = "download-btn";
      a.textContent = "⬇️ Download MP4 — " + name + " (" + (result.blob.size / 1024 / 1024).toFixed(2) + " MB)";
      if (result.ext !== "mp4") a.textContent = "⬇️ Download " + result.ext.toUpperCase() + " — " + name + " (" + (result.blob.size / 1024 / 1024).toFixed(2) + " MB)";
      slot.appendChild(a);
      const info = document.createElement("p");
      info.className = "export-note";
      info.textContent = result.path === "webcodecs"
        ? "✅ MP4 H.264 (" + result.codec + ", yuv420p)" + (result.audioIncluded ? " + AAC audio" : "") +
          " · " + result.frames + " frames render hoise " + result.seconds.toFixed(1) + "s e (" +
          result.renderFps.toFixed(0) + " fps)" + (result.hardwarePreferred ? " · hardware encoder preferred" : " · software encoder")
        : "✅ " + result.ext.toUpperCase() + " ready (fallback realtime recording, " + result.seconds.toFixed(0) + "s)" +
          (result.audioIncluded ? " · audio shoho" : "");
      if (result.audioDropped) info.textContent += " ⚠️ Audio add kora jay nai ei browser e.";
      slot.appendChild(info);
      a.click();
      setStatus("✅ Render shesh! Download shuru hoise — Facebook/YouTube e upload dite paro.");
      document.querySelectorAll("#ssWorkflow li").forEach((li) => {
        if (li.dataset.step === "export") li.classList.add("done");
      });
      return result;
    } catch (e) {
      if (e && e.message === "cancelled") setStatus("✖ Render cancel kora hoise. Kono file banano hoy nai.");
      else setStatus("⚠️ Render fail hoise: " + (e && e.message ? e.message : e) + " — resolution komiye ba Chrome/Edge diye try koro.");
      return null;
    } finally {
      state.rendering = false;
      $("ssExportBtn").disabled = false;
      $("ssExportBtn").textContent = "🎬 Render MP4 Video";
      $("ssCancelBtn").hidden = true;
    }
  }

  /* ---------------- demo project ---------------- */
  function makeDemoImage(i, w, h) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    const hues = [[11, 59, 77], [18, 128, 138], [245, 185, 66], [20, 184, 166], [124, 58, 237], [219, 39, 119],
      [2, 132, 199], [22, 163, 74], [234, 88, 12], [79, 70, 229], [13, 148, 136], [190, 24, 93],
      [8, 145, 178], [202, 138, 4], [147, 51, 234], [225, 29, 72], [5, 150, 105], [37, 99, 235],
      [217, 119, 6], [13, 84, 43]];
    const [r, gg, b] = hues[i % hues.length];
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "rgb(" + r + "," + gg + "," + b + ")");
    grad.addColorStop(1, "rgb(" + Math.round(r * 0.35) + "," + Math.round(gg * 0.35) + "," + Math.round(b * 0.5) + ")");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    // sun/moon + hills + stars, varied per scene
    let seed = 1000 + i * 77;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    g.fillStyle = "rgba(255,255,255,0.9)";
    for (let s = 0; s < 90; s++) { g.globalAlpha = 0.3 + rnd() * 0.7; g.beginPath(); g.arc(rnd() * w, rnd() * h * 0.5, 1 + rnd() * 2, 0, 7); g.fill(); }
    g.globalAlpha = 1;
    const sx = w * (0.25 + rnd() * 0.5), sy = h * (0.3 + rnd() * 0.25);
    const sun = g.createRadialGradient(sx, sy, 8, sx, sy, w * 0.28);
    sun.addColorStop(0, "rgba(255,236,170,0.95)");
    sun.addColorStop(0.3, "rgba(251,191,36,0.45)");
    sun.addColorStop(1, "rgba(251,191,36,0)");
    g.fillStyle = sun; g.fillRect(0, 0, w, h);
    g.fillStyle = "#ffe9a8";
    g.beginPath(); g.arc(sx, sy, h * 0.09, 0, 7); g.fill();
    for (let layer = 0; layer < 3; layer++) {
      g.fillStyle = "rgba(4,33,30," + (0.45 + layer * 0.22) + ")";
      g.beginPath(); g.moveTo(0, h);
      const baseY = h * (0.62 + layer * 0.11);
      for (let x = 0; x <= w; x += 18) {
        g.lineTo(x, baseY + Math.sin(x / (w * 0.16) + i + layer * 2) * h * 0.045);
      }
      g.lineTo(w, h); g.closePath(); g.fill();
    }
    g.fillStyle = "rgba(255,255,255,0.92)";
    g.font = "800 " + Math.round(h * 0.075) + "px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillText("Scene " + (i + 1), w / 2, h * 0.9);
    return new Promise((resolve) => c.toBlob((blob) => {
      resolve(new File([blob], "demo-scene-" + (i + 1) + ".png", { type: "image/png" }));
    }, "image/png"));
  }
  async function loadDemoProject(count, secondsEach) {
    const n = count || 6;
    const files = [];
    for (let i = 0; i < n; i++) files.push(await makeDemoImage(i, 1280, 720));
    const added = addScenes(files);
    if (secondsEach) added.forEach((s) => { s.duration = secondsEach; });
    refreshAll();
    return added;
  }
  function makeDemoAudio(seconds) {
    // Small generated WAV tone/melody for testing the audio path.
    const sampleRate = 44100;
    const frames = Math.floor(seconds * sampleRate);
    const data = new Float32Array(frames);
    const notes = [261.63, 329.63, 392.0, 523.25, 392.0, 329.63];
    for (let i = 0; i < frames; i++) {
      const t = i / sampleRate;
      const note = notes[Math.floor(t * 2) % notes.length];
      const env = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 0.25);
      data[i] = Math.sin(t * Math.PI * 2 * note) * 0.32 * env + Math.sin(t * Math.PI * 2 * note * 2) * 0.08 * env;
    }
    const buffer = new ArrayBuffer(44 + frames * 2);
    const v = new DataView(buffer);
    const wstr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    wstr(0, "RIFF"); v.setUint32(4, 36 + frames * 2, true); wstr(8, "WAVEfmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    wstr(36, "data"); v.setUint32(40, frames * 2, true);
    for (let i = 0; i < frames; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 32767, true);
    return new File([buffer], "demo-music.wav", { type: "audio/wav" });
  }

  /* ---------------- capabilities panel ---------------- */
  async function refreshCapabilities() {
    const { w, h } = exportSize();
    const fps = Number($("ssFps").value);
    const caps = await RENDER.capabilities(w, h, fps);
    state.caps = caps;
    const row = (ok, label, detail) =>
      '<li class="' + (ok ? "cap-ok" : "cap-no") + '">' + (ok ? "✅" : "❌") + " " + label +
      (detail ? ' <span class="cap-detail">' + detail + "</span>" : "") + "</li>";
    $("ssCapList").innerHTML =
      row(caps.webCodecs, "WebCodecs encoder", caps.webCodecs ? "" : "fallback lagbe") +
      row(caps.h264, "H.264 (avc1, yuv420p)", caps.h264 ? caps.h264Codec + " @ " + w + "×" + h : "not supported") +
      row(caps.powerEfficient === true, "Hardware-accelerated encode",
        caps.powerEfficient === true ? "browser reports power-efficient"
          : caps.powerEfficient === false ? "browser reports NOT power-efficient (software encode)"
          : "browser did not report") +
      row(caps.aac, "AAC audio encoding", caps.aac ? "mp4a.40.2" : "audio may be dropped") +
      row(caps.offscreenCanvas, "OffscreenCanvas", "") +
      row(!!caps.mediaRecorderMime, "MediaRecorder fallback", caps.mediaRecorderMime || "none");
    refreshExportInfo();
  }

  /* ---------------- wiring ---------------- */
  function fillSelects() {
    $("ssAnimation").innerHTML = ANIM.ANIMATIONS
      .map((a) => '<option value="' + a.id + '">' + a.label + "</option>").join("");
    $("ssTransition").innerHTML = ANIM.TRANSITIONS
      .map((t) => '<option value="' + t.id + '">' + t.label + "</option>").join("");
  }

  function wire() {
    fillSelects();

    $("ssAddPhotosBtn").addEventListener("click", () => $("ssPhotoInput").click());
    $("ssPhotoInput").addEventListener("change", (e) => { addScenes(e.target.files); e.target.value = ""; });
    const strip = $("ssTimeline");
    ["dragenter", "dragover"].forEach((ev) => strip.addEventListener(ev, (e) => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault();
    }));
    strip.addEventListener("drop", (e) => {
      if (e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); addScenes(e.dataTransfer.files); }
    });

    $("ssDemoProjectBtn").addEventListener("click", async () => {
      await loadDemoProject(6, 4);
      setStatus("🌄 Demo project ready — 6 scene, alada animation shoho. Play diye preview dekho.");
    });
    $("ssClearBtn").addEventListener("click", () => {
      state.scenes.forEach((s) => { URL.revokeObjectURL(s.thumbUrl); dropSceneBitmaps(s.id); });
      state.scenes = []; state.selectedId = null; state.time = 0; setPlaying(false);
      refreshAll();
      setStatus("Sob scene muche fela hoise.");
    });
    $("ssRandomizeBtn").addEventListener("click", () => {
      state.animDeck = [];
      assignAnimations(state.scenes, true);
      state.scenes.forEach((sc, i) => { sc.variant = (sc.variant || 0) + 100 + i; });
      refreshAll();
      setStatus("🎲 Sob scene e notun random animation boshe gese.");
    });
    $("ssRegenerateAllBtn").addEventListener("click", () => {
      state.animDeck = [];
      assignAnimations(state.scenes, true);
      state.scenes.forEach((sc, i) => { sc.variant = (sc.variant || 0) + 100 + i; });
      refreshAll();
      setStatus("🔀 Regenerate hoise — proti scene e alada animation.");
    });
    $("ssRandomizeOneBtn").addEventListener("click", () => {
      const s = selectedScene();
      if (!s) return;
      s.animation = nextAutoAnimation(s.animation);
      s.variant = (s.variant || 0) + 7;
      refreshAll();
    });
    $("ssZoomInBtn").addEventListener("click", () => { state.pxPerSec = Math.min(90, state.pxPerSec * 1.3); renderTimeline(); });
    $("ssZoomOutBtn").addEventListener("click", () => { state.pxPerSec = Math.max(8, state.pxPerSec / 1.3); renderTimeline(); });

    $("ssDuration").addEventListener("input", (e) => {
      const s = selectedScene(); if (!s) return;
      s.duration = Number(e.target.value);
      $("ssDurationOut").textContent = fmtDur(s.duration);
      $("ssDurationNum").value = s.duration;
      renderTimeline(); refreshExportInfo(); updateTransport();
    });
    $("ssDurationNum").addEventListener("change", (e) => {
      const s = selectedScene(); if (!s) return;
      // No low cap: a scene may run minutes if the user wants.
      s.duration = Math.max(0.1, Math.min(3600, Number(e.target.value) || 4));
      e.target.value = s.duration;
      $("ssDuration").value = Math.min(60, s.duration);
      $("ssDurationOut").textContent = fmtDur(s.duration);
      renderTimeline(); refreshExportInfo(); updateTransport();
      setStatus("Scene duration " + fmtDur(s.duration) + " — total " + fmtTime(totalDuration()) + ".");
    });
    $("ssAnimation").addEventListener("change", (e) => {
      const s = selectedScene(); if (!s) return;
      s.animation = e.target.value;
      refreshAll();
    });
    $("ssTransition").addEventListener("change", (e) => {
      const s = selectedScene(); if (!s) return;
      s.transition = e.target.value;
      renderTimeline();
    });
    $("ssTransitionDur").addEventListener("input", (e) => {
      const s = selectedScene(); if (!s) return;
      s.transitionDuration = Number(e.target.value);
      $("ssTransitionDurOut").textContent = fmtDur(s.transitionDuration);
    });
    $("ssApplyAnimAllBtn").addEventListener("click", () => {
      const s = selectedScene(); if (!s) return;
      state.scenes.forEach((x) => { x.animation = s.animation; });
      refreshAll();
    });
    $("ssApplyTransAllBtn").addEventListener("click", () => {
      const s = selectedScene(); if (!s) return;
      state.scenes.forEach((x) => { x.transition = s.transition; x.transitionDuration = s.transitionDuration; });
      refreshAll();
    });
    $("ssApplyDurAllBtn").addEventListener("click", () => {
      const d = Math.max(0.1, Math.min(3600, Number($("ssAllDuration").value) || 4));
      state.scenes.forEach((x) => { x.duration = d; });
      refreshAll();
      setStatus("Sob scene duration " + fmtDur(d) + " kore deya hoise. Total " + fmtTime(totalDuration()) + ".");
    });
    $("ssDistributeBtn").addEventListener("click", () => {
      if (!state.scenes.length) return;
      const target = Math.max(1, Number($("ssTotalTarget").value) || 58);
      const each = Math.max(0.1, Math.min(3600, target / state.scenes.length));
      state.scenes.forEach((x) => { x.duration = Math.round(each * 10) / 10; });
      refreshAll();
      setStatus("Duration auto-distribute hoise — total ~" + fmtTime(totalDuration()) + ".");
    });
    $("ssFitAudioBtn").addEventListener("click", () => {
      if (!state.audio) { setStatus("Age audio upload koro, tarpor fit koro."); return; }
      if (!state.scenes.length) return;
      const trimDur = (Number($("ssTrimEnd").value) || state.audio.duration) - (Number($("ssTrimStart").value) || 0);
      const target = Math.max(1, trimDur + (Number($("ssAudioOffset").value) || 0));
      const each = Math.max(0.1, Math.min(3600, target / state.scenes.length));
      state.scenes.forEach((x) => { x.duration = Math.round(each * 100) / 100; });
      refreshAll();
      setStatus("🎵 Video length audio er sathe milano hoise — total " + fmtTime(totalDuration()) + ".");
    });

    // transport
    $("ssPlayBtn").addEventListener("click", () => setPlaying(!state.playing));
    $("ssStopBtn").addEventListener("click", () => { setPlaying(false); seekTo(0); });
    $("ssRestartBtn").addEventListener("click", () => { seekTo(0); setPlaying(true); });
    $("ssPrevBtn").addEventListener("click", () => seekToScene(Math.max(0, currentSceneIndex() - 1)));
    $("ssNextBtn").addEventListener("click", () => seekToScene(Math.min(state.scenes.length - 1, currentSceneIndex() + 1)));
    $("ssSpeed").addEventListener("change", (e) => { state.speed = Number(e.target.value); syncAudio(); });
    $("ssSeek").addEventListener("input", (e) => {
      seekTo(Number(e.target.value) / 1000 * totalDuration());
    });
    $("ssFullscreenBtn").addEventListener("click", () => {
      const wrap = $("ssPreviewWrap");
      if (document.fullscreenElement) document.exitFullscreen();
      else if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
    });

    // audio
    const pickAudio = () => $("ssAudioInput").click();
    $("ssAudioUploadBtn").addEventListener("click", pickAudio);
    $("ssAudioReplaceBtn").addEventListener("click", pickAudio);
    $("ssAudioDrop").addEventListener("click", pickAudio);
    $("ssAudioDrop").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickAudio(); } });
    ["dragenter", "dragover"].forEach((ev) => $("ssAudioDrop").addEventListener(ev, (e) => { e.preventDefault(); $("ssAudioDrop").classList.add("drag-over"); }));
    ["dragleave", "drop"].forEach((ev) => $("ssAudioDrop").addEventListener(ev, (e) => { e.preventDefault(); $("ssAudioDrop").classList.remove("drag-over"); }));
    $("ssAudioDrop").addEventListener("drop", (e) => {
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadAudio(f);
    });
    $("ssAudioInput").addEventListener("change", (e) => { loadAudio(e.target.files[0]); e.target.value = ""; });
    $("ssAudioRemoveBtn").addEventListener("click", removeAudio);
    $("ssAudioPlayBtn").addEventListener("click", () => {
      if (!state.audio) { setStatus("Age audio upload koro."); return; }
      if (audioEl.paused) {
        audioEl.volume = Number($("ssVolume").value) / 100;
        audioEl.currentTime = Number($("ssTrimStart").value) || 0;
        audioEl.play().catch(() => {});
        $("ssAudioPlayBtn").textContent = "⏸ Audio bondho";
      } else {
        audioEl.pause();
        $("ssAudioPlayBtn").textContent = "▶ Audio shuno";
      }
    });
    $("ssVolume").addEventListener("input", (e) => {
      $("ssVolumeOut").textContent = e.target.value + "%";
      audioEl.volume = Number(e.target.value) / 100;
    });
    ["ssTrimStart", "ssTrimEnd"].forEach((id) => $(id).addEventListener("change", () => { drawWaveform(); drawAudioTrack(); }));
    $("ssAudioOffset").addEventListener("change", () => syncAudio());

    // export settings
    document.querySelectorAll(".preset-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("active", b === btn));
        state.preset = btn.dataset.preset;
        refreshExportInfo();
      });
    });
    ["ssResolution", "ssAspect", "ssFps"].forEach((id) =>
      $(id).addEventListener("change", () => { refreshExportInfo(); refreshCapabilities(); state.previewBitmapKey = ""; }));
    $("ssPreviewRes").addEventListener("change", () => { state.previewBitmapKey = ""; });
    $("ssExportBtn").addEventListener("click", () => exportNow());
    $("ssCancelBtn").addEventListener("click", () => {
      if (state.cancelToken) state.cancelToken.cancelled = true;
      setStatus("Render cancel hocche…");
    });

    // mode tabs
    const setMode = (slideshow) => {
      $("slideshowMode").hidden = !slideshow;
      $("ssWorkflow").hidden = !slideshow;
      $("effectsMode").hidden = slideshow;
      $("tabSlideshow").classList.toggle("active", slideshow);
      $("tabEffects").classList.toggle("active", !slideshow);
      $("tabSlideshow").setAttribute("aria-selected", slideshow);
      $("tabEffects").setAttribute("aria-selected", !slideshow);
      if (window.MagicEffects) window.MagicEffects.setActive(!slideshow);
      if (!slideshow) setPlaying(false);
    };
    $("tabSlideshow").addEventListener("click", () => setMode(true));
    $("tabEffects").addEventListener("click", () => setMode(false));
    window.MMSetMode = setMode;
  }

  wire();
  refreshAll();
  refreshCapabilities();
  requestAnimationFrame(previewLoop);

  /* Public API (also used by automated tests/benchmarks). */
  window.MMSlideshow = {
    state, addScenes, loadDemoProject, loadAudio, makeDemoAudio, makeDemoImage,
    exportNow, project, totalDuration, setPlaying, seekTo, refreshAll,
    getBitmaps, drawPreview,
  };
})();
