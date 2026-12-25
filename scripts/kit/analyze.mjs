// Usage: node kit/analyze.mjs <sheet.png> [more sheets...] [--frame AxB] [--grid CxR] [--out analysis] [--base other.png] [--anchor x,y]
// Measures a sprite sheet before modeling anything: frames, palette, outline, shadow, anchor
// point, frame-by-frame motion and repeated frames. Writes into the --out folder (never next
// to the originals): <id>.json with the measurements, <id>_r<row>.png with the frames enlarged
// (to look at), <id>_r<row>_f<frame>.txt with each frame pixel by pixel (to measure) and
// <id>_r<row>_track.txt with the position of each color blob in each frame (to animate).
// Horizontal strip of square frames: nothing to specify. Grid: --frame 192x192 or --grid 6x6.
// --base: reference sheet (e.g. the rest pose) to know which colors are new in this one.
// --anchor: the cell.anchor already decided, as the tracking origin (otherwise, the one suggested for the first sheet).
import fs from "node:fs";
import path from "node:path";
import { encodePng } from "./lib/ply2d.mjs";
import { composeGrid } from "./lib/render.mjs";
import { boxOf, census, diffCount, hex, keyRgb, loadSheet, luma, rowSpan } from "./lib/sprite.mjs";
import { helpIfAsked } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

const args = process.argv.slice(2);
const files = [], opt = { out: "analysis" };
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith("--")) opt[args[i].slice(2)] = args[++i];
  else files.push(args[i]);
}
if (!files.length) { console.error("Usage: node kit/analyze.mjs <sheet.png> [...] [--frame AxB] [--grid CxR] [--out analysis] [--base other.png]"); process.exit(2); }
const pair = (s) => s && s.toLowerCase().split("x").map(Number);
const loadOpts = { frame: pair(opt.frame), grid: pair(opt.grid) };
const outDir = path.resolve(opt.out);
fs.mkdirSync(outDir, { recursive: true });
const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Connected blobs (4 neighbors) of the pixels matching pred: [{ n, box, cx, cy }]. */
function components(fr, pred) {
  const seen = new Uint8Array(fr.w * fr.h), out = [];
  for (let y = 0; y < fr.h; y++) for (let x = 0; x < fr.w; x++) {
    if (seen[y * fr.w + x] || !pred(x, y)) continue;
    const stack = [[x, y]], box = [x, y, x, y];
    let n = 0, sx = 0, sy = 0;
    seen[y * fr.w + x] = 1;
    while (stack.length) {
      const [px, py] = stack.pop();
      n++; sx += px; sy += py;
      if (px < box[0]) box[0] = px; if (py < box[1]) box[1] = py; if (px > box[2]) box[2] = px; if (py > box[3]) box[3] = py;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const qx = px + dx, qy = py + dy;
        if (qx < 0 || qy < 0 || qx >= fr.w || qy >= fr.h || seen[qy * fr.w + qx] || !pred(qx, qy)) continue;
        seen[qy * fr.w + qx] = 1;
        stack.push([qx, qy]);
      }
    }
    out.push({ n, box, cx: sx / n, cy: sy / n });
  }
  return out;
}

// Origin of the tracking measurements: the character's anchor point, the same for all
// sheets (--anchor x,y, or the one suggested for the first: put the rest pose one first).
let trackAnchor = pair(opt.anchor?.replace(",", "x")) ?? null;
let baseColors = null;
if (opt.base) {
  const b = await loadSheet(opt.base, loadOpts);
  baseColors = new Set();
  for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) for (const k of census(b.frame(c, r)).opaque.keys()) baseColors.add(k);
}

for (const file of files) {
  const rel = path.relative(path.dirname(path.resolve(file)), outDir);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) throw new Error("The --out folder cannot be inside the source sprites folder");
  const sheet = await loadSheet(file, loadOpts);
  const id = path.basename(file, path.extname(file)).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase();

  // Palette of the whole sheet, outline and adjacencies (to deduce the shading ramps).
  const all = { opaque: new Map(), translucent: new Map() };
  const edge = new Map(), touch = new Map();
  const rowsUsed = new Map();
  for (let r = 0; r < sheet.rows; r++) for (let c = 0; c < sheet.cols; c++) {
    const fr = sheet.frame(c, r);
    census(fr, all);
    for (let y = 0; y < fr.h; y++) for (let x = 0; x < fr.w; x++) {
      const k = fr.key(x, y);
      if (k < 0) continue;
      if (!rowsUsed.has(k)) rowsUsed.set(k, new Set());
      rowsUsed.get(k).add(r);
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const n = fr.key(x + dx, y + dy);
        if (n < 0) { if (fr.alpha(x + dx, y + dy) === 0) edge.set(k, (edge.get(k) ?? 0) + 1); continue; }
        if (n === k) continue;
        if (!touch.has(k)) touch.set(k, new Map());
        touch.get(k).set(n, (touch.get(k).get(n) ?? 0) + 1);
      }
    }
  }
  const outlineKey = [...edge.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  const order = [...all.opaque.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const sym = new Map();
  let ci = 0;
  for (const k of order) sym.set(k, k === outlineKey ? "#" : CHARS[ci++] ?? "?");
  const palette = order.map((k) => ({
    char: sym.get(k), rgb: keyRgb(k), hex: hex(keyRgb(k)), pixels: all.opaque.get(k), luma: luma(keyRgb(k)),
    rows: [...rowsUsed.get(k)].sort((a, b) => a - b), ...(baseColors ? { newVsBase: !baseColors.has(k) } : {}),
    touches: [...(touch.get(k) ?? new Map()).entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, cnt]) => `${sym.get(n)} ${hex(keyRgb(n))} x${cnt}`),
  }));

  // Outline thickness: runs of that color starting at the silhouette edge, from all
  // four sides; the most frequent one is the thickness (long runs are diagonal outline).
  const runs = new Map();
  const f0 = sheet.frame(0, 0);
  const run = (x, y, dx, dy) => {
    let n = 0;
    while (f0.key(x + dx * n, y + dy * n) === outlineKey) n++;
    if (n) runs.set(n, (runs.get(n) ?? 0) + 1);
  };
  for (let y = 0; y < f0.h; y++) for (let x = 0; x < f0.w; x++) {
    if (f0.key(x, y) !== outlineKey) continue;
    if (f0.alpha(x - 1, y) === 0) run(x, y, 1, 0);
    if (f0.alpha(x + 1, y) === 0) run(x, y, -1, 0);
    if (f0.alpha(x, y - 1) === 0) run(x, y, 0, 1);
    if (f0.alpha(x, y + 1) === 0) run(x, y, 0, -1);
  }
  const outline = { rgb: outlineKey < 0 ? null : keyRgb(outlineKey), px: [...runs.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0 };

  const report = { file: path.resolve(file), sheet: [sheet.width, sheet.height], frame: [sheet.fw, sheet.fh], cols: sheet.cols, rows: sheet.rows, outline, palette, translucent: [...all.translucent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => ({ rgba: k.split(",").map(Number), pixels: n })), animations: [] };

  for (let r = 0; r < sheet.rows; r++) {
    const frames = [];
    for (let c = 0; c < sheet.cols; c++) {
      const fr = sheet.frame(c, r);
      if (boxOf(fr, (x, y) => fr.alpha(x, y) > 0)) frames.push(fr);
    }
    if (!frames.length) continue;
    const boxes = frames.map((fr) => boxOf(fr));
    const shadows = frames.map((fr) => boxOf(fr, (x, y) => { const a = fr.alpha(x, y); return a > 0 && a < 255; }));
    const union = boxes.reduce((u, b) => (b ? [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])] : u), [sheet.fw, sheet.fh, -1, -1]);
    for (const s of shadows) if (s) { union[0] = Math.min(union[0], s[0]); union[1] = Math.min(union[1], s[1]); union[2] = Math.max(union[2], s[2]); union[3] = Math.max(union[3], s[3]); }
    const first = census(frames[0]).opaque;
    const info = frames.map((fr, i) => {
      const cs = census(fr).opaque;
      let dup = null;
      for (let j = 0; j < i && dup === null; j++) if (diffCount(frames[j], fr) === 0) dup = j;
      // Support: center of the opaque pixels in the 3 bottom rows (the feet).
      const b = boxes[i];
      let sx = 0, sn = 0;
      if (b) for (let y = b[3] - 2; y <= b[3]; y++) for (let x = b[0]; x <= b[2]; x++) if (fr.opaque(x, y)) { sx += x; sn++; }
      return {
        frame: i, box: b, shadowBox: shadows[i], top: b?.[1] ?? null, bottom: b?.[3] ?? null,
        up: b && boxes[0] ? boxes[0][1] - b[1] : null, feetX: sn ? +(sx / sn).toFixed(1) : null,
        sameAs: dup, changedVsPrevious: i ? diffCount(frames[i - 1], fr) : 0,
        newColors: [...cs.keys()].filter((k) => !first.has(k)).map((k) => `${sym.get(k)} ${hex(keyRgb(k))} x${cs.get(k)}`),
      };
    });
    // Ground shadow and suggested anchor point. The anchor is where the center of the model's
    // floor lands (z = 0): horizontally, the center of the shadow; vertically, just above the
    // lowest row the frames step on (the most repeated one), because the render adds the
    // outline back below the feet. It is an approximation of +-2 px: view.mjs refines it.
    const sh = shadows.find(Boolean);
    let anchor, shadow = null;
    const bottoms = new Map();
    for (const b of boxes) if (b) bottoms.set(b[3], (bottoms.get(b[3]) ?? 0) + 1);
    const floorRow = bottoms.size ? [...bottoms.entries()].sort((p, q) => q[1] - p[1] || q[0] - p[0])[0][0] - 1 : null;
    if (sh) {
      const cx = (sh[0] + sh[2] + 1) / 2, cy = (sh[1] + sh[3] + 1) / 2;
      anchor = [Math.round(cx), floorRow ?? Math.round(cy) - 1];
      const col = report.translucent[0]?.rgba ?? [0, 0, 0, 80];
      shadow = { rx: (sh[2] - sh[0] + 1) / 2, ry: (sh[3] - sh[1] + 1) / 2, color: col, dy: +(cy - anchor[1]).toFixed(1), dx: +(cx - anchor[0]).toFixed(1), box: sh };
    } else if (boxes[0]) anchor = [Math.round(info[0].feetX ?? (boxes[0][0] + boxes[0][2]) / 2), floorRow];
    const profile = [];
    if (boxes[0]) for (let y = boxes[0][1]; y <= boxes[0][3]; y++) { const sp = rowSpan(frames[0], y); profile.push([y, sp ? sp[0] : null, sp ? sp[1] : null]); }
    report.animations.push({ row: r, frames: frames.length, unionBox: union, anchorSuggestion: anchor, shadow, perFrame: info, profileFrame0: profile });

    // Tracking: where each blob of each color is in each frame, relative to the anchor
    // point. This is what animating needs: the hands, the eyes, the tool, the trail.
    trackAnchor ??= anchor;
    if (trackAnchor) {
      const [ax, ay] = trackAnchor;
      const fmt = (c) => `(${c.cx - ax >= 0 ? "+" : ""}${(c.cx - ax).toFixed(1)}, ${(ay - c.cy).toFixed(1)}) ${c.box[2] - c.box[0] + 1}x${c.box[3] - c.box[1] + 1} n${c.n}`;
      const tl = [`# ${path.basename(file)} row ${r}: tracking by color, frame by frame.`,
        `# Each blob (touching pixels of the same color): (dx, height) of its center relative to the anchor point ${JSON.stringify(trackAnchor)}`,
        "# (dx > 0 = right of the anchor; height = pixels above the ground), width x height of its box and pixel count.",
        `# That anchor is ${opt.anchor ? "the one from --anchor" : "the one suggested for the first sheet of this run"}: use the same one you put in cell.anchor (--anchor x,y) so the measurements apply as they are.`,
        "# The 6 largest of 3 px or more, left to right. The main silhouette is left out of the outline: eyes, mouth and inner lines remain.", ""];
      for (const p of palette) {
        const k = (p.rgb[0] << 16) | (p.rgb[1] << 8) | p.rgb[2], isInk = k === outlineKey;
        const lines = [];
        frames.forEach((fr, i) => {
          let comps = components(fr, (x, y) => fr.key(x, y) === k);
          if (isInk) comps = comps.sort((a, b) => b.n - a.n).slice(1);
          const total = comps.reduce((s, c) => s + c.n, 0);
          comps = comps.filter((c) => c.n >= (isInk ? 2 : 3)).sort((a, b) => b.n - a.n).slice(0, 6).sort((a, b) => a.cx - b.cx);
          if (comps.length) lines.push(`  f${i}  ${String(total).padStart(4)} px  ${comps.map(fmt).join(" · ")}`);
        });
        if (lines.length) tl.push(`${p.char} ${p.hex} [${p.rgb}]${isInk ? " (outline: loose blobs only)" : ""}`, ...lines, "");
      }
      tl.push("supports: opaque runs in the 3 bottom rows of each frame (the feet touching the ground), as dx from the anchor");
      frames.forEach((fr, i) => {
        const b = boxes[i];
        if (!b) return;
        const feet = components(fr, (x, y) => y >= b[3] - 2 && fr.opaque(x, y));
        tl.push(`  f${i}  row ${b[3]}  ${feet.sort((p, q) => p.cx - q.cx).map((c) => `${c.box[0] - ax}..${c.box[2] - ax}`).join(" · ")}`);
      });
      fs.writeFileSync(path.join(outDir, `${id}_r${r}_track.txt`), tl.join("\n") + "\n");
    }

    // Pixel-by-pixel dumps (frame coordinates) and an enlargement to look at.
    const [ux0, uy0, ux1, uy1] = [Math.max(0, union[0] - 1), Math.max(0, union[1] - 1), Math.min(sheet.fw - 1, union[2] + 1), Math.min(sheet.fh - 1, union[3] + 1)];
    const legend = [`# ${path.basename(file)} row ${r}: '.' empty, ':' translucent (shadow), '#' outline ${outline.rgb ? hex(outline.rgb) : ""}`,
      ...palette.filter((p) => p.char !== "#").map((p) => `#   ${p.char} = ${p.hex} (${p.rgb})`)];
    frames.forEach((fr, i) => {
      const lines = [...legend, `# frame ${i}: opaque box ${JSON.stringify(boxes[i])}; columns ${ux0}-${ux1}, each row starts with its y`];
      let ruler = "     ";
      for (let x = ux0; x <= ux1; x++) ruler += x % 10 === 0 ? String(Math.floor(x / 10) % 10) : x % 5 === 0 ? "+" : " ";
      lines.push(ruler);
      for (let y = uy0; y <= uy1; y++) {
        let s = String(y).padStart(4) + " ";
        for (let x = ux0; x <= ux1; x++) { const k = fr.key(x, y); s += k >= 0 ? sym.get(k) : fr.alpha(x, y) ? ":" : "."; }
        lines.push(s);
      }
      fs.writeFileSync(path.join(outDir, `${id}_r${r}_f${i}.txt`), lines.join("\n") + "\n");
    });
    const w = ux1 - ux0 + 1, h = uy1 - uy0 + 1;
    const cells = frames.map((fr) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fr.rgba(ux0 + x, uy0 + y), (y * w + x) * 4);
      return { width: w, height: h, data };
    });
    const per = Math.min(cells.length, 4);
    const scale = Math.max(1, Math.min(5, Math.floor(1560 / (per * (w + 2)))));
    fs.writeFileSync(path.join(outDir, `${id}_r${r}.png`), await encodePng(composeGrid(cells, { cols: per, scale })));
  }
  fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify(report, null, 1) + "\n");

  // Console summary: just enough to decide cell, ink, shadow and where to start.
  console.log(`\n${path.basename(file)}: ${sheet.width}x${sheet.height}, frames of ${sheet.fw}x${sheet.fh}, ${sheet.cols}x${sheet.rows}`);
  console.log(`  outline ${outline.rgb ? hex(outline.rgb) : "?"} of ~${outline.px} px`);
  console.log("  palette (dump symbol, color, pixels, luminance, which colors it borders):");
  for (const p of palette) console.log(`    ${p.char} ${p.hex} [${p.rgb}] x${p.pixels} L${p.luma}${p.newVsBase ? " NEW" : ""}${sheet.rows > 1 ? ` rows ${p.rows.join(",")}` : ""} · ${p.touches.join(", ")}`);
  for (const a of report.animations) {
    console.log(`  row ${a.row}: ${a.frames} frames, common box ${JSON.stringify(a.unionBox)}, suggested anchor ${JSON.stringify(a.anchorSuggestion)} (approximate: its row is the lowest of the drawing, and if something hangs below the feet —a sword, a cape— it is not the support row; node kit/view.mjs rest tells how far to move it)` + (a.shadow ? `, shadow ${a.shadow.rx * 2}x${a.shadow.ry * 2} px rgba(${a.shadow.color})` : ", no translucent shadow"));
    for (const f of a.perFrame) {
      console.log(`    f${f.frame} box ${JSON.stringify(f.box)} rises ${f.up} px, feet at x=${f.feetX}` + (f.sameAs !== null ? `, SAME as f${f.sameAs}` : f.frame ? `, ${f.changedVsPrevious} px change` : "") + (f.newColors.length ? `, new colors:  ${f.newColors.join(", ")}` : ""));
    }
  }
  console.log(`  -> ${path.relative(process.cwd(), path.join(outDir, `${id}.json`))}, ${id}_r*.png (enlargement), ${id}_r*_f*.txt (pixel by pixel), ${id}_r*_track.txt (each color frame by frame)`);
}
