/* =========================================================
   Motion effects — public facade over GlyphStage.

   The old exports stay available (pulse, scan, dangerWave,
   dangerFlash, secureTransition, lockRings)
   so views do not need to know about the renderer, while new
   call sites can use the named scenes directly:
     glyphCurtain, glyphSweep, playIgnition, decryptGlyphs,
     decryptReveal, cipherBurst, dangerWave, dangerFlash, lockRings.

   Every effect is decorative and interruptible: nothing here
   blocks navigation or input. Reduced motion → no overlay and
   the callback fires immediately.
   ========================================================= */

import { prefersReducedMotion } from "../state.js";
import { GlyphStage } from "./glyph-stage.js";

const IGNITION_KEY = "olm.ignition";

function centerOf(el) {
  if (el && typeof el.getBoundingClientRect === "function") {
    const r = el.getBoundingClientRect();
    if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** Viewport-clipped rect of an element, inflated by `pad` px. */
function rectOf(el, pad = 0) {
  if (!el || typeof el.getBoundingClientRect !== "function") return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const x = Math.max(0, r.left - pad);
  const y = Math.max(0, r.top - pad);
  const right = Math.min(vw, r.right + pad);
  const bottom = Math.min(vh, r.bottom + pad);
  if (right - x < 6 || bottom - y < 6) return null;
  return { x, y, w: right - x, h: bottom - y };
}

/** Rect around a viewport point (square-ish), clipped to the viewport. */
function pointRect(point, halfW, halfH) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const x0 = Math.max(0, point.x - halfW);
  const y0 = Math.max(0, point.y - halfH);
  const x1 = Math.min(vw, point.x + halfW);
  const y1 = Math.min(vh, point.y + halfH);
  return { x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) };
}

/** Runs `fn(rect)` once `el` is mounted and measurable (a few frames). */
function whenMeasured(el, pad, fn) {
  let tries = 0;
  let handle = null;
  let frame = requestAnimationFrame(function step() {
    frame = 0;
    if (!el.isConnected) return;
    const rect = rectOf(el, pad);
    if (!rect) {
      if (tries < 6) {
        tries += 1;
        frame = requestAnimationFrame(step);
      }
      return;
    }
    handle = fn(rect);
  });
  return () => {
    if (frame) cancelAnimationFrame(frame);
    if (handle) handle.cancel();
  };
}

/* ---------------------------------------------------------
   Named scenes
   --------------------------------------------------------- */

/**
 * Full-screen Glyph Curtain for access-state ceremonies
 * (login / register / unlock / logout). Covers the screen from
 * `origin`, calls `onMid` at the covered moment so navigation can
 * happen underneath, then opens a dot-matrix hole onto the new page.
 */
export function glyphCurtain({ origin, onMid, onDone, duration = 560 } = {}) {
  if (prefersReducedMotion()) {
    onMid?.();
    onDone?.();
    return () => {};
  }
  const point =
    origin && typeof origin.x === "number" && typeof origin.y === "number"
      ? origin
      : centerOf(origin);
  const handle = GlyphStage.run("curtain", {
    origin: point,
    duration: Math.max(440, Math.min(duration, 720)),
    onMid,
    onDone,
  });
  if (!handle) {
    onMid?.();
    onDone?.();
    return () => {};
  }
  return () => handle.cancel();
}

/**
 * Light Glyph Sweep over the content area only — used for regular
 * route changes (~230ms). Pass an element or a rect.
 */
export function glyphSweep(target, { duration = 230, onDone } = {}) {
  if (prefersReducedMotion()) {
    onDone?.();
    return () => {};
  }
  if (GlyphStage.isPersistent()) {
    onDone?.();
    return () => {};
  }
  const rect =
    target && typeof target.getBoundingClientRect === "function"
      ? rectOf(target, 0)
      : target && typeof target.w === "number"
        ? target
        : null;
  if (!rect) {
    onDone?.();
    return () => {};
  }
  const handle = GlyphStage.run("sweep", { rect, duration, onDone });
  if (!handle) {
    onDone?.();
    return () => {};
  }
  return () => handle.cancel();
}

/**
 * Boot "IGNITION" — full-screen dot field igniting from the centre.
 * Plays once per browser session; any input skips it.
 */
export function playIgnition({ onDone, force = false } = {}) {
  const skip = () => {
    onDone?.();
    return () => {};
  };
  if (prefersReducedMotion()) return skip();
  if (!force) {
    try {
      if (sessionStorage.getItem(IGNITION_KEY)) return skip();
      sessionStorage.setItem(IGNITION_KEY, "1");
    } catch {
      /* storage unavailable — play once per load */
    }
  }
  const handle = GlyphStage.run("ignition", { duration: 900, onDone });
  if (!handle) return skip();
  return () => handle.cancel();
}

/**
 * Hero "DECRYPT" — dot-matrix noise resolves into the wordmark
 * with a red diagonal signal ray. Fades out as `onDone` fires so the
 * static Handjet wordmark underneath can take over.
 */
export function decryptGlyphs(target, { text = "OLM MSG", duration = 800, onDone } = {}) {
  if (!target || prefersReducedMotion()) {
    onDone?.();
    return () => {};
  }
  let cancelActive = null;
  let cancelQueued = null;

  const start = () => {
    cancelQueued = null;
    const rect = rectOf(target, 10);
    if (!rect) {
      onDone?.();
      return;
    }
    const handle = GlyphStage.run("decrypt", {
      rect,
      text,
      duration: Math.max(560, Math.min(duration, 850)),
      onDone,
      fadeOut: 150,
    });
    if (!handle) {
      onDone?.();
      return;
    }
    cancelActive = () => handle.cancel();
  };

  if (GlyphStage.isPersistent()) {
    // Let the boot Ignition / ceremony finish first; then play the hero.
    cancelQueued = GlyphStage.afterIdle(start);
  } else {
    start();
  }
  return () => {
    cancelQueued?.();
    cancelActive?.();
  };
}

/** First opaque background colour behind `el`, as an ABGR 32-bit word. */
function coverWordFor(el) {
  let node = el;
  while (node && node.nodeType === 1) {
    const raw = getComputedStyle(node).backgroundColor || "";
    const m = /rgba?\(([^)]+)\)/.exec(raw);
    if (m) {
      const parts = m[1].split(",").map((v) => parseFloat(v));
      const [r = 10, g = 10, b = 10, a = 1] = parts;
      if (a > 0) {
        return (
          (((Math.round(a * 255) & 255) << 24) |
            ((Math.round(b) & 255) << 16) |
            ((Math.round(g) & 255) << 8) |
            (Math.round(r) & 255)) >>>
          0
        );
      }
    }
    node = node.parentElement;
  }
  return 0xff0a0a0a;
}

/**
 * Hero "DECRYPT" in place — scans a dot-matrix window across `target`
 * and opens transparent cells behind a red ray so the real element
 * underneath (the Handjet wordmark) materialises with its exact final
 * glyph geometry. No bitmap is substituted, so there is no font swap.
 * `onFirstFrame` fires once the opaque cover is painted (use it to
 * un-hide the target without a flash); `onDone` fires when clear.
 */
export function decryptReveal(
  target,
  { duration = 800, onFirstFrame, onDone } = {},
) {
  const bail = () => {
    safeCall(onFirstFrame);
    safeCall(onDone);
  };
  if (!target || prefersReducedMotion()) {
    bail();
    return () => {};
  }
  let cancelActive = null;
  let cancelQueued = null;

  const start = () => {
    cancelQueued = null;
    const rect = target.isConnected ? rectOf(target, 10) : null;
    if (!rect) {
      bail();
      return;
    }
    const handle = GlyphStage.run("reveal", {
      rect,
      duration: Math.max(560, Math.min(duration, 850)),
      cover: coverWordFor(target),
      onFirstFrame,
      onDone,
    });
    if (!handle) {
      bail();
      return;
    }
    cancelActive = () => handle.cancel();
  };

  if (GlyphStage.isPersistent()) {
    // Let the boot Ignition / ceremony finish first; then play the hero.
    cancelQueued = GlyphStage.afterIdle(start);
  } else {
    start();
  }
  return () => {
    cancelQueued?.();
    cancelActive?.();
  };
}

function safeCall(fn) {
  if (typeof fn === "function") {
    try {
      fn();
    } catch (error) {
      console.error("[decryptReveal]", error);
    }
  }
}

/**
 * Chat "CIPHER BURST" — short pixel burst around a message bubble
 * (~240ms). Pass `point` to burst from an exact viewport coordinate.
 */
export function cipherBurst(el, { duration = 240, point = null } = {}) {
  if (prefersReducedMotion() || GlyphStage.isPersistent()) return () => {};
  let origin = point;
  let rect;
  if (origin) {
    rect = pointRect(origin, 108, 108);
  } else {
    if (!el || typeof el.getBoundingClientRect !== "function") return () => {};
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return () => {};
    if (r.bottom < 0 || r.top > window.innerHeight) return () => {};
    origin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const halfW = Math.max(76, r.width / 2 + 40);
    const halfH = Math.max(76, r.height / 2 + 40);
    rect = pointRect(origin, halfW, halfH);
  }
  const handle = GlyphStage.run("burst", { rect, origin, duration });
  return handle ? () => handle.cancel() : () => {};
}

/**
 * Error / danger "RED FAULT" — localized red dot-matrix glitch
 * (~350ms) around an element. Never blocks anything.
 */
export function dangerWave(el) {
  if (!el || prefersReducedMotion()) return () => {};
  return whenMeasured(el, 6, (rect) => GlyphStage.run("fault", { rect, duration: 350 }));
}

/**
 * Quick full-viewport red edge flash for critical danger. Uses only
 * opacity via WAAPI on a flat fixed layer (compositor-only).
 */
export function dangerFlash() {
  if (prefersReducedMotion()) return;
  const flash = document.createElement("div");
  flash.className = "danger-flash";
  flash.setAttribute("aria-hidden", "true");
  document.body.appendChild(flash);
  const remove = () => flash.remove();
  const anim = flash.animate(
    [
      { opacity: 0 },
      { opacity: 1, offset: 0.16 },
      { opacity: 0.65, offset: 0.52 },
      { opacity: 0 },
    ],
    { duration: 340, easing: "ease-out" },
  );
  anim.finished.then(remove, remove);
}

/* ---------------------------------------------------------
   Legacy-compatible exports
   --------------------------------------------------------- */

export function pulse(el, event) {
  if (!el || prefersReducedMotion()) return () => {};
  if (event && typeof event.clientX === "number" && typeof event.clientY === "number") {
    return cipherBurst(el, { point: { x: event.clientX, y: event.clientY }, duration: 240 });
  }
  return cipherBurst(el, { duration: 240 });
}

export function scan(el, { duration = 320, onDone } = {}) {
  if (!el || prefersReducedMotion()) {
    onDone?.();
    return () => {};
  }
  return whenMeasured(el, 2, (rect) => {
    const handle = GlyphStage.run("sweep", {
      rect,
      duration: Math.max(260, Math.min(duration, 360)),
      onDone,
    });
    if (!handle) onDone?.();
    return handle;
  });
}

export function secureTransition(el, { duration = 560, onDone } = {}) {
  return glyphCurtain({
    origin: centerOf(el),
    duration: Math.max(460, Math.min(duration, 720)),
    onMid: onDone,
  });
}

export function lockRings(el, active = true) {
  if (!el) return;
  const on = !!active && !prefersReducedMotion();
  el.classList.toggle("is-active", on);
  if (!on) return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const side = Math.max(r.width, r.height) + 64;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const rect = {
    x: Math.max(0, cx - side / 2),
    y: Math.max(0, cy - side / 2),
    w: Math.min(window.innerWidth, cx + side / 2) - Math.max(0, cx - side / 2),
    h: Math.min(window.innerHeight, cy + side / 2) - Math.max(0, cy - side / 2),
  };
  GlyphStage.run("rings", { rect, duration: 450 });
}

export { GlyphStage };
