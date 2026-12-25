// Compares the model with the source sprite in the view it was drawn in.
import { addGroundShadow, camera, renderView, stageSizeFor } from "./render.mjs";

/**
 * Draws the model into a cell like the sprite's (same size and same anchor point).
 * Whatever does not fit is clipped: the point here is to compare it, not to deliver it.
 */
export function cellView(model, ch, { yaw = ch.reference.yaw, squash = ch.reference.squash, shadow = false } = {}) {
  const v0 = model.parts[0];
  const view = renderView(model, {
    yaw, ...camera(squash), size: stageSizeFor(v0.w, v0.l, v0.h), shadeFn: ch.shadeFn,
    outline: ch.outline, outlineWidth: ch.outlineWidth, lightDir: ch.light,
  });
  if (shadow && ch.shadow) addGroundShadow(view, ch.shadow);
  const [cw, chh] = ch.cell.size, [ax, ay] = ch.cell.anchor;
  const data = new Uint8ClampedArray(cw * chh * 4);
  const fx0 = view.ax - ax, fy0 = view.ay - ay;
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const sx = fx0 + x, sy = fy0 + y;
    if (sx < 0 || sy < 0 || sx >= view.width || sy >= view.height) continue;
    const s = (sy * view.width + sx) * 4, t = (y * cw + x) * 4;
    data[t] = view.data[s]; data[t + 1] = view.data[s + 1]; data[t + 2] = view.data[s + 2]; data[t + 3] = view.data[s + 3];
  }
  return { width: cw, height: chh, data };
}

/** Horizontal mirror of a cell around the anchor point column. */
export function mirrorCell(img, ax) {
  const { width: w, height: h } = img, data = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = 2 * ax - x;
    if (sx < 0 || sx >= w) continue;
    const s = (y * w + sx) * 4, t = (y * w + x) * 4;
    data[t] = img.data[s]; data[t + 1] = img.data[s + 1]; data[t + 2] = img.data[s + 2]; data[t + 3] = img.data[s + 3];
  }
  return { width: w, height: h, data };
}

/**
 * Offset (dx, dy) of the model, up to `radius` px, that gives the most silhouette in common with the
 * sprite. If it is not (0, 0), the anchor point (cell.anchor) is off by that same amount.
 */
export function bestShift(sprite, model, radius = 3) {
  const w = sprite.width, h = sprite.height;
  const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
  let na = 0, nb = 0;
  for (let i = 0; i < w * h; i++) { if (sprite.data[i * 4 + 3] === 255) { a[i] = 1; na++; } if (model.data[i * 4 + 3] === 255) { b[i] = 1; nb++; } }
  let best = { dx: 0, dy: 0, iou: -1 }, base = 0;
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    let inter = 0;
    for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++) for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) if (a[y * w + x] && b[(y - dy) * w + (x - dx)]) inter++;
    const iou = inter / (na + nb - inter || 1);
    if (!dx && !dy) base = iou;
    if (iou > best.iou + 1e-9 || (Math.abs(iou - best.iou) <= 1e-9 && Math.abs(dx) + Math.abs(dy) < Math.abs(best.dx) + Math.abs(best.dy))) best = { dx, dy, iou };
  }
  return { ...best, base };
}

const boxOfMask = (img) => {
  let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (img.data[(y * img.width + x) * 4 + 3] !== 255) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
};

/**
 * Likeness measurements between two cells of the same size (only opaque pixels count;
 * the translucent ground shadow is left out):
 *   iou     = common silhouette / total silhouette (1 = identical)
 *   box     = model's [left, top, right, bottom] minus the sprite's, in px
 *   palette = half the sum of the differences in each color's share (0 = same shares)
 *   exact   = fraction of the common silhouette with exactly the same color
 */
export function compareCells(sprite, model) {
  const n = sprite.width * sprite.height;
  let inter = 0, union = 0, exact = 0, ns = 0, nm = 0;
  const hs = new Map(), hm = new Map();
  for (let i = 0; i < n; i++) {
    const o = i * 4, a = sprite.data[o + 3] === 255, b = model.data[o + 3] === 255;
    if (!a && !b) continue;
    union++;
    const ks = a ? (sprite.data[o] << 16) | (sprite.data[o + 1] << 8) | sprite.data[o + 2] : -1;
    const km = b ? (model.data[o] << 16) | (model.data[o + 1] << 8) | model.data[o + 2] : -1;
    if (a) { ns++; hs.set(ks, (hs.get(ks) ?? 0) + 1); }
    if (b) { nm++; hm.set(km, (hm.get(km) ?? 0) + 1); }
    if (a && b) { inter++; if (ks === km) exact++; }
  }
  let pal = 0;
  for (const k of new Set([...hs.keys(), ...hm.keys()])) pal += Math.abs((hs.get(k) ?? 0) / (ns || 1) - (hm.get(k) ?? 0) / (nm || 1));
  const bs = boxOfMask(sprite), bm = boxOfMask(model);
  return {
    iou: union ? inter / union : 0, palette: pal / 2, exact: inter ? exact / inter : 0,
    box: bs && bm ? bm.map((v, i) => v - bs[i]) : null, spriteBox: bs, modelBox: bm, spritePx: ns, modelPx: nm,
  };
}
