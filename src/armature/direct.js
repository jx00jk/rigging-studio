// Direct manipulation of bones with one finger, through the gizmo (Nomad style).
//
// Edit and pose modes. The selected bone shows one gizmo, turned to the bone's own axes (so it turns
// with the bone). Edit changes the rest shape; pose changes only the pose (the rest shape is untouched):
//   arrows (x, y, z)          slide the bone along that axis (diamond tip outside the arc)
//   plane squares (on arrows) slide the bone inside the plane of two axes
//   brown disk (centre)       slides the bone freely in the plane facing the camera
//   coloured arcs (x, y, z)   turn the bone about its centre (edit: the middle; pose: the pivot)
//   dark arc                  turns the bone about the axis pointing at the viewer
//   orange outer ring         scales the bone about its middle (edit mode only)
// Joints (the bone's ends) reshape the rest shape in edit mode only.
// One part is used per press. The part being dragged turns yellow and the rest fade.
// A purple straight line joins where the bone's middle was at the start of a drag to where it is now.
//
// The two joints (ends of the selected bone) reshape the bone on their own. A press on a joint makes
// it glow and hides the gizmo until the finger lifts. A press on the body selects the bone and makes
// the body glow for a moment; the gizmo appears after that glow.
//
// Drawing and drag maths live in ../gizmo/. This file connects them to the store and the pointer.

import * as THREE from 'three';
import { vadd, vscale } from './math.js';
import { solveArmature } from './skeleton.js';
import { boneGeometry } from './view.js';
import { createMoveGizmo } from '../gizmo/move.js';
import { createRotateGizmo } from '../gizmo/rotate.js';
import { gizmoAxes, transportAxes, turnedPose, movedPose, pivotWorld } from '../gizmo/rotate-math.js';
import { createTrail } from '../gizmo/trail.js';

const HANDLE_PX = 26;          // hit radius around a joint, in CSS pixels
const BODY_PX = 22;            // hit distance from the bone's centre line
const HANDLE_RADIUS_PX = 9;    // drawn joint radius on screen
const FLASH_MS = 260;          // how long a pressed joint or body glows
const JOINT_COLOR = { head: 0x3fb8a8, tail: 0xf2c14e };
const GLOW_COLOR = 0xffffff;

export function createDirectManipulation({ viewport, store, container, shouldHandle = () => true }) {
  const camera = viewport.camera;
  const scene = viewport.scene;

  // ---------- joints (ends of the selected bone), drawn where the bone really is ----------
  const handleGroup = new THREE.Group();
  handleGroup.name = 'BoneHandles';
  scene.add(handleGroup);

  const handleMat = {
    head: new THREE.MeshBasicMaterial({ color: JOINT_COLOR.head, depthTest: false, transparent: true, opacity: 0.95 }),
    tail: new THREE.MeshBasicMaterial({ color: JOINT_COLOR.tail, depthTest: false, transparent: true, opacity: 0.95 })
  };
  const handleGeo = new THREE.SphereGeometry(1, 14, 10);
  const ends = {
    head: new THREE.Mesh(handleGeo, handleMat.head),
    tail: new THREE.Mesh(handleGeo, handleMat.tail)
  };
  for (const m of Object.values(ends)) {
    m.renderOrder = 30;
    m.visible = false;
    handleGroup.add(m);
  }

  // ---------- body glow ----------
  const glowMat = new THREE.MeshBasicMaterial({ color: GLOW_COLOR, transparent: true, opacity: 0.8, depthTest: false });
  const bodyGlow = new THREE.Mesh(new THREE.BufferGeometry(), glowMat);
  bodyGlow.renderOrder = 12;
  bodyGlow.visible = false;
  scene.add(bodyGlow);
  let glowBody = null;       // { armId, boneId } while the body glows
  let glowUntil = 0;         // time (ms) when the body glow ends
  let jointGlow = { end: null, until: 0 };
  let revealAt = 0;          // gizmo stays hidden until this time (ms) after a body press

  // ---------- gizmo and trail ----------
  const moveGizmo = createMoveGizmo({ scene });
  const rotateGizmo = createRotateGizmo({ scene });
  const trail = createTrail();

  let drag = null;       // active gesture
  const pointers = new Set(); // ids of the pointers currently down (a second finger hands the gesture to the camera)
  let gestureSeq = 0;
  let pendingMove = null;
  let lastAxes = null;   // { id, axes }: the frame last shown for a bone (keeps it continuous)
  let raf = 0;

  // ---------- targets ----------

  // The selected bone of the active armature, or null.
  function selectedBone() {
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return null;
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    const bone = arm?.bones.find((b) => b.id === sel.activeBoneId);
    return bone ? { arm, bone } : null;
  }

  // The gizmo shows in edit and pose modes, for the selected bone. Joints only in edit mode.
  function activeTarget() {
    const m = store.getMode();
    return m === 'edit' || m === 'pose' ? selectedBone() : null;
  }

  // Where the gizmo sits and turns: the bone's pivot (centre, head or tail, or a custom point), in both modes.
  function gizmoCentre(arm, bone, solved) {
    return pivotWorld(arm, bone.id, solved);
  }

  function currentArm(armId) {
    return store.getState().armatures.find((a) => a.id === armId);
  }

  // Ends of a bone in the current pose (where the bone is drawn).
  function posedEnds(arm, bone) {
    return solveArmature(arm).get(bone.id).posed;
  }

  function middleOf(posed) {
    return vscale(vadd(posed.head, posed.tail), 0.5);
  }

  function cameraAxes() {
    const m = camera.matrixWorld;
    return {
      camRight: new THREE.Vector3().setFromMatrixColumn(m, 0).normalize().toArray(),
      camUp: new THREE.Vector3().setFromMatrixColumn(m, 1).normalize().toArray(),
      toward: camera.getWorldDirection(new THREE.Vector3()).negate().toArray()
    };
  }

  // ---------- placement ----------

  // Screen-space size of one pixel at a world point (perspective camera).
  function worldPerPixel(point) {
    const rect = container.getBoundingClientRect();
    const dist = camera.position.distanceTo(new THREE.Vector3(...point));
    const h = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
    return h / Math.max(rect.height, 1);
  }

  function gizmoVisible() {
    return !(drag && drag.kind === 'handle') && performance.now() >= revealAt;
  }

  function placeGizmos() {
    const target = activeTarget();
    if (!target || !gizmoVisible()) {
      moveGizmo.hide();
      rotateGizmo.hide();
      return;
    }
    const solved = solveArmature(target.arm);
    const solvedBone = solved.get(target.bone.id);
    const mid = gizmoCentre(target.arm, target.bone, solved);
    const wpp = worldPerPixel(mid);
    // The frame is carried along the bone, so it stays continuous through turns (see transportAxes).
    const raw = gizmoAxes(solvedBone);
    const carried = lastAxes && lastAxes.id === target.bone.id ? lastAxes.axes : null;
    const axes = transportAxes(carried, raw);
    lastAxes = { id: target.bone.id, axes };
    rotateGizmo.setScaleShown(store.getMode() === 'edit');
    // Visuals always use the live bone frame, so rings and arrows follow the bone during a drag.
    // The frozen session axis is used only for the drag math (inside the rotate gizmo).
    moveGizmo.show(mid, wpp, axes);
    rotateGizmo.show({ center: mid, worldPerPx: wpp, axes, ...cameraAxes() });

  }

  function placeHandles() {
    const target = activeTarget();
    if (!target || store.getMode() !== 'edit') {
      ends.head.visible = ends.tail.visible = false;
      return;
    }
    const posed = posedEnds(target.arm, target.bone);
    const t = performance.now();
    for (const end of ['head', 'tail']) {
      const mesh = ends[end];
      const p = posed[end];
      mesh.visible = true;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(p));
      const glowing = (drag && drag.kind === 'handle' && drag.end === end) || (jointGlow.end === end && t < jointGlow.until);
      mesh.material.color.setHex(glowing ? GLOW_COLOR : JOINT_COLOR[end]);
    }
  }

  // The body glow: the selected bone's shape in white for a moment after a press on the body.
  function placeBodyGlow() {
    const t = performance.now();
    const target = glowBody && currentArm(glowBody.armId);
    const bone = target && target.bones.find((b) => b.id === glowBody.boneId);
    if (!bone || t >= glowUntil || store.getMode() === 'object') {
      bodyGlow.visible = false;
      return;
    }
    const p = posedEnds(target, bone);
    bodyGlow.geometry.dispose();
    bodyGlow.geometry = boneGeometry(p.head, p.tail);
    bodyGlow.visible = true;
  }

  // The purple line: from the middle at the start of the drag to the middle now.
  function placeTrail() {
    if (!drag || !drag.trailFrom) {
      trail.stop();
      return;
    }
    const arm = currentArm(drag.armId);
    const bone = arm?.bones.find((b) => b.id === drag.boneId);
    if (!bone) return;
    trail.show(drag.trailFrom, toScreen(gizmoCentre(arm, bone, solveArmature(arm))));
  }

  // Keep everything a constant size on screen as the camera moves.
  const unsubFrame = viewport.onFrame(() => {
    placeGizmos();
    placeHandles();
    placeBodyGlow();
    placeTrail();
  });
  const unsubStore = store.subscribe(() => { placeHandles(); placeGizmos(); });
  placeHandles();
  placeGizmos();

  // ---------- rays, planes and screen maths ----------

  function ndcOf(clientX, clientY) {
    const r = container.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  // Pointer ray as plain arrays, the form the gizmo maths uses.
  function rayAt(clientX, clientY) {
    const r = new THREE.Raycaster();
    r.setFromCamera(ndcOf(clientX, clientY), camera);
    return { origin: r.ray.origin.toArray(), dir: r.ray.direction.toArray() };
  }

  function viewNormal() {
    return camera.getWorldDirection(new THREE.Vector3()).toArray();
  }

  // Point where the pointer's ray meets the plane through `origin` facing the camera.
  function planePoint(clientX, clientY, origin) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndcOf(clientX, clientY), camera);
    const normal = new THREE.Vector3();
    camera.getWorldDirection(normal);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(...origin));
    const out = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, out) ? [out.x, out.y, out.z] : null;
  }

  function toScreen(p) {
    const rect = container.getBoundingClientRect();
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
    return { x: (v.x * 0.5 + 0.5) * rect.width + rect.left, y: (-v.y * 0.5 + 0.5) * rect.height + rect.top, z: v.z };
  }

  function distToSegment(px, py, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby || 1e-9;
    const t = Math.max(0, Math.min(1, ((px - a.x) * abx + (py - a.y) * aby) / len2));
    return Math.hypot(px - (a.x + abx * t), py - (a.y + aby * t));
  }

  // Which part of the gizmo is being dragged: the other gizmo fades while one is active.
  function setBusy(kind) {
    moveGizmo.setBusy(kind === 'rotate');
    rotateGizmo.setBusy(kind === 'move');
  }

  // ---------- picking ----------

  // Returns { kind: 'handle', end } | { kind: 'move', handle } | { kind: 'rotate', part } | { kind: 'body' } | null
  function hitTest(clientX, clientY) {
    const target = activeTarget();
    if (target) {
      const { arm, bone } = target;
      // Joints first (edit mode only): they must always work.
      const posed = posedEnds(arm, bone);
      for (const end of store.getMode() === 'edit' ? ['head', 'tail'] : []) {
        const s = toScreen(posed[end]);
        if (Math.hypot(clientX - s.x, clientY - s.y) <= HANDLE_PX) {
          return { kind: 'handle', end, armId: arm.id, boneId: bone.id };
        }
      }
      const handle = moveGizmo.pick(clientX, clientY, toScreen);
      const part = rotateGizmo.pick(clientX, clientY, toScreen);
      // Order: the centre disk, then the arrows and plane squares (move.pick ranks the centre first), then
      // the arcs. An arrow crossing an arc can take that press; each arc has its own band, so it is still
      // reachable everywhere the arrows are not.
      if (handle) return { kind: 'move', handle, armId: arm.id, boneId: bone.id };
      if (part) return { kind: 'rotate', part, armId: arm.id, boneId: bone.id };
    }
    // Bodies of the active armature (nearest first). A body press only selects the bone.
    const sel = store.getSelection();
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    if (!arm) return null;
    const solved = solveArmature(arm);
    let best = null;
    for (const bone of arm.bones) {
      const p = solved.get(bone.id).posed;
      const a = toScreen(p.head), b = toScreen(p.tail);
      const d = distToSegment(clientX, clientY, a, b);
      if (d <= BODY_PX && (!best || d < best.d)) best = { d, bone };
    }
    return best ? { kind: 'body', armId: arm.id, boneId: best.bone.id } : null;
  }

  // ---------- gestures ----------

  // Returns true when the gesture is taken (the camera then does not move).
  function startDrag(hit, e) {
    // Object mode: never intercept, so the camera and tap-to-select keep working.
    if (store.getMode() === 'object') return false;
    const mode = store.getMode();

    const sel = store.getSelection();
    if (sel.activeBoneId !== hit.boneId || sel.armatureId !== hit.armId) {
      store.selectBone(hit.armId, hit.boneId);
    }

    const arm = currentArm(hit.armId);
    const bone = arm.bones.find((b) => b.id === hit.boneId);

    if (hit.kind === 'body') {
      // Glow the body for a moment; the gizmo appears when the glow ends.
      glowBody = { armId: hit.armId, boneId: hit.boneId };
      glowUntil = performance.now() + FLASH_MS;
      revealAt = glowUntil;
      return false;
    }

    const gesture = `drag-${++gestureSeq}`;
    const posed = posedEnds(arm, bone);

    if (hit.kind === 'handle') {
      // The joint moves by the finger's movement; the bone's rest point shifts by the same amount.
      drag = {
        kind: 'handle', armId: hit.armId, boneId: hit.boneId, end: hit.end,
        origin: posed[hit.end].slice(), gesture
      };
      return true;
    }

    const trailFrom = toScreen(gizmoCentre(arm, bone, solveArmature(arm)));
    if (hit.kind === 'move') {
      const session = moveGizmo.begin(hit.handle, rayAt(e.clientX, e.clientY), viewNormal());
      if (!session) return false;
      drag = { kind: 'move', mode, armId: hit.armId, boneId: hit.boneId, session, gesture, trailFrom };
    } else if (hit.kind === 'rotate') {
      const pointer = { x: e.clientX, y: e.clientY };
      const session = rotateGizmo.begin(hit.part, rayAt(e.clientX, e.clientY), pointer, toScreen);
      if (!session) return false;
      if (hit.part === 'scale') {
        if (mode !== 'edit') return false;
        drag = { kind: 'scale', armId: hit.armId, boneId: hit.boneId, session, head0: bone.head.slice(), tail0: bone.tail.slice(), gesture, trailFrom };
      } else {
        drag = { kind: 'turn', mode, armId: hit.armId, boneId: hit.boneId, session, gesture, trailFrom };
      }
    } else {
      return false;
    }
    setBusy(drag.kind === 'move' ? 'move' : 'rotate');
    return true;
  }

  function updateDrag(e) {
    if (!drag) return;
    try {
      if (drag.kind === 'handle') {
        // The joint lands under the finger; the far end stays put in the posed scene (see joint.js).
        const p = planePoint(e.clientX, e.clientY, drag.origin);
        if (!p) return;
        store.dragJoint(drag.armId, drag.boneId, drag.end, p, drag.gesture);
      } else if (drag.kind === 'move') {
        const delta = moveGizmo.update(drag.session, rayAt(e.clientX, e.clientY));
        if (!delta) return;
        if (store.getMode() === 'pose') {
          // Pose: only the pose moves; the rest shape is untouched.
          const arm = currentArm(drag.armId);
          store.setPoseTransform(drag.armId, drag.boneId, movedPose(arm, drag.boneId, delta, solveArmature(arm)), drag.gesture);
        } else {
          store.moveBone(drag.armId, drag.boneId, delta, drag.gesture);
        }
      } else if (drag.kind === 'turn') {
        const res = rotateGizmo.update(drag.session, rayAt(e.clientX, e.clientY), e.clientX, e.clientY);
        if (!res || res.kind !== 'turn') return;
        if (store.getMode() === 'edit') {
          // Edit mode changes the Rest Transform (head/tail), never the Pose Transform.
          store.rotateBoneRest(drag.armId, drag.boneId, res.rd, drag.gesture);
        } else {
          // Read the armature each time, so every step builds on the pose the store holds.
          const arm = currentArm(drag.armId);
          const solved = solveArmature(arm);
          store.setPoseTransform(drag.armId, drag.boneId, turnedPose(arm, drag.boneId, res.rd, solved), drag.gesture);
        }
      } else if (drag.kind === 'scale') {
        const res = rotateGizmo.update(drag.session, rayAt(e.clientX, e.clientY), e.clientX, e.clientY);
        if (!res || res.kind !== 'scale') return;
        store.scaleBone(drag.armId, drag.boneId, { head0: drag.head0, tail0: drag.tail0, factor: res.factor }, drag.gesture);
      }
    } catch (err) {
      // An invalid move (e.g. a bone that would be too short) is ignored; the bone keeps its last valid shape.
    }
  }

  function endDrag() {
    if (!drag) return;
    // Apply the last pending position before the gesture closes.
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (pendingMove) updateDrag(pendingMove);
    pendingMove = null;
    if (drag.kind === 'move') moveGizmo.end();
    if (drag.kind === 'turn' || drag.kind === 'scale') rotateGizmo.end();
    if (drag.kind === 'handle') jointGlow = { end: drag.end, until: performance.now() + FLASH_MS };
    setBusy(null);
    trail.stop();
    drag = null;
    store.endGesture();
    viewport.controls.enabled = true;
    placeGizmos();
    placeHandles();
  }

  // Capture phase: runs before OrbitControls sees the pointer, so a gizmo drag never rotates the camera.
  // True when the pointer is within the gizmo's circle (plus a margin) around the active bone.
  const GIZMO_BLOCK_PX = 110;
  function nearGizmo(x, y) {
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return false;
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    const bone = arm && arm.bones.find((b) => b.id === sel.activeBoneId);
    if (!bone) return false;
    const ends = posedEnds(arm, bone);
    const a = toScreen(ends.head), b = toScreen(ends.tail);
    return Math.hypot(x - (a.x + b.x) / 2, y - (a.y + b.y) / 2) <= GIZMO_BLOCK_PX;
  }

  function onDown(e) {
    pointers.add(e.pointerId);
    if (pointers.size > 1) {
      // second finger: hand the gesture to the camera (pinch/pan)
      if (drag) endDrag();
      return;
    }
    if (drag) return; // one gesture at a time
    if (!shouldHandle() || e.button > 0) return;
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) {
      // A press inside the gizmo but off its arcs must not turn the camera: the view would swing
      // while the user is aiming at the bone. The camera is re-enabled when the finger lifts.
      if (nearGizmo(e.clientX, e.clientY)) {
        viewport.controls.enabled = false;
        e.stopPropagation();
      }
      return;
    }
    if (!startDrag(hit, e)) return;
    drag.pointerId = e.pointerId;
    // Capture the drag pointer so its moves and up keep arriving while the finger is off the arc or canvas.
    try { container.setPointerCapture(e.pointerId); } catch (err) { /* capture is best effort */ }
    viewport.controls.enabled = false;
    e.stopPropagation();
  }

  // Pointer moves arrive faster than the screen refreshes. Keep only the latest position and
  // apply it once per frame: one store update and one redraw per frame instead of per event.
  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    pendingMove = { clientX: e.clientX, clientY: e.clientY };
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (drag && pendingMove) updateDrag(pendingMove);
        pendingMove = null;
      });
    }
  }

  // Only the drag's own pointer ends the drag. Other pointers just leave the set.
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (drag && e.pointerId === drag.pointerId) endDrag();
  }

  // Capture can be taken away by the browser (e.g. a system gesture) while the finger is still down.
  // The drag keeps going; the capture is restored once. A real pointerup or pointercancel ends it.
  function onLostCapture(e) {
    if (!drag || e.pointerId !== drag.pointerId || !pointers.has(e.pointerId)) return;
    try { container.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }

  container.addEventListener('pointerdown', onDown, { capture: true });
  container.addEventListener('lostpointercapture', onLostCapture);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  // If the browser loses a pointer's end event (e.g. the finger leaves the window), forget it.
  window.addEventListener('blur', () => pointers.clear());

  return {
    dispose() {
      container.removeEventListener('pointerdown', onDown, { capture: true });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      unsubFrame();
      unsubStore();
      endDrag();
      moveGizmo.dispose();
      rotateGizmo.dispose();
      trail.dispose();
      scene.remove(bodyGlow);
      bodyGlow.geometry.dispose();
      glowMat.dispose();
      scene.remove(handleGroup);
      handleGeo.dispose();
      handleMat.head.dispose();
      handleMat.tail.dispose();
    },
    // exposed for tests
    _hitTest: hitTest
  };
}
