// Direct manipulation of bones with one finger, through the gizmos.
//
//   Edit mode: the move gizmo (arrows, plane handles, free move) moves the selected bone.
//              Head and tail handles reshape it. Dragging the bone body moves it freely.
//   Pose mode: the rotate gizmo (rings, outer ring, free sphere, pivot dot) turns the selected bone
//              about its pivot. The pivot can be dragged without moving the bone.
//   Object mode: nothing is intercepted, so the camera and tap-to-select keep working.
//
// Anything not touching a gizmo part, handle or bone is left to the camera (OrbitControls).
// Hit tests use screen-space distance, so thin bones and small handles are easy to hit with a finger.
// Each drag is one undo step (store gesture key).
//
// Drawing and drag maths live in ../gizmo/move.js and ../gizmo/rotate.js. Bone turn and pivot
// maths live in ../gizmo/rotate-math.js. This file only connects them to the store and the pointer.

import * as THREE from 'three';
import { vsub, vadd, vscale, vlen } from './math.js';
import { solveArmature } from './skeleton.js';
import { createMoveGizmo } from '../gizmo/move.js';
import { createRotateGizmo } from '../gizmo/rotate.js';
import { pivotWorld, turnedPose, movedPivot } from '../gizmo/rotate-math.js';

const HANDLE_PX = 26;         // hit radius around a head/tail handle, in CSS pixels
const BODY_PX = 22;           // hit distance from the bone's centre line
const HANDLE_RADIUS_PX = 9;   // drawn handle radius on screen

export function createDirectManipulation({ viewport, store, container, shouldHandle = () => true }) {
  const camera = viewport.camera;
  const scene = viewport.scene;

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

  // Move gizmo (edit mode) and rotate gizmo (pose mode).
  const moveGizmo = createMoveGizmo({ scene });
  const rotateGizmo = createRotateGizmo({ scene });

  function handleTarget() {
    if (store.getMode() !== 'edit') return null;
    return selectedBone();
  }

  function poseTarget() {
    if (store.getMode() !== 'pose') return null;
    return selectedBone();
  }

  function selectedBone() {
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return null;
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    const bone = arm?.bones.find((b) => b.id === sel.activeBoneId);
    return bone ? { arm, bone } : null;
  }

  function currentArm(armId) {
    return store.getState().armatures.find((a) => a.id === armId);
  }

  function placeMove() {
    const target = handleTarget();
    if (!target) {
      moveGizmo.hide();
      return;
    }
    const mid = vscale(vadd(target.bone.head, target.bone.tail), 0.5);
    moveGizmo.show(mid, worldPerPixel(mid));
  }

  // The rotate gizmo sits on the bone's pivot, with the camera's axes for the outer and free parts.
  function placeRotate() {
    const target = poseTarget();
    if (!target) {
      rotateGizmo.hide();
      return;
    }
    const solved = solveArmature(target.arm);
    const center = pivotWorld(target.arm, target.bone.id, solved);
    const m = camera.matrixWorld;
    const camRight = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize().toArray();
    const camUp = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize().toArray();
    const toward = camera.getWorldDirection(new THREE.Vector3()).negate().toArray();
    rotateGizmo.show({ center, worldPerPx: worldPerPixel(center), camRight, camUp, toward });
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

  let drag = null;       // active gesture
  let pointers = 0;      // active pointer count (pinch cancels a drag)
  let gestureSeq = 0;

  // Screen-space size of one pixel at a world point (perspective camera).
  function worldPerPixel(point) {
    const rect = container.getBoundingClientRect();
    const dist = camera.position.distanceTo(new THREE.Vector3(...point));
    const h = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
    return h / Math.max(rect.height, 1);
  }

  function placeHandles() {
    const target = handleTarget();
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

  // Keep gizmos and handles a constant size on screen as the camera moves.
  const unsubFrame = viewport.onFrame(() => {
    placeMove();
    placeRotate();
    placeHandles();
  });
  const unsubStore = store.subscribe(() => { placeHandles(); placeMove(); placeRotate(); });
  placeHandles();
  placeMove();
  placeRotate();

  // ---------- screen-space picking ----------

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

  // Returns { kind: 'gizmo', handle, ... } (edit) | { kind: 'rotate', part, ... } (pose)
  //       | { kind: 'handle', end, ... } | { kind: 'body', ... } | null
  function hitTest(clientX, clientY) {
    const mode = store.getMode();
    if (mode === 'edit') {
      const aim = handleTarget();
      if (aim) {
        const handle = moveGizmo.pick(clientX, clientY, toScreen);
        if (handle) return { kind: 'gizmo', handle, armId: aim.arm.id, boneId: aim.bone.id };
        for (const end of ['head', 'tail']) {
          const s = toScreen(aim.bone[end]);
          if (Math.hypot(clientX - s.x, clientY - s.y) <= HANDLE_PX) {
            return { kind: 'handle', end, armId: aim.arm.id, boneId: aim.bone.id };
          }
        }
      }
    } else if (mode === 'pose') {
      const aim = poseTarget();
      if (aim) {
        const part = rotateGizmo.pick(clientX, clientY, toScreen);
        if (part) return { kind: 'rotate', part, armId: aim.arm.id, boneId: aim.bone.id };
      }
    }
    // Bones of the active armature (body hit, nearest first).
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

  function ndcOf(clientX, clientY) {
    const r = container.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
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

  function startDrag(hit, e) {
    const mode = store.getMode();
    // Object mode: never intercept, so the camera and tap-to-select keep working.
    if (mode === 'object') return false;
    if (hit.kind === 'gizmo' && mode !== 'edit') return false;
    if (hit.kind === 'handle' && mode !== 'edit') return false;
    if (hit.kind === 'rotate' && mode !== 'pose') return false;

    const sel = store.getSelection();
    if (sel.activeBoneId !== hit.boneId || sel.armatureId !== hit.armId) {
      store.selectBone(hit.armId, hit.boneId);
    }
    // In pose mode a body touch only selects the bone; the camera keeps the gesture.
    if (hit.kind === 'body' && mode === 'pose') return false;

    const arm = currentArm(hit.armId);
    const bone = arm.bones.find((b) => b.id === hit.boneId);

    if (hit.kind === 'gizmo') {
      const session = moveGizmo.begin(hit.handle, rayAt(e.clientX, e.clientY), viewNormal());
      if (!session) return false;
      drag = { kind: 'move-gizmo', armId: hit.armId, boneId: hit.boneId, session, gesture: `drag-${++gestureSeq}` };
    } else if (hit.kind === 'rotate') {
      const session = rotateGizmo.begin(hit.part, rayAt(e.clientX, e.clientY), { x: e.clientX, y: e.clientY });
      if (!session) return false;
      drag = { kind: 'turn', armId: hit.armId, boneId: hit.boneId, session, gesture: `drag-${++gestureSeq}` };
    } else if (hit.kind === 'handle') {
      const origin = bone[hit.end];
      drag = { kind: 'endpoint', end: hit.end, armId: hit.armId, boneId: hit.boneId, origin, gesture: `drag-${++gestureSeq}` };
    } else if (mode === 'edit') {
      const mid = vscale(vadd(bone.head, bone.tail), 0.5);
      const start = planePoint(e.clientX, e.clientY, mid);
      if (!start) return false;
      drag = { kind: 'move', armId: hit.armId, boneId: hit.boneId, origin: start, last: start, gesture: `drag-${++gestureSeq}` };
    } else {
      return false;
    }
    return true;
  }

  function updateDrag(e) {
    if (!drag) return;
    try {
      if (drag.kind === 'endpoint') {
        const p = planePoint(e.clientX, e.clientY, drag.origin);
        if (!p) return;
        store.setBonePoints(drag.armId, drag.boneId, { [drag.end]: p }, drag.gesture);
      } else if (drag.kind === 'move') {
        const p = planePoint(e.clientX, e.clientY, drag.origin);
        if (!p) return;
        const delta = vsub(p, drag.last);
        drag.last = p;
        if (vlen(delta) > 0) store.moveBone(drag.armId, drag.boneId, delta, drag.gesture);
      } else if (drag.kind === 'move-gizmo') {
        const delta = moveGizmo.update(drag.session, rayAt(e.clientX, e.clientY));
        if (delta) store.moveBone(drag.armId, drag.boneId, delta, drag.gesture);
      } else if (drag.kind === 'turn') {
        const res = rotateGizmo.update(drag.session, rayAt(e.clientX, e.clientY), e.clientX, e.clientY);
        if (!res) return;
        // Read the current armature each time, so every step builds on the pose the store holds.
        const arm = currentArm(drag.armId);
        const solved = solveArmature(arm);
        if (res.kind === 'turn') {
          store.setPoseTransform(drag.armId, drag.boneId, turnedPose(arm, drag.boneId, res.rd, solved), drag.gesture);
        } else {
          store.setPivot(drag.armId, drag.boneId, movedPivot(arm, drag.boneId, res.delta, solved), drag.gesture);
        }
      }
    } catch (err) {
      // An invalid move (e.g. zero length) is ignored; the bone keeps its last valid shape.
    }
  }

  function endDrag() {
    if (!drag) return;
    if (drag.kind === 'move-gizmo') moveGizmo.end();
    if (drag.kind === 'turn') rotateGizmo.end();
    // apply the last pending position before the gesture closes
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (pendingMove) updateDrag(pendingMove);
    pendingMove = null;
    drag = null;
    store.endGesture();
    viewport.controls.enabled = true;
  }

  // Capture phase: runs before OrbitControls sees the pointer, so a bone drag never rotates the camera.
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
      scene.remove(handleGroup);
      handleGeo.dispose();
      handleMat.head.dispose();
      handleMat.tail.dispose();
    },
    // exposed for tests
    _hitTest: hitTest
  };
}
