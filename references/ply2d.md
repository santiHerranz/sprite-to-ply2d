# ply2d, the character contract and the kit API

Contents: 1. ply2d in two minutes · 2. What the kit fixes in ply2d 0.1.1 · 3. The
`character.mjs` contract · 4. Kit API for modeling · 5. Using the output in a game

## 1. ply2d in two minutes

[ply2d](https://github.com/danielwh2/ply2d) is a *sprite stacking* engine without WebGL: a
model is a voxel volume with a palette, drawn by stacking its horizontal layers with an
orthographic camera, with depth testing, normal-based shading and outlines. It runs the same
in the browser (Canvas 2D) and in Node.

- **Volume**: `w` (x, width) × `l` (y, depth) × `h` (z, height). Default pivot: center of the
  floor.
- **On disk** (`ply2d-stack/1`): a PNG with the `h` layers in a row (the ground one on the
  left), another one like it with the normals, and a JSON manifest with size, pivot and files.
- **Direction `d`** = rotation of `d·360/16` degrees: 0 faces the camera, 4 left, 8 away, 12
  right. At rotation 0, +x is to the right of the screen and +y (the front) toward the camera.
- **Camera**: `squash` = sine of the elevation. The kit uses 0.25 (14°, almost side-on, like a
  profile sprite) and 0.68 (43°, the typical "top-down" view).

`setup.mjs` pins it to commit `d375859` (version 0.1.1), the one the kit was calibrated with,
and installs it with `--ignore-scripts --legacy-peer-deps`. `kit/selftest.mjs` checks the
orientation conventions with a probe; if another version is ever used and the probe fails, do
not go on: the whole method depends on them.

## 2. What the kit fixes in ply2d 0.1.1

This is why there is a custom renderer (`kit/lib/render.mjs`) instead of using the ply2d CLI
for the sheets:

- `renderSpriteSheet` / `--sheet` does not rotate the pivot with the model: the cells come out
  off-center. The kit builds the rotation with the same primitives (`drawVolumeInverse`).
- ply2d's outline between parts only marks the right and bottom edges, and on the inside of
  the front part. The kit paints it over the part behind, with the outer outline's thickness.
- The outer outline has no depth: an effect passing behind would erase it. The kit gives it
  the depth of the nearest drawn pixel before drawing the `fx`.
- ply2d has no per-part outline or one in another color. The kit adds the effects' one: an
  `fx` with `outline` gets a ring of that color outside its silhouette, at its same depth, and
  records it in its manifest as `fxOutline` (a field of the kit's own that ply2d ignores).
- The default shading multiplies the color; the kit uses palette ramps.
- The default normals (3×3×3 neighborhood) produce banding on curved surfaces; `fillVolume`
  recomputes them with radius 3.
- At exact 90° rotations the sampling falls right between two voxels and the tie-break depends
  on the size of the render canvas. It is stable (same inputs, same bytes), but that is why a
  section can set `stage`, and it should not be changed after it has been accepted.
- On Windows, ply2d's `npm run build` uses `rm -rf`; `setup.mjs` runs its steps one by one.

## 3. The `character.mjs` contract

The default export is the character, or an `async ({ args, dir })` function that returns it
(`args`: whatever follows `--` on the command line; `dir`: the file's folder).

| Field | Required | What it is |
|---|---|---|
| `name` | yes | File prefix: lowercase letters, numbers and `_` |
| `title` | no | Name for the viewer and the report |
| `palette` | yes | `{ name: [r, g, b] }`: every color the model uses |
| `ink` | yes* | Outline color (*or `palette.ink`) |
| `outlineWidth` | no (2) | Outline thickness in pixels: 1 or 2 |
| `ramps` | no | `{ color: [shadow, midtone, light] }` with names from `palette` |
| `light` | no | Where the light comes from, `[x, y, z]` relative to the screen (x < 0 left, y > 0 from the camera, z up); it does not rotate with the model. Default `[-0.5, 0.4, 0.75]` |
| `shadow` | no | `{ rx, ry, color: [r, g, b, a], dy, dx }`: elliptical ground shadow |
| `cell` | with `source` | `{ size: [w, h], anchor: [x, y] }`: sprite cell and anchor point |
| `reference` | with `source` | `{ dir }` (0-15) or `{ yawDeg }`; optional `squash` (the side camera by default) |
| `cameras` | no | `{ side: 0.25, topdown: 0.68 }` |
| `rest` | yes | `{ build(name) → model, source?: { file, frame, row?, frameSize?, grid? } }` |
| `animations` | no | `{ tag: { frames, fps, build(f, name) → model, loop?, label?, notes?, source?, stage? } }` |
| `thresholds` | no | `{ section \| all: { iou?, meanIou?, box?, palette?, why } }` (see `guarantees.md`) |
| `extraColors` | no | `[{ color, why }]`: allowed colors that are not in the sprite |

- **Model** = a ply2d volume, or `{ parts: [volume…], fx: [volume…] }`. No volume may be
  empty: in frames without an effect, `fx: []`; a part that is not visible in a frame is left
  out of `parts` in that frame.
- **An effect's outline**: `volume.outline = [r, g, b]` (1 px) or `{ color, width: 1 | 2 }`,
  or the `outline` option of `fillVolume`. Only on `fx`, and with a color from `palette`.
  Parts (`parts`) always carry the `ink` outline.
- An animation's **`label`** is what the viewer shows on its button; without it the internal
  name appears. It is not part of the fingerprint.
- **Names**: the first volume is called exactly `name` (the one `build` receives); the others,
  `name` + its own suffix (`${name}_tool`, `${name}_fx`). The file names come from these.
- An animation's **`source`**: `{ file, row = 0, frames?: [columns], frameSize?, grid? }`. By
  default, columns `0..frames−1`. For strips of square frames `frameSize` is not needed.
- Animation tags: lowercase letters and numbers, no hyphens (`walk`, `axe`, `carrywood`).
- `build` must be deterministic and cheap to repeat: it runs on every build and again in
  `verify`'s control rebuild.

## 4. Kit API for modeling

The commands (all accept `-- arguments` for the character, and `--help` to see their usage):

| Command | What for |
|---|---|
| `node kit/analyze.mjs <sheets…> [--out analysis] [--base rest.png] [--anchor x,y] [--frame AxB \| --grid CxR]` | Measure the sprites: summary, `.json`, enlargement, dumps and per-color tracking |
| `node kit/view.mjs [section] [frames\|all] [--yaw a,b] [--dirs 0,4,8] [--top] [--sweep [a..b[:step]]] [--scale n] [--max px]` | Iterate: sprite, model and differences of the requested frames, with their figures; does not touch `out/`. No image exceeds `--max` px per side (1560) or drops below double size: if needed, it splits columns and frames into `…_a.png`, `…_b.png` |
| `node kit/dump.mjs [section] [frame] [--rows a..b] [--cols a..b] [--diff] [--yaw g] [--top]` | Fine-tune: sprite and model pixel by pixel, side by side, in the reference view (and their differences with `--diff`); does not touch `out/` |
| `node kit/overlap.mjs [section] [frames] [--min 4]` | Parts running through each other: voxels that two parts or effects share in each frame, where, and whether the rest pose already shared them; below `--min` it is a graze and does not count; does not touch `out/` |
| `node kit/build.mjs [character.mjs] [out]` | Build everything; removes what an earlier build left and is no longer generated |
| `node kit/review.mjs [section "notes"]` | See what is left to look at, or record a review |
| `node kit/verify.mjs [--quick] [--accept section]` | The 12 guarantees |

`kit/lib/voxel.mjs`

- `refView(yawDeg, squash = 0.25)` → `{ project([x, y, z]) → [u, v], unproject(u, v, { x } | { y } | { z }) }`:
  the sprite's view, to carry measurements from the drawing over to the model (see
  `modeling.md`, section 6).
- `fillVolume(name, [W, L, H], colorAt, { normalsRadius = 3, outline })` → volume.
  `colorAt(x, y, z)` receives coordinates relative to the pivot (x, y centered; z from the
  ground) and returns `[r, g, b]` or nothing. It throws an error if a voxel falls in the
  shell. `outline`, for effects only: their own outline.
- `inSphere(x, y, z, center, r)`, `inEllipsoid(x, y, z, center, [rx, ry, rz])`,
  `inBox(x, y, z, min, max)`, `segDist(x, y, z, a, b)` (distance to a segment: capsules).
- `swing(degrees)` → direction in the forward plane (0 up, 90 forward).
  `basis(axis)` → orthonormal `{ a, u, v }` for oriented parts; `dot(p, q)`.
- `catmullRom(points, steps)` → samples of a smooth curve (each with `.s` from 0 to 1).
- `measureProfile(frame, [row0, row1], pred, outlinePx)` → `{ center, half }`: revolution
  profile measured on the sprite.
- `volumeStats(vol)` → occupied box, voxels, voxels in the shell.
- `smoothNormals(vol, radius)` in case you build a volume with `createVolume` directly.

`kit/lib/sprite.mjs`

- `loadSheet(file, { frame?, grid? })` → sheet; `sheet.frame(column, row)` → frame with
  `key(x, y)` (0xRRGGBB or −1), `opaque(x, y)`, `alpha(x, y)`, `rgba(x, y)`, `w`, `h`.
- `boxOf(frame, pred)`, `rowSpan(frame, y, pred)`, `census(frame)`, `diffCount(a, b)`.

`kit/lib/render.mjs` (in case you want a one-off view for debugging)

- `renderView(model, { yaw, ...camera(squash), size, shadeFn, outline, outlineWidth })` →
  `{ width, height, data, ax, ay }`; `composeGrid(cells, { cols, scale })` to assemble a
  contact sheet, and `encodePng` from `kit/lib/ply2d.mjs` to save it.

Before writing your own debugging script, check whether `view.mjs`, `dump.mjs` or
`overlap.mjs` already do it. If another one is needed, it must live outside `kit/` and not
write to `out/`.

## 5. Using the output in a game

- **2D engine without stacking**: use the sheets. `<name>_sheets.json` gives, per sheet, cell
  size, `anchor` (the cell pixel that has to be placed at the character's position),
  directions and frames. In animation sheets, row = direction and column = frame; in rest
  sheets, one row with one column per direction.
- **With ply2d in real time**: load the manifests. Each frame of an animation is one or more
  models with the same size and pivot that are drawn in the same place: first `parts` (each
  with a different `partId`, for the outline between parts) and last `fx`, with no outline or
  shading. If an `fx` manifest has `fxOutline: { color, width }`, that effect gets a ring of
  that color around its silhouette (`fxOutline` in `kit/lib/render.mjs` is the reference).
  `viewer.html` is a complete, self-contained example.
- **Team colors**: if the pack has the same character in several colors, the character can
  read the palette of the sprite it receives through `args` and build itself for each one.
