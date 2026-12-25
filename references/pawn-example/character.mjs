// COMPLETE EXAMPLE of the sprite-to-ply2d kit: the Tiny Swords pawn (6x6 sheet of 192 px, the
// pawn faces right, in profile), with rest pose, walk, hammer and axe. It is a real,
// finished character: it shows how the work is split (measure on the sprite, posable
// model, key poses, tool and trail in separate volumes), not numbers to copy.
// Usage: node kit/build.mjs character.mjs out -- path/to/Pawn_Blue.png
//
// Turns the "idle" frame of the Tiny Swords pawn (6x6 sheet of 192 px) into a
// ply2d voxel volume. Everything comes from the input PNG: the palette, the profile
// of the mop of hair (measured row by row and revolved), the texture of strands
// and glints (unwrapped around the axis) and the body colors.
// The model is posable (bounce, feet, hands, hair flap): from it come the
// walk and hammer frames, traced from rows 2 and 3 of the sheet. The
// hammer and the strike trail are separate volumes, the same size as their frame.
import fs from "node:fs";
import path from "node:path";
import { createVolume, decodePng } from "./kit/lib/ply2d.mjs";
import { fillVolume, smoothNormals } from "./kit/lib/voxel.mjs";

const FRAME = 192;

// Sprite pixel classes.
const EMPTY = 0, SHADOW = 1, OUTLINE = 2, HAIR_L = 3, HAIR_M = 4, HAIR_D = 5, GLINT = 6, BODY = 7, BODY_HI = 8;

const HAIR_COLORS = new Map([
  ["239,225,171", HAIR_L],
  ["213,181,131", HAIR_M],
  ["151,123,107", HAIR_D],
  ["255,255,255", GLINT],
]);
const OUTLINE_KEY = "22,28,46";

/** Cuts a frame out of the sheet and classifies each pixel. */
export async function readPawnFrame(file, frameCol = 0, frameRow = 0) {
  const sheet = await decodePng(new Uint8Array(fs.readFileSync(file)));
  if (sheet.width % FRAME !== 0 || sheet.height % FRAME !== 0) {
    throw new Error(`The ${sheet.width}x${sheet.height} sheet is not a multiple of ${FRAME}`);
  }
  const fx = frameCol * FRAME, fy = frameRow * FRAME;
  const at = (x, y) => (fy + y) * sheet.width * 4 + (fx + x) * 4;

  // Box of the opaque part (without the translucent ground shadow).
  let x0 = FRAME, y0 = FRAME, x1 = -1, y1 = -1;
  for (let y = 0; y < FRAME; y++) {
    for (let x = 0; x < FRAME; x++) {
      if (sheet.data[at(x, y) + 3] === 255) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) throw new Error("Empty frame");
  const w = x1 - x0 + 1, h = y1 - y0 + 1;

  const cls = new Uint8Array(w * h);
  const bodyCount = new Map();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = at(x0 + x, y0 + y);
      const a = sheet.data[p + 3];
      if (a === 0) continue;
      if (a < 255) { cls[y * w + x] = SHADOW; continue; }
      const key = `${sheet.data[p]},${sheet.data[p + 1]},${sheet.data[p + 2]}`;
      if (key === OUTLINE_KEY) cls[y * w + x] = OUTLINE;
      else if (HAIR_COLORS.has(key)) cls[y * w + x] = HAIR_COLORS.get(key);
      else { cls[y * w + x] = BODY; bodyCount.set(key, (bodyCount.get(key) ?? 0) + 1); }
    }
  }
  // The most frequent body color is the base; the others are the light (it changes with the team).
  const bodyKeys = [...bodyCount.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  if (bodyKeys.length < 1) throw new Error("Cannot find the body colors");
  const toRgb = (k) => k.split(",").map(Number);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (cls[y * w + x] !== BODY) continue;
      const p = at(x0 + x, y0 + y);
      const key = `${sheet.data[p]},${sheet.data[p + 1]},${sheet.data[p + 2]}`;
      if (key !== bodyKeys[0]) cls[y * w + x] = BODY_HI;
    }
  }
  return {
    w, h, cls, origin: [fx + x0, fy + y0],
    get: (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? EMPTY : cls[y * w + x]),
    palette: {
      hairLight: [239, 225, 171],
      hairMid: [213, 181, 131],
      hairDark: [151, 123, 107],
      glint: [255, 255, 255],
      dark: toRgb(OUTLINE_KEY),
      body: toRgb(bodyKeys[0]),
      bodyHi: toRgb(bodyKeys[1] ?? bodyKeys[0]),
      wood: [237, 230, 172],        // light face of the mallet and strike trail (row 3 of the sheet)
    },
  };
}

const isHair = (c) => c >= HAIR_L && c <= GLINT;

// Locks of the hair skirt, one half (degrees from the front); the other half is its mirror.
// tip = radius of the point, bottom = sprite row it hangs down to.
const LOCKS = [
  { a0: 0, a1: 38, tip: 23.5, bottom: 31.0 },
  { a0: 38, a1: 70, tip: 25.5, bottom: 33.0 },
  { a0: 70, a1: 112, tip: 27.5, bottom: 32.5 },
  { a0: 112, a1: 150, tip: 25.5, bottom: 34.0 },
  { a0: 150, a1: 180.001, tip: 24.5, bottom: 35.0 },
];
const OUTLINE_PX = 2;              // thickness of the sprite outline; the renderer puts it back
const HAND_R = 3.3;                // the hands are loose balls

/**
 * Rest pose. `bob` raises or lowers everything but the feet, `sway` tilts it toward +x and `lean`
 * leans it forward; `flap` lifts the points of the hair skirt (px at the tip).
 * Feet and hands go per side, [negative x, positive x]: `x` outward, `y` forward,
 * `z` upward, in voxels from the rest pose. A `null` hand is not drawn (the one gripping
 * the mallet goes in the mallet volume).
 */
export const IDLE_POSE = {
  bob: 0, flap: 0, sway: 0, lean: 0,
  feet: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }],
  hands: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }],
};

// Half a running cycle (3 frames); the other half is its mirror. Measured on row 2 of the
// sheet: the mop rises 1 px in flight and sinks 4 on landing, the hair points stay
// up while it falls, the hands open and rise in flight and are drawn in at the bottom.
// A = side of the leading leg, B = the other (its hand is the one in front); `sway`
// puts the body's weight on foot A, the supporting one. The back heel rises higher than in
// the sprite so the step also reads from the front and back.
const WALK_KEYS = [
  { bob: 1, flap: 0, sway: 0,                                      // flight, open stride
    footA: { x: 0, y: 8, z: 2 }, footB: { x: 0, y: -9, z: 3 },
    handA: { x: 4, y: -6, z: 3.5 }, handB: { x: 4, y: 6, z: 3.5 } },
  { bob: 0, flap: 5, sway: 1,                                      // lands on foot A
    footA: { x: 0, y: 6, z: 0 }, footB: { x: 0, y: -6, z: 2 },
    handA: { x: 3, y: -4, z: 2.5 }, handB: { x: 3, y: 4, z: 2.5 } },
  { bob: -4, flap: 3, sway: 1,                                     // crouched, feet under the body
    footA: { x: 1, y: 2, z: 0 }, footB: { x: 1, y: -3, z: 1 },
    handA: { x: -4, y: -1, z: 0 }, handB: { x: -4, y: 1, z: 0 } },
];
export const WALK_FRAMES = 6;
export const WALK_FPS = 10;        // like the Tiny Swords animations

export function walkPose(f) {
  const i = ((f % WALK_FRAMES) + WALK_FRAMES) % WALK_FRAMES;
  const k = WALK_KEYS[i % 3];
  const leadPositive = i < 3;
  return {
    bob: k.bob, flap: k.flap, sway: leadPositive ? k.sway : -k.sway,
    feet: leadPositive ? [k.footB, k.footA] : [k.footA, k.footB],
    hands: leadPositive ? [k.handB, k.handA] : [k.handA, k.handB],
  };
}

/**
 * The rest and walk poses give a volume of the same size and with the same pivot
 * (center of the floor), so they can be alternated as frames. The upward bounce fits
 * because the two top rows of the sprite are only outline and stay empty. `size`
 * enlarges the volume around that same pivot (the hammer frames need it).
 */
export function buildPawnVolume(frame, name = "pawn", pose = IDLE_POSE, { size } = {}) {
  const pal = frame.palette;
  const DOME_ROWS = 24;            // sprite rows 0..23: the hair dome
  const H0 = frame.h;              // 1 sprite row = 1 layer
  const [W, L, H] = size ?? [60, 60, H0];
  const cx = (W - 1) / 2, cy = (L - 1) / 2;

  // --- Measurements taken from the sprite -------------------------------------------------
  const halfWidth = (r) => {
    if (r < 0) return 0;
    if (r >= DOME_ROWS) return Infinity;
    let a = frame.w, b = -1;
    for (let x = 0; x < frame.w; x++) if (frame.get(x, r) >= OUTLINE) { if (x < a) a = x; if (x > b) b = x; }
    return (b - a + 1) / 2;
  };
  // Dome radius = sprite silhouette minus the outline (erosion with a disc).
  const domeR = new Float32Array(DOME_ROWS);
  for (let r = 0; r < DOME_ROWS; r++) {
    let m = Infinity;
    for (let dr = -OUTLINE_PX; dr <= OUTLINE_PX; dr++) {
      m = Math.min(m, halfWidth(r + dr) - Math.sqrt(OUTLINE_PX * OUTLINE_PX - dr * dr));
    }
    domeR[r] = m;
  }
  const domeBase = domeR[DOME_ROWS - 1];

  // Dome texture: a copy of the sprite's hair rows, without the edge column
  // and lightening the left side's own shading by one tone so it does not rotate with the model.
  const tex = [];
  let firstTex = -1;
  for (let r = 0; r < DOME_ROWS; r++) {
    let a = frame.w, b = -1;
    for (let x = 0; x < frame.w; x++) if (isHair(frame.get(x, r))) { if (x < a) a = x; if (x > b) b = x; }
    if (b - a < 4) { tex.push(null); continue; }
    if (firstTex < 0) firstTex = r;
    const row = [];
    for (let x = a + 1; x <= b - 1; x++) row.push(frame.get(x, r));
    if (r <= 21) {
      let n = 0;
      while (n < row.length && row[n] !== HAIR_L && row[n] !== GLINT) n++;
      if (n >= 3) for (let i = 0; i < n; i++) row[i] = row[i] === HAIR_D ? HAIR_M : HAIR_L;
    }
    for (let i = 0; i < row.length; i++) {
      if (isHair(row[i])) continue;
      let best = HAIR_L;
      for (let d = 1; d < row.length; d++) {
        if (i - d >= 0 && isHair(row[i - d])) { best = row[i - d]; break; }
        if (i + d < row.length && isHair(row[i + d])) { best = row[i + d]; break; }
      }
      row[i] = best;
    }
    tex.push(row);
  }
  const classColor = (c) => (c === HAIR_M ? pal.hairMid : c === HAIR_D ? pal.hairDark : c === GLINT ? pal.glint : pal.hairLight);
  // Front half turn = full width of the row; the back one repeats the row rotated
  // 180°, so the sprite's big glint is never seen twice from the same angle.
  const domeColor = (row, theta) => {
    const t = tex[Math.min(DOME_ROWS - 1, Math.max(firstTex, row))] ?? tex[firstTex];
    const a = Math.abs(theta) <= Math.PI / 2 ? theta : theta - Math.sign(theta) * Math.PI;
    const u = a / (Math.PI / 2);
    const i = Math.min(t.length - 1, Math.max(0, Math.round((t.length - 1) * (u * 0.5 + 0.5))));
    return classColor(t[i]);
  };

  // --- Geometry -------------------------------------------------------------------
  const R_BASE = 21.0;             // skirt radius in the valley between two locks
  const R_SHELL = 15.5;            // inside this radius, under the dome, all is shadow
  const SKIRT_TOP = DOME_ROWS;     // row 24
  const CORE_TOP = 26, CORE_BOTTOM = 34;
  const lockAt = (deg) => {
    const k = LOCKS.find((q) => deg >= q.a0 && deg < q.a1) ?? LOCKS[LOCKS.length - 1];
    return { k, at: Math.abs(((deg - k.a0) / (k.a1 - k.a0)) * 2 - 1) };
  };
  const partHalf = (row) => (row >= 25 ? 0.75 * (row - 24.5) : 0);

  const BODY_C = [0, -0.5, 14.5], BODY_R = [13, 12, 5.6];
  const HAND_X = 17, HAND_Y = 1.5, HAND_Z = 11.5;
  const LEG_X = 8, LEG_R = 0.9, HIP_Z = 9;         // leg: 2x2 stick from hip to foot
  const FLAP_R0 = R_SHELL, FLAP_R1 = 27.5;         // the skirt lifts from here to the tip

  const { bob, flap, sway, lean = 0 } = pose;
  const handC = pose.hands.map((h, sd) => h && [(sd ? 1 : -1) * (HAND_X + h.x) + sway, HAND_Y + h.y + lean, HAND_Z + h.z + bob]);
  const vb = createVolume(W, L, H, { name });

  for (let z = 0; z < H; z++) {
    const zb = z - bob;                              // height on the body, without the bounce
    const row = H0 - 1 - zb;
    for (let y = 0; y < L; y++) {
      const wy = y - cy;                             // on the ground
      const dy = wy - lean;                          // on the body
      for (let x = 0; x < W; x++) {
        const wx = x - cx;                           // on the ground: the feet do not tilt
        const dx = wx - sway;                        // on the body
        const rho = Math.hypot(dx, dy);
        const theta = Math.atan2(dx, dy);            // 0 = front (+y), + toward +x
        const deg = Math.abs(theta) * 180 / Math.PI;
        const side = dx < 0 ? 0 : 1;
        const lx = Math.abs(dx);
        let col = null;

        // Legs and feet: little sticks in the outline color, from hip to foot.
        for (let sd = 0; sd < 2 && zb <= HIP_Z; sd++) {
          const foot = pose.feet[sd], sg = sd ? 1 : -1;
          if (z < foot.z) continue;
          const ax = sg * (LEG_X + foot.x), ay = foot.y, az = foot.z;
          const ux = sg * LEG_X + sway - ax, uy = lean - ay, uz = HIP_Z + bob - az;
          const t = Math.min(1, Math.max(0, ((wx - ax) * ux + (wy - ay) * uy + (z - az) * uz) / (ux * ux + uy * uy + uz * uz)));
          if (Math.hypot(wx - ax - ux * t, wy - ay - uy * t, z - az - uz * t) <= LEG_R) col = pal.dark;
          const ty = wy - ay;
          if (Math.abs(wx - ax) <= 1 && z - az <= 1 && ty > 0 && ty <= 3) col = pal.dark;
        }

        if (row >= 0 && row < DOME_ROWS && rho <= domeR[row]) {
          // Hair dome.
          col = domeColor(row, theta);
        } else {
          // Skirt of locks: points outward, pointed bottoms, parting open at the front.
          // When flapping, each radius rises by its own amount: look at what was `lift` rows below.
          const lift = flap ? flap * Math.min(1, Math.max(0, (rho - FLAP_R0) / (FLAP_R1 - FLAP_R0))) : 0;
          const rs = row + lift;
          if (rs >= SKIRT_TOP && rs <= 36) {
            const { k, at } = lockAt(deg);
            const rOut = R_BASE + (k.tip - R_BASE) * (1 - Math.pow(at, 1.7));
            const top = SKIRT_TOP + 0.2 * Math.max(0, rho - domeBase);
            const bc = k.bottom - 4 * Math.pow(at, 1.3);
            const tipBottom = SKIRT_TOP + 0.2 * (k.tip - domeBase) + 4.2;
            const slope = Math.max(0, (bc - tipBottom) / (k.tip - 17));
            const bot = bc - slope * Math.max(0, rho - 17);
            const inPart = dy > 0 && Math.abs(dx) < partHalf(rs);
            if (rho <= rOut && rs >= top && rs <= bot && rho > (rs >= CORE_TOP ? R_SHELL : 0) && !inPart) {
              if (rs <= 25 && rho <= domeBase + 0.5) col = domeColor(DOME_ROWS - 1, theta);
              else if (rOut - rho < 4.5 && rs - top < 3.5) col = pal.hairLight;   // ridge of the point
              else if (bot - rs < 2) col = pal.hairLight;                         // bottom of the lock
              else col = pal.hairMid;
            } else if (row >= CORE_TOP && row <= CORE_BOTTOM && rho <= R_SHELL) {
              // Shadow under the mop; the front parting shows the chest.
              if (!(inPart && row >= 32 && rho > 4)) col = pal.dark;
            }
          }
        }

        // Body (flattened ellipsoid) with light stripe and chest.
        const bx = (dx - BODY_C[0]) / BODY_R[0], by = (dy - BODY_C[1]) / BODY_R[1], bz = (zb - BODY_C[2]) / BODY_R[2];
        if (bx * bx + by * by + bz * bz <= 1 && row >= 32) {
          const chest = dy > 0 && deg < 44 && row >= 36 && row <= 41;
          const band = (row === 40 || row === 41) && !(deg > 60 && deg < 76);
          col = chest || band ? pal.bodyHi : pal.body;
        }

        // Hands: two loose balls, darker on the outside.
        for (let sd = 0; sd < 2; sd++) {
          if (!handC[sd]) continue;
          const hx = wx - handC[sd][0], hy = wy - handC[sd][1], hz = z - handC[sd][2];
          if (hx * hx + hy * hy + hz * hz <= HAND_R * HAND_R) col = (sd ? hx : -hx) > 0.6 ? pal.hairDark : pal.hairMid;
        }

        if (!col) continue;
        if (z === H - 1 || x === 0 || y === 0 || x === W - 1 || y === L - 1) throw new Error(`The pose of "${name}" goes outside the volume`);
        vb.set(x, y, z, col);
      }
    }
  }
  return smoothNormals(vb.build({ normals: false, name }), 3);
}

// --- Hammer -------------------------------------------------------------------------
// Row 3 of the sheet: mallet raised (frames 0-2, 2 repeats 1), strike with trail (3),
// impact (4) and mallet drawn back (5). In the sprite the pawn faces right and strikes that
// way; here "forward" is +y and the mallet goes in the +x hand, the one on the right of the
// screen when it faces the camera. It raises it in front (it does not fit above: the hair
// is there) and brings it down forward; `grip` is the center of the hand and `axis` points
// from the fist to the mallet head, always in the vertical plane facing front.
export const HAMMER_FRAMES = 6;
export const HAMMER_FPS = 10;
export const HAMMER_SIZE = [88, 88, 62];     // the mallet does not fit in 60x60x53; same pivot
const swing = (deg) => [0, Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180)];
const HAMMER_KEYS = [
  { bob: 1, lean: -2, flap: 0, grip: [11, 25, 36.5], axis: swing(-8),          // raises the mallet
    free: { x: 0, y: -3, z: -1.5 }, foot: { x: 0, y: 3, z: 2 }, back: { x: 0, y: -3, z: 0 } },
  { bob: 3, lean: -3, flap: 0, grip: [11, 25, 39], axis: swing(-14),           // all the way up
    free: { x: 1, y: -4, z: -1 }, foot: { x: 0, y: 4, z: 3 }, back: { x: 0, y: -4, z: 0 } },
  null,                                                                         // holds (= frame 1)
  { bob: -5, lean: 3, flap: 4, grip: [13, 20, 7.5], axis: swing(90), fx: "strike",   // strike
    free: { x: 7, y: -2, z: 8.5 }, foot: { x: 1, y: 5, z: 0 }, back: { x: 1, y: -3, z: 0 } },
  { bob: -3, lean: 2, flap: 1, grip: [13, 20, 7.5], axis: swing(90), fx: "fade",     // impact
    free: { x: 8, y: -1, z: 7.5 }, foot: { x: 1, y: 5, z: 0 }, back: { x: 1, y: -3, z: 0 } },
  { bob: -1, lean: 0, flap: 0, grip: [13, 31, 9], axis: swing(12),             // draws it back, head up
    free: { x: 2.5, y: 0, z: -1 }, foot: { x: 0, y: 2, z: 0 }, back: { x: 0, y: -1, z: 0 } },
];

export function hammerPose(f) {
  const i = ((f % HAMMER_FRAMES) + HAMMER_FRAMES) % HAMMER_FRAMES;
  const k = HAMMER_KEYS[i] ?? HAMMER_KEYS[i - 1];
  return {
    body: { bob: k.bob, flap: k.flap, sway: 0, lean: k.lean, feet: [k.back, k.foot], hands: [k.free, null] },
    tool: { grip: k.grip, axis: k.axis },
    fx: k.fx ?? null,
  };
}

/** Hammer frame `f`: `parts` = [body, mallet with its hand] and `fx` = [trail] (empty if none). */
export function buildHammerFrame(frame, name, f) {
  const pose = hammerPose(f);
  return {
    parts: [
      buildPawnVolume(frame, name, pose.body, { size: HAMMER_SIZE }),
      buildToolVolume(frame, `${name}_tool`, pose.tool, HAMMER_SIZE),
    ],
    fx: pose.fx ? [buildSmearVolume(frame, `${name}_fx`, pose.fx, HAMMER_SIZE)] : [],
  };
}

// Mallet: 2x2 handle in the team color and wooden head; the striking face is the light one,
// with a white edge, and the others are one tone darker, as in the sprite. The hand
// gripping it goes in this volume: that way it gets an outline when passing in front of the hair.
const HANDLE_BACK = 6, HANDLE_FWD = 7, HANDLE_R = 0.9;
const HEAD_T = 11, HEAD_U = 8.9, HEAD_V = 7.9, FACE_T = 1.2;   // head of 18 x 16 x 11

export function buildToolVolume(frame, name, tool, size = HAMMER_SIZE) {
  const pal = frame.palette;
  const [gx, gy, gz] = tool.grip;
  const n = Math.hypot(...tool.axis), a = tool.axis.map((c) => c / n);
  // u = sideways axis (x) without its component along the handle; v completes the frame.
  let u = [1 - a[0] * a[0], -a[0] * a[1], -a[0] * a[2]];
  const nu = Math.hypot(...u); u = u.map((c) => c / nu);
  const v = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
  return fillVolume(name, size, (x, y, z) => {
    const px = x - gx, py = y - gy, pz = z - gz;
    if (px * px + py * py + pz * pz <= HAND_R * HAND_R) return px > 0.6 ? pal.hairDark : pal.hairMid;
    const t = px * a[0] + py * a[1] + pz * a[2];
    if (t < -HANDLE_BACK - 1 || t > HANDLE_FWD + HEAD_T) return null;
    const pu = px * u[0] + py * u[1] + pz * u[2], pv = px * v[0] + py * v[1] + pz * v[2];
    if (t >= HANDLE_FWD && t < HANDLE_FWD + HEAD_T && Math.abs(pu) <= HEAD_U && Math.abs(pv) <= HEAD_V) {
      if (t < HANDLE_FWD + HEAD_T - FACE_T) return pal.hairMid;
      return Math.abs(pu) > HEAD_U - 1 || Math.abs(pv) > HEAD_V - 1 ? pal.glint : pal.wood;
    }
    return t >= -HANDLE_BACK && t < HANDLE_FWD && pu * pu + pv * pv <= HANDLE_R * HANDLE_R ? pal.body : null;
  });
}

// Strike trail: a crescent in the plane of the blow, from where the mallet was up high to
// the head on the ground, thin at the top and wide at the bottom. No outline or shading.
const SMEAR_O = [12, 14], SMEAR_OUT = [30, 46], SMEAR_IN = [15, 44.5], SMEAR_Z0 = 16;

export function buildSmearVolume(frame, name, kind, size = HAMMER_SIZE) {
  const pal = frame.palette;
  const xc = HAMMER_KEYS[3].grip[0];
  return fillVolume(name, size, (x, y, z) => {
    const py = y - SMEAR_O[0], pz = z - SMEAR_O[1];
    // Edge-on (front view) it is a line: 4 voxels thick at the bottom and 2 at the top.
    if (Math.abs(x - xc) > (pz < 22 ? 1.6 : 0.6) || py < 0 || z < SMEAR_Z0 || (kind === "fade" && z > 48)) return null;
    const ro = Math.hypot(py / SMEAR_OUT[0], pz / SMEAR_OUT[1]), ri = Math.hypot(py / SMEAR_IN[0], pz / SMEAR_IN[1]);
    if (ro > 1 || ri < 1) return null;
    const q = (1 - ro) / (1 - ro + ri - 1);            // 0 = outer edge, 1 = inner edge
    if (kind === "fade") return q >= 0.3 && q < 0.5 ? pal.wood : q >= 0.5 && q < 0.62 ? pal.glint : q >= 0.78 && q < 0.92 ? pal.hairMid : null;
    return q < 0.47 ? pal.wood : q < 0.6 ? pal.glint : pal.hairMid;
  });
}

// ---------------------------------------------------------------------------------
// Axe (row 4 of the sheet): 6 frames at 10 fps; 2 repeats 1. In the sprite the pawn
// faces right and the axe moves in the plane of the screen: winds it back and
// up, brings it down low and ends up in front with the edge upward, and draws it back
// the way it came. Here that plane is the vertical one facing front, AXE_X from the axis on
// the side of the hand carrying it (the one facing the camera when the pawn faces
// right, as in the sheet). `grip` = [y, z] of the hand in that plane and `phi` the angle
// of the handle (0 = up, 90 = forward); the edge is 90 degrees behind the
// handle, which is where the head moves when striking.
export const AXE_FRAMES = 6;
export const AXE_FPS = 10;
export const AXE_SIZE = [120, 120, 62];        // the axe reaches 56 from the axis; same pivot
const AXE_SIDE = -1;                            // -x hand
const AXE_X = 23;
const AXE_KEYS = [
  { bob: 1, lean: -2, flap: 0, grip: [-30, 23], phi: -31,                       // carries it back
    free: { x: -2, y: 15, z: 6 }, foot: { x: 0, y: 5, z: 3 }, back: { x: 0, y: -4, z: 0 } },
  { bob: 3, lean: -3, flap: 0, grip: [-33, 32], phi: -31,                       // all the way up
    free: { x: -2, y: 16, z: 8 }, foot: { x: 0, y: 6, z: 4 }, back: { x: 0, y: -5, z: 0 } },
  null,                                                                         // holds (= frame 1)
  { bob: -5, lean: 3, flap: 4, grip: [33, 13], phi: 77, fx: "strike",           // chop
    free: { x: 3, y: -9, z: 3 }, foot: { x: 1, y: 6, z: 0 }, back: { x: 1, y: -5, z: 0 } },
  { bob: -3, lean: 2, flap: 1, grip: [31, 12], phi: 77, fx: "fade",             // end of the chop
    free: { x: 3, y: -8, z: 2 }, foot: { x: 1, y: 6, z: 0 }, back: { x: 1, y: -5, z: 0 } },
  { bob: -1, lean: 0, flap: 0, grip: [-11, 13], phi: -80,                       // draws it back, edge down
    free: { x: -1, y: 12, z: 0 }, foot: { x: 0, y: 3, z: 0 }, back: { x: 0, y: -5, z: 0 } },
];

export function axePose(f) {
  const i = ((f % AXE_FRAMES) + AXE_FRAMES) % AXE_FRAMES;
  const k = AXE_KEYS[i] ?? AXE_KEYS[i - 1];
  // The front foot is the one on the side opposite the axe.
  const body = { bob: k.bob, flap: k.flap, sway: 0, lean: k.lean };
  body.feet = AXE_SIDE < 0 ? [k.back, k.foot] : [k.foot, k.back];
  body.hands = AXE_SIDE < 0 ? [null, k.free] : [k.free, null];
  return { body, tool: { grip: [AXE_SIDE * AXE_X, k.grip[0], k.grip[1]], phi: k.phi }, fx: k.fx ?? null };
}

/** Axe frame `f`: `parts` = [body, axe with its hand] and `fx` = [trail] (empty if none). */
export function buildAxeFrame(frame, name, f) {
  const pose = axePose(f);
  return {
    parts: [
      buildPawnVolume(frame, name, pose.body, { size: AXE_SIZE }),
      buildAxeVolume(frame, `${name}_tool`, pose.tool, AXE_SIZE),
    ],
    fx: pose.fx ? [buildAxeTrailVolume(frame, `${name}_fx`, pose.fx, pose.tool, AXE_SIZE)] : [],
  };
}

// Axe: 2x2 handle in the team color going through the head, and a wedge-shaped wooden
// head: 10 thick at the back (one tone darker) and 2 at the edge, which is white.
// Face-on it is a trapezoid: longer along the edge than along the back, with the edge slightly curved.
const AXE_HANDLE = [-6, 22], AXE_HANDLE_R = 0.9;
const AXE_HEAD_T = 16, AXE_HEAD_C = [-8, 12];           // center along the handle; from back to edge
const AXE_LEN = [5.5, 8.5], AXE_CURVE = 0.035;          // half-length at the back and at the edge
const AXE_HALF = 5, AXE_EDGE_HALF = 1, AXE_TAPER_C = 2, AXE_EDGE_W = 3.2, AXE_POLL_C = -1;

/** Does (t, c) of the axe plane fall inside the head, enlarged by `grow`? Returns the distance to the edge or -1. */
function axeHeadAt(t, cc, grow = 0) {
  const [c0, c1] = AXE_HEAD_C, dt = Math.abs(t - AXE_HEAD_T);
  const edge = c1 - AXE_CURVE * dt * dt + grow;
  if (cc < c0 - grow || cc > edge) return -1;
  const k = Math.min(1, Math.max(0, (cc - c0) / (c1 - c0)));
  return dt <= AXE_LEN[0] + (AXE_LEN[1] - AXE_LEN[0]) * k + grow ? edge - cc : -1;
}

export function buildAxeVolume(frame, name, tool, size = AXE_SIZE) {
  const pal = frame.palette;
  const [gx, gy, gz] = tool.grip;
  const a = swing(tool.phi), c = swing(tool.phi - 90);
  const out = Math.sign(gx) || 1;
  return fillVolume(name, size, (x, y, z) => {
    const px = x - gx, py = y - gy, pz = z - gz;
    if (px * px + py * py + pz * pz <= HAND_R * HAND_R) return out * px > 0.6 ? pal.hairDark : pal.hairMid;
    const t = py * a[1] + pz * a[2], cc = py * c[1] + pz * c[2];
    const toEdge = axeHeadAt(t, cc);
    if (toEdge >= 0) {
      const k = Math.max(0, (cc - AXE_TAPER_C) / (AXE_HEAD_C[1] - AXE_TAPER_C));
      if (Math.abs(px) <= AXE_HALF + (AXE_EDGE_HALF - AXE_HALF) * k) {
        return toEdge <= AXE_EDGE_W ? pal.glint : cc >= AXE_POLL_C ? pal.wood : pal.hairMid;
      }
    }
    return t >= AXE_HANDLE[0] && t < AXE_HANDLE[1] && px * px + cc * cc <= AXE_HANDLE_R * AXE_HANDLE_R ? pal.body : null;
  });
}

// Chop trail: a ribbon in the axe plane following the path of the head, from the
// windup (back and up) underneath to where it ends in front. [y, z, half-width]; no
// outline or shading, with the outer edge white as in the sprite. It is 2
// voxels thick: from front and back it is seen edge-on, as a line.
const AXE_TRAIL = [
  [-45, 38, 0.7], [-40, 28, 1.2], [-33, 19, 2.5], [-21, 13, 4.5], [-5, 10.5, 7], [14, 10.5, 7.5], [30, 12, 7.5], [43, 15, 7],
];
const AXE_TRAIL_STEPS = 12;

function trailSamples() {
  const P = AXE_TRAIL, at = (i) => P[Math.min(P.length - 1, Math.max(0, i))];
  const pts = [];
  for (let i = 0; i < P.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < AXE_TRAIL_STEPS + (i === P.length - 2 ? 1 : 0); k++) {
      const u = k / AXE_TRAIL_STEPS, u2 = u * u, u3 = u2 * u;
      // Catmull-Rom for the center; the width is linear.
      const cr = (j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * u + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * u2 + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * u3);
      pts.push({ y: cr(0), z: cr(1), r: p1[2] + (p2[2] - p1[2]) * u, s: (i + u) / (P.length - 1) });
    }
  }
  pts.forEach((p, i) => {
    const q0 = pts[Math.max(0, i - 1)], q1 = pts[Math.min(pts.length - 1, i + 1)];
    const ty = q1.y - q0.y, tz = q1.z - q0.z, n = Math.hypot(ty, tz);
    p.ny = tz / n; p.nz = -ty / n;          // outward from the curve (downward in the low stretch)
  });
  return pts;
}

export function buildAxeTrailVolume(frame, name, kind, tool, size = AXE_SIZE) {
  const pal = frame.palette;
  const [xc, gy, gz] = tool.grip;
  const a = swing(tool.phi), c = swing(tool.phi - 90);
  const pts = trailSamples();
  const GAP = 2.5;      // gap for the outline of the axe and hand, which are in the same plane
  return fillVolume(name, size, (x, y, z) => {
    if (Math.abs(x - xc) > 0.6) return null;
    const py = y - gy, pz = z - gz, t = py * a[1] + pz * a[2], cc = py * c[1] + pz * c[2];
    if (Math.hypot(py, pz) <= HAND_R + GAP || axeHeadAt(t, cc, GAP) >= 0) return null;
    if (t >= AXE_HANDLE[0] - GAP && t < AXE_HANDLE[1] && Math.abs(cc) <= AXE_HANDLE_R + GAP) return null;
    let best = null, bd = Infinity;
    for (const p of pts) {
      const d = Math.hypot(y - p.y, z - p.z) / p.r;
      if (d < bd) { bd = d; best = p; }
    }
    if (bd > 1) return null;
    const q = ((y - best.y) * best.ny + (z - best.z) * best.nz) / best.r;   // 1 = outer edge
    if (kind === "fade") {
      if (best.s < 0.12 || best.s > 0.9) return null;
      if (bd <= 0.4) return pal.hairMid;
      return q > 0.72 && best.s > 0.62 && best.s < 0.86 ? pal.glint : null;
    }
    return best.r < 2.2 ? pal.hairMid : q > 0.5 ? pal.glint : pal.wood;
  });
}

// --- The character: what build.mjs and verify.mjs read ------------------------------------
export default async function character({ args, dir }) {
  const src = path.resolve(dir, args[0] ?? "source/Pawn_Blue.png");
  const frame = await readPawnFrame(src);
  const pal = frame.palette;
  const sheet = { file: src, frameSize: [FRAME, FRAME] };
  return {
    name: args[1] ?? "pawn",
    title: "Pawn",
    palette: pal,
    ink: pal.dark,
    // [shadow, midtone, light]: each color steps down its own ramp from the sprite. Those not
    // listed (body, dark hair, outline) come out flat.
    ramps: {
      glint: ["hairMid", "hairLight", "glint"],
      hairLight: ["hairDark", "hairMid", "hairLight"],
      hairMid: ["hairDark", "hairMid", "hairMid"],
      bodyHi: ["body", "bodyHi", "bodyHi"],
      wood: ["hairMid", "wood", "wood"],
    },
    outlineWidth: OUTLINE_PX,
    shadow: { rx: 19.5, ry: 6.5, color: [...pal.dark, 80], dy: 1 },   // the sprite's 39x13 ellipse
    cell: { size: [FRAME, FRAME], anchor: [96, 121] },
    reference: { dir: 12 },                                            // the sprite faces right
    // The mallet departs from the sprite on purpose, and verify.mjs requires saying why.
    thresholds: {
      hammer: { box: 17, why: "the mallet is raised in front rather than over the head (over it, it goes through the hair in 3D) and the blow lands closer to the body, so that it reads in all 16 directions" },
    },
    rest: { source: { ...sheet, row: 0, frame: 0 }, build: (name) => buildPawnVolume(frame, name) },
    animations: {
      walk: {
        label: "Walk", frames: WALK_FRAMES, fps: WALK_FPS, source: { ...sheet, row: 1 },
        notes: "frames 0-2 one step, 3-5 the other (its mirror); 0 and 3 in the air, 2 and 5 crouched",
        build: (f, name) => buildPawnVolume(frame, name, walkPose(f)),
      },
      hammer: {
        label: "Hammer", frames: HAMMER_FRAMES, fps: HAMMER_FPS, source: { ...sheet, row: 2 }, stage: 176,
        notes: "0 raises the mallet, 1-2 all the way up (2 repeats 1), 3 strike, 4 impact, 5 draws it back",
        build: (f, name) => buildHammerFrame(frame, name, f),
      },
      axe: {
        label: "Axe", frames: AXE_FRAMES, fps: AXE_FPS, source: { ...sheet, row: 3 }, stage: 176,
        notes: "0 carries the axe back, 1-2 all the way up (2 repeats 1), 3 chop low through to the front, 4 end of the chop, 5 draws it back",
        build: (f, name) => buildAxeFrame(frame, name, f),
      },
    },
  };
}
