/* © 2026 Jisan Khan — MIT License. Facebook: @emonkhanjisan6. Keep this credit when redistributing. */
"use strict";
/*
 * Magic Motion Studio by Jisan — slideshow animations & transitions.
 *
 * Every animation is a deterministic function of (progress, time): the same
 * drawFrame() drives the live preview AND the export encoder, so what you
 * preview is exactly what renders. Only cheap canvas ops are used
 * (transform / alpha / filter / clip) on pre-decoded ImageBitmaps — images
 * are never re-decoded per frame.
 */
(function () {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const easeOutBack = (t) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
  // deterministic pseudo-random from a seed (stable across preview/export)
  const rand = (seed) => { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  const ANIMATIONS = [
    { id: "zoom-in", label: "Cinematic Zoom In" },
    { id: "zoom-out", label: "Cinematic Zoom Out" },
    { id: "pan-left", label: "Pan Left" },
    { id: "pan-right", label: "Pan Right" },
    { id: "pan-up", label: "Pan Up" },
    { id: "pan-down", label: "Pan Down" },
    { id: "ken-burns", label: "Ken Burns" },
    { id: "rotate-cw", label: "Rotate Clockwise" },
    { id: "rotate-ccw", label: "Rotate Anti-Clockwise" },
    { id: "tilt-3d", label: "3D Parallax" },
    { id: "bounce", label: "Bounce In" },
    { id: "pulse", label: "Pulse / Heartbeat" },
    { id: "shake", label: "Smooth Camera Shake" },
    { id: "swing", label: "Swing" },
    { id: "flip-reveal", label: "Flip Reveal" },
    { id: "slide-in-left", label: "Slide In — Left" },
    { id: "slide-in-right", label: "Slide In — Right" },
    { id: "slide-in-top", label: "Slide In — Top" },
    { id: "slide-in-bottom", label: "Slide In — Bottom" },
    { id: "fade-zoom", label: "Fade Zoom" },
    { id: "blur-focus", label: "Blur Focus In" },
    { id: "brightness-sweep", label: "Brightness Sweep" },
    { id: "hue-flow", label: "Hue Flow" },
    { id: "wave", label: "Wave Dream" },
    { id: "glitch", label: "Glitch Motion" },
    { id: "sparkle", label: "Sparkle Overlay" },
    { id: "vignette-pulse", label: "Vignette Pulse" },
    { id: "letterbox", label: "Letterbox Cinematic" },
    { id: "dolly-zoom", label: "Dolly Zoom" },
    { id: "camera-push", label: "Camera Push" },
    { id: "camera-pull", label: "Camera Pull" },
    { id: "camera-rotation", label: "Camera Rotation" },
    { id: "motion-blur", label: "Motion Blur" },
    { id: "depth-motion", label: "Depth Motion" },
    { id: "rgb-split", label: "RGB Split" },
    { id: "light-leak", label: "Light Leak" },
    { id: "film-grain", label: "Film Grain" },
    { id: "flash", label: "Flash Transition" },
    { id: "cross-dissolve", label: "Cross Dissolve" },
    { id: "cinematic-fade", label: "Cinematic Fade" },
    { id: "none", label: "None (Static)" },
  ];

  const TRANSITIONS = [
    { id: "crossfade", label: "Crossfade" },
    { id: "slide", label: "Slide" },
    { id: "wipe", label: "Wipe" },
    { id: "zoom", label: "Zoom" },
    { id: "blur", label: "Blur" },
    { id: "dip-black", label: "Dip to Black" },
    { id: "circle", label: "Circle Reveal" },
    { id: "glitch-cut", label: "Glitch Cut" },
    { id: "none", label: "None (Hard Cut)" },
  ];

  /* Cover-fit draw with transform. scale is relative to exact cover. */
  function drawCover(ctx, bmp, W, H, o) {
    const opts = o || {};
    const scale = opts.scale == null ? 1 : opts.scale;
    const cover = Math.max(W / bmp.width, H / bmp.height) * scale;
    const dw = bmp.width * cover, dh = bmp.height * cover;
    ctx.save();
    if (opts.alpha != null) ctx.globalAlpha = clamp01(opts.alpha);
    if (opts.filter) ctx.filter = opts.filter;
    ctx.translate(W / 2 + (opts.tx || 0), H / 2 + (opts.ty || 0));
    if (opts.rot) ctx.rotate(opts.rot);
    if (opts.scaleX != null || opts.skewY) ctx.transform(opts.scaleX == null ? 1 : opts.scaleX, opts.skewY || 0, 0, 1, 0, 0);
    ctx.drawImage(bmp, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }

  const vignetteCache = new Map();
  function vignette(ctx, W, H, strength) {
    const key = W + "x" + H + "@" + Math.round(strength * 20);
    let g = vignetteCache.get(key);
    if (!g) {
      g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      vignetteCache.set(key, g);
    }
    if (!g._stops) { g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0," + strength + ")"); g._stops = true; }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function sparkles(ctx, W, H, t, count) {
    ctx.save();
    for (let i = 0; i < count; i++) {
      const rx = rand(i + 1), ry = rand(i + 101), ph = rand(i + 201) * Math.PI * 2;
      const drift = 0.01 + rand(i + 301) * 0.03;
      const yy = (((ry - t * drift) % 1) + 1) % 1;
      const x = rx * W + Math.sin(t * 0.9 + ph) * W * 0.008;
      const y = yy * H;
      const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * 2.4 + ph));
      const r = (1.2 + rand(i + 401) * 2.6) * tw * (W / 1280 + 0.35);
      ctx.globalAlpha = tw * 0.9;
      ctx.fillStyle = rand(i + 501) > 0.45 ? "#fbbf24" : "#a7f3ea";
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
  }

  /*
   * Draw one scene. p = progress through the scene (0..1), t = seconds
   * into the scene. extra.alpha / extra.filter let transitions blend.
   */
  function drawScene(ctx, bmp, W, H, animId, p, t, extra) {
    const e = easeInOut(clamp01(p));
    const ex = extra || {};
    const baseAlpha = ex.alpha == null ? 1 : ex.alpha;
    // Per-scene variant: same animation never looks identical twice —
    // scale amount, direction and tint vary deterministically by variant.
    const variant = ex.variant || 0;
    const varScale = 0.92 + ((variant * 37) % 25) / 100; // 0.92 .. 1.16
    const varHue = ((variant * 53) % 41) - 20; // -20deg .. +20deg
    const withAlpha = (o) => Object.assign({}, o, {
      alpha: (o.alpha == null ? 1 : o.alpha) * baseAlpha,
      filter: o.filter || ex.filter,
      scale: (o.scale == null ? 1 : o.scale) * (ex.scaleMul || 1) * (variant ? varScale : 1),
      tx: (o.tx || 0) * (variant % 2 ? -1 : 1),
      rot: (o.rot || 0) * (variant % 3 === 2 ? -1 : 1),
    });

    switch (animId) {
      case "zoom-in": drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.02, 1.32, e) })); break;
      case "zoom-out": drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.36, 1.03, e) })); break;
      case "pan-left": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.18, tx: lerp(W * 0.055, -W * 0.055, e) })); break;
      case "pan-right": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.18, tx: lerp(-W * 0.055, W * 0.055, e) })); break;
      case "pan-up": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.18, ty: lerp(H * 0.055, -H * 0.055, e) })); break;
      case "pan-down": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.18, ty: lerp(-H * 0.055, H * 0.055, e) })); break;
      case "ken-burns":
        drawCover(ctx, bmp, W, H, withAlpha({
          scale: lerp(1.05, 1.3, e),
          tx: lerp(-W * 0.035, W * 0.035, e),
          ty: lerp(H * 0.025, -H * 0.025, e),
        }));
        vignette(ctx, W, H, 0.32 * baseAlpha);
        break;
      case "rotate-cw": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.22, rot: lerp(-0.045, 0.045, e) })); break;
      case "rotate-ccw": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.22, rot: lerp(0.045, -0.045, e) })); break;
      case "tilt-3d": {
        const a = Math.sin(p * Math.PI * 2);
        const b = Math.cos(p * Math.PI * 2);
        drawCover(ctx, bmp, W, H, withAlpha({
          scale: 1.16 + Math.abs(a) * 0.05, tx: a * W * 0.018, ty: b * H * 0.014,
          rot: a * 0.03, scaleX: 1 - Math.abs(a) * 0.15, skewY: b * 0.045,
        }));
        const sheen = ctx.createLinearGradient(0, 0, W, H);
        const sp = 0.5 + a * 0.35;
        sheen.addColorStop(Math.max(0, sp - 0.25), "rgba(255,255,255,0)");
        sheen.addColorStop(sp, "rgba(255,255,255," + 0.16 * baseAlpha + ")");
        sheen.addColorStop(Math.min(1, sp + 0.25), "rgba(255,255,255,0)");
        ctx.fillStyle = sheen; ctx.fillRect(0, 0, W, H);
        break;
      }
      case "bounce": {
        const enter = clamp01(p / 0.35);
        const y = -Math.abs(Math.sin(enter * Math.PI * 2.2)) * H * 0.06 * (1 - enter);
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(0.92, 1.06, easeOutBack(enter)), ty: y, alpha: clamp01(p / 0.12) }));
        break;
      }
      case "pulse": {
        const beat = Math.pow(0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 1.1), 2);
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.05 + beat * 0.07, filter: "saturate(" + (1 + beat * 0.35) + ")" }));
        break;
      }
      case "shake": {
        const decay = 1 - clamp01(p) * 0.55;
        const f = Math.floor(t * 24);
        const dx = (rand(f) - 0.5) * W * 0.022 * decay;
        const dy = (rand(f + 999) - 0.5) * H * 0.022 * decay;
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.09, tx: dx, ty: dy, rot: (rand(f + 555) - 0.5) * 0.012 * decay }));
        break;
      }
      case "swing": {
        const a = Math.sin(t * 1.9) * 0.035 * (1 - p * 0.35);
        ctx.save();
        ctx.translate(W / 2, 0); ctx.rotate(a); ctx.translate(-W / 2, 0);
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.14 }));
        ctx.restore();
        break;
      }
      case "flip-reveal": {
        const enter = clamp01(p / 0.4);
        const sx = Math.abs(Math.cos((1 - easeOut(enter)) * Math.PI / 2));
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.08, scaleX: Math.max(0.02, sx), alpha: clamp01(p / 0.08) }));
        break;
      }
      case "slide-in-left": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.06, tx: (1 - easeOut(clamp01(p / 0.3))) * -W * 0.55, alpha: clamp01(p / 0.18) })); break;
      case "slide-in-right": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.06, tx: (1 - easeOut(clamp01(p / 0.3))) * W * 0.55, alpha: clamp01(p / 0.18) })); break;
      case "slide-in-top": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.06, ty: (1 - easeOut(clamp01(p / 0.3))) * -H * 0.55, alpha: clamp01(p / 0.18) })); break;
      case "slide-in-bottom": drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.06, ty: (1 - easeOut(clamp01(p / 0.3))) * H * 0.55, alpha: clamp01(p / 0.18) })); break;
      case "fade-zoom":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.28, 1.04, e), alpha: clamp01(p / 0.3) }));
        break;
      case "blur-focus": {
        const blur = (1 - easeOut(clamp01(p / 0.45))) * Math.max(6, W * 0.014);
        drawCover(ctx, bmp, W, H, withAlpha({
          scale: lerp(1.14, 1.05, e),
          filter: blur > 0.4 ? "blur(" + blur.toFixed(1) + "px) saturate(1.15)" : "saturate(1.1)",
        }));
        break;
      }
      case "brightness-sweep": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.04, 1.14, e), filter: "brightness(" + (0.82 + Math.sin(p * Math.PI) * 0.38) + ") saturate(1.15)" }));
        const gx = lerp(-W * 0.3, W * 1.3, e);
        const g = ctx.createLinearGradient(gx - W * 0.22, 0, gx + W * 0.22, 0);
        g.addColorStop(0, "rgba(255,240,200,0)");
        g.addColorStop(0.5, "rgba(255,240,200," + 0.22 * baseAlpha + ")");
        g.addColorStop(1, "rgba(255,240,200,0)");
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        break;
      }
      case "hue-flow":
        drawCover(ctx, bmp, W, H, withAlpha({
          scale: lerp(1.05, 1.18, e),
          filter: "hue-rotate(" + (Math.sin(t * 0.8) * 55) + "deg) saturate(1.45) contrast(1.08)",
        }));
        break;
      case "wave": {
        // horizontal slice displacement from a cover-fit temp draw is avoided:
        // slices are drawn straight from the bitmap (no intermediate canvas).
        const cover = Math.max(W / bmp.width, H / bmp.height) * 1.1;
        const dw = bmp.width * cover, dh = bmp.height * cover;
        const ox = (W - dw) / 2, oy = (H - dh) / 2;
        const strips = 28, stripH = H / strips;
        ctx.save();
        ctx.globalAlpha = baseAlpha;
        ctx.filter = "saturate(1.25) hue-rotate(" + (Math.sin(t * 0.5) * 14) + "deg)";
        for (let i = 0; i < strips; i++) {
          const y = i * stripH;
          const off = Math.sin(y / (H * 0.07) + t * 2.4) * W * 0.016 * (0.35 + 0.65 * (i / strips));
          const srcY = (y - oy) / cover, srcH = (stripH + 1) / cover;
          ctx.drawImage(bmp, 0, srcY, bmp.width, srcH, ox + off, y, dw, stripH + 1);
        }
        ctx.restore();
        break;
      }
      case "glitch": {
        const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 2.6), 3);
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.07 + beat * 0.02 }));
        if (beat > 0.12) {
          ctx.save();
          ctx.globalCompositeOperation = "screen";
          ctx.globalAlpha = 0.4 * beat * baseAlpha;
          ctx.filter = "hue-rotate(90deg) saturate(2)";
          ctx.drawImage(bmp, (W - bmp.width * Math.max(W / bmp.width, H / bmp.height) * 1.07) / 2 - W * 0.012 * beat,
            (H - bmp.height * Math.max(W / bmp.width, H / bmp.height) * 1.07) / 2,
            bmp.width * Math.max(W / bmp.width, H / bmp.height) * 1.07,
            bmp.height * Math.max(W / bmp.width, H / bmp.height) * 1.07);
          ctx.restore();
          const f = Math.floor(t * 14);
          ctx.save();
          ctx.globalAlpha = baseAlpha;
          const cover = Math.max(W / bmp.width, H / bmp.height) * 1.07;
          const dw = bmp.width * cover, dh = bmp.height * cover;
          const ox = (W - dw) / 2, oy = (H - dh) / 2;
          for (let i = 0; i < 8; i++) {
            const r = rand(f * 7 + i * 13);
            const y = r * H, h = 5 + r * H * 0.05;
            const off = (rand(f * 3 + i * 29) - 0.5) * W * 0.09 * beat;
            ctx.drawImage(bmp, 0, (y - oy) / cover, bmp.width, h / cover, ox + off, y, dw, h);
          }
          ctx.restore();
        }
        break;
      }
      case "sparkle":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.05, 1.2, e) }));
        if (baseAlpha > 0.5) sparkles(ctx, W, H, t, 90);
        vignette(ctx, W, H, 0.3 * baseAlpha);
        break;
      case "vignette-pulse": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.06, 1.16, e) }));
        vignette(ctx, W, H, (0.35 + 0.4 * (0.5 + 0.5 * Math.sin(t * 1.8))) * baseAlpha);
        break;
      }
      case "letterbox": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.04, 1.16, e) }));
        const barH = H * 0.11 * easeOut(clamp01(p / 0.25));
        ctx.fillStyle = "rgba(0,0,0," + 0.92 * baseAlpha + ")";
        ctx.fillRect(0, 0, W, barH);
        ctx.fillRect(0, H - barH, W, barH);
        vignette(ctx, W, H, 0.35 * baseAlpha);
        break;
      }

      case "dolly-zoom": {
        // Vertigo effect: subject grows while edges stretch/blur outward.
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.02, 1.38, e), filter: "contrast(1.08)" }));
        ctx.save();
        ctx.globalAlpha = 0.35 * baseAlpha * e;
        ctx.filter = "blur(" + Math.max(4, W * 0.01) + "px)";
        drawCover(ctx, bmp, W, H, { scale: lerp(1.3, 1.02, e) });
        ctx.restore();
        vignette(ctx, W, H, 0.45 * baseAlpha);
        break;
      }
      case "camera-push":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.0, 1.45, easeOut(clamp01(p))), ty: lerp(H * 0.02, -H * 0.01, e) }));
        vignette(ctx, W, H, 0.4 * baseAlpha);
        break;
      case "camera-pull":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.5, 1.02, easeOut(clamp01(p))), ty: lerp(-H * 0.01, H * 0.02, e) }));
        vignette(ctx, W, H, 0.35 * baseAlpha);
        break;
      case "camera-rotation":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.28, rot: lerp(-0.09, 0.09, e), tx: Math.sin(p * Math.PI) * W * 0.015 }));
        break;
      case "motion-blur": {
        // trailing copies along the pan direction = real motion smear
        const dir = 1;
        for (let i = 6; i >= 1; i--) {
          drawCover(ctx, bmp, W, H, withAlpha({
            scale: 1.16, alpha: 0.10,
            tx: lerp(-W * 0.07, W * 0.07, e) - dir * i * W * 0.012,
            filter: "blur(" + Math.max(2, W * 0.004) + "px)",
          }));
        }
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.16, tx: lerp(-W * 0.07, W * 0.07, e), alpha: 0.92 }));
        break;
      }
      case "depth-motion": {
        // foreground/background separation: sharp centre, blurred scaled edges
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.32, 1.18, e), filter: "blur(" + Math.max(6, W * 0.012) + "px) brightness(0.8)" }));
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(W / 2, H / 2, W * (0.30 + 0.05 * Math.sin(t * 0.8)), H * 0.40, 0, 0, Math.PI * 2);
        ctx.clip();
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.06, 1.2, e), tx: Math.sin(t * 0.6) * W * 0.01 }));
        ctx.restore();
        vignette(ctx, W, H, 0.4 * baseAlpha);
        break;
      }
      case "rgb-split": {
        const amt = (0.4 + 0.6 * Math.abs(Math.sin(t * 1.7))) * W * 0.008;
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.05, 1.16, e) }));
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = 0.55 * baseAlpha;
        ctx.filter = "hue-rotate(-60deg) saturate(2.2)";
        drawCover(ctx, bmp, W, H, { scale: lerp(1.05, 1.16, e), tx: -amt });
        ctx.filter = "hue-rotate(120deg) saturate(2.2)";
        drawCover(ctx, bmp, W, H, { scale: lerp(1.05, 1.16, e), tx: amt });
        ctx.restore();
        break;
      }
      case "light-leak": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.04, 1.16, e), filter: "saturate(1.2) brightness(1.05)" }));
        const lx = lerp(-W * 0.2, W * 1.2, (t % 6) / 6);
        const leak = ctx.createRadialGradient(lx, H * 0.25, 10, lx, H * 0.25, W * 0.55);
        leak.addColorStop(0, "rgba(255,190,90," + 0.55 * baseAlpha + ")");
        leak.addColorStop(0.5, "rgba(255,120,60," + 0.25 * baseAlpha + ")");
        leak.addColorStop(1, "rgba(255,120,60,0)");
        ctx.fillStyle = leak; ctx.fillRect(0, 0, W, H);
        break;
      }
      case "film-grain": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.08, 1.18, e), tx: lerp(-W * 0.02, W * 0.02, e), filter: "contrast(1.1) saturate(0.92)" }));
        if (!drawScene._noise) {
          const nc = document.createElement("canvas");
          nc.width = nc.height = 256;
          const ng = nc.getContext("2d");
          const img = ng.createImageData(256, 256);
          for (let i = 0; i < img.data.length; i += 4) {
            const v = Math.random() * 255;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
            img.data[i + 3] = 255;
          }
          ng.putImageData(img, 0, 0);
          drawScene._noise = nc;
        }
        ctx.save();
        ctx.globalAlpha = 0.13 * baseAlpha;
        ctx.globalCompositeOperation = "overlay";
        const f = Math.floor(t * 18);
        const ox = -Math.floor(rand(f) * 256), oy = -Math.floor(rand(f + 9) * 256);
        const pat = ctx.createPattern(drawScene._noise, "repeat");
        ctx.translate(ox, oy);
        ctx.fillStyle = pat;
        ctx.fillRect(-ox, -oy, W, H);
        ctx.restore();
        vignette(ctx, W, H, 0.38 * baseAlpha);
        break;
      }
      case "flash": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.06, 1.2, e) }));
        const flashIn = Math.max(0, 1 - p / 0.14);
        const flashOut = Math.max(0, (p - 0.86) / 0.14);
        const a = Math.max(flashIn, flashOut) * 0.9 * baseAlpha;
        if (a > 0.01) { ctx.fillStyle = "rgba(255,250,235," + a + ")"; ctx.fillRect(0, 0, W, H); }
        break;
      }
      case "cross-dissolve": {
        const a = Math.min(clamp01(p / 0.25), clamp01((1 - p) / 0.25));
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.04, 1.14, e), alpha: a }));
        break;
      }
      case "cinematic-fade": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.03, 1.15, e) }));
        const barH = H * 0.09;
        ctx.fillStyle = "rgba(0,0,0," + 0.94 * baseAlpha + ")";
        ctx.fillRect(0, 0, W, barH); ctx.fillRect(0, H - barH, W, barH);
        const fade = Math.max(1 - clamp01(p / 0.22), clamp01((p - 0.78) / 0.22));
        if (fade > 0.01) { ctx.fillStyle = "rgba(0,0,0," + fade * baseAlpha + ")"; ctx.fillRect(0, 0, W, H); }
        break;
      }
      case "none":
      default:
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.02 }));
    }
    if (variant) {
      ctx.fillStyle = "hsla(" + (190 + varHue * 3) + ", 85%, 60%, " + 0.05 * baseAlpha + ")";
      ctx.fillRect(0, 0, W, H);
    }
  }

  /* Draw the incoming scene over the current one during a transition. */
  function drawTransition(ctx, bmpNext, W, H, transitionId, q, sceneNext, tNext) {
    const pNext = clamp01(tNext / sceneNext.duration);
    const drawNext = (extra) => drawScene(ctx, bmpNext, W, H, sceneNext.animation, pNext, tNext, Object.assign({ variant: sceneNext.variant || 0 }, extra));
    switch (transitionId) {
      case "crossfade":
        drawNext({ alpha: easeInOut(q) });
        break;
      case "slide": {
        ctx.save();
        ctx.translate((1 - easeInOut(q)) * W, 0);
        drawNext({});
        ctx.restore();
        break;
      }
      case "wipe": {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W * easeInOut(q), H);
        ctx.clip();
        drawNext({});
        ctx.restore();
        break;
      }
      case "zoom":
        drawNext({ alpha: easeInOut(q), scaleMul: 1.35 - 0.35 * easeInOut(q) });
        break;
      case "blur": {
        const blur = (1 - q) * Math.max(6, W * 0.016);
        drawNext({ alpha: easeInOut(q), filter: blur > 0.4 ? "blur(" + blur.toFixed(1) + "px)" : undefined });
        break;
      }
      case "dip-black": {
        if (q < 0.5) {
          ctx.fillStyle = "rgba(0,0,0," + easeInOut(q * 2) + ")";
          ctx.fillRect(0, 0, W, H);
        } else {
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, W, H);
          drawNext({ alpha: easeInOut((q - 0.5) * 2) });
        }
        break;
      }
      case "circle": {
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, easeInOut(q) * Math.hypot(W, H) / 2, 0, Math.PI * 2);
        ctx.clip();
        drawNext({});
        ctx.restore();
        break;
      }
      case "glitch-cut": {
        const steps = Math.floor(q * 6) / 6;
        ctx.save();
        ctx.translate((rand(Math.floor(q * 24)) - 0.5) * W * 0.03 * (1 - q), 0);
        drawNext({ alpha: clamp01(steps + 0.2) });
        ctx.restore();
        break;
      }

      case "dolly-zoom": {
        // Vertigo effect: subject grows while edges stretch/blur outward.
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.02, 1.38, e), filter: "contrast(1.08)" }));
        ctx.save();
        ctx.globalAlpha = 0.35 * baseAlpha * e;
        ctx.filter = "blur(" + Math.max(4, W * 0.01) + "px)";
        drawCover(ctx, bmp, W, H, { scale: lerp(1.3, 1.02, e) });
        ctx.restore();
        vignette(ctx, W, H, 0.45 * baseAlpha);
        break;
      }
      case "camera-push":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.0, 1.45, easeOut(clamp01(p))), ty: lerp(H * 0.02, -H * 0.01, e) }));
        vignette(ctx, W, H, 0.4 * baseAlpha);
        break;
      case "camera-pull":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.5, 1.02, easeOut(clamp01(p))), ty: lerp(-H * 0.01, H * 0.02, e) }));
        vignette(ctx, W, H, 0.35 * baseAlpha);
        break;
      case "camera-rotation":
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.28, rot: lerp(-0.09, 0.09, e), tx: Math.sin(p * Math.PI) * W * 0.015 }));
        break;
      case "motion-blur": {
        // trailing copies along the pan direction = real motion smear
        const dir = 1;
        for (let i = 6; i >= 1; i--) {
          drawCover(ctx, bmp, W, H, withAlpha({
            scale: 1.16, alpha: 0.10,
            tx: lerp(-W * 0.07, W * 0.07, e) - dir * i * W * 0.012,
            filter: "blur(" + Math.max(2, W * 0.004) + "px)",
          }));
        }
        drawCover(ctx, bmp, W, H, withAlpha({ scale: 1.16, tx: lerp(-W * 0.07, W * 0.07, e), alpha: 0.92 }));
        break;
      }
      case "depth-motion": {
        // foreground/background separation: sharp centre, blurred scaled edges
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.32, 1.18, e), filter: "blur(" + Math.max(6, W * 0.012) + "px) brightness(0.8)" }));
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(W / 2, H / 2, W * (0.30 + 0.05 * Math.sin(t * 0.8)), H * 0.40, 0, 0, Math.PI * 2);
        ctx.clip();
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.06, 1.2, e), tx: Math.sin(t * 0.6) * W * 0.01 }));
        ctx.restore();
        vignette(ctx, W, H, 0.4 * baseAlpha);
        break;
      }
      case "rgb-split": {
        const amt = (0.4 + 0.6 * Math.abs(Math.sin(t * 1.7))) * W * 0.008;
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.05, 1.16, e) }));
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = 0.55 * baseAlpha;
        ctx.filter = "hue-rotate(-60deg) saturate(2.2)";
        drawCover(ctx, bmp, W, H, { scale: lerp(1.05, 1.16, e), tx: -amt });
        ctx.filter = "hue-rotate(120deg) saturate(2.2)";
        drawCover(ctx, bmp, W, H, { scale: lerp(1.05, 1.16, e), tx: amt });
        ctx.restore();
        break;
      }
      case "light-leak": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.04, 1.16, e), filter: "saturate(1.2) brightness(1.05)" }));
        const lx = lerp(-W * 0.2, W * 1.2, (t % 6) / 6);
        const leak = ctx.createRadialGradient(lx, H * 0.25, 10, lx, H * 0.25, W * 0.55);
        leak.addColorStop(0, "rgba(255,190,90," + 0.55 * baseAlpha + ")");
        leak.addColorStop(0.5, "rgba(255,120,60," + 0.25 * baseAlpha + ")");
        leak.addColorStop(1, "rgba(255,120,60,0)");
        ctx.fillStyle = leak; ctx.fillRect(0, 0, W, H);
        break;
      }
      case "film-grain": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.08, 1.18, e), tx: lerp(-W * 0.02, W * 0.02, e), filter: "contrast(1.1) saturate(0.92)" }));
        ctx.save();
        ctx.globalAlpha = 0.16 * baseAlpha;
        const f = Math.floor(t * 18);
        const cell = Math.max(2, Math.round(W / 480));
        ctx.fillStyle = "#fff";
        for (let i = 0; i < 420; i++) {
          if (rand(f * 1000 + i) > 0.5) continue;
          ctx.fillRect(rand(f * 77 + i * 3) * W, rand(f * 131 + i * 7) * H, cell, cell);
        }
        ctx.fillStyle = "#000";
        for (let i = 0; i < 300; i++) {
          if (rand(f * 2000 + i) > 0.5) continue;
          ctx.fillRect(rand(f * 91 + i * 5) * W, rand(f * 149 + i * 11) * H, cell, cell);
        }
        ctx.restore();
        vignette(ctx, W, H, 0.38 * baseAlpha);
        break;
      }
      case "flash": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.06, 1.2, e) }));
        const flashIn = Math.max(0, 1 - p / 0.14);
        const flashOut = Math.max(0, (p - 0.86) / 0.14);
        const a = Math.max(flashIn, flashOut) * 0.9 * baseAlpha;
        if (a > 0.01) { ctx.fillStyle = "rgba(255,250,235," + a + ")"; ctx.fillRect(0, 0, W, H); }
        break;
      }
      case "cross-dissolve": {
        const a = Math.min(clamp01(p / 0.25), clamp01((1 - p) / 0.25));
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.04, 1.14, e), alpha: a }));
        break;
      }
      case "cinematic-fade": {
        drawCover(ctx, bmp, W, H, withAlpha({ scale: lerp(1.03, 1.15, e) }));
        const barH = H * 0.09;
        ctx.fillStyle = "rgba(0,0,0," + 0.94 * baseAlpha + ")";
        ctx.fillRect(0, 0, W, barH); ctx.fillRect(0, H - barH, W, barH);
        const fade = Math.max(1 - clamp01(p / 0.22), clamp01((p - 0.78) / 0.22));
        if (fade > 0.01) { ctx.fillStyle = "rgba(0,0,0," + fade * baseAlpha + ")"; ctx.fillRect(0, 0, W, H); }
        break;
      }
      case "none":
      default:
        if (q >= 0.999) drawNext({});
    }
  }

  /*
   * project: { scenes: [{duration, animation, transition, transitionDuration}],
   *            starts: [seconds], total: seconds }
   * bitmaps: array aligned with scenes.
   */
  function drawFrame(ctx, project, bitmaps, W, H, time) {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);

    const scenes = project.scenes;
    if (!scenes.length) { ctx.restore(); return -1; }
    const t = Math.max(0, Math.min(time, project.total - 0.0001));

    let idx = scenes.length - 1;
    for (let i = 0; i < scenes.length; i++) {
      if (t < project.starts[i] + scenes[i].duration) { idx = i; break; }
    }
    if (!bitmaps[idx]) { ctx.restore(); return idx; }
    const scene = scenes[idx];
    const local = t - project.starts[idx];
    drawScene(ctx, bitmaps[idx], W, H, scene.animation, local / scene.duration, local, { variant: scene.variant || 0 });

    const td = Math.min(scene.transitionDuration || 0, scene.duration * 0.9);
    if (idx < scenes.length - 1 && td > 0 && scene.transition !== "none" && local > scene.duration - td) {
      if (!bitmaps[idx + 1]) { ctx.restore(); return idx; }
      const q = clamp01((local - (scene.duration - td)) / td);
      drawTransition(ctx, bitmaps[idx + 1], W, H, scene.transition, q, scenes[idx + 1], q * td);
    }
    ctx.restore();
    return idx;
  }

  function buildProject(scenes) {
    const starts = [];
    let acc = 0;
    for (const s of scenes) { starts.push(acc); acc += s.duration; }
    return { scenes, starts, total: acc };
  }

  window.MMAnimations = { ANIMATIONS, TRANSITIONS, drawScene, drawFrame, buildProject, drawCover };
})();
