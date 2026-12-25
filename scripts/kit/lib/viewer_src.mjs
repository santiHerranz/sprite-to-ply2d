// Viewer code (build.mjs bundles it with ply2d and the models into out/viewer.html).
import { createStage, decodePng, decodeStripVolume } from "./ply2d.mjs";
import { addGroundShadow, camera, makeRampShader, outlineOf, renderView } from "./render.mjs";

const DATA = window.STACK_DATA;
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const $ = (id) => document.getElementById(id);

const SIZE = DATA.stage;             // canvas that fits any rotation of the largest model
const canvas = $("stage");
const ctx = canvas.getContext("2d");
const art = document.createElement("canvas");
art.width = art.height = SIZE;
const artCtx = art.getContext("2d");
const stage = createStage(SIZE, SIZE);
const state = { yaw: 0, spin: true, dragging: false, lastX: 0, dirty: true, anim: DATA.start, phase: 0, frame: 0 };

async function loadVolume({ manifest: m, slices, normals }) {
  const [s, n] = await Promise.all([decodePng(bytes(slices)), decodePng(bytes(normals))]);
  const vol = decodeStripVolume(s, { name: m.name, w: m.size[0], l: m.size[1], h: m.size[2], pivot: m.pivot }, { normals: n });
  if (m.fxOutline) vol.outline = m.fxOutline;          // an effect's own outline
  return vol;
}

/** Frames of an animation; repeated ones arrive as `{ same: index }`. */
async function loadFrames(frames) {
  const out = [];
  for (const f of frames) {
    if (f.same !== undefined) { out.push(out[f.same]); continue; }
    const [parts, fx] = await Promise.all([Promise.all(f.parts.map(loadVolume)), Promise.all(f.fx.map(loadVolume))]);
    out.push({ parts, fx });
  }
  return out;
}

async function main() {
  const anims = {};
  for (const tag of DATA.order) anims[tag] = { ...DATA.anims[tag], frames: await loadFrames(DATA.anims[tag].frames) };
  const shader = makeRampShader(DATA.palette, DATA.ramps);
  const outline = outlineOf(DATA.ink);
  $("meta").textContent = DATA.meta;
  for (const tag of DATA.order) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.anim = tag; b.textContent = anims[tag].label;
    $("anims").append(b);
  }

  const setAnim = (anim) => {
    state.anim = anim; state.phase = 0; state.frame = 0; state.dirty = true;
    for (const b of document.querySelectorAll("[data-anim]")) b.setAttribute("aria-pressed", String(b.dataset.anim === anim));
    $("fps").disabled = anims[anim].frames.length < 2;
    if (anims[anim].fps) $("fps").value = anims[anim].fps;
    $("fx").disabled = !anims[anim].frames.some((f) => f.fx.length);
  };
  setAnim(state.anim);

  const draw = () => {
    const cur = anims[state.anim];
    let model = cur.frames[state.frame];
    if (model.fx.length && !$("fx").checked) model = { parts: model.parts, fx: [] };
    const squash = Number($("squash").value);
    const spread = Number($("spread").value);
    const zoom = Number($("zoom").value);
    const cam = camera(squash);
    const view = renderView(model, {
      yaw: state.yaw, ...cam, spread, stage, outline, lightDir: DATA.light,
      // Ground at the same height in all animations, even if their volumes differ in size.
      groundY: Math.round(SIZE / 2 + DATA.refH * cam.lift * Math.min(spread, 1.4) * 0.45),
      outlineWidth: $("thick").checked ? DATA.outlineWidth : 1,
      shadeFn: $("palette").checked ? shader : undefined,
    });
    if ($("shadow").checked && DATA.shadow && spread <= 1.05) {
      addGroundShadow(view, { ...DATA.shadow, ry: Math.max(2, DATA.shadow.rx * squash) });
    }
    artCtx.putImageData(new ImageData(view.data, SIZE, SIZE), 0, 0);
    if (canvas.width !== SIZE * zoom) { canvas.width = canvas.height = SIZE * zoom; }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(art, 0, 0, canvas.width, canvas.height);
    $("squashOut").textContent = `${Math.round(Math.asin(squash) * 180 / Math.PI)}°`;
    $("spreadOut").textContent = `×${spread.toFixed(1)}`;
    $("zoomOut").textContent = `×${zoom}`;
    $("fpsOut").textContent = cur.frames.length > 1 ? `${$("fps").value} fps · frame ${state.frame + 1}/${cur.frames.length}` : "single frame";
    const deg = ((state.yaw * 180 / Math.PI) % 360 + 360) % 360;
    $("yawOut").textContent = `${Math.round(deg)}°`;
  };

  let last = performance.now();
  const tick = (now) => {
    // The browser's first callback may carry a time earlier than `last` (that of the frame
    // in progress): without the max, the negative time left the phase at -1 and the viewer blank.
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    if (state.spin && !state.dragging) { state.yaw += dt * 0.9; state.dirty = true; }
    const count = anims[state.anim].frames.length;
    if (count > 1) {
      state.phase = (state.phase + dt * Number($("fps").value)) % count;
      const f = Math.floor(state.phase);
      if (f !== state.frame) { state.frame = f; state.dirty = true; }
    }
    if (state.dirty) { state.dirty = false; draw(); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  for (const b of document.querySelectorAll("[data-anim]")) b.addEventListener("click", () => setAnim(b.dataset.anim));
  for (const id of ["squash", "spread", "zoom", "thick", "palette", "shadow", "fx", "fps"]) {
    $(id).addEventListener("input", () => { state.dirty = true; });
  }
  $("spin").addEventListener("input", (e) => { state.spin = e.target.checked; });
  for (const b of document.querySelectorAll("[data-bg]")) {
    b.addEventListener("click", () => {
      $("viewport").style.background = b.dataset.bg;
      for (const o of document.querySelectorAll("[data-bg]")) o.setAttribute("aria-pressed", String(o === b));
    });
  }
  for (const b of document.querySelectorAll("[data-cam]")) {
    b.addEventListener("click", () => { $("squash").value = b.dataset.cam; state.dirty = true; });
  }
  canvas.addEventListener("pointerdown", (e) => {
    state.dragging = true; state.lastX = e.clientX; canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!state.dragging) return;
    state.yaw -= (e.clientX - state.lastX) * 0.012;
    state.lastX = e.clientX; state.dirty = true;
  });
  const end = () => { state.dragging = false; };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { state.yaw += Math.PI / 8; state.dirty = true; }
    if (e.key === "ArrowRight") { state.yaw -= Math.PI / 8; state.dirty = true; }
  });
}

main().catch((err) => { $("meta").textContent = `Error: ${err.message}`; console.error(err); });
