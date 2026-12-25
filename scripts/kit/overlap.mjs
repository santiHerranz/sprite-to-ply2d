// Usage: node kit/overlap.mjs [section] [frames] [options] [-- arguments for the character]
// Parts that pass through each other: counts, frame by frame, the voxels that two parts (or a part
// and an effect) occupy at once, and says where. It is the check the images do not give: a
// mallet sunk 2 voxels into the hair is not seen in the sprite view but is in another direction.
// It does not touch out/ or change the exit code: it reports, and you decide what it means.
//   node kit/overlap.mjs                 all sections
//   node kit/overlap.mjs hammer          only that one
//   node kit/overlap.mjs axe 2,3         only those frames        --character other.mjs
//   --min 4   how many shared voxels make a crossing (default 4). Below that it is a
//             graze: two surfaces touching, which is not seen and is not worth a touch-up. It is
//             listed anyway, marked as a graze, but does not count. With --min 1 everything counts.
//   --help    this help
// Sharing voxels is not always a defect (a ponytail that starts inside the head, a sleeve that
// reaches the hand gripping the tool): that is why each pair is compared with the rest pose and
// the box where it happens is given. What you need to look at is what the rest pose lacks.
import path from "node:path";
import { loadCharacter, normalizeModel } from "./lib/character.mjs";
import { helpIfAsked } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

const argv = process.argv.slice(2);
const cut = argv.indexOf("--");
const own = cut < 0 ? argv : argv.slice(0, cut);
const opt = {}, pos = [];
for (let i = 0; i < own.length; i++) {
  const a = own[i];
  if (a === "--character" || a === "--min") opt[a.slice(2)] = own[++i];
  else if (a.startsWith("--")) throw new Error(`Unknown option: ${a} (node kit/overlap.mjs --help lists them)`);
  else pos.push(a);
}
const min = Number(opt.min ?? 4);
if (!(Number.isInteger(min) && min >= 1)) throw new Error("--min: an integer, 1 or more");
const ch = await loadCharacter(path.resolve(opt.character ?? "character.mjs"), cut < 0 ? [] : argv.slice(cut + 1));
const wanted = pos[0] && pos[0] !== "all" ? ch.sections.filter((s) => s.tag === pos[0]) : ch.sections;
if (!wanted.length) throw new Error(`There is no section "${pos[0]}". Sections: ${ch.sections.map((s) => s.tag).join(", ")}`);

/** Pairs of parts of a frame that share voxels: how many and in which box (model coordinates). */
function overlaps(sec, f) {
  const name = sec.frameName(f), m = normalizeModel(sec.build(f, name), name);
  const all = [...m.parts.map((v) => ({ v, fx: false })), ...m.fx.map((v) => ({ v, fx: true }))];
  const label = ({ v, fx }) => `${v.name === name ? "(body)" : v.name.slice(name.length)}${fx ? " [effect]" : ""}`;
  const out = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const A = all[i].v, B = all[j].v;
    if (A.w !== B.w || A.l !== B.l || A.h !== B.h) { out.push({ key: `${label(all[i])}|${label(all[j])}`, text: `${label(all[i])} and ${label(all[j])} are not the same size: they cannot be compared (G3 will say so)` }); continue; }
    const a = A.voxId, b = B.voxId, w = A.w, stride = A.w * A.l;
    let n = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < a.length; k++) {
      if (!a[k] || !b[k]) continue;
      n++;
      const z = Math.floor(k / stride), r = k - z * stride, y = Math.floor(r / w), x = r - y * w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (!n) continue;
    const cx = (A.w - 1) / 2, cy = (A.l - 1) / 2, small = A.occCount <= B.occCount ? all[i] : all[j];
    out.push({
      key: `${label(all[i])}|${label(all[j])}`, n, a: label(all[i]), b: label(all[j]),
      share: n / Math.max(1, small.v.occCount), of: label(small),
      box: `x ${x0 - cx}..${x1 - cx}, y ${y0 - cy}..${y1 - cy}, z ${z0}..${z1}`,
    });
  }
  return out;
}

const rest = new Map(overlaps(ch.sections.find((s) => s.tag === "rest"), 0).filter((o) => o.n).map((o) => [o.key, o.n]));
let news = 0, shown = 0, grazes = 0;
for (const sec of wanted) {
  const frames = !pos[1] || pos[1] === "all" ? Array.from({ length: sec.frames }, (_, i) => i) : pos[1].split(",").map(Number);
  for (const f of frames) {
    if (!(Number.isInteger(f) && f >= 0 && f < sec.frames)) throw new Error(`"${sec.tag}" has frames 0-${sec.frames - 1}`);
    const list = overlaps(sec, f);
    if (!list.length) { console.log(`${sec.tag} f${f}: no parts pass through each other`); continue; }
    console.log(`${sec.tag} f${f}:`);
    for (const o of list) {
      if (!o.n) { console.log(`  ${o.text}`); continue; }
      const base = rest.get(o.key) ?? 0, same = sec.tag === "rest" || base === o.n;
      const graze = !same && o.n < min;          // two surfaces touching, not one part sunk into another
      shown++;
      if (graze) grazes++;
      else if (!same) news++;
      const ref = sec.tag === "rest" ? "" : same ? "  · same as in the rest pose" : `  · in the rest pose: ${base}${graze ? " · graze" : ""}`;
      console.log(`  ${`${o.a} ∩ ${o.b}`.padEnd(30)} ${String(o.n).padStart(6)} voxels (${(o.share * 100).toFixed(o.share < 0.1 ? 1 : 0)} % of ${o.of})  ${o.box}${ref}`);
    }
  }
}
console.log(news
  ? `\n${news} crossing(s) that the rest pose does not have. Look at where each box falls (x, y from the axis and z from the ground, as in fillVolume): a crossing right at the grip point (the sleeve reaching the hand that holds the tool) or the head resting on the body when crouching are joints; a tool inside the hair or the body, or an effect overlapping the hand or the handle, are defects: separate them.`
  : shown
    ? "\nNo crossings other than those of the rest pose. Look at the rest pose ones once: they should be joints (a ponytail that starts at the head), not one part sunk into another."
    : "\nNo part shares voxels with another.");
if (grazes) console.log(`${grazes} graze(s) of fewer than ${min} voxels, not counted: two surfaces touching (--min 1 counts them as crossings).`);
