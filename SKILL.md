---
name: sprite-to-ply2d
description: Converts 2D pixel art sprites (characters, units, objects, with their animations) into stacked-voxel ("sprite stacking") 3D models with ply2d, using a measured method and a 12-guarantee verifier that stops a half-done conversion from passing. Includes a tested kit that measures the sprite sheet, builds the models, 16-direction sheets with two cameras, GIFs and a viewer, and compares each frame with the original. Use it whenever the user wants to turn a sprite or sprite sheet into pixel-art 3D or 2.5D, make a voxel model or sprite stack from a 2D drawing, get 8 or 16 directions from a sprite drawn in a single view, add an animation (walking, attacking, tools) to an already converted model, convert Tiny Swords or other pack units, or mentions ply2d, even without saying "skill" or "method". Also for 2D sprite to 3D voxel model, sprite stacking, 16-direction sheets from a single-view sprite, voxelizing pixel-art characters, ply2d.
---

# From a 2D sprite to a stacked 3D model (ply2d)

Turning a sprite into a 3D model has a craft part (deciding what volume lies behind a flat
drawing) and a mechanical part (formats, sheets, checks). The expensive failures are almost
never in the craft: they come from accepting what was not measured or not looked at — a
mirrored model, an already delivered animation that changes when another one is touched, a
trail that erases an outline seen from behind, an old sheet that does not match the current
code.

So the work is split like this:

- **You write a single file, `character.mjs`**: the character as a posable model, with
  measurements taken from the sprite.
- **The kit does everything else** and is the same for any character: it measures (`analyze`),
  compares a frame with the sprite on the spot (`view`), says by how many pixels they differ
  (`dump`) and which parts run through each other (`overlap`), builds (`build`), records what
  you have looked at (`review`) and checks (`verify`).

The conversion is finished when `node kit/verify.mjs` says **VERIFIED**. Not before. If that
cannot be reached, deliver it anyway, saying which guarantee fails and why.

## What gets delivered

Everything goes into `out/` (the originals are only read):

| File | What it is |
|---|---|
| `<name>.stack.json` + `_slices.png` + `_normals.png` | Rest pose model in `ply2d-stack/1` format (slice strip, ground on the left) |
| `<name>_<anim>/…_f<N>…` | One stacked model per frame (and per part: body, tool, effect) |
| `…16_side.png`, `…16_topdown.png` | Pre-rendered 16-direction sheets, side camera (14°) and high camera (43°) |
| `…16_side_<cell>.png` | The same in the original sprite's cell, anchor point and shadow (drop-in replacement) |
| `<name>_sheets.json` | Metadata for everything: sizes, cells, anchor points, fps, parts |
| `…_preview.gif`, `viewer.html` | Animated previews and a self-contained interactive viewer |
| `GUARANTEES.md` | The verification report, for whoever receives the model |

## The workflow

Requires Node 20 or later, git, and network access the first time (to clone ply2d).

### 0. Set up the project

```bash
node <skill-folder>/scripts/setup.mjs <project>
cd <project>
```

It clones ply2d pinned to the version the kit was calibrated with, compiles it, copies the kit
to `kit/`, leaves a template in `character.mjs` and runs a self-test of the orientation
conventions. If a compiled ply2d already exists on the machine, `--ply2d <folder>` links it
instead of cloning. The project folder goes outside the sprites folder. The template works as
is: build it once to see the workflow before touching anything (when you change the
character's name, `build` removes the template output on its own).
Every kit utility explains its usage with `--help`.

A project set up with an earlier version of the skill is updated by running `setup.mjs` again
on the same folder: it replaces `kit/` and does not touch `character.mjs` or `out/`. Then run
`build` and `verify`: the fingerprints of what was already accepted must come out the same.

### 1. Measure before modeling

```bash
node kit/analyze.mjs path/Idle.png path/Run.png path/Attack.png --out analysis --base path/Idle.png
```

(The rest sheet goes first. Grids: `--frame 192x192` or `--grid 6x6`; each row is one
animation.) For each sheet it gives: the palette with each color's symbol, the outline and its
thickness, the ground shadow, the **suggested anchor point**, and for each frame the bounding
box, how much it rises or falls, how much it changes and **which frames are identical**. And
it writes three things per row:

- `…_r0.png`: the enlarged frames. Look at them: it is the best way to understand the pose.
- `…_r0_f<N>.txt`: each frame pixel by pixel with its coordinates. The body measurements come
  from here: how big the head is, where the fringe ends, the angle of a handle.
- `…_r0_track.txt`: where each blob of each color is in each frame, relative to the anchor
  point. The poses come from here: the hands, the eyes, the tool, the planted feet.
  Once you have fixed `cell.anchor`, run it again with `--anchor x,y` so the figures can be
  used as they are.

Do not model from memory or "by eye from the enlargement": every number in the character
should be traceable to a dump.

### 2. Decide the character's frame of reference

With the measurements, set in `character.mjs` everything that is not modeling:

- `palette`: only colors from the sprite. `ink`: the outline color. `outlineWidth`: 1 or 2.
- `cell: { size, anchor }`: the sprite's cell and the pixel it stands on (the center of the
  model's floor will land there). The suggested one is an approximation within a couple of
  pixels (more if something hangs below the feet, such as a sword tip or a cape): as soon as
  there is a first rest pose, `view` says whether it is off and by how much.
- `shadow`: the translucent ground ellipse, if the sprite has one.
- `light`: where the light comes from **in this sprite** (see which side has the light tones).
  `[x, y, z]` relative to the screen: x < 0 from the left, y > 0 from the camera, z from
  above. Default `[-0.5, 0.4, 0.75]`, top left.
- `ramps`: the shading. Each color goes down *its own* ramp `[shadow, midtone, light]` made of
  tones from the sprite itself (check in the analysis which colors each one borders). The
  color is not multiplied: that invents tones that are not in the palette.
- `reference`: the view the sprite is drawn in. `{ dir: 12 }` if it is a pure profile facing
  right (`dir` = sheet direction, 0-15). If the face is visible it is in **three-quarter
  view**: use `{ yawDeg }` (270 = right profile, 315 = diagonal, 360 = front view) and measure
  it, do not assume it: with an approximate first rest pose, `node kit/view.mjs rest --sweep`
  says which rotation matches best. Decide this early, because it determines how every
  measurement from the drawing translates to x, y, z ("Three-quarter sprites" in
  `references/modeling.md`).

### 3. Model the rest pose

A posable model: a function that, given a pose, paints the volume layer by layer with
`fillVolume` (each part is a geometric condition; whatever is painted last wins).
`references/modeling.md` explains how to get the volume from a flat drawing and
`references/pawn-example/character.mjs` is a complete character. The rules that matter most:

- **1 pixel = 1 voxel**, and heights come from the sprite's rows. What cannot be seen (the
  back) is inferred: round things are revolved, flat things are made thin.
- **The outline is not modeled**: the renderer draws it. It has to be subtracted from the
  measurements (a 40 px head with a 2 px outline is a volume of 36).
- **The front is +y** and the model always faces that way; the tool goes in whichever hand
  matches the side the artist drew it from (in direction 12 the camera sees the −x side).
- **Light drawn into the sprite is not copied as geometry**: the renderer does the shading
  with the ramps. Textures (locks of hair, highlights) are copied, unrolled around the axis.

The rest pose is what takes the most iterations, so iterate with the quick view (a couple of
seconds, does not touch `out/`):

```bash
node kit/view.mjs rest                  # sprite | model | differences, and the likeness figures
node kit/view.mjs rest --dirs 0,4,8     # also front view, side view and back view
```

Look at the image it writes to `view/`: in the differences one, red is what only the sprite
has and blue is what only the model has. The image says *where* they do not match; to know *by
how much* (an eye off by 2 px, a short foot, a handle that ends one row early) do not adjust
by eye on it: `dump` writes sprite and model pixel by pixel, side by side, with the same
columns and rows as the dumps in `analysis/`.

```bash
node kit/dump.mjs rest --rows 96..130 --diff   # sprite | model | differences, in those rows
```

Once it is convincing, run `node kit/build.mjs` and look at `out/review/rest_vs_sprite.png`
and `rest_dirs.png` (16 directions, two cameras).

### 4. Animate, one at a time

For each animation: look at the enlargement of its strip and write its **key poses** using
what was measured in `…_track.txt` (how much the body rises in each frame, where feet and
hands end up, which frames the sprite repeats). Check each pose with
`node kit/view.mjs <anim> <frames>` (`all` = every one) before building. Rules:

- All frames and parts of an animation have the same size and share a pivot: that way they
  swap without the character jumping. If something does not fit, enlarge `size` for that
  animation.
- **Tools and objects go in a separate volume** (`parts: [body, tool]`), with the hand that
  holds them inside the tool's volume: that way they have their own outline where they cover
  the body. **Trails and effects go in `fx`**: they are drawn last, with no outline or
  shading. In frames without an effect, `fx: []`; and if the sprite edges the effect in
  another color, that outline is declared (`outline`) instead of being painted with voxels.
- Very thin things in the outline color (wire legs, a bowstring) get fatter if they are a
  part, because the renderer outlines them: they are drawn as `fx`
  (`references/modeling.md`, section 4).
- Each animation carries its `label`: the name the viewer shows. The internal name
  (`attack1`) is lowercase with no hyphens, and is the one used in file names.
- A frame the sprite repeats must come out identical (same pose); one that changes, different.
- The sprite only shows one view. What cannot be seen in that view (the rear heel, the edge of
  a blade) has to be decided so that the gesture **reads in all 16 directions**, and those
  decisions are written down in `notes`.
- A tool sunk two voxels into the hair goes unnoticed in the sprite view and shows in another
  direction. `node kit/overlap.mjs <anim>` counts, frame by frame, the voxels two parts occupy
  at the same time and says where: run it before building.

Finish one animation (build, look, annotate, verify) before starting the next: `verify` locks
in what was accepted and will warn if the next one alters it unintentionally.

### 5. Look and put it on record

`build` leaves the images for each section in `out/review/`: `…_vs_sprite.png` and the 16
directions with both cameras (`…_side_a.png`, `_b`…, `…_topdown_a.png`…: columns =
directions, rows = frames; `build` lists which ones they are and what each shows). Open them
all with the image reading tool: `view` is for iterating, but the review is done on these,
which come from the files that are delivered. What to look for is in "Visual review", below.
Then:

```bash
node kit/review.mjs                       # what is left to look at
node kit/review.mjs walk "what you looked at and what you saw"
```

The notes go into the report the user receives: say which directions and frames you looked at
and what you saw (including what is not convincing), not "all good". The review is tied to the
exact version of the files: if a single byte of that section changes, it has to be looked at
again.

### 6. Verify

```bash
node kit/verify.mjs
```

It checks the 12 guarantees on the files in `out/` and writes `out/GUARANTEES.md`. Exit code 1
if any of them fails. While iterating, `--quick` saves time but never yields a VERIFIED.
`references/guarantees.md` explains each one, how the thresholds were calibrated and what to
do when it fails.

## The 12 guarantees

| | Guarantee | What it prevents |
|---|---|---|
| G1 | Current and repeatable | Delivering stale output that does not match the code; results that change from one run to the next |
| G2 | ply2d format | Models that ply2d cannot read back |
| G3 | Interchangeable frames | Jumps between frames due to different sizes or pivots |
| G4 | Nothing clipped | Poses or tools cut off by the edge of the volume or the cell |
| G5 | Stands on the ground | Floating characters |
| G6 | Sprite palette | Invented colors, in voxels or in the shading |
| G7 | Consistent sheets | Sheets that do not agree with their metadata; empty cells |
| G8 | Original timing | Repeated frames that are not, or "frozen" animations |
| G9 | Likeness to the sprite | Wrong scale or anchor point, missing parts, mirrored model, wrong orientation |
| G10 | Visual review | Accepting directions nobody has looked at |
| G11 | Accepted work stays unchanged | Tweaking or adding an animation altering another already delivered one |
| G12 | Viewer and previews | Delivering with nothing to show, or a viewer that depends on the network |

The G9 thresholds can be loosened per animation in `thresholds`, but only with a `why` that
explains the decision (for example, a tool that in 3D cannot go where the drawing puts it).
The reason appears in the report: it is a decision in plain sight, not a shortcut. If you find
yourself loosening a threshold to let a defect through, fix the defect. The lenient thresholds
only apply to animations that carry something the rest pose does not (a tool, an effect):
splitting the body into parts does not loosen them.

What the numbers do **not** prove: that the gesture can be understood, that the model looks
good, that the movement flows. That is the visual review, and what cannot be checked even that
way (watching the animation play) is told to the user.

## Visual review: what to look for

In each image, go through every cell; defects are usually in the directions the sprite does
not show (front view, back view, the rear diagonals).

- **Against the sprite**: same proportions and height, feet in the same place, the tool in the
  same hand and at the same angle, the effect where it belongs. Is any frame ahead of or
  behind the original?
- **Parts running through each other**: a tool sunk into the head, a hand inside the body,
  feet crossing. What one part covers is not visible in any image:
  `node kit/overlap.mjs <section>` counts it and gives the coordinates.
- **Outlines**: none missing where one part covers another, none lost where an effect passes
  behind; thin parts in the outline color must not get fatter.
- **Effects**: a flat trail is seen edge-on (a line) in front view and back view: it should be
  a thin line, not a plank; it should not cover the hand or the tool.
- **Readability**: in each direction, can you tell what the character is doing? If from behind
  a step cannot be told apart from standing still, exaggerate as much as needed (and note it
  down).
- **Shading**: no horizontal banding or patches; the light comes from the same side as in the
  sprite in every direction (it does not rotate with the model).
- **Continuity**: from one frame to the next nothing jumps that does not jump in the sprite.

`references/modeling.md` has the table of known defects and their fixes.

## Adding an animation to an already converted character

Same project, same `character.mjs`: measure the new strip, add the animation, build, review
**only** what is new (earlier reviews remain valid as long as their files do not change) and
verify. Adding colors to the palette, ramps or pose options that default to the previous
behavior does not alter what was accepted. If G11 trips, the change has touched an accepted
animation —usually by tweaking the shared body—: undo it, or if that was the intention, look
at it again, annotate it and pass `--accept <section>`.

## Several characters at once

Each character is a separate project (its own folder, `character.mjs` and `out/`), so several
can be converted in parallel, one per subagent, sharing the already compiled ply2d
(`setup.mjs <project> --ply2d <folder>`). What is not delegated is the guarantee: the
"VERIFIED" that counts is the one from whoever delivers. On receiving each project, run
`node kit/verify.mjs` again, check that nobody has touched `kit/` or loosened thresholds
without a `why`, and look yourself at a sample of its `out/review/` images against what its
notes say.

## On delivery

- Show the result, not just the paths: the GIFs and `viewer.html`, and `GUARANTEES.md`.
- State the design decisions the user should know about (which hand holds the tool, what was
  exaggerated, where you departed from the sprite and why) and what could not be checked.
- The models are derived from the original art: if that art belongs to a third party, they
  stay local unless the user confirms that its license allows sharing derivatives. Do not
  publish them or upload them to any service on your own.

## References

- `references/modeling.md` — from flat drawing to volume: decomposing, inferring the back,
  revolution profiles, textures, three-quarter sprites (and how to carry measurements from
  the drawing over to x, y, z), poses, tools, trails and known defects. Read it before
  modeling.
- `references/guarantees.md` — each guarantee, its thresholds and what to do when it fails.
- `references/ply2d.md` — what the kit uses from ply2d, the `character.mjs` contract field by
  field, the kit API and how to consume the output in a game.
- `references/pawn-example/character.mjs` — a complete character (rest, walking, hammer and
  axe with trails). To see how the work is divided up, not to copy its numbers.
