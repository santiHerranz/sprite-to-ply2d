// Bundles ply2d + the render + all the models into a single viewer.html with no dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stageSizeFor } from "./render.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function buildViewer(outDir, meta) {
  let esbuild;
  try { esbuild = await import("../../ply2d/node_modules/esbuild/lib/main.js"); } catch { return null; }
  const b64 = (f) => fs.readFileSync(path.join(outDir, f)).toString("base64");
  const stack = (file) => {
    const m = JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8"));
    const dir = path.dirname(file);
    return { manifest: m, slices: b64(path.join(dir, m.files.slices)), normals: b64(path.join(dir, m.files.normals)) };
  };
  const order = Object.keys(meta.sections), anims = {};
  let stage = 0, refH = 0;
  for (const tag of order) {
    const s = meta.sections[tag], frames = [], seen = new Map();
    for (const m of s.models) {
      const fr = { parts: m.parts.map(stack), fx: m.fx.map(stack) };
      const key = [...fr.parts, ...fr.fx].map((p) => p.slices).join("|");
      if (seen.has(key)) frames.push({ same: seen.get(key) });
      else { seen.set(key, frames.length); frames.push(fr); }
    }
    anims[tag] = { label: s.label, fps: s.fps, frames };
    const [w, l, h] = s.size;
    stage = Math.max(stage, stageSizeFor(w, l, h * 1.9));
    refH = Math.max(refH, h);
  }
  const r = meta.sections.rest;
  const names = order.filter((t) => t !== "rest").map((t) => `${meta.sections[t].label} (${meta.sections[t].frames})`);
  const data = {
    name: meta.name, palette: meta.palette, ramps: meta.ramps, ink: meta.ink, outlineWidth: meta.outlineWidth,
    light: meta.light, shadow: meta.shadow, stage, refH, order, anims, start: order[order.length - 1],
    meta: `${r.size.join("×")} · ${r.voxels.toLocaleString("en-US")} voxels · ${r.colors} colors` + (names.length ? ` · ${names.join(", ")}` : ""),
  };
  const res = await esbuild.build({
    entryPoints: [path.join(here, "viewer_src.mjs")],
    bundle: true, format: "iife", platform: "browser", target: "es2022", minify: true, write: false,
  });
  const js = res.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const html = fs.readFileSync(path.join(here, "viewer_template.html"), "utf8")
    .replaceAll("__TITLE__", () => meta.title.replace(/[<>&]/g, ""))
    .replace("/*DATA*/null", () => JSON.stringify(data).replace(/<\/script/gi, "<\\/script"))
    .replace("/*BUNDLE*/", () => js);
  fs.writeFileSync(path.join(outDir, "viewer.html"), html);
  return { file: "viewer.html", bytes: html.length };
}
