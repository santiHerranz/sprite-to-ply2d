// Reading and measuring sprite sheets (read-only: nothing is ever written to the source folder).
import fs from "node:fs";
import { decodePng } from "./ply2d.mjs";

export const rgbKey = (r, g, b) => (r << 16) | (g << 8) | b;
export const keyOf = (c) => rgbKey(c[0], c[1], c[2]);
export const keyRgb = (k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
export const hex = (c) => "#" + c.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
export const luma = (c) => Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);

/**
 * Loads a sheet. The frame size comes from `frame: [w, h]`, from `grid: [columns, rows]`
 * or, if it is a horizontal strip of square frames (width a multiple of height), from the height.
 * `sheet.frame(col, row)` returns a frame with its own coordinates (0,0 at the top left).
 */
export async function loadSheet(file, { frame, grid } = {}) {
  const img = await decodePng(new Uint8Array(fs.readFileSync(file)));
  let fw, fh;
  if (frame) [fw, fh] = frame;
  else if (grid) { fw = img.width / grid[0]; fh = img.height / grid[1]; }
  else if (img.width % img.height === 0) fw = fh = img.height;
  else throw new Error(`I don't know the frame size of ${file} (${img.width}x${img.height}): give it with frame: [w, h] or grid: [columns, rows]`);
  if (!Number.isInteger(fw) || !Number.isInteger(fh) || img.width % fw || img.height % fh) {
    throw new Error(`${file}: ${img.width}x${img.height} is not a multiple of the frame ${fw}x${fh}`);
  }
  const sheet = { file, width: img.width, height: img.height, data: img.data, fw, fh, cols: img.width / fw, rows: img.height / fh };
  sheet.frame = (col, row = 0) => makeFrame(sheet, col, row);
  return sheet;
}

function makeFrame(sheet, col, row) {
  const { data, width, fw, fh } = sheet;
  if (col < 0 || row < 0 || col >= sheet.cols || row >= sheet.rows) throw new Error(`${sheet.file}: there is no frame (${col}, ${row}); the sheet is ${sheet.cols}x${sheet.rows}`);
  const ox = col * fw, oy = row * fh;
  const inside = (x, y) => x >= 0 && y >= 0 && x < fw && y < fh;
  const off = (x, y) => ((oy + y) * width + ox + x) * 4;
  return {
    sheet, col, row, w: fw, h: fh,
    alpha: (x, y) => (inside(x, y) ? data[off(x, y) + 3] : 0),
    opaque: (x, y) => inside(x, y) && data[off(x, y) + 3] === 255,
    /** Color as integer 0xRRGGBB, or -1 if the pixel is not opaque. */
    key: (x, y) => {
      if (!inside(x, y)) return -1;
      const o = off(x, y);
      return data[o + 3] === 255 ? (data[o] << 16) | (data[o + 1] << 8) | data[o + 2] : -1;
    },
    rgba: (x, y) => {
      if (!inside(x, y)) return [0, 0, 0, 0];
      const o = off(x, y);
      return [data[o], data[o + 1], data[o + 2], data[o + 3]];
    },
  };
}

/** Box [x0, y0, x1, y1] (inclusive) of the pixels matching `pred` (by default, the opaque ones). */
export function boxOf(fr, pred = fr.opaque) {
  let x0 = fr.w, y0 = fr.h, x1 = -1, y1 = -1;
  for (let y = 0; y < fr.h; y++) for (let x = 0; x < fr.w; x++) {
    if (!pred(x, y)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

/** First and last x of row `y` matching `pred`, or null. Useful for measuring profiles. */
export function rowSpan(fr, y, pred = fr.opaque) {
  let a = -1, b = -1;
  for (let x = 0; x < fr.w; x++) if (pred(x, y)) { if (a < 0) a = x; b = x; }
  return a < 0 ? null : [a, b];
}

/** Color count: opaque ones by 0xRRGGBB key and translucent ones by "r,g,b,a". */
export function census(fr, into = { opaque: new Map(), translucent: new Map() }) {
  for (let y = 0; y < fr.h; y++) for (let x = 0; x < fr.w; x++) {
    const [r, g, b, a] = fr.rgba(x, y);
    if (a === 0) continue;
    if (a === 255) { const k = rgbKey(r, g, b); into.opaque.set(k, (into.opaque.get(k) ?? 0) + 1); }
    else { const k = `${r},${g},${b},${a}`; into.translucent.set(k, (into.translucent.get(k) ?? 0) + 1); }
  }
  return into;
}

/** Number of differing pixels between two frames of the same size (0 = identical). */
export function diffCount(a, b) {
  let n = 0;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const p = a.rgba(x, y), q = b.rgba(x, y);
    if (p[3] !== q[3] || (p[3] && (p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]))) n++;
  }
  return n;
}

/** Frame as a standalone RGBA image { width, height, data }. */
export function frameImage(fr) {
  const data = new Uint8ClampedArray(fr.w * fr.h * 4);
  for (let y = 0; y < fr.h; y++) for (let x = 0; x < fr.w; x++) data.set(fr.rgba(x, y), (y * fr.w + x) * 4);
  return { width: fr.w, height: fr.h, data };
}

/**
 * Reads the frames of a source `{ file, row = 0, frames?, frame?, grid? }` (the one the
 * character declares for the rest pose and each animation). `frames` are the columns, all by default.
 */
export async function loadSourceFrames(source, count) {
  const sheet = await loadSheet(source.file, { frame: source.frameSize, grid: source.grid });
  const row = source.row ?? 0;
  const cols = source.frames ?? Array.from({ length: count ?? sheet.cols }, (_, i) => i);
  return cols.map((c) => sheet.frame(c, row));
}
