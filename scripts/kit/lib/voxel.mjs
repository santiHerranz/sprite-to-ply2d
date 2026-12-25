// Building blocks for voxel modeling. Kit conventions (those of ply2d):
//   x = width, y = depth with the FRONT at +y, z = up; 1 voxel = 1 sprite pixel.
//   The pivot is the center of the floor: [(W-1)/2, (L-1)/2, 0]. The `colorAt` functions get
//   coordinates relative to the pivot, so the same code works for any size.
import { createVolume } from "./ply2d.mjs";

/**
 * Fills a W x L x H volume by asking the color of each voxel: `colorAt(x, y, z)` with
 * x, y relative to the axis and z from the floor; returns [r, g, b] or null/undefined (empty).
 * If a voxel lands on the outer shell (x/y edges or the top layer) it throws an error:
 * that empty shell is the guarantee that nothing was clipped. Enlarge `size` if it happens.
 */
export function fillVolume(name, [W, L, H], colorAt, { normalsRadius = 3, outline } = {}) {
  const cx = (W - 1) / 2, cy = (L - 1) / 2;
  const vb = createVolume(W, L, H, { name });
  for (let z = 0; z < H; z++) for (let y = 0; y < L; y++) for (let x = 0; x < W; x++) {
    const col = colorAt(x - cx, y - cy, z);
    if (!col) continue;
    if (z === H - 1 || x === 0 || y === 0 || x === W - 1 || y === L - 1) {
      throw new Error(`"${name}" goes outside the ${W}x${L}x${H} volume at (${x - cx}, ${y - cy}, ${z}): enlarge size`);
    }
    vb.set(x, y, z, col);
  }
  const vol = smoothNormals(vb.build({ normals: false, name }), normalsRadius);
  // Effects (fx) only: own outline, `[r, g, b]` or `{ color, width }` (see render.mjs).
  if (outline) vol.outline = outline;
  return vol;
}

/**
 * Smooth normals: they point outward from the center of mass of the neighborhood. With ply2d's
 * 3x3x3 ones, the 1-voxel steps of a curved surface show as horizontal
 * stripes when shaded; with radius 3 the shading follows the overall shape.
 */
export function smoothNormals(vol, radius = 3) {
  const { w, l, h, strideZ, voxId, occCount } = vol;
  const offs = [];
  for (let dz = -radius; dz <= radius; dz++) for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 0 && d2 <= radius * radius + 1) offs.push(dx, dy, dz);
  }
  const vNorm = new Int8Array((occCount + 1) * 3);
  for (let z = 0; z < h; z++) for (let y = 0; y < l; y++) for (let x = 0; x < w; x++) {
    const sid = voxId[z * strideZ + y * w + x];
    if (!sid) continue;
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < offs.length; i += 3) {
      const nx = x + offs[i], ny = y + offs[i + 1], nz = z + offs[i + 2];
      if (nx < 0 || ny < 0 || nz < 0 || nx >= w || ny >= l || nz >= h) continue;
      if (voxId[nz * strideZ + ny * w + nx]) { sx += offs[i]; sy += offs[i + 1]; sz += offs[i + 2]; }
    }
    const m = Math.hypot(sx, sy, sz);
    const o = sid * 3;
    if (m < 1e-6) { vNorm[o + 2] = 127; continue; }
    vNorm[o] = Math.round((-sx / m) * 127);
    vNorm[o + 1] = Math.round((-sy / m) * 127);
    vNorm[o + 2] = Math.round((-sz / m) * 127);
  }
  vol.vNorm = vNorm;
  vol._lazyNorm = null;
  return vol;
}

// --- Support geometry (all in pivot coordinates) ---------------------------------

const RAD = Math.PI / 180;
/** Direction in the vertical plane facing front: 0 = up, 90 = forward (+y). */
export const swing = (deg) => [0, Math.sin(deg * RAD), Math.cos(deg * RAD)];
export const clamp01 = (t) => Math.min(1, Math.max(0, t));

/**
 * The view the sprite is drawn in, to carry measurements from the drawing to the model.
 * `u` = pixels to the right of the anchor point, `v` = pixels above its row.
 *   project([x, y, z]) -> [u, v]
 *   (one of the three must be known)
 * With the side camera depth barely shows in `v` (1 px of drawing = 4 of depth): deduce the
 * depth from `u`, giving x or y, and use `{ z }` only when the height is certain.
 */
export function refView(yawDeg, squash = 0.25) {
  const c = Math.cos(yawDeg * RAD), s = Math.sin(yawDeg * RAD), lift = Math.sqrt(1 - squash * squash);
  const project = ([x, y, z]) => [x * c - y * s, lift * z - squash * (x * s + y * c)];
  const unproject = (u, v, known) => {
    if (known.z !== undefined) {
      const w = (lift * known.z - v) / squash;          // depth toward the camera
      return [u * c + w * s, -u * s + w * c, known.z];
    }
    let x, y;
    if (known.x !== undefined) {
      if (Math.abs(s) < 1e-6) throw new Error("refView: in front or back view, x does not determine depth; give y or z");
      x = known.x; y = (x * c - u) / s;
    } else if (known.y !== undefined) {
      if (Math.abs(c) < 1e-6) throw new Error("refView: in profile, y does not determine depth; give x or z");
      y = known.y; x = (u + y * s) / c;
    } else throw new Error("refView.unproject(u, v, { x } | { y } | { z })");
    return [x, y, (v + squash * (x * s + y * c)) / lift];
  };
  return { project, unproject, lift, squash };
}

export const inSphere = (x, y, z, c, r) => (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2 <= r * r;
export const inEllipsoid = (x, y, z, c, r) => ((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2 <= 1;
export const inBox = (x, y, z, lo, hi) => x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1] && z >= lo[2] && z <= hi[2];

/** Distance from (x, y, z) to segment a-b. Capsule of radius r: `segDist(...) <= r`. */
export function segDist(x, y, z, a, b) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const d = ux * ux + uy * uy + uz * uz;
  const t = d ? clamp01(((x - a[0]) * ux + (y - a[1]) * uy + (z - a[2]) * uz) / d) : 0;
  return Math.hypot(x - a[0] - ux * t, y - a[1] - uy * t, z - a[2] - uz * t);
}

/**
 * Orthonormal frame { a, u, v } with `a` along `axis` and `u` as sideways (x) as possible.
 * For oriented parts (handles, tool heads): t = p·a, pu = p·u, pv = p·v.
 */
export function basis(axis) {
  const n = Math.hypot(...axis), a = axis.map((c) => c / n);
  let u = [1 - a[0] * a[0], -a[0] * a[1], -a[0] * a[2]];
  const nu = Math.hypot(...u);
  u = nu < 1e-6 ? [0, 1, 0] : u.map((c) => c / nu);
  const v = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
  return { a, u, v };
}
export const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/**
 * Samples of a Catmull-Rom curve through the control points (vectors of equal length;
 * all components are interpolated). Each sample has `s` = progress 0..1. For trails.
 */
export function catmullRom(points, steps = 12) {
  const at = (i) => points[Math.min(points.length - 1, Math.max(0, i))];
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < steps + (i === points.length - 2 ? 1 : 0); k++) {
      const u = k / steps, u2 = u * u, u3 = u2 * u;
      const p = p1.map((_, j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * u + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * u2 + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * u3));
      p.s = (i + u) / (points.length - 1);
      out.push(p);
    }
  }
  return out;
}

/**
 * Revolution profile measured on the sprite: for each row, half the width of what matches
 * `pred`, minus the outline (`outlinePx`), which the render puts back. `rows` = [first, last].
 * Returns { center, half: Float32Array per row (index 0 = first row) }.
 */
export function measureProfile(fr, rows, pred = fr.opaque, outlinePx = 0) {
  const [r0, r1] = rows, n = r1 - r0 + 1;
  const raw = new Float32Array(n), mids = [];
  for (let i = 0; i < n; i++) {
    let a = -1, b = -1;
    for (let x = 0; x < fr.w; x++) if (pred(x, r0 + i)) { if (a < 0) a = x; b = x; }
    raw[i] = a < 0 ? 0 : (b - a + 1) / 2;
    if (a >= 0) mids.push((a + b) / 2);
  }
  mids.sort((p, q) => p - q);
  const half = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Erosion with a disc: the outline also eats into the rows above and below.
    let m = Infinity;
    for (let d = -outlinePx; d <= outlinePx; d++) {
      const j = i + d, w = j < 0 ? 0 : j >= n ? raw[n - 1] : raw[j];
      m = Math.min(m, w - Math.sqrt(outlinePx * outlinePx - d * d));
    }
    half[i] = Math.max(0, m);
  }
  return { center: mids.length ? mids[mids.length >> 1] : fr.w / 2, half };
}

/** Measurements of a built volume: occupied box (relative to the pivot in x/y) and colors. */
export function volumeStats(vol) {
  const { w, l, h, strideZ, voxId } = vol;
  let x0 = w, y0 = l, z0 = h, x1 = -1, y1 = -1, z1 = -1, shell = 0;
  for (let z = 0; z < h; z++) for (let y = 0; y < l; y++) for (let x = 0; x < w; x++) {
    if (!voxId[z * strideZ + y * w + x]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    if (z === h - 1 || x === 0 || y === 0 || x === w - 1 || y === l - 1) shell++;
  }
  const cx = (w - 1) / 2, cy = (l - 1) / 2;
  return { voxels: vol.occCount, empty: x1 < 0, shell, box: x1 < 0 ? null : { x: [x0 - cx, x1 - cx], y: [y0 - cy, y1 - cy], z: [z0, z1] } };
}
