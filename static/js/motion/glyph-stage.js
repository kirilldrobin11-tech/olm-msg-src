/* =========================================================
   GlyphStage — one reusable low-resolution dot-matrix stage.

   A single fixed <canvas> renders every scene into a tiny
   ImageData buffer (≈90–320 cells wide, one cell = one dot),
   then the browser upscales it with `image-rendering: pixelated`.
   No per-dot DOM nodes, no Canvas draw calls per particle:
   each frame fills a Uint32Array and calls putImageData once.

   Rules:
   - one scene at a time; a persistent scene (curtain / ignition)
     is never interrupted by a transient one;
   - rAF runs only while a scene is active;
   - any input skips the current scene;
   - route changes cancel transient scenes only;
   - prefers-reduced-motion / data-motion="reduced" → no scenes;
   - if frames take >20ms the scene drops to half dot density.
   ========================================================= */

import { prefersReducedMotion } from "../state.js";

/* Little-endian ABGR words for a Uint32Array view over RGBA bytes. */
const C = {
  bg: 0xff050505,
  ink: 0xfff5f5f5,
  gray: 0xff8c8c8c,
  dim: 0xff4a4a4a,
  grid: 0xff181818,
  red: 0xff0006e1,
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeOutCubic = (p) => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
const easeInOutCubic = (p) => {
  const x = clamp(p, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const withAlpha = (color, alpha) =>
  ((clamp(Math.round(alpha), 0, 255) & 255) << 24) | (color & 0xffffff);

/* Deterministic 2D hash → [0, 1). Stable across frames, so dither
   patterns never flicker unless the scene changes the seed. */
function hash2(x, y) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}

/* ---------------------------------------------------------
   5×7 bitmap face — only the letters the wordmark scenes use.
   --------------------------------------------------------- */

const FONT = {
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  "[": ["01110", "01000", "01000", "01000", "01000", "01000", "01110"],
  "]": ["01110", "00010", "00010", "00010", "00010", "00010", "01110"],
};

function rasterize(text) {
  const chars = [...String(text || "OLM MSG").toUpperCase()];
  const cols = [];
  chars.forEach((ch, index) => {
    if (ch === " ") {
      for (let k = 0; k < 3; k += 1) cols.push(null);
    } else {
      const glyph = FONT[ch];
      for (let k = 0; k < 5; k += 1) {
        cols.push(
          glyph
            ? [0, 1, 2, 3, 4, 5, 6].map((row) => glyph[row][k])
            : [1, 1, 1, 1, 1, 1, 1],
        );
      }
    }
    if (index < chars.length - 1) cols.push(null);
  });
  const w = cols.length;
  const data = new Uint8Array(w * 7);
  for (let x = 0; x < w; x += 1) {
    const col = cols[x];
    if (!col) continue;
    for (let y = 0; y < 7; y += 1) data[y * w + x] = col[y] === "1" ? 1 : 0;
  }
  return { w, h: 7, data };
}

/* =========================================================
   Scenes
   Each factory receives the resolved options (with `rect`)
   and returns { duration, base, kind, draw(t, api) }.
   ========================================================= */

/* ---------- Glyph Sweep — light navigation/scan pass ---------- */

function sweepScene(opts) {
  return {
    duration: clamp(opts.duration || 230, 140, 380),
    base: 0,
    kind: "sweep",
    draw(t, a) {
      const { w, h, buf, hash, step } = a;
      const band = Math.max(7, Math.round(w * 0.075));
      const front = -band + easeInOutCubic(t) * (w + band * 3 + h * 0.32);
      for (let y = 0; y < h; y += 1) {
        const row = y * w;
        const shift = y * 0.28;
        for (let x = 0; x < w; x += 1) {
          const rel = x + shift - front;
          if (rel > 0 || rel < -band) continue;
          if (((x + y) & 1) === 1) continue;
          if (step > 1 && (x & 1) === 1) continue;
          const depth = -rel;
          const inten = 1 - depth / band;
          const hsh = hash(x + 7, y + 13);
          if (hsh > 0.3 + 0.7 * inten) continue;
          const isRed = hash(x + 3, y + 29) < 0.08 + 0.12 * inten;
          const col = depth < 1.6 ? C.ink : isRed ? C.red : C.gray;
          const alpha = Math.round(235 * inten);
          if (alpha > 4) buf[row + x] = withAlpha(col, alpha);
        }
      }
    },
  };
}

/* ---------- Glyph Curtain — full-screen ceremony ---------- */

function curtainScene(opts) {
  const origin = opts.origin || {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
  };
  const duration = clamp(opts.duration || 560, 440, 720);
  const midAt = 0.46;
  const metric = (dx, dy) => {
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    return Math.max(ax, ay) + 0.42 * Math.min(ax, ay);
  };

  return {
    duration,
    base: 0,
    kind: "curtain",
    midAt,
    persistent: true,
    skipOnInput: true,
    draw(t, a) {
      const { w, h, buf, hash, step, rect } = a;
      const ox = clamp(((origin.x - rect.x) / rect.w) * w, 0, w - 1);
      const oy = clamp(((origin.y - rect.y) / rect.h) * h, 0, h - 1);
      const maxD = Math.max(
        metric(ox, oy),
        metric(w - 1 - ox, oy),
        metric(ox, h - 1 - oy),
        metric(w - 1 - ox, h - 1 - oy),
      );
      const grid = (x, y) =>
        (x % 6 === 0 && y % 6 === 0) || (x % 6 === 3 && y % 6 === 3);

      if (t < midAt) {
        const p = t / midAt;
        const R = easeOutCubic(p) * (maxD + 2.5);
        for (let y = 0; y < h; y += 1) {
          const dy = y - oy;
          const row = y * w;
          for (let x = 0; x < w; x += 1) {
            const dx = x - ox;
            const d = metric(dx, dy);
            if (d > R) continue; // still transparent — page shows through
            const idx = row + x;
            if (d > R - 1.6) {
              const hsh = hash(x + 3, y + 8);
              if (hsh < 0.72) {
                buf[idx] =
                  hash(x + 1, y + 2) < 0.25 ? C.red : C.ink;
                continue;
              }
            } else if (d > R - 5.5) {
              if (step < 2 || ((x + y) & 1) === 0) {
                const hsh = hash(x + 7, y + 2);
                if (hsh < 0.36) {
                  buf[idx] =
                    hash(x, y + 5) < 0.14 ? C.red : C.gray;
                  continue;
                }
              }
            }
            buf[idx] = grid(x, y) ? C.grid : C.bg;
          }
        }
      } else {
        const p = (t - midAt) / (1 - midAt);
        const R = easeInOutCubic(p) * (maxD + 3);
        for (let y = 0; y < h; y += 1) {
          const dy = y - oy;
          const row = y * w;
          for (let x = 0; x < w; x += 1) {
            const dx = x - ox;
            const d = metric(dx, dy);
            const idx = row + x;
            if (d <= R) {
              // hole opens: leave transparent, draw a dotted frontier inside
              if (d > R - 1.9) {
                const hsh = hash(x + 5, y + 9);
                if (hsh < 0.78) {
                  buf[idx] =
                    hash(x + 2, y + 7) < 0.18 ? C.red : C.ink;
                }
              }
              continue;
            }
            if (d < R + 3.4) {
              const hsh = hash(x + 11, y + 3);
              if (hsh < 0.74) {
                buf[idx] =
                  hash(x + 4, y + 6) < 0.2
                    ? C.red
                    : hash(x, y) < 0.5
                      ? C.ink
                      : C.gray;
                continue;
              }
            }
            buf[idx] = grid(x, y) ? C.grid : C.bg;
          }
        }
      }
    },
  };
}

/* ---------- Ignition — boot scene (~900ms, once per session) ---------- */

function ignitionScene(opts) {
  const duration = clamp(opts.duration || 900, 500, 1000);
  const T1 = 0.2;
  const T2 = 0.62;
  return {
    duration,
    base: C.bg,
    kind: "ignition",
    persistent: true,
    skipOnInput: true,
    draw(t, a) {
      const { w, h, buf, hash, step } = a;
      const cx = (w - 1) / 2;
      const cy = (h - 1) / 2;
      const cxi = Math.round(cx);
      const cyi = Math.round(cy);

      if (t < T1) {
        const p = t / T1;
        const half = easeOutCubic(p) * (w / 2 + 2);
        const row = cyi * w;
        for (let x = 0; x < w; x += 1) {
          const dx = Math.abs(x - cx);
          if (dx > half) continue;
          buf[row + x] = C.ink;
          if (p > 0.55) {
            const h1 = hash(x, 7);
            if (h1 < 0.3 && cyi - 1 >= 0) buf[row - w + x] = C.gray;
            if (h1 > 0.7 && cyi + 1 < h) buf[row + w + x] = C.gray;
          }
        }
        for (const dir of [-1, 1]) {
          const tx = Math.round(cx + dir * half);
          for (let yy = -1; yy <= 1; yy += 1) {
            for (let xx = -1; xx <= 1; xx += 1) {
              const px = tx + xx;
              const py = cyi + yy;
              if (px >= 0 && px < w && py >= 0 && py < h) {
                buf[py * w + px] = C.red;
              }
            }
          }
        }
        buf[row + cxi] = C.red;
        if (cxi + 1 < w) buf[row + cxi + 1] = C.red;
        if (cyi + 1 < h) buf[row + w + cxi] = C.red;
      } else if (t < T2) {
        const p = (t - T1) / (T2 - T1);
        const half = easeInOutCubic(p) * (h / 2 + 2);
        for (let y = 0; y < h; y += 1) {
          const dy = Math.abs(y - cy);
          if (dy > half + 1.5) continue;
          const row = y * w;
          const edge = half - dy < 1.3;
          for (let x = 0; x < w; x += 1) {
            const idx = row + x;
            if (edge) {
              if (step > 1 && ((x + y) & 1) === 1) continue;
              const hsh = hash(x + 5, y + 9);
              if (hsh < 0.42) buf[idx] = C.red;
              else if (hsh < 0.8) buf[idx] = C.ink;
              continue;
            }
            if (dy < 1.1) {
              buf[idx] = C.ink;
              continue;
            }
            if (((x + y) & 1) !== 0) continue;
            const hsh = hash(x + 17, y + 5);
            if (hsh > 0.9) buf[idx] = hsh > 0.985 ? C.ink : C.gray;
          }
        }
      } else {
        const p = (t - T2) / (1 - T2);
        const ease = easeInOutCubic(clamp(p * 1.15, 0, 1));
        const maxR = Math.hypot(w / 2, h / 2) + 3;
        for (let y = 0; y < h; y += 1) {
          const dy = y - cy;
          const row = y * w;
          for (let x = 0; x < w; x += 1) {
            const dx = x - cx;
            const d = Math.hypot(dx, dy) / maxR;
            const gate = 0.62 + hash(x + 13, y + 7) * 0.38;
            const idx = row + x;
            if (ease >= gate) {
              buf[idx] = 0;
              continue;
            }
            if ((x + y) & 1) continue;
            const hsh = hash(x + 17, y + 5);
            if (ease > gate - 0.07) {
              if (step > 1 && hsh < 0.5) continue;
              buf[idx] = hsh < 0.3 ? C.red : hsh < 0.82 ? C.ink : C.bg;
            } else if (hsh > 0.9) {
              buf[idx] = hsh > 0.985 ? C.ink : C.gray;
            }
          }
        }
      }
    },
  };
}

/* ---------- Decrypt — hero / wordmark assembly (~800ms) ---------- */

function decryptScene(opts) {
  const raster = rasterize(opts.text || "OLM MSG");
  return {
    duration: clamp(opts.duration || 800, 500, 900),
    base: 0,
    kind: "decrypt",
    skipOnInput: true,
    fadeOut: 150,
    draw(t, a) {
      const { w, h, buf, hash, rect } = a;
      const scale = Math.max(
        1,
        Math.floor(Math.min((w - 4) / raster.w, (h - 4) / raster.h)),
      );
      const gw = raster.w * scale;
      const gh = raster.h * scale;
      const x0 = Math.floor((w - gw) / 2);
      const y0 = Math.floor((h - gh) / 2);
      const ray = -6 + t * (gw + gh + 12);
      const noiseFade = Math.max(0, 1 - t * 1.7);
      const nx0 = Math.max(0, x0 - 4);
      const nx1 = Math.min(w - 1, x0 + gw + 3);
      const ny0 = Math.max(0, y0 - 3);
      const ny1 = Math.min(h - 1, y0 + gh + 2);
      // Keep the dot pitch identical in both axes when the rect is
      // stretched by the viewport clamp.
      const aspect = rect.w / Math.max(1, rect.h) / (w / Math.max(1, h));

      for (let y = ny0; y <= ny1; y += 1) {
        const row = y * w;
        const gy = Math.floor((y - y0) / scale);
        const inY = y >= y0 && y < y0 + gh;
        for (let x = nx0; x <= nx1; x += 1) {
          const gx = Math.floor((x - x0) / scale);
          const inX = x >= x0 && x < x0 + gw;
          const g =
            inX && inY && raster.data[gy * raster.w + gx] === 1;
          const hsh = hash(x + 31, y + 17);
          const onRay =
            inX &&
            inY &&
            Math.abs(x - x0 - (y - y0) * 0.8 * aspect - ray) < 0.65;
          if (onRay) {
            buf[row + x] = hsh < 0.84 ? C.red : C.gray;
            continue;
          }
          if (g) {
            const col = (x - x0) / gw;
            const thr = 0.12 + col * 0.5 + hsh * 0.22;
            if (t >= thr) {
              buf[row + x] = hsh > 0.94 ? C.gray : C.ink;
            } else if (hsh < 0.16 * noiseFade + 0.05) {
              buf[row + x] = hsh < 0.05 ? C.red : C.dim;
            }
          } else if (noiseFade > 0 && hsh < 0.1 * noiseFade) {
            buf[row + x] = hsh < 0.015 * noiseFade ? C.ink : C.dim;
          }
        }
      }
    },
  };
}

/* ---------- Reveal — hero/wordmark decrypted in place ----------
   Unlike `decrypt`, this scene does not redraw the text as a 5×7
   bitmap: it paints an opaque window in the surface colour and opens
   cell-sized transparent holes in a dithered wave behind the red scan
   ray. The real element underneath (e.g. the Handjet wordmark) shows
   through the holes with its exact final size, position and letterforms
   — the glyphs never swap shapes, so there is no font jump at the end. */

function revealScene(opts) {
  const cover = (opts.cover >>> 0) || 0xff0a0a0a;
  return {
    duration: clamp(opts.duration || 800, 500, 900),
    base: 0,
    kind: "reveal",
    skipOnInput: true,
    fadeOut: 0,
    draw(t, a) {
      const { w, h, buf, hash } = a;
      const p = clamp(t, 0, 1);
      const midY = (h - 1) / 2;
      const sMin = -midY * 0.8;
      const span = (w - 1) + (h - 1) * 0.8;
      const ray = sMin - 4 + p * (span + 8);
      const noiseFade = Math.max(0, 1 - p * 2.4);
      const noiseGain = noiseFade * noiseFade;

      for (let y = 0; y < h; y += 1) {
        const row = y * w;
        const skew = (y - midY) * 0.8;
        for (let x = 0; x < w; x += 1) {
          const s = x - skew;
          const hsh = hash(x + 31, y + 17);
          if (Math.abs(s - ray) < 0.62) {
            buf[row + x] = hsh < 0.84 ? C.red : C.gray;
            continue;
          }
          const sn = clamp((s - sMin) / span, 0, 1);
          const thr = 0.07 + sn * 0.72 + hash(x + 53, y + 7) * 0.2;
          if (p >= thr) {
            // Hole: leave the cell transparent so the DOM underneath
            // (the real wordmark and surface) shows through untouched.
            continue;
          }
          const hn = hash(x + 71, y + 29);
          if (noiseGain > 0 && hn < 0.16 * noiseGain) {
            buf[row + x] =
              hsh < 0.06 ? C.red : hn < 0.035 ? C.ink : C.dim;
            continue;
          }
          buf[row + x] = cover;
        }
      }
    },
  };
}

/* ---------- Rings — unlock: concentric glyph rings collapse to a red dot ---------- */

function ringsScene(opts) {
  return {
    duration: clamp(opts.duration || 450, 300, 600),
    base: 0,
    kind: "rings",
    skipOnInput: true,
    draw(t, a) {
      const { w, h, buf, hash } = a;
      const cx = (w - 1) / 2;
      const cy = (h - 1) / 2;
      const p = clamp(t, 0, 1);
      const maxR = Math.min(w, h) / 2 - 0.6;
      const r = maxR * (1 - Math.pow(p, 1.7));
      const rings = [r, r + 3.2, r + 6.4];
      const alphas = [255, 190, 120];

      for (let y = 0; y < h; y += 1) {
        const dy = y - cy;
        const row = y * w;
        for (let x = 0; x < w; x += 1) {
          const dx = x - cx;
          const m = Math.max(
            Math.abs(dx),
            Math.abs(dy),
            (Math.abs(dx) + Math.abs(dy)) * 0.72,
          );
          for (let k = 0; k < 3; k += 1) {
            if (Math.abs(m - rings[k]) > 0.62) continue;
            const hsh = hash(x + 7 + k * 13, y + 3 + k * 5);
            if (hsh < 0.82) {
              const base =
                k === 0
                  ? hsh < 0.13
                    ? C.red
                    : C.ink
                  : k === 1
                    ? C.gray
                    : C.dim;
              buf[row + x] = withAlpha(base, alphas[k]);
            }
            break;
          }
        }
      }

      const tickR = Math.max(2, Math.round(r + 1));
      for (const [tx, ty] of [
        [cx + tickR, cy],
        [cx - tickR, cy],
        [cx, cy + tickR],
        [cx, cy - tickR],
      ]) {
        const ix = Math.round(tx);
        const iy = Math.round(ty);
        if (ix >= 0 && iy >= 0 && ix < w && iy < h) {
          buf[iy * w + ix] = withAlpha(C.ink, 220);
        }
      }

      const core = p > 0.72 ? 1 : 0;
      for (let yy = -core; yy <= core; yy += 1) {
        for (let xx = -core; xx <= core; xx += 1) {
          const ix = Math.round(cx) + xx;
          const iy = Math.round(cy) + yy;
          if (ix >= 0 && iy >= 0 && ix < w && iy < h) {
            buf[iy * w + ix] = p > 0.72 ? C.red : C.ink;
          }
        }
      }
    },
  };
}

/* ---------- Burst — cipher burst on a sent/received message (~240ms) ---------- */

function burstScene(opts) {
  const origin = opts.origin || null;
  return {
    duration: clamp(opts.duration || 240, 160, 260),
    base: 0,
    kind: "burst",
    draw(t, a) {
      const { w, h, buf, hash, rect } = a;
      const ox = origin
        ? clamp(((origin.x - rect.x) / rect.w) * w, 0, w - 1)
        : w / 2;
      const oy = origin
        ? clamp(((origin.y - rect.y) / rect.h) * h, 0, h - 1)
        : h / 2;
      const e = easeOutCubic(t);
      const fade = 1 - t;
      const maxR = Math.min(w, h) * 0.46;

      if (fade > 0.02) {
        const ringR = e * maxR;
        for (let y = 0; y < h; y += 1) {
          const dy = y - oy;
          const row = y * w;
          for (let x = 0; x < w; x += 1) {
            const dx = x - ox;
            const d = Math.hypot(dx, dy);
            if (Math.abs(d - ringR) <= 0.75 && hash(x + 3, y + 11) < 0.55) {
              buf[row + x] = withAlpha(
                hash(x + 5, y + 2) < 0.14 ? C.red : C.ink,
                210 * fade + 30,
              );
            }
          }
        }
      }

      const count = 46;
      for (let i = 0; i < count; i += 1) {
        const ang = hash(i + 1, 37) * Math.PI * 2;
        const speed = 0.45 + hash(i + 5, 53) * 0.55;
        const r = e * maxR * speed;
        const x = Math.round(ox + Math.cos(ang) * r);
        const y = Math.round(oy + Math.sin(ang) * r * 0.82);
        const red = hash(i + 9, 71) < 0.16;
        const alpha = Math.round(255 * Math.pow(fade, 1.15));
        const col = withAlpha(
          red ? C.red : hash(i, 13) < 0.35 ? C.gray : C.ink,
          alpha,
        );
        const big = hash(i + 3, 19) > 0.86 && t < 0.6 ? 1 : 0;
        for (let yy = 0; yy <= big; yy += 1) {
          for (let xx = 0; xx <= big; xx += 1) {
            const px = x + xx;
            const py = y + yy;
            if (px >= 0 && py >= 0 && px < w && py < h) {
              buf[py * w + px] = col;
            }
          }
        }
      }

      if (t < 0.5) {
        const s = t < 0.25 ? 2 : 1;
        for (let yy = -s; yy <= s; yy += 1) {
          for (let xx = -s; xx <= s; xx += 1) {
            const px = Math.round(ox) + xx;
            const py = Math.round(oy) + yy;
            if (px >= 0 && py >= 0 && px < w && py < h) {
              buf[py * w + px] = withAlpha(t < 0.2 ? C.red : C.ink, 255 * fade + 40);
            }
          }
        }
      }
    },
  };
}

/* ---------- Fault — localized red glitch (~350ms) ---------- */

function faultScene(opts) {
  return {
    duration: clamp(opts.duration || 350, 260, 420),
    base: 0,
    kind: "fault",
    draw(t, a) {
      const { w, h, buf, hash } = a;
      const fade = 1 - t;
      const seed = Math.floor(t * 18);
      const alpha = Math.round(255 * Math.pow(fade, 0.8));

      for (let x = 0; x < w; x += 1) {
        if (hash(x + seed, 3) < 0.62) {
          buf[x] = withAlpha(C.red, alpha);
          buf[(h - 1) * w + x] = withAlpha(C.red, alpha);
        }
      }
      for (let y = 0; y < h; y += 1) {
        if (hash(y + seed, 5) < 0.62) {
          buf[y * w] = withAlpha(C.red, alpha);
          buf[y * w + w - 1] = withAlpha(C.red, alpha);
        }
      }
      for (let k = 0; k < 2; k += 1) {
        for (let j = 0; j < 2; j += 1) {
          buf[j * w + k] = withAlpha(C.red, alpha);
          buf[j * w + (w - 1 - k)] = withAlpha(C.red, alpha);
          buf[(h - 1 - j) * w + k] = withAlpha(C.red, alpha);
          buf[(h - 1 - j) * w + (w - 1 - k)] = withAlpha(C.red, alpha);
        }
      }

      for (let y = 1; y < h - 1; y += 1) {
        const h1 = hash(y * 7 + 1, seed * 13 + 2);
        if (h1 < 0.8) continue;
        const start = Math.floor(hash(y, seed + 11) * w * 0.55);
        const len = Math.floor((0.18 + hash(y, seed + 17) * 0.4) * w);
        const end = Math.min(w - 1, start + len);
        for (let x = start; x < end; x += 1) {
          if (hash(x >> 1, y + seed * 3) < 0.62) {
            buf[y * w + x] = withAlpha(
              hash(x, y + seed) < 0.22 ? C.ink : C.red,
              Math.round(alpha * 0.9),
            );
          }
        }
      }

      if (t < 0.4) {
        const k = t / 0.4;
        for (let x = 0; x < w; x += 1) {
          const y = Math.round(k * h - 2 + (x / w) * 3);
          if (y >= 0 && y < h) {
            buf[y * w + x] = withAlpha(C.ink, Math.round(235 * (1 - k)));
          }
        }
      }
    },
  };
}

const SCENES = {
  sweep: sweepScene,
  curtain: curtainScene,
  ignition: ignitionScene,
  decrypt: decryptScene,
  reveal: revealScene,
  rings: ringsScene,
  burst: burstScene,
  fault: faultScene,
};

/* =========================================================
   Runtime — single overlay + single rAF loop
   ========================================================= */

let layer = null;
let canvas = null;
let ctx = null;
let current = null;
let idleWaiters = [];

/* Callbacks waiting for the stage to be free (e.g. hero decrypt queued
   behind the boot Ignition ceremony). */
function flushIdle() {
  if (current || !idleWaiters.length) return;
  const list = idleWaiters;
  idleWaiters = [];
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (entry.done) continue;
    entry.done = true;
    safe(entry.fn);
    if (current) {
      idleWaiters.push(...list.slice(i + 1).filter((item) => !item.done));
      break;
    }
  }
}

function afterIdle(fn) {
  if (!current) {
    safe(fn);
    return () => {};
  }
  const entry = { fn, done: false };
  idleWaiters.push(entry);
  return () => {
    entry.done = true;
  };
}

function ensureLayer() {
  if (layer) return;
  layer = document.createElement("div");
  layer.className = "glyph-stage";
  layer.setAttribute("aria-hidden", "true");
  layer.hidden = true;
  canvas = document.createElement("canvas");
  canvas.className = "glyph-stage__canvas";
  canvas.width = 1;
  canvas.height = 1;
  layer.appendChild(canvas);
  document.body.appendChild(layer);
  ctx = canvas.getContext("2d", { alpha: true });
}

function resolveRect(raw) {
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const r = raw || { x: 0, y: 0, w: vw, h: vh };
  const x = clamp(Math.round(r.x), 0, Math.max(0, vw - 8));
  const y = clamp(Math.round(r.y), 0, Math.max(0, vh - 8));
  const w = clamp(Math.round(r.w), 8, vw - x);
  const h = clamp(Math.round(r.h), 8, vh - y);
  return { x, y, w, h };
}

function safe(fn, arg) {
  if (typeof fn !== "function") return;
  try {
    fn(arg);
  } catch (error) {
    console.error("[glyph-stage]", error);
  }
}

function onSkipInput(event) {
  if (!current) return;
  if (event.type === "keydown") {
    if (
      event.key === "Tab" ||
      event.key === "Shift" ||
      event.key === "Control" ||
      event.key === "Alt" ||
      event.key === "Meta"
    ) {
      return;
    }
  }
  skip();
}

function attachInput(run) {
  if (!run.scene.skipOnInput) return;
  window.addEventListener("pointerdown", onSkipInput, true);
  window.addEventListener("keydown", onSkipInput, true);
}

function detachInput(run) {
  if (!run.scene.skipOnInput) return;
  window.removeEventListener("pointerdown", onSkipInput, true);
  window.removeEventListener("keydown", onSkipInput, true);
}

function hideLayer(run, instant) {
  if (!layer || current) return;
  const fade = instant ? 0 : run.scene.fadeOut || 0;
  if (fade > 0) {
    canvas.getAnimations().forEach((anim) => anim.cancel());
    const anim = canvas.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: fade,
      easing: "ease-out",
      fill: "forwards",
    });
    anim.finished
      .then(() => {
        if (current || !layer) return;
        anim.cancel();
        canvas.style.opacity = "1";
        layer.hidden = true;
        layer.classList.remove("is-active");
      })
      .catch(() => {});
  } else {
    canvas.getAnimations().forEach((anim) => anim.cancel());
    canvas.style.opacity = "1";
    layer.hidden = true;
    layer.classList.remove("is-active");
  }
}

function finish(run, { cancelled = false, instant = false, silent = false } = {}) {
  if (!run || run.finished) return;
  run.finished = true;
  cancelAnimationFrame(run.raf);
  detachInput(run);
  if (current === run) current = null;

  if (cancelled) {
    safe(run.onCancel);
  } else {
    if (run.midAt != null && !run.midFired) {
      run.midFired = true;
      safe(run.onMid);
    }
    safe(run.onDone);
  }
  if (!current) hideLayer(run, instant);
  if (!current && !silent) flushIdle();
}

function tick(now) {
  const run = current;
  if (!run || run.finished) return;

  const dt = run.prev ? now - run.prev : 16;
  run.prev = now;
  if (dt > 20) {
    run.slow += 1;
    if (run.slow >= 4 && run.step === 1) run.step = 2;
  } else if (run.slow > 0) {
    run.slow -= 1;
  }

  const t = clamp((now - run.start) / run.duration, 0, 1);
  const buf = run.buf;
  buf.fill(run.scene.base || 0);

  const api = {
    w: run.cols,
    h: run.rows,
    buf,
    C,
    hash: hash2,
    step: run.step,
    rect: run.rect,
  };
  try {
    run.scene.draw(t, api);
  } catch (error) {
    console.error("[glyph-stage]", error);
    finish(run, { cancelled: true });
    return;
  }
  ctx.putImageData(run.img, 0, 0);

  if (!run.started) {
    run.started = true;
    safe(run.onFirstFrame);
    if (run.finished || current !== run) return;
  }

  if (run.midAt != null && !run.midFired && t >= run.midAt) {
    run.midFired = true;
    safe(run.onMid);
    if (run.finished || current !== run) return;
  }

  if (t >= 1) {
    finish(run, {});
    return;
  }
  run.raf = requestAnimationFrame(tick);
}

function run(kind, opts = {}) {
  if (prefersReducedMotion()) return null;
  const factory = SCENES[kind];
  if (!factory) return null;

  if (current) {
    // Never let a light transient effect cut off a ceremony.
    if (current.persistent && kind !== "curtain") return null;
    finish(current, { cancelled: true, instant: true, silent: true });
  }

  ensureLayer();
  if (!ctx) return null;

  const rect = resolveRect(opts.rect);
  const cell = opts.cell || clamp(Math.round(rect.w / 300), 3, 6);
  const cols = Math.max(4, Math.round(rect.w / cell));
  const rows = Math.max(4, Math.round(rect.h / cell));
  const scene = factory({ ...opts, rect });
  const duration = clamp(opts.duration || scene.duration, 100, 1200);

  canvas.getAnimations().forEach((anim) => anim.cancel());
  canvas.style.opacity = "1";
  layer.style.left = `${rect.x}px`;
  layer.style.top = `${rect.y}px`;
  layer.style.width = `${rect.w}px`;
  layer.style.height = `${rect.h}px`;
  layer.hidden = false;
  layer.classList.add("is-active");
  canvas.width = cols;
  canvas.height = rows;
  canvas.style.width = `${rect.w}px`;
  canvas.style.height = `${rect.h}px`;

  const img = ctx.createImageData(cols, rows);
  const run = {
    kind,
    scene,
    opts,
    rect,
    cols,
    rows,
    img,
    buf: new Uint32Array(img.data.buffer),
    duration,
    midAt: scene.midAt != null ? scene.midAt : null,
    midFired: false,
    persistent: !!scene.persistent,
    step: 1,
    slow: 0,
    prev: 0,
    start: performance.now(),
    raf: 0,
    finished: false,
    started: false,
    onMid: opts.onMid,
    onFirstFrame: opts.onFirstFrame,
    onDone: opts.onDone,
    onCancel: opts.onCancel,
  };

  run.handle = {
    kind,
    skip() {
      if (!run.finished) finish(run, { instant: true });
    },
    cancel() {
      if (!run.finished) finish(run, { cancelled: true, instant: true });
    },
    get active() {
      return !run.finished;
    },
  };

  current = run;
  attachInput(run);
  run.raf = requestAnimationFrame(tick);
  return run.handle;
}

function skip() {
  if (current) finish(current, { instant: true });
}

function cancelTransient() {
  if (current && !current.persistent) finish(current, { cancelled: true, instant: true });
}

function cancelAll() {
  if (current) finish(current, { cancelled: true, instant: true });
}

export const GlyphStage = {
  run,
  afterIdle,
  skip,
  cancelTransient,
  cancelAll,
  isActive: () => !!current,
  isPersistent: () => !!(current && current.persistent),
  kinds: Object.keys(SCENES),
};
