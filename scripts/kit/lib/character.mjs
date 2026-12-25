// Loads and validates the character (character.mjs): the contract between the modeling, which
// is handcrafted, and the rest of the kit (building, review and guarantees), which is mechanical.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { camera, makeRampShader, outlineOf } from "./render.mjs";

export const KIT_VERSION = "sprite-to-ply2d 1.2.0";
export const DIRECTIONS = 16;
export const FRAME_ORDER = "direction d = rotation of d*360/16 degrees; 0 faces the camera, 4 faces left, 8 back view, 12 faces right";

const isRgb = (c) => Array.isArray(c) && c.length === 3 && c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255);

export async function loadCharacter(file, args = []) {
  const abs = path.resolve(file), dir = path.dirname(abs);
  const mod = await import(pathToFileURL(abs).href);
  let ch = mod.default;
  if (typeof ch === "function") ch = await ch({ args, dir });
  const fail = (m) => { throw new Error(`${path.basename(abs)}: ${m}`); };
  if (!ch || typeof ch !== "object") fail("must default-export the character (an object, or an async function that returns it)");
  if (!/^[a-z][a-z0-9_]*$/.test(ch.name ?? "")) fail("name: lowercase identifier (letters, numbers and _), e.g. \"pawn\"");
  if (!ch.palette || !Object.keys(ch.palette).length) fail("palette: { name: [r, g, b] } with all the colors the model uses");
  for (const [k, c] of Object.entries(ch.palette)) if (!isRgb(c)) fail(`palette.${k} must be [r, g, b] with integers 0-255`);
  const ink = ch.ink ?? ch.palette.ink ?? ch.palette.outline;
  if (!isRgb(ink)) fail("ink: color of the sprite's outline, [r, g, b] (or palette.ink)");
  if (typeof ch.rest?.build !== "function") fail("rest.build(name) must return the rest pose volume");
  const src = (s, where) => {
    if (!s) return null;
    if (!s.file) fail(`${where}.source.file: path of the source PNG`);
    return { ...s, file: path.resolve(dir, s.file), row: s.row ?? 0 };
  };
  const cams = { side: 0.25, topdown: 0.68, ...(ch.cameras ?? {}) };
  const out = {
    name: ch.name, title: ch.title ?? ch.name, file: abs, dir,
    palette: ch.palette, ink, ramps: ch.ramps ?? {},
    outlineWidth: ch.outlineWidth ?? 2, light: ch.light ?? [-0.5, 0.4, 0.75],
    shadow: ch.shadow || null, cell: ch.cell ?? null, cameras: cams,
    extraColors: ch.extraColors ?? [], thresholds: ch.thresholds ?? {},
    sections: [],
  };
  out.shadeFn = makeRampShader(out.palette, out.ramps);
  out.outline = outlineOf(ink);
  const restSrc = src(ch.rest.source, "rest");
  if (restSrc) restSrc.frames = [restSrc.frame ?? restSrc.frames?.[0] ?? 0];
  out.sections.push({
    tag: "rest", label: ch.rest.label ?? "Base pose", frames: 1, fps: 0, loop: false, notes: ch.rest.notes ?? "",
    source: restSrc, build: (_f, name) => ch.rest.build(name), frameName: () => out.name, dir: "", base: `${out.name}_sheet`, stage: ch.rest.stage,
  });
  for (const [tag, a] of Object.entries(ch.animations ?? {})) {
    if (!/^[a-z][a-z0-9]*$/.test(tag) || tag === "rest" || tag === "sheet") fail(`animations.${tag}: use a lowercase name without hyphens (and other than rest or sheet)`);
    if (!Number.isInteger(a.frames) || a.frames < 1) fail(`animations.${tag}.frames: number of frames`);
    if (!(a.fps > 0)) fail(`animations.${tag}.fps: frames per second`);
    if (typeof a.build !== "function") fail(`animations.${tag}.build(f, name) must return frame f`);
    const s = src(a.source, `animations.${tag}`);
    if (s?.frames && s.frames.length !== a.frames) fail(`animations.${tag}.source.frames has ${s.frames.length} columns and the animation ${a.frames} frames`);
    const d = `${out.name}_${tag}`;
    out.sections.push({
      tag, label: a.label ?? tag, labeled: typeof a.label === "string" && a.label.trim() !== "", frames: a.frames, fps: a.fps, loop: a.loop ?? true, notes: a.notes ?? "",
      source: s, build: a.build, frameName: (f) => `${d}_f${f}`, dir: d, base: d, stage: a.stage,
    });
  }
  const anySource = out.sections.some((s) => s.source);
  if (anySource) {
    if (!out.cell?.size || !out.cell?.anchor) fail("cell: { size: [w, h], anchor: [x, y] } = sprite cell and the pixel where it stands (analyze.mjs suggests it)");
    const r = ch.reference ?? {};
    if (r.dir === undefined && r.yawDeg === undefined) fail("reference: { dir } = direction (0-15) of the sheet that corresponds to the sprite's view (12 if it faces right, side-on)");
    const yawDeg = r.yawDeg ?? r.dir * 360 / DIRECTIONS;
    out.reference = { yawDeg, yaw: yawDeg * Math.PI / 180, squash: r.squash ?? cams.side };
  } else out.reference = null;
  return out;
}

/**
 * A frame is a volume or `{ parts, fx }`; here it is normalized and what the rest of the kit
 * takes for granted is checked: unique names, no empty volume and, for effects, a well-formed
 * outline of their own (`volume.outline`, which ends up as `{ color: [r, g, b], width: 1 | 2 }`).
 */
export function normalizeModel(m, name) {
  const model = m?.parts ? { parts: m.parts, fx: m.fx ?? [] } : { parts: [m], fx: [] };
  const all = [...model.parts, ...model.fx];
  if (!all.length || all.some((v) => !v || !v.voxId)) throw new Error(`${name}: build must return a ply2d volume or { parts: [volume...], fx: [volume...] }`);
  if (model.parts[0].name !== name) throw new Error(`${name}: the first volume must be named "${name}" (it is named "${model.parts[0].name}")`);
  const seen = new Set();
  for (const v of all) {
    if (!v.name.startsWith(name) || seen.has(v.name)) throw new Error(`${name}: each part needs its own name starting with "${name}" (e.g. "${name}_tool", "${name}_fx"); found "${v.name}"`);
    seen.add(v.name);
  }
  // A volume with no voxels cannot be delivered (G4): better to say so here, with the fix, than at verification.
  for (const v of model.fx) if (!v.occCount) throw new Error(`${v.name}: the effect has no voxels in this frame. If there is no effect here, return fx: []; if it should be visible, it is thinner than a voxel (give it 0.8 of half-thickness)`);
  for (const v of model.parts) if (!v.occCount) throw new Error(`${v.name}: the part has no voxels in this frame. If it is not visible here, leave it out of parts; if it should be visible, it is thinner than a voxel`);
  for (const v of model.parts) if (v.outline != null) throw new Error(`${v.name}: only effects (fx) accept an outline of their own; the outline of parts is always the ink color`);
  for (const v of model.fx) {
    if (v.outline == null) { delete v.outline; continue; }
    const o = isRgb(v.outline) ? { color: v.outline } : v.outline;
    const width = o.width ?? 1;
    if (!isRgb(o.color) || (width !== 1 && width !== 2)) throw new Error(`${v.name}: outline must be [r, g, b] or { color: [r, g, b], width: 1 | 2 }`);
    v.outline = { color: [...o.color], width };
  }
  if (model.parts.length + model.fx.length > 500) throw new Error(`${name}: too many volumes in a frame (maximum 500)`);
  return model;
}

export const cameraOf = (squash) => camera(squash);
