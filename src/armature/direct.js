// Direct manipulation of bones with one finger, through the gizmo (Nomad style).
//
// Edit mode only. The selected bone shows one gizmo at the middle of its body:
//   arrows (x, y, z)          slide the whole bone along that world axis
//   plane squares (on arrows) slide the bone inside the plane of two axes
//   brown disk (centre)       slides the bone freely in the plane facing the camera
//   coloured arcs (x, y, z)   turn the bone around the middle, about that world axis
//   dark arc                  turns the bone around the axis pointing at the viewer
//   orange outer ring         scales the bone about its middle (pull out = bigger)
// One part is used per press. The part being dragged turns yellow and the rest fade.
// A purple trail shows the path of the finger during a drag, and a red dot marks the last touch.
//
// The two joints (ends of the selected bone) reshape the bone on their own. Pressing a joint hides
// the gizmo until the finger lifts. Pressing the body only selects the bone; it never moves it.
// Anything else is left to the camera (OrbitControls).
//
// Drawing and drag maths live in ../gizmo/. This file connects them to the store and the pointer.

import * as THREE from 'three';
import { vsub, vadd, vscale } from './math.js';
import { solveArmature } from './skeleton.js';
import { createMoveGizmo } from '../gizmo/move.js';
import { createRotateGizmo } from '../gizmo/rotate.js';
import { pivotWorld, turnedPose } from '../gizmo/rotate-math.js';
import { createTrail } from '../gizmo/trail.js';

const HANDLE_PX = 26;          // hit radius around a joint, in CSS pixels
const BODY_PX = 22;            // hit distance from the bone's centre line
const HANDLE_RADIUS_PX = 9;    // drawn joint radius on screen
const INDICATOR_PX = 4;        // red last-touch dot radius on screen

export function createDirectManipulation({ viewport, store, container, shouldHandle = () => true }) {
  const camera = viewport.camera;
  const scene = viewport.scene;

  // ---------- joints (ends of the selected bone) ----------
  const handleGroup = new THREE.Group();
  handleGroup.name = 'BoneHandles';
  scene.add(handleGroup);

  const handleMat = {
    head: new THREE.MeshBasicMaterial({ color: 0x3fb8a8, depthTest: false, transparent: true, opacity: 0.95 }),
    tail: new THREE.MeshBasicMaterial({ color: 0xf2c14e, depthTest: false, transparent: true, opacity: 0.95 })
  };
  const handleGeo = new THREE.SphereGeometry(1, 14, 10);
  const headMesh = new THREE.Mesh(handleGeo, handleMat.head);
  const tailMesh = new THREE.Mesh(handleGeo, handleMat.tail);
  for (const m of [headMesh, tailMesh]) {
    m.renderOrder = 30;
    m.visible = false;
    handleGroup.add(m);
  }

  // ---------- gizmo, trail, last-touch dot ----------
  const moveGizmo = createMoveGizmo({ scene });
  const rotateGizmo = createRotateGizmo({ scene });
  const trail = createTrail();

  const indicatorMat = new THREE.MeshBasicMaterial({ color: 0xff4d6d, depthTest: false, transparent: true, opacity: 0.95 });
  const indicatorGeo = new THREE.SphereGeometry(1, 10, 8);
  const indicator = new THREE.Mesh(indicatorGeo, indicatorMat);
  indicator.name = 'TouchDot';
  indicator.renderOrder = 35;
  indicator.visible = false;
  scene.add(indicator);
  let touchPoint = null;

  let drag = null;       // active gesture
  let pointers = 0;      // active pointer count (a second finger hands the gesture to the camera)
  let gestureSeq = 0;

  // ---------- targets ----------

  // The selected bone of the active armature, or null.
  function selectedBone() {
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return null;
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    const bone = arm?.bones.find((b) => b.id === sel.activeBoneId);
    return bone ? { arm, bone } : null;
  }

  // The gizmo and joints are shown only in edit mode, for the selected bone.
  function editTarget() {
    return store.getMode() === 'edit' ? selectedBone() : null;
  }

  function currentArm(armId) {
    return store.getState().armatures.find((a) => a.id === armId);
  }

  // Middle of the bone in the current pose (where the move arrows sit).
  function bodyMiddle(target) {
    const posed = solveArmature(target.arm).get(target.bone.id).posed;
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

  function placeGizmos() {
    const target = editTarget();
    if (!target || (drag && drag.kind === 'handle')) {
      moveGizmo.hide();
      rotateGizmo.hide();
      indicator.visible = false;
      return;
    }
    const mid = bodyMiddle(target);
    moveGizmo.show(mid, worldPerPixel(mid));
    const solved = solveArmature(target.arm);
    const center = pivotWorld(target.arm, target.bone.id, solved);
    rotateGizmo.show({ center, worldPerPx: worldPerPixel(center), ...cameraAxes() });
    indicator.visible = touchPoint != null;
  }

  function placeHandles() {
    const target = editTarget();
    if (!target) {
      headMesh.visible = tailMesh.visible = false;
      return;
    }
    const { bone } = target;
    for (const [mesh, p] of [[headMesh, bone.head], [tailMesh, bone.tail]]) {
      mesh.visible = true;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(p));
    }
  }

  // Keep everything a constant size on screen as the camera moves.
  const unsubFrame = viewport.onFrame(() => {
    placeGizmos();
    placeHandles();
    if (indicator.visible && touchPoint) indicator.scale.setScalar(INDICATOR_PX * worldPerPixel(touchPoint));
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

  // Sets the red last-touch dot where the finger is, on the plane through the bone's middle.
  function touchAt(clientX, clientY, target) {
    const p = planePoint(clientX, clientY, bodyMiddle(target));
    if (!p) return;
    touchPoint = p;
    indicator.position.set(p[0], p[1], p[2]);
    indicator.scale.setScalar(INDICATOR_PX * worldPerPixel(p));
    indicator.visible = true;
  }

  // Which part of the gizmo is being dragged: the other gizmo fades while one is active.
  function setBusy(kind) {
    moveGizmo.setBusy(kind === 'rotate');
    rotateGizmo.setBusy(kind === 'move');
  }

  // ---------- picking ----------

  // Returns { kind: 'handle', end } | { kind: 'move', handle } | { kind: 'rotate', part } | { kind: 'body' } | null
  function hitTest(clientX, clientY) {
    const target = editTarget();
    if (target) {
      const { arm, bone } = target;
      // Joints first: they must always work.
      for (const end of ['head', 'tail']) {
        const s = toScreen(bone[end]);
        if (Math.hypot(clientX - s.x, clientY - s.y) <= HANDLE_PX) {
          return { kind: 'handle', end, armId: arm.id, boneId: bone.id };
        }
      }
      const handle = moveGizmo.pick(clientX, clientY, toScreen);
      if (handle) return { kind: 'move', handle, armId: arm.id, boneId: bone.id };
      const part = rotateGizmo.pick(clientX, clientY, toScreen);
      if (part) return { kind: 'rotate', part, armId: arm.id, boneId: bone.id };
    }
    // Bodies of the active armature (nearest first). A body press only selects the bone.
    const sel = store.getSelection();
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    if (!arm) return null;
    let best = null;
    for (const bone of arm.bones) {
      const a = toScreen(bone.head), b = toScreen(bone.tail);
      const d = distToSegment(clientX, clientY, a, b);
      if (d <= BODY_PX && (!best || d < best.d)) best = { d, bone };
    }
    return best ? { kind: 'body', armId: arm.id, boneId: best.bone.id } : null;
  }

  // ---------- gestures ----------

  // Returns true when the gesture is taken (the camera then does not move).
  function startDrag(hit, e) {
    // Object mode: never intercept, so the camera and tap-to-select keep working.
    if (store.getMode() !== 'edit') return false;

    const sel = store.getSelection();
    if (sel.activeBoneId !== hit.boneId || sel.armatureId !== hit.armId) {
      store.selectBone(hit.armId, hit.boneId);
    }
    if (hit.kind === 'body') return false;

    const arm = currentArm(hit.armId);
    const bone = arm.bones.find((b) => b.id === hit.boneId);
    const gesture = `drag-${++gestureSeq}`;
    const target = { arm, bone };

    if (hit.kind === 'handle') {
      drag = { kind: 'handle', armId: hit.armId, boneId: hit.boneId, end: hit.end, origin: bone[hit.end].slice(), gesture };
      return true;
    }

    if (hit.kind === 'move') {
      const session = moveGizmo.begin(hit.handle, rayAt(e.clientX, e.clientY), viewNormal());
      if (!session) return false;
      drag = { kind: 'move', armId: hit.armId, boneId: hit.boneId, session, gesture };
    } else if (hit.kind === 'rotate') {
      const pointer = { x: e.clientX, y: e.clientY };
      const session = rotateGizmo.begin(hit.part, rayAt(e.clientX, e.clientY), pointer, toScreen);
      if (!session) return false;
      if (hit.part === 'scale') {
        drag = { kind: 'scale', armId: hit.armId, boneId: hit.boneId, session, head0: bone.head.slice(), tail0: bone.tail.slice(), gesture };
      } else {
        drag = { kind: 'turn', armId: hit.armId, boneId: hit.boneId, session, gesture };
      }
    } else {
      return false;
    }
    setBusy(drag.kind === 'move' ? 'move' : 'rotate');
    touchAt(e.clientX, e.clientY, target);
    trail.start(e.clientX, e.clientY);
    return true;
  }

  function updateDrag(e) {
    if (!drag) return;
    try {
      if (drag.kind === 'handle') {
        const p = planePoint(e.clientX, e.clientY, drag.origin);
        if (!p) return;
        store.setBonePoints(drag.armId, drag.boneId, { [drag.end]: p }, drag.gesture);
      } else if (drag.kind === 'move') {
        const delta = moveGizmo.update(drag.session, rayAt(e.clientX, e.clientY));
        if (delta) store.moveBone(drag.armId, drag.boneId, delta, drag.gesture);
      } else if (drag.kind === 'turn') {
        const res = rotateGizmo.update(drag.session, rayAt(e.clientX, e.clientY), e.clientX, e.clientY);
        if (!res || res.kind !== 'turn') return;
        // Read the armature each time, so every step builds on the pose the store holds.
        const arm = currentArm(drag.armId);
        const solved = solveArmature(arm);
        store.setPoseTransform(drag.armId, drag.boneId, turnedPose(arm, drag.boneId, res.rd, solved), drag.gesture);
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
    setBusy(null);
    trail.stop();
    drag = null;
    store.endGesture();
    viewport.controls.enabled = true;
    placeGizmos();
    placeHandles();
  }

  // Capture phase: runs before OrbitControls sees the pointer, so a gizmo drag never rotates the camera.
  function onDown(e) {
    pointers++;
    if (pointers > 1) {
      // second finger: hand the gesture to the camera (pinch/pan)
      if (drag) endDrag();
      return;
    }
    if (!shouldHandle() || e.button > 0) return;
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;
    if (!startDrag(hit, e)) return;
    viewport.controls.enabled = false;
    e.stopPropagation();
  }

  // Pointer moves arrive faster than the screen refreshes. Keep only the latest position and
  // apply it once per frame: one store update and one redraw per frame instead of per event.
  let pendingMove = null;
  let raf = 0;
  function onMove(e) {
    if (!drag) return;
    if (drag.kind !== 'handle') trail.add(e.clientX, e.clientY);
    pendingMove = { clientX: e.clientX, clientY: e.clientY };
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (drag && pendingMove) updateDrag(pendingMove);
        pendingMove = null;
      });
    }
  }

  function onUp() {
    pointers = Math.max(0, pointers - 1);
    endDrag();
  }

  container.addEventListener('pointerdown', onDown, { capture: true });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);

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
      scene.remove(indicator);
      indicatorGeo.dispose();
      indicatorMat.dispose();
      scene.remove(handleGroup);
      handleGeo.dispose();
      handleMat.head.dispose();
      handleMat.tail.dispose();
    },
    // exposed for tests
    _hitTest: hitTest
  };
}
