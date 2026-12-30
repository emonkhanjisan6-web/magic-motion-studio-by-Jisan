/* © 2026 Jisan Khan — MIT License. Facebook: @emonkhanjisan6. Keep this credit when redistributing. */
"use strict";
/* Magic Motion Studio by Jisan — photo/video magic motion effects, 100% in-browser. */

const $ = (id) => document.getElementById(id);

/* roundRect fallback for older browsers */
if (typeof CanvasRenderingContext2D !== "undefined" && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
    return this;
  };
}

const stage = $("stage");
const ctx = stage.getContext("2d");
const buffer = document.createElement("canvas");
const bctx = buffer.getContext("2d");

const state = {
  effect: "zoom",
  speed: 1,
  intensity: 0.6,
  playing: true,
  time: 0,          // accumulated animation seconds
  lastTs: null,
  mediaType: "demo", // demo | image | video
  image: null,
  video: null,
  objectUrl: null,
  recording: false,
};

/* ---------------- Demo scene (generated landscape) ---------------- */
function makeDemoScene() {
  const c = document.createElement("canvas");
  c.width = 1600; c.height = 900;
  const g = c.getContext("2d");

  const sky = g.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, "#0b3b4d");
  sky.addColorStop(0.45, "#12808a");
  sky.addColorStop(0.75, "#f5b942");
  sky.addColorStop(1, "#f59e0b");
  g.fillStyle = sky;
  g.fillRect(0, 0, 1600, 900);

  // stars
  g.fillStyle = "rgba(255,255,255,0.85)";
  let seed = 42;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 140; i++) {
    const x = rnd() * 1600, y = rnd() * 380, r = rnd() * 1.8 + 0.4;
    g.globalAlpha = 0.25 + rnd() * 0.75;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;

  // sun with glow
  const sun = g.createRadialGradient(800, 560, 10, 800, 560, 340);
  sun.addColorStop(0, "rgba(255,236,170,0.95)");
  sun.addColorStop(0.25, "rgba(251,191,36,0.55)");
  sun.addColorStop(1, "rgba(251,191,36,0)");
  g.fillStyle = sun;
  g.fillRect(380, 140, 840, 840);
  g.fillStyle = "#ffe9a8";
  g.beginPath(); g.arc(800, 560, 78, 0, Math.PI * 2); g.fill();

  // hills (back to front)
  const hill = (baseY, amp, color, phase) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, 900);
    for (let x = 0; x <= 1600; x += 16) {
      const y = baseY + Math.sin(x / 260 + phase) * amp + Math.sin(x / 97 + phase * 2) * amp * 0.35;
      g.lineTo(x, y);
    }
    g.lineTo(1600, 900);
    g.closePath();
    g.fill();
  };
  hill(600, 46, "#0e5a52", 1.2);
  hill(680, 40, "#0a463f", 3.4);
  hill(770, 34, "#06302c", 5.1);

  // trees silhouettes
  g.fillStyle = "#04211e";
  const tree = (x, y, s) => {
    g.fillRect(x - 3 * s, y - 26 * s, 6 * s, 26 * s);
    for (let i = 0; i < 3; i++) {
      const w = (34 - i * 8) * s, top = y - (30 + i * 20) * s;
      g.beginPath();
      g.moveTo(x - w / 2, top + 26 * s);
      g.lineTo(x + w / 2, top + 26 * s);
      g.lineTo(x, top);
      g.closePath(); g.fill();
    }
  };
  [[140, 800, 1.5], [250, 830, 1.1], [1350, 815, 1.4], [1470, 845, 1.0], [520, 855, 0.9], [1080, 850, 1.0]]
    .forEach(([x, y, s]) => tree(x, y, s));

  // river reflection path
  const river = g.createLinearGradient(0, 700, 0, 900);
  river.addColorStop(0, "rgba(46,230,200,0.0)");
  river.addColorStop(1, "rgba(46,230,200,0.28)");
  g.fillStyle = river;
  g.beginPath();
  g.moveTo(740, 700); g.lineTo(860, 700); g.lineTo(980, 900); g.lineTo(620, 900);
  g.closePath(); g.fill();

  return c;
}
const demoScene = makeDemoScene();

/* ---------------- Sparkle particles ---------------- */
const particles = Array.from({ length: 110 }, (_, i) => {
  const r = (n) => {
    const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  return {
    x: r(1), y: r(2), size: 1 + r(3) * 2.6,
    phase: r(4) * Math.PI * 2, drift: 0.004 + r(5) * 0.012,
    gold: r(6) > 0.45,
  };
});

/* ---------------- Helpers ---------------- */
const pingpong = (t) => { const p = t % 2; return p < 1 ? p : 2 - p; };
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function currentSource() {
  if (state.mediaType === "image" && state.image) return state.image;
  if (state.mediaType === "video" && state.video) return state.video;
  return demoScene;
}
function sourceSize(src) {
  return {
    w: src.videoWidth || src.naturalWidth || src.width,
    h: src.videoHeight || src.naturalHeight || src.height,
  };
}

/* Draw source cover-fit into the buffer canvas. */
function renderBase() {
  const src = currentSource();
  const { w: sw, h: sh } = sourceSize(src);
  if (!sw || !sh) return false;
  const W = buffer.width, H = buffer.height;
  const scale = Math.max(W / sw, H / sh);
  const dw = sw * scale, dh = sh * scale;
  bctx.filter = "none";
  bctx.globalAlpha = 1;
  bctx.fillStyle = "#000";
  bctx.fillRect(0, 0, W, H);
  try { bctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh); }
  catch (e) { return false; }
  return true;
}

function drawBufferTransformed(scale, tx, ty, rot, scaleX, skewY) {
  const W = stage.width, H = stage.height;
  ctx.save();
  ctx.translate(W / 2 + tx, H / 2 + ty);
  ctx.rotate(rot || 0);
  ctx.transform(scaleX == null ? 1 : scaleX, skewY || 0, 0, 1, 0, 0);
  ctx.scale(scale, scale);
  ctx.drawImage(buffer, -W / 2, -H / 2, W, H);
  ctx.restore();
}

function vignette(strength) {
  const W = stage.width, H = stage.height;
  const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(0,0,0," + strength + ")");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

/* ---------------- Effects ---------------- */
function applyEffect(t) {
  const W = stage.width, H = stage.height;
  const I = state.intensity;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.filter = "none";
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";

  switch (state.effect) {
    case "zoom": {
      const s = 1.04 + pingpong(t * 0.14) * 0.30 * (0.3 + I);
      drawBufferTransformed(s, Math.sin(t * 0.11) * 14 * I, Math.cos(t * 0.09) * 10 * I, 0);
      vignette(0.35);
      break;
    }
    case "pan": {
      const range = W * 0.09 * (0.3 + I);
      drawBufferTransformed(1.22, Math.sin(t * 0.35) * range, Math.sin(t * 0.21) * H * 0.02 * I, 0);
      vignette(0.3);
      break;
    }
    case "tilt": {
      const a = Math.sin(t * 0.7);
      const b = Math.cos(t * 0.53);
      drawBufferTransformed(
        1.14 + Math.abs(a) * 0.05 * I,
        a * W * 0.02 * I, b * H * 0.015 * I,
        a * 0.035 * (0.3 + I),
        1 - Math.abs(a) * 0.16 * (0.3 + I),
        b * 0.05 * I
      );
      // moving light sheen
      const sheen = ctx.createLinearGradient(0, 0, W, H);
      const p = 0.5 + a * 0.35;
      sheen.addColorStop(Math.max(0, p - 0.25), "rgba(255,255,255,0)");
      sheen.addColorStop(p, "rgba(255,255,255," + (0.10 + 0.12 * I) + ")");
      sheen.addColorStop(Math.min(1, p + 0.25), "rgba(255,255,255,0)");
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, W, H);
      vignette(0.4);
      break;
    }
    case "wave": {
      const strips = 36;
      const stripH = H / strips;
      const amp = (4 + 26 * I);
      ctx.filter = "saturate(1.25) hue-rotate(" + (Math.sin(t * 0.4) * 14 * I) + "deg)";
      for (let i = 0; i < strips; i++) {
        const y = i * stripH;
        const off = Math.sin(y / 55 + t * 2.2) * amp * (0.35 + 0.65 * (i / strips));
        ctx.drawImage(buffer, 0, y, W, stripH + 1, off, y, W, stripH + 1);
      }
      ctx.filter = "none";
      // dreamy teal/gold wash
      const wash = ctx.createLinearGradient(0, 0, 0, H);
      wash.addColorStop(0, "rgba(46,230,200,0.10)");
      wash.addColorStop(1, "rgba(251,191,36,0.12)");
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, W, H);
      vignette(0.3);
      break;
    }
    case "glitch": {
      const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 2.4), 3); // pulse
      const amount = (0.25 + I) * beat;
      drawBufferTransformed(1.05 + beat * 0.03 * I, 0, 0, 0);
      if (amount > 0.04) {
        // RGB-shifted copies
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = 0.45 * amount;
        ctx.filter = "hue-rotate(90deg) saturate(2)";
        ctx.drawImage(buffer, -14 * amount, 0, W, H);
        ctx.filter = "hue-rotate(-90deg) saturate(2)";
        ctx.drawImage(buffer, 14 * amount, 0, W, H);
        ctx.filter = "none";
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
        // slice displacement (deterministic per beat frame)
        const frame = Math.floor(t * 14);
        for (let i = 0; i < 9; i++) {
          const r = Math.abs(Math.sin(frame * 91.7 + i * 47.3)) ;
          const y = r * H;
          const h = 6 + r * 34;
          const off = (Math.sin(frame * 31.1 + i * 17.9)) * 60 * amount;
          ctx.drawImage(buffer, 0, y, W, h, off, y, W, h);
        }
      }
      // scanlines
      ctx.fillStyle = "rgba(0,0,0,0.16)";
      for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
      vignette(0.45);
      break;
    }
    case "sparkle": {
      const s = 1.05 + pingpong(t * 0.1) * 0.16 * (0.3 + I);
      drawBufferTransformed(s, 0, Math.sin(t * 0.16) * 8 * I, 0);
      ctx.save();
      for (const p of particles) {
        const yy = ((p.y - t * p.drift) % 1 + 1) % 1;
        const x = p.x * W + Math.sin(t * 0.8 + p.phase) * 12;
        const y = yy * H;
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.2 + p.phase));
        const r = p.size * (0.7 + I) * tw * (W / 1280 + 0.4);
        ctx.globalAlpha = tw * (0.35 + 0.65 * I);
        ctx.fillStyle = p.gold ? "#fbbf24" : "#a7f3ea";
        ctx.shadowColor = p.gold ? "#f59e0b" : "#2ee6c8";
        ctx.shadowBlur = 12 * tw;
        // 4-point star
        ctx.beginPath();
        ctx.moveTo(x, y - r * 2.4);
        ctx.quadraticCurveTo(x, y, x + r * 2.4, y);
        ctx.quadraticCurveTo(x, y, x, y + r * 2.4);
        ctx.quadraticCurveTo(x, y, x - r * 2.4, y);
        ctx.quadraticCurveTo(x, y, x, y - r * 2.4);
        ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      vignette(0.3);
      break;
    }
    case "kaleidoscope": {
      const segments = 8;
      const cx = W / 2, cy = H / 2;
      const radius = Math.hypot(W, H) / 2;
      const rot = t * 0.18 * (0.4 + I);
      const zoomK = 0.85 + pingpong(t * 0.12) * 0.35 * (0.3 + I);
      ctx.filter = "saturate(1.35)";
      for (let i = 0; i < segments; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot + (i * Math.PI * 2) / segments);
        if (i % 2 === 1) ctx.scale(1, -1);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, radius, -Math.PI / segments, Math.PI / segments);
        ctx.closePath();
        ctx.clip();
        const dw = W * zoomK, dh = H * zoomK;
        ctx.drawImage(buffer, -dw * 0.15, -dh / 2, dw, dh);
        ctx.restore();
      }
      ctx.filter = "none";
      vignette(0.5);
      break;
    }
    case "neon": {
      const hue = Math.sin(t * 0.55) * 55 * (0.3 + I);
      // blurred glow copy underneath
      ctx.filter = "blur(26px) saturate(2.4) hue-rotate(" + hue + "deg)";
      ctx.globalAlpha = 0.85;
      drawBufferTransformed(1.12, 0, 0, 0);
      ctx.globalAlpha = 1;
      // sharp copy with color flow
      ctx.filter = "saturate(" + (1.35 + 0.7 * I) + ") contrast(1.12) hue-rotate(" + hue + "deg)";
      const s = 1.04 + pingpong(t * 0.13) * 0.14 * (0.3 + I);
      drawBufferTransformed(s, 0, 0, Math.sin(t * 0.3) * 0.01);
      ctx.filter = "none";
      // neon edge glow frame
      ctx.save();
      ctx.strokeStyle = "hsla(" + (170 + hue) + ", 95%, 65%, " + (0.35 + 0.4 * I) + ")";
      ctx.lineWidth = 6;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 28;
      ctx.strokeRect(5, 5, W - 10, H - 10);
      ctx.restore();
      vignette(0.35);
      break;
    }
    default:
      ctx.drawImage(buffer, 0, 0, W, H);
  }
}

/* ---------------- Text overlay ---------------- */
function drawText(t) {
  const raw = $("overlayText").value.trim();
  if (!raw) return;
  const anim = $("textAnim").value;
  const pos = $("textPos").value;
  const size = Number($("textSize").value) * (stage.width / 1280 + 0.25);
  const W = stage.width, H = stage.height;

  let text = raw;
  let alpha = 1;
  let xOff = 0;
  const cycle = 4; // seconds per loop
  const phase = (t % cycle) / cycle;

  if (anim === "fade") {
    alpha = phase < 0.18 ? phase / 0.18 : phase > 0.82 ? (1 - phase) / 0.18 : 1;
  } else if (anim === "slide") {
    const enter = clamp01(phase / 0.22);
    const exit = clamp01((phase - 0.82) / 0.18);
    xOff = (1 - enter) * -W * 0.45 + exit * W * 0.45;
    alpha = Math.min(enter, 1 - exit) || (phase > 0.22 && phase < 0.82 ? 1 : alpha);
    if (phase >= 0.22 && phase <= 0.82) alpha = 1;
  } else if (anim === "typewriter") {
    const chars = Math.floor(clamp01(phase / 0.6) * raw.length);
    text = raw.slice(0, Math.max(chars, phase > 0.02 ? 1 : 0));
    if (phase > 0.92) alpha = (1 - phase) / 0.08;
    if (!text) return;
  }

  const y = pos === "top" ? H * 0.13 : pos === "center" ? H * 0.52 : H * 0.88;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.font = "800 " + size + "px 'Segoe UI', 'Nirmala UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const tw = ctx.measureText(text).width;
  const padX = size * 0.55, padY = size * 0.34;
  const boxW = Math.min(tw + padX * 2, W * 0.94);
  const boxH = size + padY * 2;
  const bx = W / 2 + xOff - boxW / 2;
  const by = y - boxH / 2;
  ctx.fillStyle = "rgba(4, 26, 31, 0.55)";
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, Math.min(22, boxH / 2));
  ctx.fill();
  ctx.strokeStyle = "rgba(46,230,200,0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  const grad = ctx.createLinearGradient(W / 2 - tw / 2, 0, W / 2 + tw / 2, 0);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.55, "#c9fff4");
  grad.addColorStop(1, "#ffe1a1");
  ctx.fillStyle = grad;
  ctx.fillText(text, W / 2 + xOff, y + size * 0.04, W * 0.9);
  ctx.restore();
}

/* ---------------- Main loop ---------------- */
let effectsActive = false; // Slideshow Studio is the default tab
window.MagicEffects = { setActive: (on) => { effectsActive = !!on; state.lastTs = null; } };
function frame(ts) {
  if (!effectsActive) { state.lastTs = ts; requestAnimationFrame(frame); return; }
  if (state.lastTs == null) state.lastTs = ts;
  const dt = Math.min((ts - state.lastTs) / 1000, 0.1);
  state.lastTs = ts;
  if (state.playing) state.time += dt * state.speed;
  if (renderBase()) {
    applyEffect(state.time);
    drawText(state.time);
  }
  requestAnimationFrame(frame);
}

function setCanvasSize(w, h) {
  stage.width = w; stage.height = h;
  buffer.width = w; buffer.height = h;
}
setCanvasSize(1280, 720);
requestAnimationFrame(frame);

/* ---------------- UI wiring ---------------- */
const statusEl = $("status");
function setStatus(msg) { statusEl.textContent = msg; }

$("effectGrid").addEventListener("click", (e) => {
  const btn = e.target.closest(".effect-card");
  if (!btn) return;
  document.querySelectorAll(".effect-card").forEach((b) => b.classList.toggle("active", b === btn));
  state.effect = btn.dataset.effect;
  setStatus("Effect: " + btn.textContent.trim() + " — speed/intensity slider diye sajiye nao.");
});

$("speed").addEventListener("input", (e) => {
  state.speed = Number(e.target.value);
  $("speedOut").textContent = state.speed.toFixed(1) + "×";
});
$("intensity").addEventListener("input", (e) => {
  state.intensity = Number(e.target.value) / 100;
  $("intensityOut").textContent = e.target.value + "%";
});
$("textSize").addEventListener("input", (e) => {
  $("textSizeOut").textContent = e.target.value;
});

document.querySelectorAll(".aspect-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".aspect-btn").forEach((b) => b.classList.toggle("active", b === btn));
    const a = btn.dataset.aspect;
    if (a === "16:9") setCanvasSize(1280, 720);
    else if (a === "9:16") setCanvasSize(720, 1280);
    else setCanvasSize(960, 960);
    setStatus("Size: " + a + (a === "9:16" ? " — Reels/Shorts/TikTok er jonno perfect." : ""));
  });
});

function setPlaying(play) {
  state.playing = play;
  $("playBtn").textContent = play ? "⏸ Pause" : "▶ Play";
  if (state.video) {
    if (play) state.video.play().catch(() => {});
    else state.video.pause();
  }
}
$("playBtn").addEventListener("click", () => setPlaying(!state.playing));

$("fullscreenBtn").addEventListener("click", () => {
  const wrap = $("previewWrap");
  if (document.fullscreenElement) document.exitFullscreen();
  else if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => setStatus("Fullscreen ei browser e holo na."));
});

/* ---------------- Upload ---------------- */
const dropzone = $("dropzone");
const fileInput = $("fileInput");

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
});
["dragenter", "dragover"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("drag-over"); }));
["dragleave", "drop"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("drag-over"); }));
dropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) loadFile(file);
});
fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) loadFile(fileInput.files[0]);
  fileInput.value = "";
});

function clearMedia() {
  if (state.video) { state.video.pause(); state.video.removeAttribute("src"); }
  state.image = null;
  state.video = null;
  if (state.objectUrl) { URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; }
}

function loadFile(file) {
  const isImage = file.type.startsWith("image/");
  const isVideo = file.type.startsWith("video/");
  if (!isImage && !isVideo) {
    setStatus("⚠️ Sudhu photo (JPG/PNG) ba video (MP4/WebM) file dao.");
    return;
  }
  clearMedia();
  state.objectUrl = URL.createObjectURL(file);
  $("fileName").textContent = file.name;

  if (isImage) {
    const img = new Image();
    img.onload = () => {
      state.image = img;
      state.mediaType = "image";
      setPlaying(true);
      setStatus("✅ Photo ready: " + file.name + " — ekhon effect bacho, tarpor Export koro.");
    };
    img.onerror = () => setStatus("⚠️ Photo ta khulte parlam na, onno file try koro.");
    img.src = state.objectUrl;
  } else {
    const video = document.createElement("video");
    video.src = state.objectUrl;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.onloadeddata = () => {
      state.video = video;
      state.mediaType = "video";
      setPlaying(true);
      setStatus("✅ Video ready: " + file.name + " — effect cholse, Export dile effect shoho video paba.");
    };
    video.onerror = () => setStatus("⚠️ Video ta khulte parlam na — MP4 ba WebM file try koro.");
  }
}

$("demoBtn").addEventListener("click", () => {
  clearMedia();
  state.mediaType = "demo";
  $("fileName").textContent = "Ekhon demo scene cholse";
  setPlaying(true);
  setStatus("🌄 Demo scene cholse — nijer photo/video upload kore effect try koro.");
});

/* ---------------- Snapshot PNG ---------------- */
$("snapshotBtn").addEventListener("click", () => {
  stage.toBlob((blob) => {
    if (!blob) { setStatus("⚠️ Snapshot banano gelo na."); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "magic-motion-studio-" + state.effect + ".png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatus("📸 Snapshot download hoise (PNG).");
  }, "image/png");
});

/* ---------------- Export WebM ---------------- */
$("exportBtn").addEventListener("click", () => {
  if (state.recording) return;
  if (typeof MediaRecorder === "undefined" || !stage.captureStream) {
    setStatus("⚠️ Ei browser e video export support kore na. Chrome, Edge ba Firefox use koro — ba Snapshot PNG nao.");
    return;
  }
  const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
    .find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) {
    setStatus("⚠️ Ei browser e WebM recording support kore na. Chrome/Edge/Firefox try koro.");
    return;
  }

  const duration = Number($("exportDuration").value);
  const wasPlaying = state.playing;
  setPlaying(true);

  const stream = stage.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  const exportBtn = $("exportBtn");
  const progress = $("exportProgress");
  const bar = $("exportProgressBar");
  const badge = $("recBadge");
  const recTime = $("recTime");
  const startedAt = performance.now();

  state.recording = true;
  exportBtn.disabled = true;
  exportBtn.textContent = "⏺ Recording…";
  progress.hidden = false;
  badge.hidden = false;
  $("downloadSlot").innerHTML = "";
  setStatus("🎥 Recording cholse (" + duration + "s) — ei tab ta khola rakho…");

  const tick = () => {
    if (!state.recording) return;
    const elapsed = (performance.now() - startedAt) / 1000;
    bar.style.width = Math.min(100, (elapsed / duration) * 100) + "%";
    recTime.textContent = elapsed.toFixed(1) + "s";
    if (elapsed >= duration) { recorder.stop(); return; }
    requestAnimationFrame(tick);
  };

  recorder.onstop = () => {
    state.recording = false;
    exportBtn.disabled = false;
    exportBtn.textContent = "🎥 Export Video (WebM)";
    progress.hidden = true;
    bar.style.width = "0%";
    badge.hidden = true;
    if (!wasPlaying) setPlaying(false);

    const blob = new Blob(chunks, { type: "video/webm" });
    const url = URL.createObjectURL(blob);
    const name = "magic-motion-studio-" + state.effect + "-" + duration + "s.webm";
    const slot = $("downloadSlot");
    slot.innerHTML = "";
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.textContent = "⬇️ " + name + " (" + (blob.size / 1024 / 1024).toFixed(2) + " MB) — abar download";
    slot.appendChild(a);
    a.click(); // auto-download once
    setStatus("✅ Video ready! Download shuru hoise — Facebook/YouTube e upload dite paro.");
  };

  recorder.start(200);
  requestAnimationFrame(tick);
});
