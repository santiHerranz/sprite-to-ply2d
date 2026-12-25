// Usage: node kit/verify.mjs [character.mjs] [output folder] [--accept section,section] [--quick]
// The guarantees of the conversion: checks what is in the output folder (the files that are
// delivered, not what is in memory) and returns exit code 1 if any of them fails. Writes
// GUARANTEES.md (for whoever receives the model) and verify_report.json in the output folder.
//   --accept walk,axe   confirms that those sections, already accepted before, changed on purpose
//                       (only saved if everything passes: if another guarantee fails, repeat it)
//   --quick             skips the control rebuild and the ply2d CLI (only for iterating;
//                       does not leave the conversion verified)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { decodePng, decodeStripVolume } from "./lib/ply2d.mjs";
import { DIRECTIONS, KIT_VERSION, loadCharacter } from "./lib/character.mjs";
import { cellView, compareCells, mirrorCell } from "./lib/compare.mjs";
import { census, diffCount, frameImage, hex, keyOf, keyRgb, loadSourceFrames } from "./lib/sprite.mjs";
import { volumeStats } from "./lib/voxel.mjs";
import { helpIfAsked } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

// Likeness thresholds against the sprite, calibrated with the example character (see
// references/guarantees.md). A character can loosen them in `thresholds`, stating why.
// BODY applies to sections with a single volume per frame; PARTS, to those carrying separate
// parts or effects (tools, trails), which never match a flat drawing as well.
const BODY = { iou: 0.65, meanIou: 0.72, box: 8, palette: 0.3 };
const PARTS = { iou: 0.55, meanIou: 0.65, box: 10, palette: 0.3 };
const FLOOR = { iou: 0.35, meanIou: 0.5, box: 20, palette: 0.5 };

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const cut = argv.indexOf("--");
const own = cut < 0 ? argv : argv.slice(0, cut);
const pos = [], accept = new Set();
let quick = false;
for (let i = 0; i < own.length; i++) {
  if (own[i] === "--quick") quick = true;
  else if (own[i] === "--accept") for (const t of (own[++i] ?? "").split(",")) accept.add(t.trim());
  else if (own[i].startsWith("--")) throw new Error(`Unknown option: ${own[i]}`);
  else pos.push(own[i]);
}
const chFile = path.resolve(pos[0] ?? "character.mjs");
const outDir = path.resolve(pos[1] ?? path.join(path.dirname(chFile), "out"));
const metaFile = (dir, name) => path.join(dir, `${name}_sheets.json`);

const GATES = [
  ["G1", "Current and repeatable", "the output is exactly what character.mjs builds today, and building twice gives the same bytes"],
  ["G2", "ply2d format", "every model is read back with ply2d (slice strip, normals and manifest) and its CLI accepts it"],
  ["G3", "Interchangeable frames", "all frames and parts of an animation have the same size and pivot at the center of the ground"],
  ["G4", "Nothing clipped", "no voxel touches the shell of the volume and no pixel touches the edge of its cell"],
  ["G5", "Stands on the ground", "the rest pose and at least one frame of each animation touch the ground layer"],
  ["G6", "Sprite palette", "models and sheets use only declared colors, and the declared ones come from the sprite"],
  ["G7", "Consistent sheets", "dimensions, cell count and anchor point of each sheet match its metadata; no empty cells"],
  ["G8", "Original timing", "frames the sprite repeats are identical in the model, and frames that change, change"],
  ["G9", "Likeness to the sprite", "in the original's view: silhouette, box, color proportions and orientation (not mirrored)"],
  ["G10", "Visual review", "someone has looked at the 16 directions with both cameras and noted what they saw, on this very version"],
  ["G11", "Accepted work stays unchanged", "sections already accepted are still byte for byte identical (or the change was confirmed with --accept)"],
  ["G12", "Viewer and previews", "self-contained viewer.html with all animations, and one GIF per section"],
];
const results = Object.fromEntries(GATES.map(([id]) => [id, { fails: [], warns: [], notes: [], skipped: false }]));
const fail = (g, msg) => results[g].fails.push(msg);
const warn = (g, msg) => results[g].warns.push(msg);
const note = (g, msg) => results[g].notes.push(msg);

const ch = await loadCharacter(chFile, cut < 0 ? [] : argv.slice(cut + 1));
if (!fs.existsSync(metaFile(outDir, ch.name))) {
  console.error(`${metaFile(outDir, ch.name)} not found: run node kit/build.mjs first`);
  process.exit(2);
}
const meta = JSON.parse(fs.readFileSync(metaFile(outDir, ch.name), "utf8"));
const read = (f) => fs.readFileSync(path.join(outDir, f));
const png = async (f) => decodePng(new Uint8Array(read(f)));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

/** Files of a section in the order in which build.mjs computes the fingerprint. */
function sectionFiles(s) {
  const files = [];
  for (const m of s.models) for (const man of [...m.parts, ...m.fx]) {
    const j = JSON.parse(read(man)), dir = path.posix.dirname(man);
    const rel = (f) => (dir === "." ? f : `${dir}/${f}`);
    files.push(rel(j.files.slices), rel(j.files.normals), man);
  }
  for (const k of ["side", "topdown", "cell"]) if (s.sheets[k]?.file) files.push(s.sheets[k].file);
  return files;
}
function diskFingerprint(s) {
  const h = crypto.createHash("sha256");
  for (const f of sectionFiles(s)) { h.update(f); h.update(read(f)); }
  return h.digest("hex").slice(0, 16);
}

// --- G1: current and repeatable -------------------------------------------------------------
const tags = ch.sections.map((s) => s.tag);
if (JSON.stringify(Object.keys(meta.sections)) !== JSON.stringify(tags)) {
  fail("G1", `the output has the sections [${Object.keys(meta.sections)}] and character.mjs defines [${tags}]: build again`);
}
for (const [tag, s] of Object.entries(meta.sections)) {
  let fp = null;
  try { fp = diskFingerprint(s); } catch (e) { fail("G1", `${tag}: a file is missing (${e.message})`); continue; }
  if (fp !== s.fingerprint) fail("G1", `${tag}: the output files are not the ones build.mjs wrote (fingerprint ${fp}, expected ${s.fingerprint})`);
}
if (quick) results.G1.skipped = "control rebuild skipped (--quick)";
else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sprite-to-ply2d-"));
  try {
    const r = spawnSync(process.execPath, [path.join(here, "build.mjs"), chFile, tmp, "--quiet", "--no-viewer", ...(cut < 0 ? [] : argv.slice(cut))], { encoding: "utf8" });
    if (r.status !== 0) fail("G1", `the control rebuild fails: ${(r.stderr || r.stdout).trim().split("\n").pop()}`);
    else {
      const fresh = JSON.parse(fs.readFileSync(metaFile(tmp, ch.name), "utf8"));
      for (const tag of tags) {
        const a = meta.sections[tag]?.fingerprint, b = fresh.sections[tag]?.fingerprint;
        if (a !== b) fail("G1", `${tag}: the output (fingerprint ${a}) does not match what character.mjs builds now (${b}); run build.mjs and review again`);
      }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// --- Allowed colors ----------------------------------------------------------------------------
const declared = new Map(Object.entries(ch.palette).map(([n, c]) => [keyOf(c), n]));
declared.set(keyOf(ch.ink), declared.get(keyOf(ch.ink)) ?? "ink");
for (const e of ch.extraColors) declared.set(keyOf(e.color ?? e), "extra");
const spriteColors = new Map();
const sourceFrames = {};
for (const sec of ch.sections) {
  if (!sec.source) continue;
  sourceFrames[sec.tag] = await loadSourceFrames(sec.source, sec.frames);
  for (const fr of sourceFrames[sec.tag]) for (const [k, n] of census(fr).opaque) spriteColors.set(k, (spriteColors.get(k) ?? 0) + n);
}
if (spriteColors.size) {
  for (const [k, n] of declared) {
    if (n !== "extra" && !spriteColors.has(k)) fail("G6", `the color "${n}" ${hex(keyRgb(k))} does not appear in the source sprites; measure it with analyze.mjs or declare it in extraColors, stating why`);
  }
  for (const e of ch.extraColors) note("G6", `color outside the sprite allowed: ${hex(e.color ?? e)} — ${e.why ?? "no justification"}`);
} else results.G6.skipped = "no section declares its source sprite (source): there is no way to check where the colors come from";
const shadowKey = ch.shadow ? ch.shadow.color.join(",") : null;

// --- Per section -----------------------------------------------------------------------------------
const metrics = {};
const thresholdsOf = (tag, DEFAULTS) => {
  const t = { ...DEFAULTS }, o = { ...(ch.thresholds.all ?? {}), ...(ch.thresholds[tag] ?? {}) };
  for (const k of Object.keys(DEFAULTS)) {
    if (o[k] === undefined) continue;
    const looser = k === "box" || k === "palette" ? o[k] > DEFAULTS[k] : o[k] < DEFAULTS[k];
    if (looser && !(typeof o.why === "string" && o.why.length >= 20)) { fail("G9", `${tag}: to loosen the threshold "${k}" you must explain why in thresholds.${tag}.why`); continue; }
    const beyond = k === "box" || k === "palette" ? o[k] > FLOOR[k] : o[k] < FLOOR[k];
    if (beyond) { fail("G9", `${tag}: the threshold "${k}" = ${o[k]} goes past the allowed limit (${FLOOR[k]})`); continue; }
    t[k] = o[k];
    if (looser) note("G9", `${tag}: threshold "${k}" loosened to ${o[k]} (default ${DEFAULTS[k]}) — ${o.why}`);
  }
  return t;
};

for (const sec of ch.sections) {
  const tag = sec.tag, s = meta.sections[tag];
  if (!s) continue;
  // G2-G6: stacked models, read back from disk.
  const frames = [];
  let sizeRef = null, grounded = 0, groundedFx = 0;
  for (let f = 0; f < s.models.length; f++) {
    const m = s.models[f], vols = [];
    for (const man of [...m.parts, ...m.fx]) {
      let j, vol, slices;
      try {
        j = JSON.parse(read(man));
        const dir = path.posix.dirname(man), rel = (x) => (dir === "." ? x : `${dir}/${x}`);
        slices = await png(rel(j.files.slices));
        const normals = await png(rel(j.files.normals));
        if (j.format !== "ply2d-stack/1") fail("G2", `${man}: format "${j.format}"`);
        if (slices.width !== j.size[0] * j.size[2] || slices.height !== j.size[1]) fail("G2", `${man}: the strip is ${slices.width}x${slices.height} and should be ${j.size[0] * j.size[2]}x${j.size[1]}`);
        if (normals.width !== slices.width || normals.height !== slices.height) fail("G2", `${man}: the normals strip is not the same size as the slice strip`);
        vol = decodeStripVolume(slices, { name: j.name, w: j.size[0], l: j.size[1], h: j.size[2], pivot: j.pivot }, { normals });
        if (vol.occCount !== j.voxels) fail("G2", `${man}: ${vol.occCount} voxels on reading back and ${j.voxels} in the manifest`);
        if (j.fxOutline) vol.outline = j.fxOutline;      // an effect's own outline: the renderer draws it
      } catch (e) { fail("G2", `${man}: cannot be read back (${e.message})`); continue; }
      if (!quick) {
        const r = spawnSync(process.execPath, [path.join(here, "../ply2d/dist/cli.js"), "inspect", path.join(outDir, man)], { encoding: "utf8" });
        if (r.status !== 0) fail("G2", `${man}: the ply2d CLI rejects it (${(r.stderr || r.stdout).trim().split("\n")[0]})`);
      }
      sizeRef ??= j.size;
      if (j.size.join() !== sizeRef.join()) fail("G3", `${man}: it is ${j.size.join("x")} and the rest of "${tag}" ${sizeRef.join("x")}`);
      if (j.pivot[0] !== (j.size[0] - 1) / 2 || j.pivot[1] !== (j.size[1] - 1) / 2 || j.pivot[2] !== 0) fail("G3", `${man}: pivot ${j.pivot} is off the center of the ground`);
      const st = volumeStats(vol);
      if (st.empty) fail("G4", `${man}: empty volume`);
      if (st.shell) fail("G4", `${man}: ${st.shell} voxels on the shell of the volume (something was clipped: enlarge size)`);
      vol._stats = st;
      const bad = new Map();
      for (let i = 0; i < slices.data.length; i += 4) {
        if (!slices.data[i + 3]) continue;
        const k = (slices.data[i] << 16) | (slices.data[i + 1] << 8) | slices.data[i + 2];
        if (!declared.has(k)) bad.set(k, (bad.get(k) ?? 0) + 1);
      }
      for (const [k, n] of bad) fail("G6", `${man}: ${n} voxels of color ${hex(keyRgb(k))}, which is not in palette`);
      vols.push(vol);
    }
    if (vols.length !== m.parts.length + m.fx.length) continue;
    const model = { parts: vols.slice(0, m.parts.length), fx: vols.slice(m.parts.length) };
    frames[f] = model;
    const onFloor = (v) => v._stats.box && v._stats.box.z[0] === 0;
    if (model.parts.some(onFloor)) grounded++;
    else if (model.fx.some(onFloor)) groundedFx++;
  }
  if (!quick) note("G2", `${tag}: ${s.models.reduce((n, m) => n + m.parts.length + m.fx.length, 0)} models accepted by the ply2d CLI`);
  else results.G2.skipped = "ply2d CLI skipped (--quick)";
  // The parts are what stands. An effect is not a support, but a thin part of the body may be
  // drawn as an effect (stick legs, so that the outline does not thicken them): if only an fx
  // touches down, it passes with a warning that forces you to say which of the two cases it is.
  if (grounded + groundedFx < 1) fail("G5", `${tag}: no frame touches the ground (z = 0); the feet must reach layer 0`);
  else if (grounded < 1) warn("G5", `${tag}: only an effect (fx) touches the ground, no part (parts). This is correct if that fx belongs to the body (thin legs drawn as an effect); if it is dust or a trail, the body is floating`);
  else if (grounded < s.models.length) note("G5", `${tag}: ${s.models.length - grounded} frame(s) in the air (no voxels at z = 0)${groundedFx ? `; in ${groundedFx} of them an effect touches the ground` : ""}`);

  // G4, G6, G7: sheets.
  for (const [key, sh] of Object.entries(s.sheets)) {
    if (sh.skipped) { warn("G7", `${tag}: no sheet in the sprite cell — ${sh.skipped}`); continue; }
    let img;
    try { img = await png(sh.file); } catch (e) { fail("G7", `${sh.file}: cannot be read (${e.message})`); continue; }
    const cols = tag === "rest" ? sh.directions : sh.frames, rows = tag === "rest" ? 1 : sh.directions;
    if (sh.directions !== DIRECTIONS) fail("G7", `${sh.file}: ${sh.directions} directions`);
    if (img.width !== cols * sh.frameWidth || img.height !== rows * sh.frameHeight) {
      fail("G7", `${sh.file}: it is ${img.width}x${img.height} and its metadata says ${cols}x${rows} cells of ${sh.frameWidth}x${sh.frameHeight}`);
      continue;
    }
    if (key === "cell" && (sh.frameWidth !== ch.cell.size[0] || sh.anchor[0] !== ch.cell.anchor[0] || sh.anchor[1] !== ch.cell.anchor[1])) fail("G7", `${sh.file}: does not use the sprite's cell and anchor point`);
    let border = 0, empty = 0;
    const bad = new Map();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let any = false;
      for (let y = 0; y < sh.frameHeight; y++) for (let x = 0; x < sh.frameWidth; x++) {
        const o = ((r * sh.frameHeight + y) * img.width + c * sh.frameWidth + x) * 4, a = img.data[o + 3];
        if (!a) continue;
        if (a === 255) {
          any = true;
          if (x === 0 || y === 0 || x === sh.frameWidth - 1 || y === sh.frameHeight - 1) border++;
          const k = (img.data[o] << 16) | (img.data[o + 1] << 8) | img.data[o + 2];
          if (!declared.has(k)) bad.set(k, (bad.get(k) ?? 0) + 1);
        } else if (`${img.data[o]},${img.data[o + 1]},${img.data[o + 2]},${a}` !== shadowKey) bad.set(`translucent ${img.data[o]},${img.data[o + 1]},${img.data[o + 2]},${a}`, 1);
      }
      if (!any) empty++;
    }
    if (border) fail("G4", `${sh.file}: ${border} opaque pixels on the edge of their cell`);
    if (empty) fail("G7", `${sh.file}: ${empty} empty cells`);
    for (const [k, n] of bad) fail("G6", `${sh.file}: ${n} pixels of an undeclared color (${typeof k === "number" ? hex(keyRgb(k)) : k})`);
  }

  // G8 and G9: against the source sprite.
  const src = sourceFrames[tag];
  if (!src) {
    results.G8.skipped = results.G9.skipped = `"${tag}" does not declare its source sprite (source): there is nothing to compare it with`;
    continue;
  }
  if (frames.filter(Boolean).length !== src.length) continue;
  const key = (f) => [...s.models[f].parts, ...s.models[f].fx].map((man) => {
    const dir = path.posix.dirname(man), file = JSON.parse(read(man)).files.slices;
    return sha(read(dir === "." ? file : `${dir}/${file}`));
  }).join("|");
  const keys = src.map((_, f) => key(f));
  const area = boxArea(src[0]);
  for (let a = 0; a < src.length; a++) for (let b = a + 1; b < src.length; b++) {
    const d = diffCount(src[a], src[b]);
    if (d === 0 && keys[a] !== keys[b]) fail("G8", `${tag}: the sprite repeats frame ${a} at frame ${b}, but the model does not`);
    if (d > 0 && keys[a] === keys[b]) (d > area * 0.02 ? fail : warn)("G8", `${tag}: frames ${a} and ${b} of the model are identical, while in the sprite they differ by ${d} px`);
  }
  // The looser thresholds are for what the rest pose does not carry: a tool, an object or an
  // effect. A body split into parts (so there is outline between them) is measured as a body.
  const suffixes = (t, f, m) => m.parts.map((man) => path.posix.basename(man, ".stack.json").slice((t === "rest" ? ch.name : `${ch.name}_${t}_f${f}`).length));
  const restParts = new Set(meta.sections.rest ? suffixes("rest", 0, meta.sections.rest.models[0]) : [""]);
  const extras = s.models.some((m, f) => m.fx.length || suffixes(tag, f, m).some((x) => !restParts.has(x)));
  const T = thresholdsOf(tag, extras ? PARTS : BODY), rowsM = [];
  let sum = 0, sumMirror = 0;
  for (let f = 0; f < src.length; f++) {
    const sprite = frameImage(src[f]), view = cellView(frames[f], ch);
    const c = compareCells(sprite, view);
    const cm = compareCells(mirrorCell(sprite, ch.cell.anchor[0]), view);
    sum += c.iou; sumMirror += cm.iou;
    rowsM.push({ frame: f, iou: +c.iou.toFixed(3), box: c.box, palette: +c.palette.toFixed(3), exact: +c.exact.toFixed(3), mirrorIou: +cm.iou.toFixed(3) });
    if (!c.box) { fail("G9", `${tag} f${f}: empty cell`); continue; }
    if (c.iou < T.iou) fail("G9", `${tag} f${f}: shared silhouette ${c.iou.toFixed(2)} (minimum ${T.iou}); model box relative to the sprite [left, top, right, bottom] = [${c.box}] px`);
    const off = Math.max(...c.box.map(Math.abs));
    if (off > T.box) fail("G9", `${tag} f${f}: the box is off by ${off} px from the sprite (maximum ${T.box}): [left, top, right, bottom] = [${c.box}]`);
    if (c.palette > T.palette) fail("G9", `${tag} f${f}: color proportions are ${c.palette.toFixed(2)} away from the sprite (maximum ${T.palette})`);
  }
  const mean = sum / src.length, meanMirror = sumMirror / src.length;
  if (mean < T.meanIou) fail("G9", `${tag}: mean shared silhouette ${mean.toFixed(2)} (minimum ${T.meanIou})`);
  if (meanMirror > mean + 0.05) fail("G9", `${tag}: the model looks more like the mirrored sprite (${meanMirror.toFixed(2)}) than the original (${mean.toFixed(2)}): left and right are swapped`);
  // Orientation: the reference direction must be among the best matching ones.
  const sprite0 = frameImage(src[0]);
  let best = -1, bestIou = -1;
  for (let d = 0; d < DIRECTIONS; d++) {
    const iou = compareCells(sprite0, cellView(frames[0], ch, { yaw: (d * Math.PI * 2) / DIRECTIONS })).iou;
    if (iou > bestIou) { bestIou = iou; best = d; }
  }
  if (bestIou > rowsM[0].iou + 0.03) warn("G9", `${tag}: the silhouette of frame 0 matches the sprite better in direction ${best} (${bestIou.toFixed(2)}) than in the reference one (${rowsM[0].iou.toFixed(2)}). With a nearly symmetrical character this can be normal; otherwise, check reference and which way the model faces`);
  metrics[tag] = { mean: +mean.toFixed(3), mirror: +meanMirror.toFixed(3), bestDir: best, frames: rowsM, thresholds: T, measuredAs: extras ? "body with tool or effect" : "body" };
}

function boxArea(fr) {
  let n = 0;
  for (let y = 0; y < fr.h; y++) for (let x = 0; x < fr.w; x++) if (fr.opaque(x, y)) n++;
  return n;
}

// --- G10: visual review -----------------------------------------------------------------------
const reviewFile = path.join(outDir, "review", "review.json");
const review = fs.existsSync(reviewFile) ? JSON.parse(fs.readFileSync(reviewFile, "utf8")) : {};
for (const tag of tags) {
  const r = review[tag], s = meta.sections[tag];
  if (!s) continue;
  if (!r || r.fingerprint !== s.fingerprint) fail("G10", `${tag}: not reviewed in this version (fingerprint ${s.fingerprint})`);
  else if (!r.reviewed || (r.notes ?? "").trim().length < 40) fail("G10", `${tag}: you still need to look at its images in review/ and note what you saw (node kit/review.mjs ${tag} "notes")`);
  else for (const im of r.images) if (!fs.existsSync(path.join(outDir, im.file))) fail("G10", `${tag}: ${im.file} is missing`);
}

// --- G11: accepted work stays unchanged ---------------------------------------------------------
const lockFile = path.join(outDir, "accepted.lock.json");
const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, "utf8")) : {};
const confirmed = [];
for (const [tag, fp] of Object.entries(lock)) {
  const now = meta.sections[tag]?.fingerprint;
  if (now === fp) continue;
  if (accept.has(tag)) confirmed.push(tag);
  if (accept.has(tag)) note("G11", `${tag}: change confirmed with --accept (${fp} -> ${now ?? "removed"})`);
  else fail("G11", `"${tag}" was accepted with fingerprint ${fp} and now ${now ? `has ${now}` : "does not exist"}: if that was not intended, undo the change; if it was, review it again and pass --accept ${tag}`);
}
if (!Object.keys(lock).length) note("G11", "first verification: nothing had been accepted yet");

// --- G12: viewer and previews ---------------------------------------------------------------------
const viewer = path.join(outDir, "viewer.html");
if (!fs.existsSync(viewer)) fail("G12", "viewer.html is missing");
else {
  const html = fs.readFileSync(viewer, "utf8");
  if (fs.statSync(viewer).mtimeMs + 1000 < fs.statSync(metaFile(outDir, ch.name)).mtimeMs) fail("G12", "viewer.html is older than the models: build again");
  const ext = html.match(/<(?:script|link|img)[^>]+(?:src|href)=["']https?:/i);
  if (ext) fail("G12", `viewer.html loads something external: ${ext[0].slice(0, 80)}`);
  for (const tag of tags) if (!html.includes(`"${tag}":{"label"`)) fail("G12", `viewer.html does not include the section ${tag}`);
}
for (const tag of tags) {
  const g = meta.sections[tag]?.gif;
  if (!g || !fs.existsSync(path.join(outDir, g))) fail("G12", `${tag}: the preview GIF is missing`);
}

// --- Report --------------------------------------------------------------------------------------------
const failed = GATES.filter(([id]) => results[id].fails.length).map(([id]) => id);
const skipped = GATES.filter(([id]) => results[id].skipped).map(([id]) => id);
const verified = !failed.length && !skipped.length;
const state = (id) => (results[id].fails.length ? "FAIL" : results[id].skipped ? "PARTIAL" : results[id].warns.length ? "OK (warnings)" : "OK");
console.log(`\nGuarantees of "${ch.name}" (${KIT_VERSION})`);
for (const [id, name] of GATES) {
  const r = results[id];
  console.log(`  ${state(id).padEnd(13)} ${id.padEnd(3)} ${name}`);
  for (const m of r.fails) console.log(`      FAIL: ${m}`);
  for (const m of r.warns) console.log(`      warning: ${m}`);
  if (r.skipped) console.log(`      ${r.skipped}`);
}
if (Object.keys(metrics).length) {
  console.log("\nLikeness to the sprite (shared silhouette 0-1 · box [left, top, right, bottom] px · color 0 = same):");
  for (const [tag, m] of Object.entries(metrics)) {
    console.log(`  ${tag}: mean ${m.mean} (mirrored ${m.mirror}) · measured as ${m.measuredAs}: silhouette >= ${m.thresholds.iou}, mean >= ${m.thresholds.meanIou}, box <= ${m.thresholds.box} px` +
      ` · of the 16 directions in the sheets, the one most like the sprite is ${m.bestDir}`);
    for (const r of m.frames) console.log(`    f${r.frame}  ${r.iou.toFixed(3)}  [${r.box}]  ${r.palette.toFixed(3)}`);
  }
}
console.log(verified ? `\nVERIFIED: all ${GATES.length} guarantees are met.`
  : failed.length ? `\nNOT VERIFIED: failing: ${failed.join(", ")}.`
    : `\nNO FAILURES, but NOT VERIFIED: ${skipped.join(", ")} not completed (see the reason above).`);
// Accepted work is only saved when everything passes: otherwise the --accept confirmation is lost.
if (!verified && confirmed.length) console.log(`Note: the change to ${confirmed.join(", ")} is not accepted until everything passes; once you fix the rest, repeat --accept ${confirmed.join(",")}.`);
const unknown = [...accept].filter((t) => t && !tags.includes(t) && !(t in lock));
if (unknown.length) console.log(`Note: --accept ${unknown.join(",")} does not match any section (available: ${tags.join(", ")}).`);

if (verified) fs.writeFileSync(lockFile, JSON.stringify(Object.fromEntries(tags.map((t) => [t, meta.sections[t].fingerprint])), null, 2) + "\n");
fs.writeFileSync(path.join(outDir, "verify_report.json"), JSON.stringify({ kit: KIT_VERSION, name: ch.name, verified, failed, skipped, sections: Object.fromEntries(Object.entries(meta.sections).map(([t, s]) => [t, s.fingerprint])), gates: results, metrics }, null, 2) + "\n");

const md = [`# Conversion guarantees for "${ch.title}"`, "",
  verified ? `**Verified**: all ${GATES.length} guarantees are met.` : `**Not verified**: ${failed.length ? `failing: ${failed.join(", ")}` : `${skipped.join(", ")} not completed`}.`, "",
  `Checked with \`node kit/verify.mjs\` (${KIT_VERSION}) against the files in this folder.`, "",
  "| | Guarantee | What it ensures | Result |", "|---|---|---|---|",
  ...GATES.map(([id, name, what]) => `| ${id} | ${name} | ${what} | ${state(id)} |`), ""];
const details = GATES.flatMap(([id]) => [...results[id].fails.map((m) => `- **${id} fails**: ${m}`), ...results[id].warns.map((m) => `- ${id}, warning: ${m}`), ...results[id].notes.map((m) => `- ${id}: ${m}`)]);
if (details.length) md.push("## Details", "", ...details, "");
if (Object.keys(metrics).length) {
  md.push("## Likeness to the sprite", "", "Shared silhouette: 1 = identical. Box: pixels by which the model is off [left, top, right, bottom]. Color: 0 = same proportions of each color.", "",
    "| Section | Frame | Shared silhouette | Box | Color |", "|---|---|---|---|---|");
  for (const [tag, m] of Object.entries(metrics)) for (const r of m.frames) md.push(`| ${tag} | ${r.frame} | ${r.iou.toFixed(2)} | ${r.box ? r.box.join(", ") : "-"} | ${r.palette.toFixed(2)} |`);
  md.push("");
}
md.push("## Visual review", "");
for (const tag of tags) md.push(`- **${tag}** (${meta.sections[tag]?.fingerprint}): ${review[tag]?.reviewed && review[tag].fingerprint === meta.sections[tag]?.fingerprint ? review[tag].notes : "_pending_"}`);
fs.writeFileSync(path.join(outDir, "GUARANTEES.md"), md.join("\n") + "\n");
process.exit(failed.length ? 1 : 0);
