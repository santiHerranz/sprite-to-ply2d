// Render of single views and turntable sheets with the ply2d rasterizer. Works the same in
// Node and in the browser (the viewer bundles it as is).
// (renderSpriteSheet in ply2d 0.1.1 does not rotate the pivot with the model, so the rotation is
// assembled here with the same primitives its interactive controller uses.)
import {
  applyOutlines, createStage, drawVolumeInverse, makeLight, packRgba, rotZXY,
} from "./ply2d.mjs";

export const DEFAULT_INK = [22, 28, 46];
export const LIGHT_DIR = [-0.5, 0.4, 0.75];                    // above, to the left and in front
/** Outline colors for `renderView` from the sprite's ink color. */
export const outlineOf = (ink = DEFAULT_INK) => ({ outlineCol: packRgba(...ink), creaseCol: packRgba(...ink) });
const DEFAULT_OUTLINE = outlineOf();

/** Orthographic camera at `squash` = sine of the elevation; layers are spaced by its cosine. */
export const camera = (squash) => ({ squash, lift: Math.sqrt(Math.max(0, 1 - squash * squash)) });
export const CAM_SIDE = camera(0.25);                          // almost side-on (14 degrees)
export const CAM_TOP_DOWN = camera(0.68);                      // ply2d's default tilt (43 degrees)

/**
 * Palette ramp shading: instead of multiplying the color (which yields tones that are not
 * in the sprite), each color steps down one or two steps along its original ramp.
 * `ramps` = { color: [shadow, midtone, light] } with names from `palette` (or [r, g, b]).
 * A color without a ramp comes out flat. `lit` and `mid` are the n·l thresholds.
 */
export function makeRampShader(palette, ramps = {}, { lit = 0.02, mid = -0.5 } = {}) {
  const rgb = (c) => {
    const v = typeof c === "string" ? palette[c] : c;
    if (!v) throw new Error(`The ramp names a color that is not in the palette: ${c}`);
    return v;
  };
  const table = new Map();
  for (const [name, steps] of Object.entries(ramps)) {
    if (!Array.isArray(steps) || steps.length !== 3) throw new Error(`The ramp for "${name}" needs 3 steps: [shadow, midtone, light]`);
    const b = rgb(name);
    table.set((b[0] << 16) | (b[1] << 8) | b[2], steps.map((c) => packRgba(...rgb(c))));
  }
  return (r, g, b, nx, ny, nz, _mat, _emi, light) => {
    const ramp = table.get((r << 16) | (g << 8) | b);
    if (!ramp) return packRgba(r, g, b);
    const ndl = nx * light.lx + ny * light.ly + nz * light.lz;
    return ramp[ndl > lit ? 2 : ndl > mid ? 1 : 0];
  };
}

/** Side (even) of a square canvas that fits any rotation of a w x l x h volume. */
export const stageSizeFor = (w, l, h) => 2 * Math.ceil((Math.hypot(w, l) + h + 16) / 2);

const flatShade = (r, g, b) => packRgba(r, g, b);

/**
 * Outline between parts: painted on the part behind, against the edge of the one that
 * covers it, with the same thickness as the outer outline. (The ply2d one only marks the right
 * and bottom edges, inside the front part.)
 */
function partOutlines(stage, ink, width, gap = 3) {
  const { aw, ah, buf32, zBuf, idBuf } = stage;
  const offs = [1, -1, aw, -aw];
  if (width >= 2) offs.push(2, -2, 2 * aw, -2 * aw, aw + 1, aw - 1, -aw + 1, -aw - 1);
  const hit = [];
  for (let y = 2; y < ah - 2; y++) for (let x = 2; x < aw - 2; x++) {
    const i = y * aw + x, id = idBuf[i];
    if (!id) continue;
    for (const o of offs) {
      const nb = idBuf[i + o];
      if (nb && (nb >> 7) !== (id >> 7) && zBuf[i + o] - zBuf[i] > gap) { hit.push(i); break; }
    }
  }
  for (const i of hit) buf32[i] = ink;
}

/**
 * The outer outline is painted on empty pixels, with no depth. Before drawing
 * the effects we give it that of the drawn pixel closest to the camera around it, so that
 * a trail passing behind the model does not erase its outline.
 */
function giveOutlineDepth(stage, ink) {
  const { aw, ah, buf32, zBuf, idBuf } = stage;
  const set = [];
  for (let y = 2; y < ah - 2; y++) for (let x = 2; x < aw - 2; x++) {
    const i = y * aw + x;
    if (idBuf[i] || buf32[i] !== ink) continue;
    let z = -Infinity;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const j = i + dy * aw + dx;
      if (idBuf[j] && zBuf[j] > z) z = zBuf[j];
    }
    if (z > -Infinity) set.push(i, z);
  }
  for (let k = 0; k < set.length; k += 2) zBuf[set[k]] = set[k + 1];
}

/**
 * An effect's own outline (`volume.outline = { color: [r, g, b], width: 1 | 2 }`): a
 * ring of that color hugging its silhouette from outside. Painted only where the effect is in
 * front of what is already drawn (or over empty space) and inherits its depth, so whatever
 * covers the effect covers its outline too, in any direction.
 */
function fxOutline(stage, partId, { color, width = 1 }) {
  const { aw, ah, buf32, zBuf, idBuf } = stage;
  const col = packRgba(...color);
  const offs = [1, -1, aw, -aw];
  if (width >= 2) offs.push(2, -2, 2 * aw, -2 * aw, aw + 1, aw - 1, -aw + 1, -aw - 1);
  const set = [];
  for (let y = 2; y < ah - 2; y++) for (let x = 2; x < aw - 2; x++) {
    const i = y * aw + x;
    if ((idBuf[i] >> 7) === partId) continue;
    let z = -Infinity;
    for (const o of offs) {
      const j = i + o;
      if ((idBuf[j] >> 7) === partId && zBuf[j] > z) z = zBuf[j];
    }
    if (z > zBuf[i]) set.push(i, z);
  }
  for (let k = 0; k < set.length; k += 2) { buf32[set[k]] = col; zBuf[set[k]] = set[k + 1]; }
}

/**
 * Draws the model at a given rotation on a square canvas of `size` art px.
 * Returns RGBA and the anchor point (center of the floor, the model's pivot).
 * A model is a volume or `{ parts: [volume...], fx: [volume...] }`, all of the same
 * size and pivot: between different parts an outline appears where one covers another (a
 * tool over the body), and the `fx` (the strike trail) are drawn last, with no
 * shading and no outline (except their own, if the volume has `outline`): they cover what is
 * behind them and are covered by what is in front.
 * `outlineWidth: 2` adds a second outline ring (for sprites with a 2 px outline) except
 * around parts already of the outline color, so as not to thicken the legs.
 * `groundY` fixes the row of the anchor point, to alternate models of different height.
 */
export function renderView(model, {
  yaw = 0, squash = 0.68, lift = 1.0, spread = 1, size = 144, stage = createStage(size, size),
  outline = DEFAULT_OUTLINE, outlineWidth = 2, lightDir = LIGHT_DIR, shadeFn, groundY,
} = {}) {
  const parts = model.parts ?? [model], fx = model.fx ?? [];
  const vol = parts[0];
  const S = stage.aw;
  stage.clearFull(0);
  const M = rotZXY(yaw, 0, 0);
  const [px, py, pz] = vol.pivot;
  const bx = -(M[0] * px + M[1] * py + M[2] * pz);
  const by = -(M[3] * px + M[4] * py + M[5] * pz);
  const bz = -(M[6] * px + M[7] * py + M[8] * pz);
  const ax = S / 2, ay = groundY ?? Math.round(stage.ah / 2 + vol.h * lift * spread * 0.45);
  const ctx = { originX: ax, originY: ay, squash, lift, light: makeLight(lightDir, squash) };
  if (shadeFn) ctx.shadeFn = shadeFn;
  const inst = (partId) => ({ M, bx, by, bz, partId, sliceSpread: spread, spreadZ0: 0 });
  parts.forEach((p, i) => drawVolumeInverse(stage, p, inst(i + 1), ctx));
  const out = stage.buf32;
  if (outline) {
    const multi = parts.length > 1;
    if (multi) partOutlines(stage, outline.outlineCol ?? DEFAULT_OUTLINE.outlineCol, outlineWidth);
    const body = outlineWidth >= 2 ? out.slice() : null;
    applyOutlines(stage, { ...outline, isSpread: spread > 1.05, ...(multi ? { creaseDepth: Infinity } : {}) });
    if (body) {
      const ink = outline.outlineCol ?? DEFAULT_OUTLINE.outlineCol;
      const H = stage.ah;
      const lit = (x, y) => {
        if (x < 0 || y < 0 || x >= S || y >= H) return false;
        const c = body[y * S + x];
        return (c >>> 24) !== 0 && c !== ink;
      };
      const add = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < S; x++) {
        if ((out[y * S + x] >>> 24) !== 0) continue;
        if (lit(x - 2, y) || lit(x + 2, y) || lit(x, y - 2) || lit(x, y + 2) || lit(x - 1, y - 1) || lit(x + 1, y - 1) || lit(x - 1, y + 1) || lit(x + 1, y + 1)) add.push(y * S + x);
      }
      for (const i of add) out[i] = ink;
    }
  }
  if (fx.length && outline) giveOutlineDepth(stage, outline.outlineCol ?? DEFAULT_OUTLINE.outlineCol);
  fx.forEach((f, k) => {
    // An effect with its own outline gets its own id, to know which pixels belong to it.
    const id = f.outline ? parts.length + 2 + k : parts.length + 1;
    drawVolumeInverse(stage, f, inst(id), { ...ctx, shadeFn: flatShade });
    if (f.outline) fxOutline(stage, id, f.outline);
  });
  return { width: S, height: stage.ah, data: new Uint8ClampedArray(out.buffer.slice(0)), ax, ay };
}

/** Translucent elliptical shadow under the anchor point, like the one many sprites have (measurements from analyze.mjs). */
export function addGroundShadow(view, { rx = 19.5, ry = 6.5, color = [...DEFAULT_INK, 80], dy = 1, dx = 0 } = {}) {
  const { width, height, data, ax, ay } = view;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (data[o + 3] !== 0) continue;
      const ex = (x + 0.5 - (ax + dx)) / rx, ey = (y + 0.5 - (ay + dy)) / ry;
      if (ex * ex + ey * ey <= 1) { data[o] = color[0]; data[o + 1] = color[1]; data[o + 2] = color[2]; data[o + 3] = color[3]; }
    }
  }
  return view;
}

/** Crops a list of views to equal cells and places them in a grid of `cols` columns. */
function packCells(views, cols, { cell, anchor, margin = 1 } = {}) {
  const S = views[0].width, SH = views[0].height;
  const { ax, ay } = views[0];
  let x0 = S, y0 = SH, x1 = -1, y1 = -1;
  let ox0 = S, oy0 = SH, ox1 = -1, oy1 = -1;                 // box of the opaque part (without the translucent shadow)
  for (const v of views) {
    if (v.ax !== ax || v.ay !== ay) throw new Error("The views do not share the anchor point");
    for (let y = 0; y < SH; y++) for (let x = 0; x < S; x++) {
      const a = v.data[(y * S + x) * 4 + 3];
      if (a === 0) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (a !== 255) continue;
      if (x < ox0) ox0 = x; if (x > ox1) ox1 = x; if (y < oy0) oy0 = y; if (y > oy1) oy1 = y;
    }
  }
  if (x0 === 0 || y0 === 0 || x1 === S - 1 || y1 === SH - 1) throw new Error("The model goes outside the render canvas");
  let fx0, fy0, fw, fh;
  if (cell) {
    [fw, fh] = cell;
    fx0 = ax - anchor[0]; fy0 = ay - anchor[1];
    // Just reaching the edge is not allowed either: a cell with opaque pixels on its border gives no
    // way to know whether something outside is missing (which is what guarantee G4 rejects).
    const out = x0 < fx0 || y0 < fy0 || x1 >= fx0 + fw || y1 >= fy0 + fh;
    const edge = ox1 >= 0 && (ox0 <= fx0 || oy0 <= fy0 || ox1 >= fx0 + fw - 1 || oy1 >= fy0 + fh - 1);
    if (out || edge) { const e = new Error("The model does not fit in the requested cell"); e.code = "CELL_OVERFLOW"; throw e; }
  } else {
    // Tight cell, symmetric around the rotation axis.
    const half = Math.max(Math.ceil(ax - x0), Math.ceil(x1 + 1 - ax)) + margin;
    fx0 = ax - half; fw = half * 2;
    fy0 = y0 - margin; fh = y1 - y0 + 1 + margin * 2;
  }
  const rows = Math.ceil(views.length / cols);
  const width = fw * cols;
  const data = new Uint8ClampedArray(width * fh * rows * 4);
  views.forEach((v, i) => {
    const cx = (i % cols) * fw, cy = Math.floor(i / cols) * fh;
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const sx = fx0 + x, sy = fy0 + y;
      if (sx < 0 || sy < 0 || sx >= S || sy >= SH) continue;
      const s = (sy * S + sx) * 4, t = ((cy + y) * width + cx + x) * 4;
      data[t] = v.data[s]; data[t + 1] = v.data[s + 1]; data[t + 2] = v.data[s + 2]; data[t + 3] = v.data[s + 3];
    }
  });
  return { width, height: fh * rows, data, frameWidth: fw, frameHeight: fh, anchor: [ax - fx0, ay - fy0] };
}

/**
 * Horizontal sheet of `directions` views. All cells share size and anchor
 * point, so the character does not move when changing frames. With `cell: [w, h]` and
 * `anchor: [x, y]` the cells have that fixed size and the anchor lands on that pixel.
 */
export function renderTurntable(model, { directions = 16, shadow = false, margin = 1, cell, anchor, ...view } = {}) {
  const views = [];
  for (let d = 0; d < directions; d++) {
    const v = renderView(model, { yaw: (d * Math.PI * 2) / directions, ...view });
    if (shadow) addGroundShadow(v, shadow === true ? {} : shadow);
    views.push(v);
  }
  return { ...packCells(views, directions, { cell, anchor, margin }), directions };
}

/**
 * Animation sheet: one row per direction and one column per frame (like the rows of
 * a sprite sheet). `models` are the frames, all with the same size and pivot; the cell
 * size and anchor point are common to the whole sheet.
 */
export function renderAnimSheet(models, { directions = 16, shadow = false, margin = 1, cell, anchor, ...view } = {}) {
  const size = view.size ?? 144;
  const stage = view.stage ?? createStage(size, size);
  const views = [];
  for (let d = 0; d < directions; d++) {
    for (const model of models) {
      const v = renderView(model, { yaw: (d * Math.PI * 2) / directions, ...view, stage });
      if (shadow) addGroundShadow(v, shadow === true ? {} : shadow);
      views.push(v);
    }
  }
  return { ...packCells(views, models.length, { cell, anchor, margin }), directions, frames: models.length };
}

/** Composes RGBA cells over a background and enlarges them without smoothing. */
export function composeGrid(cells, { cols, scale = 4, bg = [118, 144, 84], gap = 2 }) {
  const cw = Math.max(...cells.map((c) => c.width)), ch = Math.max(...cells.map((c) => c.height));
  const rows = Math.ceil(cells.length / cols);
  const W = cols * (cw + gap) + gap, H = rows * (ch + gap) + gap;
  const art = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { art[i * 4] = bg[0]; art[i * 4 + 1] = bg[1]; art[i * 4 + 2] = bg[2]; art[i * 4 + 3] = 255; }
  cells.forEach((c, i) => {
    const ox = gap + (i % cols) * (cw + gap) + ((cw - c.width) >> 1);
    const oy = gap + Math.floor(i / cols) * (ch + gap) + (ch - c.height);
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const s = (y * c.width + x) * 4, a = c.data[s + 3] / 255;
      if (a === 0) continue;
      const t = ((oy + y) * W + ox + x) * 4;
      art[t] = Math.round(art[t] * (1 - a) + c.data[s] * a);
      art[t + 1] = Math.round(art[t + 1] * (1 - a) + c.data[s + 1] * a);
      art[t + 2] = Math.round(art[t + 2] * (1 - a) + c.data[s + 2] * a);
    }
  });
  return upscale({ width: W, height: H, data: art }, scale);
}

export function upscale(img, scale) {
  const out = new Uint8ClampedArray(img.width * scale * img.height * scale * 4);
  for (let y = 0; y < img.height * scale; y++) for (let x = 0; x < img.width * scale; x++) {
    const s = (((y / scale) | 0) * img.width + ((x / scale) | 0)) * 4, t = (y * img.width * scale + x) * 4;
    out[t] = img.data[s]; out[t + 1] = img.data[s + 1]; out[t + 2] = img.data[s + 2]; out[t + 3] = img.data[s + 3];
  }
  return { width: img.width * scale, height: img.height * scale, data: out };
}

/** Cell `index` of a sheet, counting by rows. */
export function cropFrame(sheet, index) {
  const { frameWidth: fw, frameHeight: fh } = sheet;
  const cols = sheet.width / fw;
  const ox = (index % cols) * fw, oy = Math.floor(index / cols) * fh;
  const data = new Uint8ClampedArray(fw * fh * 4);
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
    const s = ((oy + y) * sheet.width + ox + x) * 4, t = (y * fw + x) * 4;
    data[t] = sheet.data[s]; data[t + 1] = sheet.data[s + 1]; data[t + 2] = sheet.data[s + 2]; data[t + 3] = sheet.data[s + 3];
  }
  return { width: fw, height: fh, data };
}
