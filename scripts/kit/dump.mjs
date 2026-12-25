// Usage: node kit/dump.mjs [section] [frame] [options] [-- arguments for the character]
// The dump for fine-tuning: writes, pixel by pixel and side by side, the sprite and the model in
// the reference view (same cell, same anchor point). It is what to look at when the
// view.mjs image says "something is extra or missing here" and you need to know how many pixels and in
// which rows: an eye off by 2 px, a shorter foot, a handle ending one row early.
// Does not touch out/. The symbols are the letters of the character's palette (the legend is on top).
//   rest pose, the area covered by sprite and model
//   frame 1 of "hammer"
//   only those rows               --cols 80..150  only those columns
//                                            (96-130 also works)           --help  this help
//   adds a third block:  = same  ~ other color  S sprite only  M model only
//   --yaw 315  another rotation, in degrees          --character other.mjs
//   --top      the model from the high camera: no sprite beside it, as it is not drawn from there
// Without a declared sprite (source) it dumps only the model.
// To turn a difference into x, y, z, see "Sprites in three-quarter view" in references/modeling.md.
import path from "node:path";
import { loadCharacter, normalizeModel } from "./lib/character.mjs";
import { cellView } from "./lib/compare.mjs";
import { stageSizeFor } from "./lib/render.mjs";
import { frameImage, loadSourceFrames } from "./lib/sprite.mjs";
import { helpIfAsked, intRange } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

const argv = process.argv.slice(2);
const cut = argv.indexOf("--");
const own = cut < 0 ? argv : argv.slice(0, cut);
const opt = {}, pos = [];
for (let i = 0; i < own.length; i++) {
  const a = own[i];
  if (a === "--top" || a === "--diff") opt[a.slice(2)] = true;
  else if (["--rows", "--cols", "--yaw", "--character"].includes(a)) opt[a.slice(2)] = own[++i];
  else if (a.startsWith("--")) throw new Error(`Unknown option: ${a} (node kit/dump.mjs --help lists them)`);
  else pos.push(a);
}
const range = intRange;
const chFile = path.resolve(opt.character ?? "character.mjs");
const ch0 = await loadCharacter(chFile, cut < 0 ? [] : argv.slice(cut + 1));
const tag = pos[0] ?? "rest";
const sec = ch0.sections.find((s) => s.tag === tag);
if (!sec) throw new Error(`There is no section "${tag}". Sections: ${ch0.sections.map((s) => s.tag).join(", ")}`);
const f = Number(pos[1] ?? 0);
if (!(Number.isInteger(f) && f >= 0 && f < sec.frames)) throw new Error(`"${tag}" has frames 0-${sec.frames - 1}`);

const name = sec.frameName(f);
const model = normalizeModel(sec.build(f, name), name);
// Without a declared cell there is no sprite to align with: a canvas of its own is used, front view.
let ch = ch0;
if (!ch.cell) {
  const v0 = model.parts[0], S = stageSizeFor(v0.w, v0.l, v0.h);
  ch = { ...ch0, cell: { size: [S, S], anchor: [S / 2, Math.round(S * 0.72)] }, reference: { yaw: 0, yawDeg: 0, squash: ch0.cameras.side } };
}
const yawDeg = opt.yaw !== undefined ? Number(opt.yaw) : ch.reference?.yawDeg ?? 0;
if (!Number.isFinite(yawDeg)) throw new Error("--yaw in degrees (e.g. --yaw 315)");
const squash = opt.top ? ch.cameras.topdown : ch.reference?.squash ?? ch.cameras.side;
const view = cellView(model, ch, { yaw: (yawDeg * Math.PI) / 180, squash, shadow: true });
const sprite = sec.source && !opt.top ? frameImage((await loadSourceFrames(sec.source, sec.frames))[f]) : null;
const [cw, chh] = ch.cell.size;
if (sprite && (sprite.width !== cw || sprite.height !== chh)) throw new Error(`The sprite frame is ${sprite.width}x${sprite.height} and cell.size says ${cw}x${chh}`);

// Symbols: # the outline, and one letter per palette color, in order.
const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const rgbKey = (c) => (c[0] << 16) | (c[1] << 8) | c[2];
const inkKey = rgbKey(ch.ink), sym = new Map([[inkKey, "#"]]), legend = [];
let n = 0;
for (const [k, c] of Object.entries(ch.palette)) {
  if (sym.has(rgbKey(c))) continue;
  const s = LETTERS[n++] ?? "*";
  sym.set(rgbKey(c), s);
  legend.push(`${s} ${k}`);
}
const unknown = new Map();
const at = (im, x, y, count) => {
  const o = (y * im.width + x) * 4, a = im.data[o + 3];
  if (!a) return ".";
  if (a < 255) return ":";
  const key = (im.data[o] << 16) | (im.data[o + 1] << 8) | im.data[o + 2], s = sym.get(key);
  if (!s && count) unknown.set(key, (unknown.get(key) ?? 0) + 1);
  return s ?? "?";
};

// Area: the one --rows/--cols ask for, or the one covered by sprite and model with a 1 px margin.
let x0 = cw, y0 = chh, x1 = -1, y1 = -1;
for (const im of [sprite, view].filter(Boolean)) for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
  if (!im.data[(y * cw + x) * 4 + 3]) continue;
  if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
}
if (x1 < 0) throw new Error(`${tag} f${f}: nothing is visible (empty model?)`);
const clampTo = (r, lo, hi, max) => (r ? [Math.min(r[0], max), Math.min(r[1], max)] : [Math.max(0, lo - 1), Math.min(max, hi + 1)]);
const [r0, r1] = clampTo(range(opt.rows, "rows"), y0, y1, chh - 1), [c0, c1] = clampTo(range(opt.cols, "cols"), x0, x1, cw - 1);

const blocks = [sprite ? "sprite" : null, "model", sprite && opt.diff ? "differences" : null].filter(Boolean);
console.log(`${tag} f${f} a ${yawDeg}°${opt.top ? " (high camera)" : ""} · cell ${cw}x${chh}, anchor at x=${ch.cell.anchor[0]}, row ${ch.cell.anchor[1]} · rows ${r0}-${r1}, columns ${c0}-${c1}`);
console.log(`blocks, left to right: ${blocks.join(" | ")}`);
console.log(`symbols: . empty  : translucent (shadow)  #  ${Object.entries(ch.palette).find(([, c]) => rgbKey(c) === inkKey)?.[0] ?? "outline"}  ${legend.join("  ")}  ? color not in the palette`);
if (blocks.includes("differences")) console.log("differences: = same color  ~ both opaque, different color  S sprite only  M model only");
let ruler = "";
for (let x = c0; x <= c1; x++) ruler += x % 10 === 0 ? String(Math.floor(x / 10) % 10) : x % 10 === 5 ? "+" : " ";
console.log(`     ${blocks.map(() => ruler).join("   ")}   (column tens; + = 5)`);

const tally = { same: 0, other: 0, sprite: 0, model: 0 };
for (let y = r0; y <= r1; y++) {
  let a = "", b = "", d = "";
  for (let x = c0; x <= c1; x++) {
    const m = at(view, x, y, false);
    b += m;
    if (!sprite) continue;
    const s = at(sprite, x, y, true);
    a += s;
    const so = s !== "." && s !== ":", mo = m !== "." && m !== ":";
    if (so && mo) { if (s === m && s !== "?") { tally.same++; d += "="; } else { tally.other++; d += "~"; } }
    else if (so) { tally.sprite++; d += "S"; }
    else if (mo) { tally.model++; d += "M"; }
    else d += ".";
  }
  console.log(`${String(y).padStart(4)} ${[sprite ? a : null, b, blocks.includes("differences") ? d : null].filter((v) => v !== null).join("   ")}`);
}
if (sprite) {
  console.log(`in this area: ${tally.same} px with the same color · ${tally.other} with another color · ${tally.sprite} only in the sprite · ${tally.model} only in the model`);
  if (unknown.size) {
    const hex = (k) => `#${k.toString(16).padStart(6, "0")}`;
    console.log(`sprite colors not in the palette: ${[...unknown].sort((p, q) => q[1] - p[1]).map(([k, c]) => `${hex(k)} x${c}`).join(", ")}`);
  }
}
