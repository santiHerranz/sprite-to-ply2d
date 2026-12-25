# Modeling: from a flat drawing to a volume

Contents: 1. Reading the sprite · 2. Inferring the depth · 3. Head, hair and other round shapes ·
4. Body and limbs · 5. Colors and shading · 6. Three-quarter sprites · 7. Poses and
animation · 8. Tools and objects · 9. Trails and effects · 10. Making it read in 16 directions ·
11. Known defects and their fixes

## 1. Reading the sprite

Before writing geometry, break the drawing down into parts using the enlargement and the dump:

- **Which parts there are** and what color each one is (hair, face, body, hands, feet, whatever
  it carries). Each color in the analysis belongs to a part or is the shadow/light of another.
- **What is outline and what is a dark part**. The outline (color `#` in the dumps) surrounds the
  silhouette and separates parts; the render puts it back, so it is not modeled. But a whole part
  in the outline color (stick legs, eyes) is geometry.
- **Where it stands**. The anchor point (`cell.anchor`) is the center of the ground: horizontally,
  usually the center of the shadow; vertically, the row it stands on. All heights are
  measured from its row: `z = anchor_row − row`. Watch out for that row: the render also puts
  outline below the feet, so the model's ground sits 1 or 2 px above
  the sprite's lowest row. Don't calculate it: `node kit/view.mjs rest` warns if moving the
  whole model (up to 8 px) improves the likeness and proposes the corrected `cell.anchor`. The
  anchor that `analyze` suggests comes from the lowest row of the drawing: if something reaches
  below the feet (the tip of a sword, a cape) it can be off by 5 or 6 px; in that case look up
  the row of the feet in the dump.
- **What is outlined in another color**. Some parts don't have their outline in `ink` but in
  a dark tone of their own (the brown edge of a habit). The render only outlines in `ink`: make
  that volume 1 or 2 px smaller, so that the render's outline falls where the sprite
  paints that edge. The shape matches; the edge color doesn't, and that gets noted.
- **Where the light comes from**. Look at which side of each part carries the light tones and put
  it in `light`; not every sprite is lit from the left.
- **What light is drawn into it**. Artists paint the light (one side lighter, highlights
  on top). If you copy that light into the voxels, it will rotate with the model. Tell apart texture
  (locks, seams: copy it) from lighting (a whole side darker: don't copy it, leave it to
  the shading).

Write down the key measurements as named constants in `character.mjs`, with a comment saying where
they come from. A number with no provenance is the first one that will have to be measured again.

## 2. Inferring the depth

The sprite gives width and height; depth has to be inferred. Criteria, in order:

1. **Round things are round**: heads, mops of hair, chubby bodies and hands are modeled
   as solids of revolution or ellipsoids with depth ≈ width.
2. **Flat things are thin**: axe blades, shovels, capes, wings. 2 to 4 voxels thick.
3. **What the drawing hides is copied from what it shows**: the back side repeats the front
   one (mirrored or rotated 180°), except for the face.
4. **When in doubt, the volume that reads best from the front and from above**, which is where
   it will be seen from most in a game.

In a pure side-on profile, the width the sprite shows is the model's *depth* (y axis). If the
character is almost a solid of revolution it makes no difference, but decide deliberately which
axis you are measuring: the G9 warning "matches better in direction N" usually means that the
model is narrower in profile than from the front (or the other way around) compared with the
drawing.

## 3. Head, hair and other round shapes

For a shape of revolution, measure its profile row by row in the sprite and revolve it:

```js
import { measureProfile } from "./kit/lib/voxel.mjs";
// rows 64..90 of the frame; pred = which pixels belong to this part; 2 = outline thickness
const dome = measureProfile(frame, [64, 90], (x, y) => frame.opaque(x, y), 2);
// inside colorAt:  rho = Math.hypot(x, y);  if (rho <= dome.half[row - 64]) ...
```

`measureProfile` subtracts the outline with a disk (it also eats rows at the top and at the
bottom). If the shape is not symmetrical in the drawing (a quiff, a ponytail), revolve the
symmetrical part and add the rest as separate parts placed by angle (`Math.atan2(x, y)`: 0 =
front, positive toward +x).

**Texture**: to carry the sprite's locks and highlights onto the surface, unwrap each row
around the axis: the full width of the row covers the half turn that is visible, and the other
half repeats the row rotated 180° (that way a large highlight is never seen twice from the same
angle). Drop the edge column and lighten by one tone the dark side's own shadow.

**Bangs, skirt hems and tufts** that hang: define them by angle sectors, each with its radius
and its length, instead of a smooth ring: a straight, regular edge is what most gives away a
generated model.

## 4. Body and limbs

- Body: ellipsoid or capsule with the sprite's measurements (without outline). Stripes and
  chest pieces are painted by height and angle.
- Thin arms and legs: capsules (`segDist(x, y, z, a, b) <= r`) from the joint to the
  end; that way a pose only moves the end and the limb follows it.
- Detached hands and feet ("rayman" style): spheres or little boxes at the position the pose gives.
- **Parts in the outline color** (stick legs) don't get the second outline ring,
  so that they don't get fatter, but they do get the first one: a 1-voxel line comes out 3 px wide.
  Model them with the sprite's thickness minus 2 px. If the sprite draws them 1 or 2 px wide (wire
  legs, a bowstring) no thickness works for a part: they go in `fx`,
  which is drawn without outline and comes out at its exact thickness. Two consequences: there is no
  shading in `fx` (it doesn't matter, they are the outline color) and, if they are the legs, no part
  touches the ground: G5 passes with a warning, and the notes say that effect is the legs. Don't
  add a hidden voxel on the ground to silence the warning.
- Leave the inside dark where the sprite shows it dark (under bangs, inside a
  hood): a core in the outline color stops you from seeing "through".
- **Inner lines** (the head over the body, the frame of the face, an arm in
  front of the torso): within a single volume there is no outline between parts. Two ways
  to get one: paint voxels in the `ink` color where the line goes (works for fixed strokes, such
  as a hair parting or a mouth), or split the body into several volumes
  (`parts: [torso, head, hands]`), and the render draws outline where one covers another.
  Use the same name suffixes in the rest pose and in the animations (`${name}_head`):
  that is how `verify` recognizes that they are parts of the body and not a tool.

## 5. Colors and shading

- `palette` holds **only** colors from the sprite (G6 checks this). If one that isn't there
  is really needed, it is declared in `extraColors: [{ color, why }]` and shows up in the report.
- Voxels are painted with the **base** tone of each material; the render lightens or
  darkens them following `ramps`:

```js
ramps: {
  hairLight: ["hairDark", "hairMid", "hairLight"],   // [shadow, midtone, light]
  hairMid:   ["hairDark", "hairMid", "hairMid"],
  clothHi:   ["cloth", "clothHi", "clothHi"],
}
```

  To work them out: in the analysis, each color lists which ones it borders. The tone bordering
  a lighter one of the same material is its shadow. A color with no ramp comes out flat (fine for
  outline, eyes, and for the darkest tone of each material).
- The light comes from the top left and from the front, fixed relative to the camera. Don't paint
  the right side darker "because it is in the sprite".
- Smooth normals (set by `fillVolume`) avoid horizontal banding on curved
  surfaces. For a part with flat faces, `normalsRadius: 1` may be preferable.

## 6. Three-quarter sprites

Many sprites "face right" but show almost the whole face: the body walks in
profile and the head is turned toward the camera. It's a drawing trick that doesn't exist in 3D,
so you have to choose:

- **Model the character naturally**: face to the front (+y), like the body. Don't rotate the face
  on the head to nail the sprite: from the front it would look like a sideways glance.
- **Choose the reference view by measuring**: with a first approximate rest pose,
  `node kit/view.mjs rest --sweep 270..360:7.5` gives the common silhouette for each rotation. Keep
  the one that matches best in silhouette **and** in what can be seen of the face (check it with
  `--yaw`), and put it in `reference: { yawDeg }`. It doesn't have to coincide with one of the
  16 directions of the sheets.
- **The drawing may not be consistent**: the face at 30°, the tuft at 45°, a ponytail that
  peeks out on one side so it can be seen. Don't chase every trick: model the natural object
  (ponytail centered on the nape) and accept the few silhouette points it costs; write it down
  in `notes` and tell the user.
- **The animations were measured in profile**: the artist draws the step and the strike in the
  screen plane. In the model they go in the forward plane (y-z). If the reference is 13 or 14,
  that plane looks somewhat foreshortened and the G9 boxes drift a few pixels horizontally: that
  is expected. If `box` needs to be loosened, say so in `thresholds.<anim>.why`.
- Facial features (eyes, mouth) are just a few pixels: place them by angle and height, and
  check that they are fully visible in the reference and symmetrical in direction 0.

**Carrying measurements from the drawing to the model.** In a rotated view, a horizontal offset on
screen is no longer one axis of the model. With `u` = pixels to the right of the anchor point and
`v` = pixels above its row, at a rotation ψ and with the side camera (`squash` 0.25):

```
u = x·cos ψ − y·sin ψ
v = 0.968·z − 0.25·(x·sin ψ + y·cos ψ)
```

`refView` computes it both ways (the kit checks that it matches the render):

```js
import { refView } from "./kit/lib/voxel.mjs";
const view = refView(330);                              // the yawDeg of reference
view.project([7, 12, 30]);                              // where that point will appear: [u, v]
view.unproject(u, v, { x: 0 });                         // a point on the symmetry plane
view.unproject(u, v, { y: 14 });                        // a point at a known depth
```

There are three unknowns and two measurements, so one coordinate has to be known: `x: 0` for what
is on the axis (nose, hair parting, ponytail), ±half the width for symmetrical things (eyes,
hands), or the depth `y` of the surface it goes on. Don't infer depth from `v`: 1 px of
drawing is 4 px of depth. The measurements in `…_track.txt` already come as `(u, v)`.

To check the result with the same yardstick, `node kit/dump.mjs <section> <frame>` dumps
the model in that view next to the sprite, with its columns and rows: what is off in
columns is Δu and in rows Δv, and with the formulas above you know which coordinate to move.

## 7. Poses and animation

A single posable model keeps the rest pose and the animations from drifting apart. Parameters
that are usually enough: `bob` (raises or lowers everything but the feet), `lean` (tilts forward),
`sway` (shifts the weight to one side), offsets for each foot and each hand, and one or another
specific to the character (the hair that flaps on falling).

To get the key poses out of a strip:

1. `analyze` says how much each frame **rises** (`up`) and which frames are **identical**. The `bob`
   comes from there, but watch out: if a tool sticks out at the top, the box measures the
   tool and not the head; in that case measure the head in the dump.
2. In `…_track.txt` (and in the dumps, for anything that isn't a separate patch of color)
   locate the extremities in each frame: hands, feet, eyes, tool tip. With a side-on
   sprite facing right, `dx` on screen is `y` in the model and height is
   `z`; in three-quarter view, use `refView` (section 6).
3. Look for symmetries: a walk cycle is usually half a cycle and its mirror.
4. A frame that repeats the previous one is the same pose: return it unchanged (`KEYS[i] ?? KEYS[i - 1]`).
5. `fps` and `loop` are those of the source game (if unknown, 10 fps).
6. A stride measured in a three-quarter view can look exaggerated in profile (the
   legs doing the splits): check it with `--dirs 4,12` and shorten it if needed, noting it down.

The feet don't get `bob`: they stay on the ground while the body goes up and down. In a jump,
lift the feet with their `z`.

## 8. Tools and objects

- They go in a **separate volume**, the same size as the body: `parts: [body, tool]`.
  The render puts outline where one part covers the other.
- **The gripping hand goes in the tool's volume** (and the body pose sets that
  hand to `null`): that way hand and handle are drawn together and with outline over the body.
- Describe the tool in its own frame of reference: grip point + handle direction
  (`basis(axis)` gives the triad; `swing(degrees)` gives directions in the forward plane). The pose
  of each frame only changes the grip and the angle.
- **Which hand**: in the reference direction of a right-facing profile (12), the camera
  sees the −x side. If the sprite draws the tool in front of the body, it goes in the −x
  hand; if behind, in the +x one.
- **Two-handed**: both hands go in the tool's volume, placed on the
  handle, and the body pose sets them to `null`.
- **Not every strike is vertical**: `swing(degrees)` describes an arc in the forward
  plane (a mallet coming down, a pickaxe). A horizontal slash turns around the body: describe
  the handle with azimuth and elevation (`[cos e·sin a, cos e·cos a, sin e]`, a = 0 at the front) and
  use `basis` just the same.
- **The path has to be possible in 3D**: a mallet raised "above the head"
  goes through the hair. Take it in front or to the side, and explain the deviation in `notes`
  (and in `thresholds…why` if G9 flags it). `node kit/overlap.mjs <anim>` checks this without
  looking: it lists the frames in which the tool shares voxels with another part and in which
  box. If the box is right at the grip point it is the sleeve reaching the hand (a
  joint, even if it is dozens of voxels); anywhere else, a defect.
- The animation's volume has to contain the tool in all its positions:
  enlarge `size` (it's fine for it to be bigger than the rest pose's; the pivot is the same).
- A tool head with flat faces reads better with one face light and the others one
  tone darker, and with the blade or edge in the highlight tone, as sprites do.
- Carrying objects (logs, sacks) is the same: a separate volume attached to the hands. Whatever is
  carried on the shoulder or above the head crosses the body: hollow out the body and the head where
  the object passes (a pose parameter that removes those voxels) instead of letting them
  go through each other, and check it with `overlap`.
- **An object that isn't in every frame** (the arrow leaving the bow) is a part
  only in the frames where it is visible: `parts` doesn't have to hold the same parts in
  all of them. The same goes for effects: in frames without the effect, `fx: []`.
- **A flat object with a drawing on it** (a steak, a shield with an emblem) can be copied from the
  sprite pixel by pixel onto a thin slab tilted toward the camera: it reads the same as the
  original in the reference view and is still an object with thickness in the others.
- **What the sprite separates from the body** (the bow that moves forward on releasing the arrow) is
  truly separated in 3D: from other directions it will look detached. If it can't be held with
  the hand without spoiling the reference view, leave it and note it down.
- `overlap` tells crossings from grazes: fewer than 4 shared voxels (`--min`) are two
  surfaces touching, they can't be seen and don't deserve a half-pixel touch-up.

## 9. Trails and effects

- They go in `fx`: they are drawn last, with depth but without outline or shading.
- **In frames without the effect, `fx: []`**. A volume with no voxels can't be delivered:
  `build` rejects it, saying which effect and in which frame.
- **Edge in another color**: if the sprite outlines the effect (a flash with a dark edge, a
  trail with a blue rim), don't paint the edge with voxels, which only looks right facing the
  camera. Declare the effect's outline and the render puts it on in all 16 directions:
  `fillVolume(name, size, colorAt, { outline: P.edge })` for 1 px, or
  `{ outline: { color: P.edge, width: 2 } }` for 2. As with the body, the outline goes on the
  outside: subtract it from the volume. The color has to be in `palette`.
- **On a tilted plane, give it a half-thickness of 0.8**. A 1-voxel slab (`|d| <= 0.5`) that
  doesn't follow the axes comes out dotted: there are layers in which no voxel center falls inside.
  With `|d| <= 0.8` it is continuous and still looks thin.
- **Next to the silhouette of a part, the outline wins**. The outer outline inherits the
  depth of the nearest drawn pixel around it, so that an effect passing
  behind doesn't erase it. The trade-off: an effect right against a part is covered by its
  outline (2 px) unless it passes 3 voxels or more in front. If it has to be seen whole,
  move it away from the part or bring it forward.
- **The reach is limited by the sprite cell**. With a cell of 192 and the anchor at x ≈ 95,
  anything beyond about 93 px from the axis in any of the 16 directions doesn't fit: the "sprite
  cell" sheet is not generated (warning in G7) and the tight-fit ones remain, which don't have that
  limit. The trails in some packs ask for more reach than fits: either shorten them, or
  accept the warning and say so on delivery.
- A trail is the **surface swept by the blade** between two frames: a ribbon 2 voxels
  thick that follows the path of the tool head. In a vertical strike it falls in
  the forward plane: `catmullRom(points, steps)` with points `[y, z, half width]`. From the
  front and the back it will be seen edge-on, as a streak: that is correct.
- In a horizontal slash the ribbon lies almost flat, and the side camera squashes it to a
  quarter: it won't give the wide fan the sprite paints. The ribbon can be tilted
  toward the vertical at the end of the path so that it reads; what can't be done is matching a
  flat painted effect in all directions at once. Note the difference.
- **Cut the trail back around the hand, the handle and the head** (a 2-3 voxel gap).
  Otherwise, being in the same plane, it eats their outline.
- Colors as in the sprite: outer edge in the highlight tone, inside in the light one, tail
  in the mid one; in the next frame (the fading trail) only the center line remains.

## 10. Making it read in 16 directions

The sprite was drawn for one view. Go over each animation from the front, from the back and on the
diagonals, and fix whatever can't be made out:

- A step seen from the front doesn't show if the feet only go forward and back: lift the
  rear heel more and open the hands a little.
- A forward strike seen from the front is foreshortened: make sure the tool doesn't
  disappear behind the head or inside the body.
- Whatever sticks out a lot (a long tool) dictates the cell size: check
  that a single badly placed frame isn't making it huge.

Every exaggeration relative to the sprite is written down in `notes` and reported on delivery.

## 11. Known defects and their fixes

| What you see | Cause | Fix |
|---|---|---|
| Error "goes outside the … volume" | A pose or tool touches the shell | Enlarge that animation's `size` (same pivot) |
| Horizontal stripes when shading a dome | Local 3x3x3 normals | Smooth normals (`fillVolume` already uses radius 3) |
| Tones that aren't in the sprite | Shading that multiplies the color | `ramps` with tones from the sprite |
| The model "looks" the wrong way or the tool is in the other hand | Axis convention: front = +y; in direction 12 you see the −x side | Fix the side; G9 warns if the mirror matches better |
| The tool goes through the head or hair | Path copied from the flat drawing | Take it in front or to the side; `node kit/overlap.mjs <anim>` says in which frames and where |
| The tool can't be told apart against the body | It's in the same volume as the body | Separate volume (`parts`), with its hand |
| The trail erases the outline of the hand or handle | Trail in the same plane, with no gap | Cut it back 2-3 voxels around them |
| The trail looks like a plank seen from the front | Too thick | 2 voxels thick |
| Tool head that looks like a flag | Flat rectangle | Give it shape (trapezoid, curved blade) and wedge-like thickness |
| Legs or dark parts get fatter | Double outline | Paint them exactly in the `ink` color |
| The character jumps when switching animation | Different anchor point or size | Always the same pivot; use the sheets, which share the anchor |
| The step doesn't show from the front or the back | Movement only along the forward axis | Lift the heel, open the hands |
| Highlight or shadow that rotates with the model | Sprite lighting copied into the voxels | Paint the base tone and leave the light to `ramps` |
| One exact direction (0, 4, 8, 12) shifts 1 px when `stage` changes | ply2d sampling tie-break at 90° rotations | Don't change the `stage` of an already accepted section |
| The sprite-cell sheet isn't generated | The model doesn't fit in that cell (sticks out or touches its edge) in some direction | Bring the tool closer or shorten the effect, or accept the warning and use the tight-fit sheets |
| The whole model 1-2 px lower (or higher) than the sprite | `cell.anchor` set on the lowest row of the drawing, which is outline | Use the `cell.anchor` proposed by `view.mjs rest` |
| The line between head and body, or around the face, is missing | Everything in a single volume | `ink` voxels or separate parts (section 4) |
| The sprite outlines a part in another color (an edge in dark gray) | Part outlines are a single color (`ink`) | Shrink the volume 1-2 px so the outline falls on that edge; it stays in `ink` and costs something in G9's color measure |
| The sprite outlines an effect in another color | `fx` have no outline | `outline` on that volume (section 9), not an edge made of voxels |
| `build` says an effect or a part is empty | The volume is returned also in the frames where it isn't visible | `fx: []` (or leave it out of `parts`) in those frames |
| A tilted effect comes out dotted | 1-voxel slab off the axes | Half-thickness 0.8 |
| An effect disappears when it gets close to a part | The part's outline has depth and covers it | Move it away, or pass it 3 voxels or more in front |
| Thin legs or a string come out 3 px wide | A part in the outline color still gets 1 px of outline per side | Draw them as `fx` (section 4) |
| G5 warns that only an effect touches the ground | The legs are in `fx` | That is correct: say so in the notes. If the effect isn't part of the body, the body is floating |
| The anchor suggested by `analyze` is off by 5 or 6 px | Something reaches below the feet (a sword, a cape) and sets the lowest row | `node kit/view.mjs rest` proposes the corrected one (searches up to 8 px) |
| `overlap` reports crossings of 1 to 3 voxels | Two surfaces touching | They are grazes: they don't count (`--min` changes the threshold) |
| The stride looks like the splits in profile | Measured in a three-quarter view and copied as is | Shorten it while looking at `--dirs 4,12` |
| A small feature (eye, mouth, foot, handle) never quite matches and the difference image doesn't show by how much | Touch-ups by eye over an enlargement | `node kit/dump.mjs <section> <frame> --rows a..b --diff` and count the pixels |
