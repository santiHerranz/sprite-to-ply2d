// character.mjs — the character. It is the only thing written by hand: the kit (kit/) measures the
// sprites, builds everything that gets delivered, shows the result and checks the guarantees.
// This template works as is (a test placeholder figure) so you can see the whole pipeline:
//   node kit/view.mjs            (quick view of a frame while you model)
//   node kit/dump.mjs            (that frame pixel by pixel next to the sprite, for fine-tuning)
//   node kit/overlap.mjs         (parts that go through each other)
//   node kit/build.mjs && node kit/review.mjs && node kit/verify.mjs
// Replace the placeholder figure with your character, part by part, measuring in analysis/.
//
// Conventions (checked by kit/selftest.mjs): x = width, y = depth with the FRONT at +y,
// z = up; 1 voxel = 1 sprite pixel; the pivot is the center of the ground, and the
// coordinates colorAt(x, y, z) receives are relative to it. Direction 0 faces the camera,
// 4 to the left, 8 back view, 12 to the right: with the model facing right
// (direction 12) the camera sees its -x side.
import path from "node:path";
import { loadSheet } from "./kit/lib/sprite.mjs";
import { fillVolume, inEllipsoid, inSphere, segDist } from "./kit/lib/voxel.mjs";

// Volume W x L x H. There must be one spare voxel on each side and above in ALL poses
// (fillVolume throws an error if anything touches the edge). All frames of an animation
// share a size; an animation with a tool can use a bigger one: the pivot doesn't change.
const SIZE = [40, 40, 40];

// Everything that changes from one frame to another, in voxels on top of the rest pose. A posable
// model: the rest pose and every frame of every animation come from the same function with another pose.
// Limbs by side: [-x side, +x side].
const REST = {
  bob: 0,                                    // raises or lowers everything but the feet
  lean: 0,                                   // leans the body forward (+y)
  feet: [{ y: 0, z: 0 }, { y: 0, z: 0 }],    // moves forward (y) or lifts (z) each foot
  hands: [{ y: 0, z: 0 }, { y: 0, z: 0 }],
};

function buildBody(name, pal, pose = REST, size = SIZE) {
  const { bob, lean } = pose;
  return fillVolume(name, size, (x, y, z) => {
    const by = y - lean, bz = z - bob;       // "in-body" coordinates
    let col = null;                          // painted in layers: the last one wins
    for (let s = 0; s < 2; s++) {
      const sg = s ? 1 : -1, f = pose.feet[s];
      // Leg: capsule from hip to foot. The feet don't get bob: they stay on the ground.
      if (segDist(x, y, z, [sg * 4, lean, 9 + bob], [sg * 4, f.y, f.z]) <= 1) col = pal.ink;
    }
    if (inEllipsoid(x, by, bz, [0, 0, 14], [8, 6, 7])) col = bz >= 15 && by > 0 ? pal.clothHi : pal.cloth;
    if (inSphere(x, by, bz, [0, 0, 26], 7)) col = by > 3 && bz < 28 ? pal.skin : pal.hair;
    for (let s = 0; s < 2; s++) {
      const sg = s ? 1 : -1, h = pose.hands[s];
      if (inSphere(x, y, z, [sg * 11, lean + h.y, 13 + bob + h.z], 2.5)) col = pal.skin;
    }
    return col;
  });
}

// Animation = key poses measured in the sprite (analysis/*.json says how much each frame rises
// and which frames repeat; the .txt dumps, where each hand and each foot is).
const WALK = [
  { bob: 1, feet: [{ y: -5, z: 2 }, { y: 5, z: 1 }], hands: [{ y: 4, z: 1 }, { y: -4, z: 1 }] },
  { bob: -1, feet: [{ y: -2, z: 0 }, { y: 2, z: 0 }], hands: [{ y: 1, z: 0 }, { y: -1, z: 0 }] },
];
function walkPose(f) {
  const k = WALK[f % 2], mirror = f >= 2;    // the second step is the mirror of the first
  return { bob: k.bob, lean: 1, feet: mirror ? [k.feet[1], k.feet[0]] : k.feet, hands: mirror ? [k.hands[1], k.hands[0]] : k.hands };
}

export default async function character({ args, dir }) {
  // With a source sprite: read it here (read-only) and take the palette and measurements from it.
  //   const idle = path.resolve(dir, args[0] ?? "path/to/Idle.png");
  //   const sheet = await loadSheet(idle);            // strip of square frames
  //   const frame = sheet.frame(0);                   // frame.key(x, y), frame.opaque(x, y)...
  void path; void loadSheet; void args; void dir;

  // Only colors that are in the sprite (analyze.mjs lists them). verify.mjs rejects any other.
  const palette = {
    ink: [22, 28, 46], hair: [151, 123, 107], skin: [200, 168, 118],
    cloth: [72, 88, 132], clothHi: [70, 151, 172],
  };
  return {
    name: "character",                 // prefix of all the files
    title: "Character",
    palette,
    ink: palette.ink,                  // outline color; the render draws it, it is not modeled
    outlineWidth: 2,                   // thickness of the sprite's outline (1 or 2)
    // Shading: each color goes down its ramp [shadow, midtone, light], with tones from the
    // sprite itself. Whatever has no ramp comes out flat.
    ramps: { clothHi: ["cloth", "clothHi", "clothHi"] },
    // With a source sprite, also (analyze.mjs suggests the values):
    //   cell: { size: [192, 192], anchor: [96, 121] },     sprite cell and pixel where it stands
    //   shadow: { rx: 19.5, ry: 6.5, color: [22, 28, 46, 80], dy: 1 },   ground shadow, if it has one
    //   reference: { dir: 12 },      direction (0-15) that corresponds to the sprite's view
    rest: {
      // source: { file: idle, frame: 0 },
      build: (name) => buildBody(name, palette),
    },
    animations: {
      // The internal name (walk) is lowercase and without hyphens: it is the one in the files.
      // label is the one the viewer shows.
      walk: {
        label: "Walk", frames: 4, fps: 8,
        // source: { file: run },     by default, columns 0..frames-1 of row 0
        notes: "0-1 one step, 2-3 the other (its mirror)",
        build: (f, name) => buildBody(name, palette, walkPose(f)),
      },
      // With a tool or an effect, return separate parts of the same size:
      //   build: (f, name) => ({ parts: [body called name, tool `${name}_tool`], fx: [trail `${name}_fx`] })
      // In frames without the effect, fx: [] (an empty volume can't be delivered). If the sprite
      // outlines the effect in another color, the render puts it on in all directions:
      //   fillVolume(`${name}_fx`, size, colorAt, { outline: palette.edge })
    },
  };
}
