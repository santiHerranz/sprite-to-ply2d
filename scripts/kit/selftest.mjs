// Usage: node kit/selftest.mjs
// Checks that the project's ply2d is the one the kit expects and, above all, that the
// conventions the whole method rests on still hold: front = +y,
// direction 0 facing the camera, 4 to the left, 8 back view, 12 to the right.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as P from "./lib/ply2d.mjs";
import { camera, renderView } from "./lib/render.mjs";
import { fillVolume, refView } from "./lib/voxel.mjs";
import { encodeGif } from "./lib/gif.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const problems = [];
const need = ["createVolume", "encodeStrip", "decodeStripVolume", "createStage", "drawVolumeInverse", "applyOutlines", "makeLight", "rotZXY", "packRgba", "decodePng", "encodePng"];
for (const n of need) if (typeof P[n] !== "function") problems.push(`ply2d does not export ${n}()`);
const pkg = JSON.parse(fs.readFileSync(path.join(here, "../ply2d/package.json"), "utf8"));
if (pkg.version !== "0.1.1") console.log(`WARNING: ply2d is ${pkg.version}; the kit was calibrated with 0.1.1 (if something doesn't add up, see references/ply2d.md)`);

if (!problems.length) {
  const RED = [200, 40, 40], GREEN = [40, 200, 40], GREY = [120, 120, 120];
  const probe = fillVolume("probe", [26, 26, 12], (x, y, z) => {
    if (z <= 6 && y >= 7 && y <= 10 && Math.abs(x) <= 1.5) return RED;      // marks the front (+y)
    if (z <= 6 && x >= 7 && x <= 10 && Math.abs(y) <= 1.5) return GREEN;    // marks the +x side
    return z <= 3 && Math.abs(x) <= 6.5 && Math.abs(y) <= 6.5 ? GREY : null;
  });
  const where = (dir) => {
    const v = renderView(probe, { yaw: (dir * Math.PI) / 8, ...camera(0.25), size: 64, outline: null, shadeFn: (r, g, b) => P.packRgba(r, g, b) });
    const c = { red: [0, 0], green: [0, 0] };
    for (let y = 0; y < v.height; y++) for (let x = 0; x < v.width; x++) {
      const o = (y * v.width + x) * 4;
      if (v.data[o + 3] !== 255) continue;
      if (v.data[o] === RED[0] && v.data[o + 1] === RED[1]) { c.red[0] += x - v.ax; c.red[1]++; }
      if (v.data[o] === GREEN[0] && v.data[o + 1] === GREEN[1]) { c.green[0] += x - v.ax; c.green[1]++; }
    }
    return { red: c.red[1] ? c.red[0] / c.red[1] : null, green: c.green[1] ? c.green[0] / c.green[1] : null };
  };
  const d0 = where(0), d4 = where(4), d8 = where(8), d12 = where(12);
  const check = (ok, msg) => { if (!ok) problems.push(msg); };
  check(d0.red !== null && Math.abs(d0.red) < 2 && d0.green > 4, "direction 0: the front (+y) should face the camera and +x should be on the right");
  check(d4.red < -4, "direction 4: the front should be on the left");
  check(d8.green < -4, "direction 8: in back view, +x should be on the left");
  check(d12.red > 4, "direction 12: the front should be on the right");

  // refView (the formula that carries sprite measurements to the model) matches the render.
  const DOT = [250, 250, 0], at = [6, -4, 9];
  const dotVol = fillVolume("dot", [26, 26, 14], (x, y, z) => (Math.abs(x - at[0]) <= 1 && Math.abs(y - at[1]) <= 1 && Math.abs(z - at[2]) <= 1 ? DOT : null));
  for (const yawDeg of [0, 270, 330, 37]) {
    const v = renderView(dotVol, { yaw: (yawDeg * Math.PI) / 180, ...camera(0.25), size: 64, outline: null, shadeFn: (r, g, b) => P.packRgba(r, g, b) });
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < v.height; y++) for (let x = 0; x < v.width; x++) if (v.data[(y * v.width + x) * 4 + 3] === 255) { sx += x - v.ax; sy += v.ay - y; n++; }
    const [u, w] = refView(yawDeg).project(at);
    check(n > 0 && Math.abs(sx / n - u) <= 1.5 && Math.abs(sy / n - w) <= 1.5, `refView does not match the render at ${yawDeg} degrees: render (${(sx / n).toFixed(1)}, ${(sy / n).toFixed(1)}), formula (${u.toFixed(1)}, ${w.toFixed(1)})`);
    const back = refView(yawDeg).unproject(u, w, { z: at[2] });
    check(Math.hypot(back[0] - at[0], back[1] - at[1]) < 1e-6, "refView.unproject does not undo project");
  }

  const st = P.encodeStrip(probe, { normals: true });
  const back = P.decodeStripVolume(await P.decodePng(await P.encodePng(st.slices)), { name: "probe", w: 26, l: 26, h: 12, pivot: probe.pivot }, { normals: await P.decodePng(await P.encodePng(st.normals)) });
  check(back.occCount === probe.occCount, "a model does not survive being saved and read back");
  check(probe.pivot[0] === 12.5 && probe.pivot[1] === 12.5 && probe.pivot[2] === 0, "the default pivot is no longer the center of the ground");
  check(encodeGif([{ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }]).length > 20, "the GIF encoder fails");
  check(fs.existsSync(path.join(here, "../ply2d/dist/cli.js")), "ply2d/dist/cli.js is missing");
  if (!fs.existsSync(path.join(here, "../ply2d/node_modules/esbuild"))) console.log("WARNING: without esbuild in ply2d/node_modules viewer.html cannot be generated");
}
if (problems.length) { console.error("The kit is NOT ready:\n  - " + problems.join("\n  - ")); process.exit(1); }
console.log(`Kit ready (ply2d ${pkg.version}): orientation conventions checked.`);
