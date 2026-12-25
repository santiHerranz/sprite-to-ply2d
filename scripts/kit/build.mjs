// Usage: node kit/build.mjs [character.mjs] [output folder] [-- arguments for the character]
// Builds everything that gets delivered from the character: stacked ply2d models (slice
// strip + normals + manifest) of the rest pose and of every frame, 16-direction sheets with two
// cameras and in the sprite cell, preview GIFs, viewer and the review images.
// The output folder belongs to the kit: each animation's subfolders are rebuilt from scratch.
//   --quiet       no messages         --no-viewer   does not rebuild viewer.html
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { encodePng, encodeStrip } from "./lib/ply2d.mjs";
import { DIRECTIONS, FRAME_ORDER, KIT_VERSION, loadCharacter, normalizeModel } from "./lib/character.mjs";
import { camera, composeGrid, cropFrame, renderAnimSheet, renderTurntable, stageSizeFor } from "./lib/render.mjs";
import { cellView } from "./lib/compare.mjs";
import { frameImage, loadSourceFrames } from "./lib/sprite.mjs";
import { encodeGif } from "./lib/gif.mjs";
import { buildViewer } from "./lib/viewer_build.mjs";
import { helpIfAsked } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

const argv = process.argv.slice(2);
const cut = argv.indexOf("--");
const own = cut < 0 ? argv : argv.slice(0, cut);
const flags = new Set(own.filter((a) => a.startsWith("--")));
const pos = own.filter((a) => !a.startsWith("--"));
const chFile = path.resolve(pos[0] ?? "character.mjs");
const outDir = path.resolve(pos[1] ?? path.join(path.dirname(chFile), "out"));
const quiet = flags.has("--quiet");
const log = (...a) => { if (!quiet) console.log(...a); };

const ch = await loadCharacter(chFile, cut < 0 ? [] : argv.slice(cut + 1));

// The originals are only read: the output cannot land in a source folder.
for (const s of ch.sections) {
  if (!s.source) continue;
  const rel = path.relative(path.dirname(s.source.file), outDir);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    throw new Error(`The output folder (${outDir}) is inside the source sprites folder; choose another one`);
  }
}
fs.mkdirSync(path.join(outDir, "review"), { recursive: true });

const written = new Set();
const putBytes = (file, bytes) => {
  written.add(file.replace(/\\/g, "/"));
  const p = path.join(outDir, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, bytes);
  return bytes;
};
const putPng = async (file, img) => putBytes(file, await encodePng(img));
const fit = (cols, fw, max = 1560, top = 4) => Math.max(1, Math.min(top, Math.floor(max / (cols * (fw + 2)))));
// The review images are made to be looked at: at least at double size, and they must
// fit whole on screen (about 1560 px per side).
const fitGrid = (cols, fw, rows, fh) => Math.min(fit(cols, fw), fit(rows, fh));
const round3 = (v) => +v.toFixed(3);
const colorsOf = (vols) => {
  const seen = new Set();
  for (const v of vols) for (let p = 0; p < v.palCount; p++) seen.add((v.palRgb[p * 3] << 16) | (v.palRgb[p * 3 + 1] << 8) | v.palRgb[p * 3 + 2]);
  return seen.size;
};

const meta = {
  kit: KIT_VERSION, name: ch.name, title: ch.title,
  args: cut < 0 ? [] : argv.slice(cut + 1),
  palette: ch.palette, ink: ch.ink, ramps: ch.ramps, outlineWidth: ch.outlineWidth, light: ch.light,
  shadow: ch.shadow, cell: ch.cell, reference: ch.reference && { yawDeg: ch.reference.yawDeg, squash: ch.reference.squash },
  directions: DIRECTIONS, frameOrder: FRAME_ORDER,
  anchor: "pixel of the cell where the center of the ground falls (the rotation axis)",
  layout: "animation sheets: row = direction, column = frame; rest pose sheets: one row, column = direction",
  parts: "each frame is drawn with all its models in the same place (same size and pivot): parts first (outline appears between different parts where one covers another) and fx last (with depth, without shading and without outline, except the ring its manifest asks for in fxOutline: { color, width })",
  sections: {},
};
const review = {};
const declaredColors = new Set([...Object.values(ch.palette), ch.ink, ...ch.extraColors.map((e) => e.color ?? e)].map((c) => c.join(",")));
const reviewFile = path.join(outDir, "review", "review.json");
const prevReview = fs.existsSync(reviewFile) ? JSON.parse(fs.readFileSync(reviewFile, "utf8")) : {};

for (const sec of ch.sections) {
  const t0 = Date.now();
  // 1) Frames: all with the same size and the pivot at the center of the ground.
  const frames = [];
  for (let f = 0; f < sec.frames; f++) {
    const name = sec.frameName(f);
    frames.push(normalizeModel(sec.build(f, name), name));
  }
  const v0 = frames[0].parts[0];
  for (const m of frames) for (const v of [...m.parts, ...m.fx]) {
    if (v.w !== v0.w || v.l !== v0.l || v.h !== v0.h) throw new Error(`${v.name}: it is ${v.w}x${v.l}x${v.h} and ${v0.name} is ${v0.w}x${v0.l}x${v0.h}; all frames and parts of "${sec.tag}" must be the same size`);
    const [px, py, pz] = v.pivot;
    if (Math.abs(px - (v.w - 1) / 2) > 1e-6 || Math.abs(py - (v.l - 1) / 2) > 1e-6 || pz !== 0) throw new Error(`${v.name}: the pivot must be the center of the ground`);
    if (v.outline && !declaredColors.has(v.outline.color.join(","))) throw new Error(`${v.name}: its outline color [${v.outline.color}] is not in palette (nor in extraColors)`);
  }

  // 2) Stacked models.
  if (sec.dir) fs.rmSync(path.join(outDir, sec.dir), { recursive: true, force: true });
  const files = [];
  const rel = (f) => (sec.dir ? `${sec.dir}/${f}` : f);
  const stackOf = async (v) => {
    const st = encodeStrip(v, { normals: true });
    st.manifest.files = { slices: `${v.name}_slices.png`, normals: `${v.name}_normals.png` };
    // An effect's own outline: it goes in its manifest so whoever loads it draws it the same way.
    if (v.outline) st.manifest.fxOutline = v.outline;
    files.push([rel(st.manifest.files.slices), await putPng(rel(st.manifest.files.slices), st.slices)]);
    files.push([rel(st.manifest.files.normals), await putPng(rel(st.manifest.files.normals), st.normals)]);
    const json = Buffer.from(JSON.stringify(st.manifest, null, 2) + "\n");
    files.push([rel(`${v.name}.stack.json`), putBytes(rel(`${v.name}.stack.json`), json)]);
    return { manifest: rel(`${v.name}.stack.json`), key: crypto.createHash("sha256").update(files[files.length - 3][1]).digest("hex") };
  };
  const models = [], frameKeys = [];
  for (const m of frames) {
    const parts = [], fx = [];
    for (const v of m.parts) parts.push(await stackOf(v));
    for (const v of m.fx) fx.push(await stackOf(v));
    frameKeys.push([...parts, ...fx].map((p) => p.key).join("|"));
    models.push({ parts: parts.map((p) => p.manifest), fx: fx.map((p) => p.manifest), voxels: [...m.parts, ...m.fx].map((v) => v.occCount) });
  }
  const duplicates = [];
  frameKeys.forEach((k, i) => { const j = frameKeys.indexOf(k); if (j < i) duplicates.push([j, i]); });

  // 3) Pre-rendered sheets, for 2D engines that do not stack slices.
  // Render canvas. With exact 90-degree rotations ply2d's sampling falls right between two
  // voxels and the tie-break depends on the origin, that is, on this size: it is stable from one
  // build to the next, but changing `stage` may move a pixel or so in those directions.
  const size = sec.stage ?? stageSizeFor(v0.w, v0.l, v0.h);
  const common = { directions: DIRECTIONS, shadeFn: ch.shadeFn, outline: ch.outline, outlineWidth: ch.outlineWidth, lightDir: ch.light, size };
  const draw = (opts) => (sec.tag === "rest" ? renderTurntable(frames[0], { ...common, ...opts }) : renderAnimSheet(frames, { ...common, ...opts }));
  const sheets = {}, pix = {};
  const emit = async (key, file, opts, extra) => {
    const sh = draw(opts);
    files.push([file, await putPng(file, sh)]);
    pix[key] = sh;
    sheets[key] = {
      file, directions: sh.directions, ...(sh.frames ? { frames: sh.frames } : {}), frameWidth: sh.frameWidth, frameHeight: sh.frameHeight,
      anchor: sh.anchor, squash: round3(opts.squash), lift: round3(opts.lift), ...extra,
    };
  };
  await emit("side", `${sec.base}16_side.png`, camera(ch.cameras.side), { shadow: false });
  await emit("topdown", `${sec.base}16_topdown.png`, camera(ch.cameras.topdown), { shadow: false });
  if (ch.cell) {
    // Same cell size, anchor point and shadow as the frames of the original sprite.
    const file = `${sec.base}16_side_${ch.cell.size[0]}.png`;
    try {
      await emit("cell", file, { ...camera(ch.cameras.side), shadow: ch.shadow ?? false, cell: ch.cell.size, anchor: ch.cell.anchor }, { shadow: !!ch.shadow });
    } catch (e) {
      if (e.code !== "CELL_OVERFLOW") throw e;
      fs.rmSync(path.join(outDir, file), { force: true });
      sheets.cell = { skipped: `the model does not fit in the ${ch.cell.size.join("x")} sprite cell (it goes outside or touches its edge) in some direction` };
    }
  }
  const fp = crypto.createHash("sha256");
  for (const [f, b] of files) { fp.update(f); fp.update(b); }
  const fingerprint = fp.digest("hex").slice(0, 16);

  // 4) Review images and preview GIF (they do not count towards the fingerprint).
  const images = [];
  const side = pix.side, top = pix.topdown, n = sec.frames;
  if (sec.tag === "rest") {
    const cells = [];
    for (const sh of [side, top]) for (let d = 0; d < DIRECTIONS; d++) cells.push(cropFrame(sh, d));
    await putPng("review/rest_dirs.png", composeGrid(cells, { cols: 8, scale: fit(8, Math.max(side.frameWidth, top.frameWidth)) }));
    images.push({ file: "review/rest_dirs.png", what: "rows 1-2: side camera, directions 0-7 and 8-15; rows 3-4: high camera, directions 0-7 and 8-15" });
    const spin = [];
    for (let d = 0; d < DIRECTIONS; d++) spin.push(composeGrid([cropFrame(side, d), cropFrame(top, d)], { cols: 2, scale: 4 }));
    putBytes(`${ch.name}_preview.gif`, encodeGif(spin, { delayMs: 110 }));
  } else {
    for (const [cam, sh] of [["side", side], ["topdown", top]]) {
      // 8 directions per image if they are visible at double size; if not (large cells, because
      // of a tool), 4 per image. Frames that do not fit vertically go to another batch.
      const per = fit(8, sh.frameWidth) >= 2 ? 8 : 4;
      const rowsPer = Math.max(1, Math.min(n, Math.floor(1560 / (2 * (sh.frameHeight + 2)))));
      let k = 0;
      for (let f0 = 0; f0 < n; f0 += rowsPer) for (let d0 = 0; d0 < DIRECTIONS; d0 += per) {
        const f1 = Math.min(n, f0 + rowsPer), cells = [];
        for (let f = f0; f < f1; f++) for (let d = d0; d < d0 + per; d++) cells.push(cropFrame(sh, d * n + f));
        const file = `review/${sec.tag}_${cam}_${"abcdefghijklmnopqrstuvwxyz"[k] ?? `z${k}`}.png`;
        k++;
        await putPng(file, composeGrid(cells, { cols: per, scale: fitGrid(per, sh.frameWidth, f1 - f0, sh.frameHeight) }));
        images.push({ file, what: `${cam === "side" ? "side" : "high"} camera: columns = directions ${d0}-${d0 + per - 1}, rows = frames ${f0}-${f1 - 1}` });
      }
    }
    const loop = [];
    for (let f = 0; f < n; f++) {
      const cells = [];
      for (let d = 0; d < DIRECTIONS; d += 2) cells.push(cropFrame(side, d * n + f));
      loop.push(composeGrid(cells, { cols: 4, scale: fit(4, side.frameWidth, 1280, 3) }));
    }
    putBytes(`${sec.base}_preview.gif`, encodeGif(loop, { delayMs: Math.round(1000 / sec.fps) }));
  }
  if (sec.source) {
    const src = (await loadSourceFrames(sec.source, n)).map(frameImage);
    const [cw, chh] = ch.cell.size;
    if (src[0].width !== cw || src[0].height !== chh) throw new Error(`${sec.tag}: the frames of ${path.basename(sec.source.file)} are ${src[0].width}x${src[0].height} and cell.size is ${cw}x${chh}`);
    const mods = frames.map((m) => cellView(m, ch, { shadow: true }));
    let x0 = cw, y0 = chh, x1 = -1, y1 = -1;
    for (const im of [...src, ...mods]) for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      if (!im.data[(y * cw + x) * 4 + 3]) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(cw - 1, x1 + 3); y1 = Math.min(chh - 1, y1 + 3);
    const crop = (im) => {
      const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) data.set(im.data.subarray(((y0 + y) * cw + x0) * 4, ((y0 + y) * cw + x0 + w) * 4), y * w * 4);
      return { width: w, height: h, data };
    };
    const per = Math.min(n, 4), cells = [];
    for (let g = 0; g < n; g += per) {
      for (let f = g; f < g + per; f++) cells.push(f < n ? crop(src[f]) : { width: 1, height: 1, data: new Uint8ClampedArray(4) });
      for (let f = g; f < g + per; f++) cells.push(f < n ? crop(mods[f]) : { width: 1, height: 1, data: new Uint8ClampedArray(4) });
    }
    const file = `review/${sec.tag}_vs_sprite.png`;
    await putPng(file, composeGrid(cells, { cols: per, scale: fit(per, x1 - x0 + 1) }));
    images.push({ file, what: `in pairs of rows: the original sprite on top, the model in the reference view below (${per} frames per row)` });
  }

  meta.sections[sec.tag] = {
    label: sec.label, frames: n, fps: sec.fps, loop: sec.loop, notes: sec.notes,
    size: [v0.w, v0.l, v0.h], voxels: frames[0].parts.reduce((s, v) => s + v.occCount, 0), colors: colorsOf(frames[0].parts),
    fingerprint, duplicates,
    source: sec.source ? { file: path.basename(sec.source.file), row: sec.source.row, frames: sec.source.frames ?? null } : null,
    models, sheets, gif: sec.tag === "rest" ? `${ch.name}_preview.gif` : `${sec.base}_preview.gif`, review: images.map((i) => i.file),
  };
  // The review is tied to the fingerprint: if the section changes it must be looked at again,
  // and if it returns to an already reviewed version (a change was undone), it gets those notes back.
  const old = prevReview[sec.tag], history = { ...(old?.history ?? {}) };
  if (old?.reviewed) history[old.fingerprint] = old.notes;
  review[sec.tag] = history[fingerprint]
    ? { fingerprint, reviewed: true, notes: history[fingerprint], images, history }
    : { fingerprint, reviewed: false, notes: "", ...(old?.notes ? { previousNotes: old.notes } : {}), images, history };
  log(`${sec.tag}: ${n} frame${n > 1 ? "s" : ""} of ${v0.w}x${v0.l}x${v0.h}, fingerprint ${fingerprint}, ${((Date.now() - t0) / 1000).toFixed(1)} s` +
    (sheets.cell?.skipped ? ` · WARNING: ${sheets.cell.skipped}` : ""));
}

const unlabeled = ch.sections.filter((s) => s.tag !== "rest" && !s.labeled).map((s) => s.tag);
if (unlabeled.length) log(`WARNING: no "label" in ${unlabeled.join(", ")}: the viewer will show that internal name. Give each one its label (e.g. label: "Run"); it does not change its fingerprint.`);
putBytes(`${ch.name}_sheets.json`, Buffer.from(JSON.stringify(meta, null, 2) + "\n"));
putBytes("review/review.json", Buffer.from(JSON.stringify(review, null, 2) + "\n"));
if (!flags.has("--no-viewer")) {
  const v = await buildViewer(outDir, meta);
  log(v ? `viewer: ${v.file} (${(v.bytes / 1024).toFixed(0)} KiB)` : "WARNING: esbuild not found in ply2d/node_modules; viewer.html was not generated");
  if (v) written.add("viewer.html");
} else if (fs.existsSync(path.join(outDir, "viewer.html"))) written.add("viewer.html");
// Cleanup: whatever a previous build wrote and this one no longer does (the character was
// renamed, an animation was removed, there are extra review images) is deleted, so the folder
// keeps no files from another version. Only what the kit itself had written is touched.
const listFile = path.join(outDir, ".kit_files.json");
const before = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : [];
const stale = before.filter((f) => !written.has(f) && !path.isAbsolute(f) && !f.split("/").includes(".."));
for (const f of stale) fs.rmSync(path.join(outDir, f), { force: true });
for (const d of new Set(stale.map((f) => path.posix.dirname(f)).filter((d) => d !== "."))) {
  const p = path.join(outDir, d);
  if (fs.existsSync(p) && !fs.readdirSync(p).length) fs.rmdirSync(p);
}
if (stale.length) log(`cleanup: ${stale.length} file(s) from a previous build that are no longer generated`);
fs.writeFileSync(listFile, JSON.stringify([...written].sort(), null, 1) + "\n");
// A guarantees report that talks about another version of the files cannot stay in the
// folder saying "verified": if any section has changed since then, it is withdrawn.
const garFile = path.join(outDir, "GUARANTEES.md");
if (fs.existsSync(garFile)) {
  const txt = fs.readFileSync(garFile, "utf8"), MARK = "**Unverified**";
  const notice = (what) => fs.writeFileSync(garFile, `# Conversion guarantees for "${ch.title}"\n\n${MARK}: ${what} Run \`node kit/verify.mjs\`.\n`);
  const tags = Object.keys(meta.sections), have = (l) => `${l.join(", ")} ${l.length > 1 ? "have" : "has"} changed`;
  if (!txt.includes(MARK)) {
    // Full report: verify_report.json says which fingerprint it checked for each section. (Reports
    // from an older kit lack it: there the fingerprint is searched for in the report's text.)
    const repFile = path.join(outDir, "verify_report.json");
    const seen = fs.existsSync(repFile) ? JSON.parse(fs.readFileSync(repFile, "utf8")).sections : null;
    const changed = seen
      ? [...tags.filter((t) => seen[t] !== meta.sections[t].fingerprint), ...Object.keys(seen).filter((t) => !meta.sections[t])]
      : tags.filter((t) => !txt.includes(meta.sections[t].fingerprint));
    if (changed.length) {
      notice(`the output has changed (${changed.join(", ")}) since the last verification.`);
      fs.rmSync(path.join(outDir, "verify_report.json"), { force: true });
      log(`GUARANTEES.md withdrawn: ${have(changed)} since the last verification`);
    }
  } else {
    // The report was already withdrawn and the notice carries no fingerprints: what last passed a
    // full verification is in accepted.lock.json, and the comparison is made against that.
    const lockFile = path.join(outDir, "accepted.lock.json");
    const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, "utf8")) : null;
    const changed = lock ? tags.filter((t) => lock[t] !== meta.sections[t].fingerprint) : [];
    if (!lock) {
      notice("this output has not passed any full verification yet.");
      log("GUARANTEES.md is still unverified (there is no full verification yet)");
    } else if (changed.length) {
      notice(`the output has changed (${changed.join(", ")}) since the last full verification.`);
      log(`GUARANTEES.md is still withdrawn: ${have(changed)} since the last full verification`);
    } else {
      notice("the output is back to that of the last full verification, but the report was withdrawn when it changed.");
      log("GUARANTEES.md is still withdrawn, although the output is back to the last verified one: node kit/verify.mjs restores it");
    }
  }
}
const pending = Object.entries(review).filter(([, r]) => !r.reviewed);
log(`\nOutput in ${outDir}`);
if (pending.length) {
  log("Pending visual review (look at each image and note what you see with: node kit/review.mjs <section> \"notes\"):");
  for (const [tag, r] of pending) for (const im of r.images) log(`  [${tag}] ${path.relative(process.cwd(), path.join(outDir, im.file))} — ${im.what}`);
}
log("Then: node kit/verify.mjs");
