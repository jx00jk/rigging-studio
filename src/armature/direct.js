// Direct manipulation of bones with one finger.
//
// The active armature's selected bone shows two handles (head and tail). On touch:
//   - drag a handle        -> moves that endpoint (changes the bone's shape/direction)
//   - drag the bone body   -> edit mode: moves the whole bone; pose mode: rotates it
// Anything not touching a bone or handle is left to the camera (OrbitControls).
// Hit tests use screen-space distance, so thin bones and small handles are still
// easy to hit with a finger. Each drag is one undo step (store gesture key).

import * as THREE from 'three';
import { vsub, vadd, vscale, vlen, qFromTo, qrotate } from './math.js';
import { solveArmature } from './skeleton.js';

const HANDLE_PX = 26;   // hit radius around a handle, in CSS pixels
const BODY_PX = 22;     // hit distance from the bone's centre line
const HANDLE_RADIUS_PX = 9;   // drawn handle radius on screen
const POSE_DEG_PER_PX = 0.5;  // pose-mode rotation speed
const RING_PX = 46;           // rotation ring radius on screen (smaller so it does not cover the limb)
const RING_HIT_PX = 16;       // touch distance that grabs a ring
const RING_SAMPLES = 96;
const RING_COLORS = [0xe0555a, 0x5cc96a, 0x5a8ff0];  // X red, Y green, Z blue, as in Blender/Nomad
const ARROW_PX = 64;          // move-arrow length on screen
const ARROW_HIT_PX = 14;      // touch distance that grabs an arrow
const RING_EDGE_ON = 0.2;     // rings seen almost edge-on cannot be dragged (their angle is unstable)
const RING_MAX_STEP_DEG = 25; // largest rotation applied per pointer update (guards against jumps)
const SCALE_PX = 13;          // scale handle radius on screen (orange, at the bone's centre)
const SCALE_HIT_PX = 26;      // touch distance that grabs the scale handle
const SCALE_COLOR = 0xf08a3c;
const MIN_SCALE = 0.1;        // a bone never shrinks below 10% of its size on a single drag

export function createDirectManipulation({ viewport, store, container, shouldHandle = () => true, onSelect }) {
  const camera = viewport.camera;
  const scene = viewport.scene;
  // Active gizmo tool: 'move' (edit mode arrows), 'rotate' (pose mode rings), 'scale' (edit mode scale handle).
  let tool = 'move';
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

  // ---------- rotation rings (pose mode) ----------
  // Three rings around the selected bone's joint, one per pose axis (X, Y, Z of the bone's rest frame).
  // Dragging a ring turns the bone around that axis only, like a gizmo.
  const ringGroup = new THREE.Group();
  ringGroup.name = 'PoseRings';
  scene.add(ringGroup);
  const ringGeo = new THREE.TorusGeometry(1, 0.018, 8, 96);  // thin line, like Nomad's rings
  const rings = [0, 1, 2].map((k) => {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: RING_COLORS[k], depthTest: false, transparent: true, opacity: 0.9 }));
    m.name = `PoseRing-${k}`;
    m.renderOrder = 29;
    m.visible = false;
    ringGroup.add(m);
    return m;
  });

  // ---------- move arrows (edit mode) ----------
  // Three arrows at the bone's centre, one per world axis. Dragging an arrow slides the whole bone along it.
  const arrowGroup = new THREE.Group();
  arrowGroup.name = 'MoveArrows';
  scene.add(arrowGroup);
  const shaftGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.8, 8);
  const tipGeo = new THREE.ConeGeometry(0.075, 0.2, 10);
  const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const arrows = AXES.map((axis, k) => {
    const mat = new THREE.MeshBasicMaterial({ color: RING_COLORS[k], depthTest: false, transparent: true, opacity: 0.95 });
    const g = new THREE.Group();
    g.name = `MoveArrow-${k}`;
    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.position.y = 0.4;
    const tip = new THREE.Mesh(tipGeo, mat);
    tip.position.y = 0.9;
    g.add(shaft, tip);
    g.renderOrder = 29;
    g.visible = false;
    g.userData.axis = axis;
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...axis));
    arrowGroup.add(g);
    return g;
  });

  function arrowTarget() {
    if (store.getMode() !== 'edit' || tool !== 'move') return null;
    return handleTarget();
  }

  function placeArrows() {
    const target = arrowTarget();
    if (!target) {
      for (const a of arrows) a.visible = false;
      return;
    }
    const mid = vscale(vadd(target.bone.head, target.bone.tail), 0.5);
    const len = ARROW_PX * worldPerPixel(mid);
    for (const a of arrows) {
      a.visible = true;
      a.position.set(...mid);
      a.scale.setScalar(len);
    }
  }

  // Closest point on the world axis line (through `origin`, direction `dir`) to the pointer's ray.
  // Returns the scalar position along the axis, or null if the ray is parallel to the axis.
  function axisParam(clientX, clientY, origin, dir) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndcOf(clientX, clientY), camera);
    const u = ray.ray.direction;
    const v = new THREE.Vector3(...dir);
    const w0 = new THREE.Vector3().subVectors(ray.ray.origin, new THREE.Vector3(...origin));
    const b = u.dot(v), c = v.dot(v), d = u.dot(w0), e = v.dot(w0);
    const denom = c - b * b;      // a = u.u = 1
    if (Math.abs(denom) < 1e-9) return null;
    return (e - b * d) / denom;
  }

  // Axis k of the pose rotation, in world space: parent's posed rotation * bone's rest rotation.
  function poseAxes(arm, bone) {
    const solved = solveArmature(arm);
    const me = solved.get(bone.id);
    const parentQ = bone.parent != null && solved.get(bone.parent)
      ? quatOf(solved.get(bone.parent).matrix)
      : [0, 0, 0, 1];
    const dir = vsub(me.local.tail, me.local.head);
    const restQ = qFromTo([0, 1, 0], dir.some((v) => v !== 0) ? dir : [0, 1, 0]);
    const base = (v) => qrotate(parentQ, qrotate(restQ, v));
    return [base([1, 0, 0]), base([0, 1, 0]), base([0, 0, 1])];
  }

  function quatOf(matrix) {
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(matrix));
    return [q.x, q.y, q.z, q.w];
  }

  // Two unit vectors spanning the ring's plane, right-handed with the axis: (e1 x e2 = axis).
  function ringBasis(axis) {
    const a = new THREE.Vector3(...axis).normalize();
    const ref = Math.abs(a.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const e1 = new THREE.Vector3().crossVectors(ref, a).normalize();
    const e2 = new THREE.Vector3().crossVectors(a, e1);
    return { a, e1, e2 };
  }

  function poseTarget() {
    if (store.getMode() !== 'pose') return null;
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return null;
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    const bone = arm?.bones.find((b) => b.id === sel.activeBoneId);
    return bone ? { arm, bone } : null;
  }

  // Scale handle (scale tool): an orange sphere at the bone's centre. Dragging it along the bone stretches or shrinks the bone.
  const scaleMat = new THREE.MeshBasicMaterial({ color: SCALE_COLOR, depthTest: false, transparent: true, opacity: 0.95 });
  const scaleMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), scaleMat);
  scaleMesh.name = 'ScaleHandle';
  scaleMesh.renderOrder = 31;
  scaleMesh.visible = false;
  scene.add(scaleMesh);

  function placeScale() {
    const target = handleTarget();
    if (!target || tool !== 'scale') {
      scaleMesh.visible = false;
      return;
    }
    const mid = vscale(vadd(target.bone.head, target.bone.tail), 0.5);
    scaleMesh.visible = true;
    scaleMesh.position.set(...mid);
    scaleMesh.scale.setScalar(SCALE_PX * worldPerPixel(mid));
  }

  function placeRings() {
    const target = poseTarget();
    if (!target) {
      for (const r of rings) r.visible = false;
      return;
    }
    const { arm, bone } = target;
    const axes = poseAxes(arm, bone);
    const radius = RING_PX * worldPerPixel(bone.head);
    rings.forEach((ring, k) => {
      const { a } = ringBasis(axes[k]);
      // A ring seen edge-on collapses into a flat bar and its angle is unstable: hide it instead.
      ring.visible = !ringEdgeOn(k, target);
      ring.position.set(...bone.head);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), a);
      ring.scale.setScalar(radius);
    });
  }

  // True when the ring's plane is nearly parallel to the view direction.
  function ringEdgeOn(k, target) {
    const axis = new THREE.Vector3(...poseAxes(target.arm, target.bone)[k]).normalize();
    const view = new THREE.Vector3();
    camera.getWorldDirection(view);
    return Math.abs(axis.dot(view)) < RING_EDGE_ON;
  }

  // Screen-space distance from the pointer to ring k (sampled outline).
  function ringDistance(k, clientX, clientY, target) {
    const axes = poseAxes(target.arm, target.bone);
    const { a, e1, e2 } = ringBasis(axes[k]);
    const r = RING_PX * worldPerPixel(target.bone.head);
    const c = new THREE.Vector3(...target.bone.head);
    let best = Infinity;
    for (let i = 0; i < RING_SAMPLES; i++) {
      const t = (i / RING_SAMPLES) * Math.PI * 2;
      const p = c.clone().addScaledVector(e1, Math.cos(t) * r).addScaledVector(e2, Math.sin(t) * r);
      const s = toScreen([p.x, p.y, p.z]);
      best = Math.min(best, Math.hypot(clientX - s.x, clientY - s.y));
    }
    return best;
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

  // Keep handles a constant size on screen as the camera moves.
  const unsubFrame = viewport.onFrame(() => {
    const arrowAim = arrowTarget();
    if (arrowAim) {
      const len = ARROW_PX * worldPerPixel(vscale(vadd(arrowAim.bone.head, arrowAim.bone.tail), 0.5));
      for (const a of arrows) a.scale.setScalar(len);
    }
    const ringTarget = poseTarget();
    if (ringTarget) {
      const r = RING_PX * worldPerPixel(ringTarget.bone.head);
      for (const ring of rings) {
        ring.position.set(...ringTarget.bone.head);
        ring.scale.setScalar(r);
      }
    }
    if (scaleMesh.visible) {
      const st = handleTarget();
      if (st) scaleMesh.scale.setScalar(SCALE_PX * worldPerPixel(vscale(vadd(st.bone.head, st.bone.tail), 0.5)));
    }
    if (headMesh.visible) {
      const target = handleTarget();
      if (target) {
        const { bone } = target;
        headMesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(bone.head));
        tailMesh.scale.setScalar(HANDLE_RADIUS_PX * worldPerPixel(bone.tail));
      }
    }
  });
  const unsubStore = store.subscribe(() => { placeHandles(); placeRings(); placeArrows(); placeScale(); });
  placeHandles();
  placeRings();
  placeArrows();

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
    const aim = arrowTarget();
    if (aim) {
      const mid = vscale(vadd(aim.bone.head, aim.bone.tail), 0.5);
      const len = ARROW_PX * worldPerPixel(mid);
      let best = null;
      for (let k = 0; k < 3; k++) {
        const a = toScreen(mid);
        const tip = toScreen(vadd(mid, vscale(AXES[k], len)));
        const d = distToSegment(clientX, clientY, a, tip);
        if (d <= ARROW_HIT_PX && (!best || d < best.d)) best = { d, k };
      }
      if (best) return { kind: 'arrow', axis: best.k, armId: aim.arm.id, boneId: aim.bone.id };
    }
    const pose = poseTarget();
    if (pose) {
      let best = null;
      for (let k = 0; k < 3; k++) {
        if (ringEdgeOn(k, pose)) continue;
        const d = ringDistance(k, clientX, clientY, pose);
        if (d <= RING_HIT_PX && (!best || d < best.d)) best = { d, k };
      }
      if (best) return { kind: 'ring', axis: best.k, armId: pose.arm.id, boneId: pose.bone.id };
    }
    const target = handleTarget();
    if (target && tool === 'scale') {
      const { arm, bone } = target;
      const mid = vscale(vadd(bone.head, bone.tail), 0.5);
      const s = toScreen(mid);
      if (Math.hypot(clientX - s.x, clientY - s.y) <= SCALE_HIT_PX) {
        return { kind: 'scale', armId: arm.id, boneId: bone.id };
      }
    }
    if (target) {
      const { arm, bone } = target;
      for (const end of ['head', 'tail']) {
        const s = toScreen(bone[end]);
        if (Math.hypot(clientX - s.x, clientY - s.y) <= HANDLE_PX) {
          return { kind: 'handle', end, armId: arm.id, boneId: bone.id };
        }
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

  // Angle of the pointer's ray hit around a ring's centre, measured in the ring's plane.
  function ringAngle(clientX, clientY, center, basis) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndcOf(clientX, clientY), camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(basis.a, new THREE.Vector3(...center));
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const v = hit.sub(new THREE.Vector3(...center));
    return Math.atan2(v.dot(basis.e2), v.dot(basis.e1));
  }

  function startDrag(hit, e) {
    const mode = store.getMode();
    // Object mode: never intercept, so the camera and tap-to-select keep working.
    if (mode === 'object') return false;
    if (hit.kind === 'handle' && mode !== 'edit') return false;
    if (hit.kind === 'ring' && mode !== 'pose') return false;
    if (hit.kind === 'arrow' && mode !== 'edit') return false;

    const sel = store.getSelection();
    if (sel.activeBoneId !== hit.boneId || sel.armatureId !== hit.armId) {
      store.selectBone(hit.armId, hit.boneId);
    }
    const arm = store.getState().armatures.find((a) => a.id === hit.armId);
    const bone = arm.bones.find((b) => b.id === hit.boneId);

    if (hit.kind === 'scale') {
      const mid = vscale(vadd(bone.head, bone.tail), 0.5);
      const dir = vsub(bone.tail, bone.head);
      const len = vlen(dir);
      if (len < 1e-9) return false;
      const unit = vscale(dir, 1 / len);
      const start = axisParam(e.clientX, e.clientY, mid, unit);
      if (start === null) return false;
      drag = { kind: 'scale', armId: hit.armId, boneId: hit.boneId, origin: mid, unit, start, half: len / 2, head0: bone.head.slice(), tail0: bone.tail.slice(), gesture: `drag-${++gestureSeq}` };
    } else if (hit.kind === 'arrow') {
      const mid = vscale(vadd(bone.head, bone.tail), 0.5);
      const dir = AXES[hit.axis];
      const start = axisParam(e.clientX, e.clientY, mid, dir);
      if (start === null) return false;
      drag = { kind: 'arrow', armId: hit.armId, boneId: hit.boneId, axis: hit.axis, origin: mid, last: start, gesture: `drag-${++gestureSeq}` };
    } else if (hit.kind === 'ring') {
      const axis = poseAxes(arm, bone)[hit.axis];
      const basis = ringBasis(axis);
      const center = bone.head.slice();
      const start = ringAngle(e.clientX, e.clientY, center, basis);
      if (start === null) return false;
      drag = { kind: 'ring', armId: hit.armId, boneId: hit.boneId, axis: hit.axis, basis, center, lastAngle: start, gesture: `drag-${++gestureSeq}` };
    } else if (hit.kind === 'handle') {
      const origin = bone[hit.end];
      drag = { kind: 'endpoint', end: hit.end, armId: hit.armId, boneId: hit.boneId, origin, last: origin, gesture: `drag-${++gestureSeq}` };
    } else if (mode === 'edit') {
      const mid = vscale(vadd(bone.head, bone.tail), 0.5);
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
        store.setBonePoints(drag.armId, drag.boneId, { [drag.end]: p }, drag.gesture);
      } else if (drag.kind === 'move') {
        const p = planePoint(e.clientX, e.clientY, drag.origin);
        if (!p) return;
        const delta = vsub(p, drag.last);
        drag.last = p;
        if (vlen(delta) > 0) store.moveBone(drag.armId, drag.boneId, delta, drag.gesture);
      } else if (drag.kind === 'scale') {
        const t = axisParam(e.clientX, e.clientY, drag.origin, drag.unit);
        if (t === null) return;
        // Pointer moves along the bone: each end moves by the same amount, so the bone stretches about its centre.
        const ratio = Math.max(MIN_SCALE, 1 + (t - drag.start) / drag.half);
        const head = vadd(drag.origin, vscale(vsub(drag.head0, drag.origin), ratio));
        const tail = vadd(drag.origin, vscale(vsub(drag.tail0, drag.origin), ratio));
        store.setBonePoints(drag.armId, drag.boneId, { head, tail }, drag.gesture);
      } else if (drag.kind === 'arrow') {
        const t = axisParam(e.clientX, e.clientY, drag.origin, AXES[drag.axis]);
        if (t === null) return;
        const step = t - drag.last;
        drag.last = t;
        if (Math.abs(step) > 0) store.moveBone(drag.armId, drag.boneId, vscale(AXES[drag.axis], step), drag.gesture);
      } else if (drag.kind === 'ring') {
        const angle = ringAngle(e.clientX, e.clientY, drag.center, drag.basis);
        if (angle === null) return;
        let delta = angle - drag.lastAngle;
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        drag.lastAngle = angle;
        const maxStep = (RING_MAX_STEP_DEG * Math.PI) / 180;
        delta = Math.max(-maxStep, Math.min(maxStep, delta));
        const bone = store.getState().armatures.find((a) => a.id === drag.armId).bones.find((b) => b.id === drag.boneId);
        const next = (bone.pose || [0, 0, 0]).slice();
        next[drag.axis] += (delta * 180) / Math.PI;
        store.setPose(drag.armId, drag.boneId, next, drag.gesture);
      } else if (drag.kind === 'rotate') {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        const bone = store.getState().armatures.find((a) => a.id === drag.armId).bones.find((b) => b.id === drag.boneId);
        const cur = bone.pose || [0, 0, 0];
        // horizontal drag turns around the world up axis (Y), vertical drag tilts (X)
        const next = [cur[0] - dy * POSE_DEG_PER_PX, cur[1] + dx * POSE_DEG_PER_PX, cur[2]];
        store.setPose(drag.armId, drag.boneId, next, drag.gesture);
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
      scene.remove(ringGroup);
      scene.remove(arrowGroup);
      shaftGeo.dispose();
      tipGeo.dispose();
      for (const a of arrows) a.children.forEach((m) => m.material.dispose());
      ringGeo.dispose();
      for (const r of rings) r.material.dispose();
      scene.remove(scaleMesh);
      scaleMesh.geometry.dispose();
      scaleMat.dispose();
      scene.remove(handleGroup);
      handleGeo.dispose();
      handleMat.head.dispose();
      handleMat.tail.dispose();
    },
    setTool(next) {
      tool = next;
      placeArrows();
      placeRings();
      placeScale();
    },
    getTool() {
      return tool;
    },
    // exposed for tests
    _hitTest: hitTest
  };
}
