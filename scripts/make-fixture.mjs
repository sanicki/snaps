// Generates the fake-camera video for the Playwright capture tests:
// tests/fixtures/print.y4m (480x360, 10 fps, 10 s loop, ~26 MB, gitignored).
//
// A textured print on a table holds still straight-on, then holds with each
// of the four PhotoScan-style dots (a quarter of the way in from each print
// corner) under the screen center, so auto-capture can complete a whole
// scan. The print partly leaves the frame at those positions, as it does on
// a phone. A light reflection stays fixed in the frame, so the glare moves
// across the print between frames.
//
// Usage: node scripts/make-fixture.mjs [output path]
import { mkdirSync, openSync, writeSync, closeSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'print.y4m');

const W = 480;
const H = 360;

const FPS = 10;
const HOLD = 15; // frames held at each position (1.5 s)
const MOVE = 5; // frames moving between positions (0.5 s)
const PRINT_W = 300;
const PRINT_H = 220;
// Print-center offsets (normalized to the frame): straight on, then the
// top-left, top-right, bottom-right and bottom-left dots at the center. A dot
// sits at 0.75 × (corner − center) from the print center.
const DOT_X = (0.75 * PRINT_W) / 2 / W;
const DOT_Y = (0.75 * PRINT_H) / 2 / H;
const POSITIONS = [
  [0, 0],
  [DOT_X, DOT_Y],
  [-DOT_X, DOT_Y],
  [-DOT_X, -DOT_Y],
  [DOT_X, -DOT_Y],
];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RGB texture of the print: white border, colored shapes, a little grain. */
function printTexture(pw, ph) {
  const rand = rng(11);
  const px = new Float32Array(pw * ph * 3);
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const o = (y * pw + x) * 3;
      px[o] = 120 + 60 * (x / pw);
      px[o + 1] = 130 + 40 * Math.sin((y / ph) * Math.PI);
      px[o + 2] = 160 - 50 * (y / ph);
    }
  }
  for (let i = 0; i < 160; i++) {
    const cx = rand() * pw;
    const cy = rand() * ph;
    const s = 4 + rand() * 18;
    const c = [rand() * 230, rand() * 230, rand() * 230];
    const disc = rand() < 0.45;
    for (let y = Math.max(0, Math.floor(cy - s)); y < Math.min(ph, cy + s); y++) {
      for (let x = Math.max(0, Math.floor(cx - s)); x < Math.min(pw, cx + s); x++) {
        if (disc && (x - cx) ** 2 + (y - cy) ** 2 > s * s) continue;
        const o = (y * pw + x) * 3;
        px[o] = c[0];
        px[o + 1] = c[1];
        px[o + 2] = c[2];
      }
    }
  }
  const border = 8;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const o = (y * pw + x) * 3;
      if (x < border || y < border || x >= pw - border || y >= ph - border) {
        px[o] = px[o + 1] = px[o + 2] = 238;
      } else {
        const n = (rand() - 0.5) * 10;
        for (let c = 0; c < 3; c++) px[o + c] = Math.min(228, Math.max(0, px[o + c] + n));
      }
    }
  }
  return px;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Print offset for frame index f. */
function offsetAt(f) {
  const segment = HOLD + MOVE;
  const i = Math.floor(f / segment) % POSITIONS.length;
  const within = f % segment;
  const a = POSITIONS[i];
  const b = POSITIONS[(i + 1) % POSITIONS.length];
  if (within < HOLD) return a;
  const t = smooth((within - HOLD + 1) / (MOVE + 1));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function renderFrame(texture, pw, ph, offset, out) {
  const angle = 0.015; // a slightly skewed print
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = W / 2 + offset[0] * W;
  const cy = H / 2 + offset[1] * H;
  const glare = { x: W * 0.57, y: H * 0.42, r: 34 };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Table: dark, slightly graded.
      let r = 52 + 10 * (y / H);
      let g = 50 + 8 * (y / H);
      let b = 48;
      // Inverse-map into print coordinates (bilinear sample).
      const dx = x - cx;
      const dy = y - cy;
      const u = cos * dx + sin * dy + pw / 2;
      const v = -sin * dx + cos * dy + ph / 2;
      if (u >= 0 && v >= 0 && u < pw - 1 && v < ph - 1) {
        const x0 = Math.floor(u);
        const y0 = Math.floor(v);
        const fx = u - x0;
        const fy = v - y0;
        const sample = (c) => {
          const at = (xx, yy) => texture[(yy * pw + xx) * 3 + c];
          return (
            at(x0, y0) * (1 - fx) * (1 - fy) +
            at(x0 + 1, y0) * fx * (1 - fy) +
            at(x0, y0 + 1) * (1 - fx) * fy +
            at(x0 + 1, y0 + 1) * fx * fy
          );
        };
        r = sample(0);
        g = sample(1);
        b = sample(2);
        // Specular glare only appears on the glossy print.
        const d2 = (x - glare.x) ** 2 + (y - glare.y) ** 2;
        const k = Math.min(1, 1.6 * Math.exp(-d2 / (2 * (glare.r / 2) ** 2)));
        r += (255 - r) * k;
        g += (255 - g) * k;
        b += (255 - b) * k;
      }
      const o = (y * W + x) * 3;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
    }
  }
}

/** RGB → I420 (BT.601, limited range). */
function toI420(rgb, yuv) {
  const ySize = W * H;
  const cw = W / 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      const r = rgb[o];
      const g = rgb[o + 1];
      const b = rgb[o + 2];
      yuv[y * W + x] = Math.round(16 + 0.257 * r + 0.504 * g + 0.098 * b);
    }
  }
  for (let y = 0; y < H / 2; y++) {
    for (let x = 0; x < cw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const o = ((y * 2 + oy) * W + x * 2 + ox) * 3;
        r += rgb[o] / 4;
        g += rgb[o + 1] / 4;
        b += rgb[o + 2] / 4;
      }
      yuv[ySize + y * cw + x] = Math.round(128 - 0.148 * r - 0.291 * g + 0.439 * b);
      yuv[ySize + (H / 2) * cw + y * cw + x] = Math.round(128 + 0.439 * r - 0.368 * g - 0.071 * b);
    }
  }
}

export function makeFixture(path = FIXTURE_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const pw = PRINT_W;
  const ph = PRINT_H;
  const texture = printTexture(pw, ph);
  const rgb = new Float32Array(W * H * 3);
  const yuv = new Uint8Array((W * H * 3) / 2);
  const frames = POSITIONS.length * (HOLD + MOVE);
  const fd = openSync(path, 'w');
  try {
    writeSync(fd, `YUV4MPEG2 W${String(W)} H${String(H)} F${String(FPS)}:1 Ip A1:1 C420jpeg\n`);
    for (let f = 0; f < frames; f++) {
      renderFrame(texture, pw, ph, offsetAt(f), rgb);
      toI420(rgb, yuv);
      writeSync(fd, 'FRAME\n');
      writeSync(fd, yuv);
    }
  } finally {
    closeSync(fd);
  }
  return path;
}

/** Creates the fixture unless it already exists. */
export function ensureFixture(path = FIXTURE_PATH) {
  return existsSync(path) ? path : makeFixture(path);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const t = Date.now();
  const path = makeFixture(process.argv[2]);
  console.log(`Wrote ${path} in ${String(Date.now() - t)} ms`);
}
