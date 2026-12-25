// Usage: node kit/view.mjs [section] [frames] [options] [-- arguments for the character]
// The quick view for modeling: builds ONLY the requested frames (does not touch out/), draws them
// in the sprite's cell and compares them with the original. Takes a couple of seconds, so it is
// what you use between tweaks; build + verify are for when the section already convinces.
//   rest pose, in the reference view
//   frames 0 and 3 of "run"              (all = every frame)
//   which rotation matches the sprite best (to choose reference)
//   node kit/view.mjs rest --sweep 300..345:5
//   try specific rotations, in degrees
//   add those sheet directions (0-15)
//   --top  high camera instead of side   --out view  image folder   --character other.mjs
//   --max 1560 longest side of each image, in px. If it does not all fit at double size or more, it
//              is split into several (…_a.png, …_b.png): the reference columns, the directions
//              in groups, and the frames that do not fit in height. With 0, everything in one image
//   --scale 4  enlargement. If omitted, it is the largest (up to 4) at which each image fits in --max
//   this help
// Image: per frame, one row with  sprite | model | differences  (for each rotation) and the
// single views from --dirs. In the differences: gray = match, red = sprite only, blue = model only.
// To count pixels instead of looking at them, kit/dump.mjs; for parts going through each other, kit/overlap.mjs.
import fs from "node:fs";
import path from "node:path";
import { encodePng } from "./lib/ply2d.mjs";
import { loadCharacter, normalizeModel } from "./lib/character.mjs";
import { bestShift, cellView, compareCells, mirrorCell } from "./lib/compare.mjs";
import { composeGrid, stageSizeFor } from "./lib/render.mjs";
import { frameImage, loadSourceFrames } from "./lib/sprite.mjs";
import { helpIfAsked } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

const argv = process.argv.slice(2);
const cut = argv.indexOf("--");
const own = cut < 0 ? argv : argv.slice(0, cut);
const opt = {}, pos = [];
for (let i = 0; i < own.length; i++) {
  const a = own[i];
  if (a === "--top") opt.top = true;
  else if (a === "--sweep") opt.sweep = own[i + 1] && /^-?[\d.]+\.\./.test(own[i + 1]) ? own[++i] : "0..352.5:7.5";
  else if (["--yaw", "--dirs", "--scale", "--max", "--out", "--character"].includes(a)) opt[a.slice(2)] = own[++i];
  else if (a.startsWith("--")) throw new Error(`Unknown option: ${a} (node kit/view.mjs --help lists them)`);
  else pos.push(a);
}
const chFile = path.resolve(opt.character ?? "character.mjs");
const ch = await loadCharacter(chFile, cut < 0 ? [] : argv.slice(cut + 1));
const tag = pos[0] ?? "rest";
const sec = ch.sections.find((s) => s.tag === tag);
if (!sec) throw new Error(`There is no section "${tag}". Sections: ${ch.sections.map((s) => s.tag).join(", ")}`);
const frames = !pos[1] ? [0] : pos[1] === "all" ? Array.from({ length: sec.frames }, (_, i) => i) : pos[1].split(",").map(Number);
for (const f of frames) if (!(f >= 0 && f < sec.frames)) throw new Error(`"${tag}" has frames 0-${sec.frames - 1}`);
let scale = Number(opt.scale ?? 4);
if (!(Number.isInteger(scale) && scale >= 1)) throw new Error("--scale: an integer, 1 or more");
const max = Number(opt.max ?? 1560);
if (!(max >= 0)) throw new Error("--max: pixels per side (0 = no limit)");
const squash = opt.top ? ch.cameras.topdown : undefined;
const src = sec.source ? (await loadSourceFrames(sec.source, sec.frames)).map(frameImage) : null;

const build = (f) => {
  const name = sec.frameName(f), t0 = Date.now();
  const model = normalizeModel(sec.build(f, name), name);
  return { model, ms: Date.now() - t0 };
};
// Without a declared sprite there is no cell or reference: it is drawn on its own canvas.
const viewCh = (model) => {
  if (ch.cell) return ch;
  const v0 = model.parts[0], S = stageSizeFor(v0.w, v0.l, v0.h);
  return { ...ch, cell: { size: [S, S], anchor: [S / 2, Math.round(S * 0.72)] }, reference: { yaw: 0, yawDeg: 0, squash: ch.cameras.side } };
};
const render = (model, yawDeg) => {
  const c = viewCh(model);
  return cellView(model, c, { yaw: (yawDeg * Math.PI) / 180, squash: squash ?? c.reference.squash, shadow: true });
};
const fmt = (v) => v.toFixed(3);

// --- Rotation sweep: to choose `reference` ----------------------------------------------
if (opt.sweep) {
  if (!src) throw new Error(`"${tag}" does not declare its sprite (source): nothing to compare the sweep against`);
  const m = opt.sweep.match(/^(-?[\d.]+)\.\.(-?[\d.]+)(?::([\d.]+))?$/);
  if (!m) throw new Error("--sweep from..to[:step], in degrees (e.g. 300..345:5)");
  const [from, to, step] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 7.5)];
  const f = frames[0], { model } = build(f);
  const rows = [];
  for (let y = from; y <= to + 1e-9; y += step) {
    const v = render(model, y), c = compareCells(src[f], v), cm = compareCells(mirrorCell(src[f], ch.cell.anchor[0]), v);
    rows.push({ yaw: +y.toFixed(2), iou: c.iou, box: c.box, mirror: cm.iou });
  }
  const best = rows.reduce((a, b) => (b.iou > a.iou ? b : a));
  console.log(`${tag} f${f}: silhouette in common with the sprite by rotation (270 = profile facing right, 315 = diagonal, 0 = front view, 90 = profile facing left)`);
  for (const r of rows) {
    const dir = r.yaw / 22.5;
    console.log(`  ${String(r.yaw).padStart(6)}°${Number.isInteger(dir) ? ` (dir ${String(dir).padStart(2)})` : "         "}  ${fmt(r.iou)}  box [${r.box}]  mirrored ${fmt(r.mirror)}${r === best ? "   <- best" : ""}`);
  }
  console.log(`The silhouette alone does not decide: confirm by looking at the face and details with  node kit/view.mjs ${tag} ${f} --yaw ${best.yaw}`);
  process.exit(0);
}

// --- Frame view ------------------------------------------------------------------------------
const yaws = opt.yaw ? opt.yaw.split(",").map(Number) : ch.reference ? [ch.reference.yawDeg] : [];
const dirs = opt.dirs ? opt.dirs.split(",").map(Number) : yaws.length ? [] : [0, 2, 4, 6, 8, 10, 12, 14];
const crop = (im, [x0, y0, x1, y1]) => {
  const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(im.data.subarray(((y0 + y) * im.width + x0) * 4, ((y0 + y) * im.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data };
};
const diffImg = (a, b) => {
  const data = new Uint8ClampedArray(a.data.length);
  for (let i = 0; i < a.width * a.height; i++) {
    const o = i * 4, pa = a.data[o + 3] === 255, pb = b.data[o + 3] === 255;
    if (!pa && !pb) continue;
    const same = pa && pb && a.data[o] === b.data[o] && a.data[o + 1] === b.data[o + 1] && a.data[o + 2] === b.data[o + 2];
    const c = pa && pb ? (same ? [235, 235, 235] : [150, 150, 150]) : pa ? [220, 40, 40] : [40, 80, 230];
    data.set([...c, 255], o);
  }
  return { width: a.width, height: a.height, data };
};

const rows = [];                       // one row of cells per frame
for (const f of frames) {
  const { model, ms } = build(f);
  const c0 = viewCh(model), [cw, chh] = c0.cell.size;
  const sprite = src?.[f] ?? null;
  const views = yaws.map((y) => render(model, y));
  const extra = dirs.map((d) => render(model, d * 22.5));
  views.forEach((v, i) => {
    if (!sprite) return;
    const c = compareCells(sprite, v), cm = compareCells(mirrorCell(sprite, c0.cell.anchor[0]), v);
    console.log(`${tag} f${f} rotation ${yaws[i]}°: silhouette ${fmt(c.iou)} · box [left, top, right, bottom] = [${c.box}] · color ${fmt(c.palette)} · same color ${fmt(c.exact)} · mirrored ${fmt(cm.iou)}  (${ms} ms)`);
    // Is the anchor point off? If moving the whole model a few pixels improves the common
    // silhouette, it says so. Only for the rest pose in its reference view: the anchor is decided there, and
    // in a frame with a tool the "best" offset is dictated by the tool.
    if (ch.cell && tag === "rest" && !opt.top && yaws[i] === ch.reference?.yawDeg) {
      // Up to 8 px: the anchor analyze suggests can be off by more than a couple of pixels when
      // something hangs below the feet (the tip of a sword, a cape).
      const s = bestShift(sprite, v, 8);
      if ((s.dx || s.dy) && s.iou > s.base + 0.01) console.log(`    moving the model (${s.dx}, ${s.dy}) px raises the common silhouette from ${fmt(s.base)} to ${fmt(s.iou)}: try cell.anchor = [${ch.cell.anchor[0] + s.dx}, ${ch.cell.anchor[1] + s.dy}]`);
    }
  });
  let x0 = cw, y0 = chh, x1 = -1, y1 = -1;
  for (const im of [sprite, ...views, ...extra].filter(Boolean)) for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    if (!im.data[(y * cw + x) * 4 + 3]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) throw new Error(`${tag} f${f}: nothing is visible (empty model?)`);
  const box = [Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(cw - 1, x1 + 2), Math.min(chh - 1, y1 + 2)];
  const row = [];
  if (sprite) row.push(crop(sprite, box));
  for (const v of views) { row.push(crop(v, box)); if (sprite) row.push(crop(diffImg(sprite, v), box)); }
  for (const v of extra) row.push(crop(v, box));
  rows.push(row);
}
const outDir = path.resolve(opt.out ?? path.join(path.dirname(chFile), "view"));
fs.mkdirSync(outDir, { recursive: true });
// The images are meant to be viewed whole: none exceeds `max` px on a side, and pixel art is
// hard to read at actual size, so before dropping below double the columns are split: first
// the reference ones (sprite, model, differences) and then the directions, in groups. In
// height, frames that do not fit go to another image. With --scale the requested enlargement rules.
const cols = rows[0].length, all = rows.flat();
const cw = Math.max(...all.map((c) => c.width)), cellH = Math.max(...all.map((c) => c.height));
const widthOf = (n) => n * (cw + 2) + 2;     // at actual size: composeGrid leaves 2 px between cells
const floor = opt.scale !== undefined ? scale : Math.min(2, scale);
const span = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
let groups = [span(0, cols)];
if (max && widthOf(cols) * floor > max) {
  const k = Math.max(1, Math.floor((max / floor - 2) / (cw + 2))), nRef = cols - dirs.length;
  // Evenly sized groups (8 directions as 4 + 4, not 5 + 3).
  const split = (a, b) => {
    const size = b > a ? Math.ceil((b - a) / Math.ceil((b - a) / k)) : 1, out = [];
    for (let i = a; i < b; i += size) out.push(span(i, Math.min(b, i + size)));
    return out;
  };
  groups = [...split(0, nRef), ...split(nRef, cols)];
}
const stem = `${tag}_${frames.length === sec.frames && frames.length > 1 ? "all" : frames.join("-")}${opt.top ? "_top" : ""}`;
// Remove the images from a previous run of this same view (single or batched).
for (const f of fs.readdirSync(outDir)) if (f === `${stem}.png` || (f.startsWith(`${stem}_`) && /^_(?:[a-z]|z\d+)\.png$/.test(f.slice(stem.length)))) fs.rmSync(path.join(outDir, f));
const legend = [src ? "sprite" : null, ...yaws.flatMap((y) => [`model at ${y}°`, ...(src ? ["differences (gray = match, red = sprite only, blue = model only)"] : [])]), ...dirs.map((d) => `dir ${d}`)].filter(Boolean);
const jobs = [];
for (const g of groups) {
  const sc = !max || opt.scale !== undefined ? scale : Math.max(1, Math.min(scale, Math.floor(max / widthOf(g.length))));
  const per = max ? Math.max(1, Math.floor((max / sc - 2) / (cellH + 2))) : rows.length;
  for (let r = 0; r < rows.length; r += per) jobs.push({ g, sc, r0: r, r1: Math.min(rows.length, r + per) });
}
const scales = new Set();
for (const [n, { g, sc, r0, r1 }] of jobs.entries()) {
  const cells = rows.slice(r0, r1).flatMap((row) => g.map((c) => row[c]));
  const file = path.join(outDir, `${stem}${jobs.length > 1 ? `_${"abcdefghijklmnopqrstuvwxyz"[n] ?? `z${n}`}` : ""}.png`);
  fs.writeFileSync(file, await encodePng(composeGrid(cells, { cols: g.length, scale: sc })));
  scales.add(sc);
  console.log(`${path.relative(process.cwd(), file)}  —  ×${sc} · columns: ${g.map((c) => legend[c]).join(" | ")}; one row per frame (${frames.slice(r0, r1).join(", ")})`);
}
if (jobs.length > 1) console.log(`${jobs.length} images, so that none exceeds ${max} px on a side or drops below double size. --max 0: all in one; --scale N: forces the enlargement.`);
else if ([...scales][0] < scale) console.log(`Enlargement ×${[...scales][0]} instead of ×${scale} to stay within ${max} px wide (--scale N forces it; --max 0 removes the limit).`);
