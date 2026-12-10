// Classic bone manipulation (the system before the Nomad gizmo). Used when the "gizmo" option is off.
// Kept exactly as it was before the gizmo work; only the export name differs.
// Direct manipulation of bones with one finger.
//
// The active armature's selected bone shows two handles (head and tail). On touch:
//   - drag a handle        -> moves that endpoint (changes the bone's shape/direction)
//   - drag the bone body   -> edit mode: moves the whole bone; pose mode: rotates it
// Anything not touching a bone or handle is left to the camera (OrbitControls).
// Hit tests use screen-space distance, so thin bones and small handles are still
// easy to hit with a finger. Each drag is one undo step (store gesture key).

import * as THREE from 'three';
import { vsub, vadd, vscale, vlen } from './math.js';
import { solveArmature } from './skeleton.js';
import { turnedPoseAbout } from '../gizmo/rotate-math.js';
import { qFromAxisAngle } from './math.js';

const HANDLE_PX = 26;   // hit radius around a handle, in CSS pixels
const BODY_PX = 22;     // hit distance from the bone's centre line
const HANDLE_RADIUS_PX = 9;   // drawn handle radius on screen

export function createClassicManipulation({ viewport, store, container, shouldHandle = () => true, onSelect }) {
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

  let drag = null;       // active gesture
  let pointers = 0;      // active pointer count (pinch cancels a drag)
  let gestureSeq = 0;

  // The bone we show handles for: the selected bone of the active armature, edit mode only.
  function handleTarget() {
    if (store.getMode() !== 'edit') return null;
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return null;
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    const bone = arm?.bones.find((b) => b.id === sel.activeBoneId);
    return bone ? { arm, bone } : null;
  }

  // Screen-space size of one pixel at a world point (perspective camera).
  function worldPerPixel(point) {
    const rect = container.getBoundingClientRect();
    const dist = camera.position.distanceTo(new THREE.Vector3(...point));
    const h = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
    return h / Math.max(rect.height, 1);
  }

  // Ends of a bone where it is drawn (with the pose applied).
  function posedEnds(arm, bone) {
    return solveArmature(arm).get(bone.id).posed;
  }
  function middleOf(posed) {
    return vscale(vadd(posed.head, posed.tail), 0.5);
  }

  function placeHandles() {
    const target = handleTarget();
    if (!target) {
      headMesh.visible = tailMesh.visible = false;
      return;
    }
    const posed = posedEnds(target.arm, target.bone);
    for (const [mesh, p] of [[headMesh, posed.head], [tailMesh, posed.tail]]) {
      mesh.visible = true;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(p));
    }
  }

  // Keep handles a constant size on screen as the camera moves.
  const unsubFrame = viewport.onFrame(() => {
    if (headMesh.visible) {
      const target = handleTarget();
      if (target) {
        const posed = posedEnds(target.arm, target.bone);
        headMesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(posed.head));
        tailMesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(posed.tail));
      }
    }
  });
  const unsubStore = store.subscribe(() => placeHandles());
  placeHandles();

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

  // Returns { kind: 'handle', end: 'head'|'tail', armId, boneId } | { kind: 'body', ... } | null
  function hitTest(clientX, clientY) {
    // In edit mode every joint of the active armature can be grabbed: the selected bone first, then the rest.
    // A press on a joint of another bone selects that bone and moves the joint (it does not move the whole bone).
    if (store.getMode() === 'edit') {
      const sel = store.getSelection();
      const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
      if (arm) {
        const ordered = [...arm.bones].sort((x, y) => (x.id === sel.activeBoneId ? -1 : y.id === sel.activeBoneId ? 1 : 0));
        for (const bone of ordered) {
          const posed = posedEnds(arm, bone);
          for (const end of ['head', 'tail']) {
            const s = toScreen(posed[end]);
            if (Math.hypot(clientX - s.x, clientY - s.y) <= HANDLE_PX) {
              return { kind: 'handle', end, armId: arm.id, boneId: bone.id };
            }
          }
        }
      }
    }
    // Bones of the active armature (body hit, nearest first).
    const sel = store.getSelection();
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    if (!arm) return null;
    let best = null;
    const solved = solveArmature(arm);
    for (const bone of arm.bones) {
      const p = solved.get(bone.id).posed;
      const a = toScreen(p.head), b = toScreen(p.tail);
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
    if (hit.kind === 'handle' && mode !== 'edit') return false;

    const sel = store.getSelection();
    if (sel.activeBoneId !== hit.boneId || sel.armatureId !== hit.armId) {
      store.selectBone(hit.armId, hit.boneId);
    }
    const arm = store.getState().armatures.find((a) => a.id === hit.armId);
    const bone = arm.bones.find((b) => b.id === hit.boneId);

    if (hit.kind === 'handle') {
      // The joint follows the finger by the same amount; the rest point shifts accordingly.
      // The joint is where it is drawn (posed). The solver keeps the far end and linked bones in place.
      const origin = posedEnds(arm, bone)[hit.end];
      const startPlane = planePoint(e.clientX, e.clientY, origin);
      if (!startPlane) return false;
      drag = { kind: 'endpoint', end: hit.end, armId: hit.armId, boneId: hit.boneId, origin, startPlane, gesture: `drag-${++gestureSeq}` };
    } else if (mode === 'edit') {
      const mid = middleOf(posedEnds(arm, bone));
      const start = planePoint(e.clientX, e.clientY, mid);
      if (!start) return false;
      drag = { kind: 'move', armId: hit.armId, boneId: hit.boneId, origin: start, last: start, gesture: `drag-${++gestureSeq}` };
    } else if (mode === 'pose') {
      drag = { kind: 'rotate', armId: hit.armId, boneId: hit.boneId, lastX: e.clientX, lastY: e.clientY, gesture: `drag-${++gestureSeq}` };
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
        // The joint moves by the finger's movement since the press.
        const target = vadd(drag.origin, vsub(p, drag.startPlane));
        store.dragJoint(drag.armId, drag.boneId, drag.end, target, drag.gesture);
      } else if (drag.kind === 'move') {
        const p = planePoint(e.clientX, e.clientY, drag.origin);
        if (!p) return;
        const delta = vsub(p, drag.last);
        drag.last = p;
        if (vlen(delta) > 0) store.moveBone(drag.armId, drag.boneId, delta, drag.gesture);
      } else if (drag.kind === 'rotate') {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        const bone = store.getState().armatures.find((a) => a.id === drag.armId).bones.find((b) => b.id === drag.boneId);
        const cur = bone.pose || [0, 0, 0];
        // The bone's tip follows the finger. The finger's movement is turned into world units at the bone's
        // depth, so the tip moves about as far as the finger does. Only the part of that movement across the
        // bone counts: a finger moving along the bone's own line turns nothing. The bone turns about its head.
        const arm = store.getState().armatures.find((a) => a.id === drag.armId);
        const solved = solveArmature(arm);
        const p = solved.get(drag.boneId).posed;
        const k = worldPerPixel(p.tail);
        const m = camera.matrixWorld.elements;
        const v = [0, 1, 2].map((i) => (m[i] * dx - m[4 + i] * dy) * k);
        const b = vsub(p.tail, p.head);
        const bl = vlen(b);
        if (bl < 1e-9) return;
        const bh = vscale(b, 1 / bl);
        const along = v[0] * bh[0] + v[1] * bh[1] + v[2] * bh[2];
        const perp = vsub(v, vscale(bh, along));
        const pl = vlen(perp);
        if (pl < 1e-12) return;
        const c = [bh[1] * perp[2] - bh[2] * perp[1], bh[2] * perp[0] - bh[0] * perp[2], bh[0] * perp[1] - bh[1] * perp[0]];
        const axis = vscale(c, 1 / pl);
        const rd = qFromAxisAngle(axis, pl / bl);
        store.setPoseTransform(drag.armId, drag.boneId, turnedPoseAbout(arm, drag.boneId, rd, p.head, solved), drag.gesture);
      }
    } catch (err) {
      // An invalid move (e.g. zero length) is ignored; the bone keeps its last valid shape.
    }
  }

  function endDrag() {
    if (!drag) return;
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
      scene.remove(handleGroup);
      handleGeo.dispose();
      handleMat.head.dispose();
      handleMat.tail.dispose();
    },
    // exposed for tests
    _hitTest: hitTest
  };
}
