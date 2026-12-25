# The guarantees, one by one

`node kit/verify.mjs` checks the **files in the output folder** (not what is in memory) and
writes `GUARANTEES.md` and `verify_report.json`. Statuses: `OK`, `OK (warnings)`, `PARTIAL`
(it could not be checked in full: `--quick`, or the source sprite has not been declared) and
`FAIL`. It is **VERIFIED** only with all 12 at OK.

Rule of use: a failure is fixed in the model, not in the verifier. Do not edit `kit/`, do not
touch `review.json` or `accepted.lock.json` by hand, and do not deliver as verified something
that only passed with `--quick`.

## G1 · Current and repeatable

It recomputes the fingerprint of each section's files, compares it with the one `build`
recorded, and rebuilds everything in a temporary folder to check that `character.mjs`, as it
is today, produces exactly those bytes.

- It fails if you edited `character.mjs` after building (→ `node kit/build.mjs`), if someone
  touched files in `out/` by hand, or if the model is not deterministic (do not use
  `Math.random()` or dates inside `build`).
- If the character takes arguments (`-- path/to/sprite.png`), pass them the same way to
  `build` and to `verify`.
- The report also expires: if `build` changes any section after verifying, it replaces
  `GUARANTEES.md` with a "not verified" notice until `verify` is run again, and says which
  sections have changed. While the notice is in place, each `build` updates it by comparing
  with the last full verification (`accepted.lock.json`): it names only what is really
  different, and if the change was undone it says the output is the verified one again
  (`verify` restores the report). And `--quick` rewrites the report as not verified: before
  delivering, do the full pass.

## G2 · ply2d format

Each `ply2d-stack/1` manifest is read back with `decodeStripVolume` (slice strip of `w·h` x
`l` pixels, normals of the same size, voxel count) and run through `ply2d inspect`.

## G3 · Interchangeable frames

All frames and parts of a section have the same size and have the pivot at
`[(w−1)/2, (l−1)/2, 0]`. This is what allows alternating frames, and drawing body, tool and
effect in the same place, without repositioning anything.

## G4 · Nothing clipped

No voxel in the volume's shell (x/y edges and top layer), no empty volume and no opaque pixel
on a cell's edge. If something touches the edge, whatever was outside may be missing.
→ Enlarge `size`.

- Empty volumes never get this far: `build` rejects them when building (an effect returned in
  a frame where it is not visible → `fx: []` in that frame).
- The "in the sprite's cell" sheet has the size the sprite dictates and cannot be enlarged: if
  the model goes outside that cell or touches its edge in any direction, that sheet is not
  generated and it remains as a warning in G7; it is not a G4 failure.

## G5 · Stands on the ground

The rest pose, and at least one frame of each animation, have voxels at `z = 0`. Frames in the
air (a jump) are listed as a note. → If it fails, the heights are measured from a row that is
not the standing one.

What stands are the parts (`parts`): an effect holds nobody up. But a thin part of the body
may be drawn as an effect (wire legs, so the outline does not fatten them; see `modeling.md`,
section 4), and then the only thing touching the ground is an `fx`. That case passes with a
**warning** that appears in the report: say in the review notes that this effect is the legs.
If the effect touching the ground is dust or a trail, the warning is telling you the body is
floating. Do not cover it up with a voxel hidden in the floor.

## G6 · Sprite palette

Three checks: the colors in `palette` appear in the source sprites; the voxels use only
declared colors; and the rendered sheets contain only declared colors (plus the translucent
shadow). The third is what catches shading that invents tones.

- A needed color that is not in the sprite: `extraColors: [{ color: [r, g, b], why: "…" }]`.
- "translucent r,g,b,a" on a sheet: `shadow.color` does not match what is being drawn.

## G7 · Consistent sheets

Dimensions = cells × cell size, 16 directions, no empty cell, and the "in the sprite's cell"
sheet uses the size and anchor point from `cell`. If the model does not fit in the sprite's
cell in some direction (it goes outside, or touches its edge), that sheet is not generated and
it remains as a warning (the tight `_side` and `_topdown` sheets always exist). It happens
mostly with long trails: the cell limits the reach to whatever there is between the anchor
point and its edge (about 93 px with a 192 cell and the anchor at x ≈ 95).

## G8 · Original timing

If the sprite repeats a frame (pixel for pixel), the model must repeat it (same bytes). And if
two model frames are identical but in the sprite they change by more than 2 % of the
silhouette, it fails (below that, it warns): it is usually a pose that was never written.

## G9 · Likeness to the sprite

It draws each model frame in the reference direction, in a cell like the sprite's, and
compares it with the original (opaque pixels only; the shadow does not count):

- **Shared silhouette** (intersection / union). Minimum per frame and minimum average per
  section.
- **Box**: how far each side deviates `[left, top, right, bottom]`, in pixels (positive =
  further right or further down than the sprite).
- **Color**: difference in the proportions of each color (0 = the same).
- **Mirror**: if the model looks more like the flipped sprite than the original, it fails.
- **Orientation** (warning): if another of the 16 directions matches clearly better in
  silhouette.

Default thresholds:

| | Silhouette per frame | Average silhouette | Box | Color |
|---|---|---|---|---|
| Single-volume section (rest, walking) | ≥ 0.65 | ≥ 0.72 | ≤ 8 px | ≤ 0.30 |
| Section with parts or effects (tools) | ≥ 0.55 | ≥ 0.65 | ≤ 10 px | ≤ 0.30 |

The lenient row applies only to sections that carry something the rest pose does not: an
effect (`fx`) or a part whose name suffix is not in the rest pose (`_tool`, `_axe`). A body
split into parts so that they have outlines against each other (`_head`, `_hands`, both in
the rest pose and in the animation) is measured with the strict row. `verify` states in its
table which thresholds it measured each section with.

They are calibrated with the example character, a model reviewed by hand in all 16
directions: rest 0.77; walking 0.76-0.80 with box ≤ 6 px; axe 0.70-0.80 with box ≤ 10;
hammer 0.57-0.77 with a box of up to 17 px on the blow, due to a deliberate deviation that
has its `why`. A 3D model with its own outline and shading never matches a drawing pixel for
pixel: 0.75-0.85 is a very good result for a body; below 0.6 there is almost always an error
of scale, of anchoring, or a misplaced part.

The line "of the 16 directions in the sheets, the one most like the sprite is N" is
informational: it compares only the 16 directions, so with a free-angle reference (`yawDeg`)
it will name the closest one. The warning fires only if one clearly beats the reference.

**How to read a failure**: the box says which way. `[0, 5, 0, 5]` → everything 5 px lower: the
`anchor` or the heights. `[4, 0, −4, 0]` → 4 px narrower on each side: radii, or too much
outline was subtracted. Only one side off in one frame → a limb or the tool in that frame. To
see it, `node kit/view.mjs <section> <frame>` paints in red what only the sprite has and in
blue what only the model has; to count it, `node kit/dump.mjs <section> <frame> --diff` writes
the two images pixel by pixel.

**Loosening a threshold** (only for deviations decided on purpose):

```js
thresholds: {
  hammer: { box: 17, why: "the mallet is raised in front, not above the head: above, it goes through the hair" },
}
```

Without a `why` (20 characters or more) it is not accepted; it has a cap (silhouette 0.35,
average 0.5, box 20, color 0.5); and the reason is copied to `GUARANTEES.md`. `thresholds.all`
applies to every section.

What G9 does **not** prove: that a hand is 3 px off, that the face is right, that the gesture
can be understood. It is a floor against gross errors, not a substitute for looking.

## G10 · Visual review

Each section needs a review recorded with `node kit/review.mjs <section> "notes"` on the
current fingerprint, and its `out/review/` images must exist. If the section changes, the
review is no longer valid (if the change is undone, the one that version had is recovered).

What one part covers does not appear in any image: before annotating, run
`node kit/overlap.mjs <section>` and state in the notes the intersections you are leaving and
why (a head resting on the body when crouching is a decision; a mallet inside the hair, a
defect).

Good notes look like this: "16 directions, side and high cameras, all 6 frames. The tool is in
the −x hand and does not go through the hair in any of them. From behind (7-9) the trail is
seen edge-on, as a 2 px line. Frame 2 repeats 1. Pending: in front view the step is hard to
read."

## G11 · Accepted work stays unchanged

When everything passes, `verify` saves each section's fingerprint in `accepted.lock.json`. On
the next verification, an accepted section whose fingerprint changes makes G11 fail unless
`--accept <section>` is passed. This is what guarantees that adding "the axe" did not change
"walking".

- Unwanted change (the usual case: the shared body was tweaked) → undo it, or make the new
  parameter default to the previous behavior.
- The fingerprint comes from the models and the sheets, not from the code: adding colors to
  `palette`, new ramps, or pose parameters that default to the previous value changes nothing.
- Wanted change → look at that section again, annotate it, and
  `node kit/verify.mjs --accept walk`.
- `--accept` is not saved until everything passes: if that same pass fails on another
  guarantee, the change is still not accepted and `--accept walk` has to be repeated on the
  next one (`verify` reminds you when it finishes).

## G12 · Viewer and previews

`viewer.html` exists, is newer than the models, loads nothing from outside and includes all
the sections; there is one GIF per section. If the viewer can be opened in a browser, also
check it by hand: that it switches animations, that there are no errors in the console.

The viewer's buttons carry each animation's `label`; without it they show the internal name
(`attack1`). `build` warns about those that lack one. Adding it does not change the section's
fingerprint: there is no need to review it again or pass `--accept`.
