// Rotate gizmo, in the style of Nomad Sculpt's transform gizmo, for bones.
//
// Parts (all drawn at the bone's pivot):
//   'x' 'y' 'z'  coloured rings, each turns the bone around its world axis
//   'view'       orange outer ring, turns the bone around the axis pointing at the viewer
//   'free'       central sphere, turns the bone freely with the drag (trackball)
//   'pivot'      small red dot, drags the pivot (the bone itself does not move)
//
// While a ring is dragged, the other parts hide, a yellow arc shows the swept angle,
// and a white dot follows the finger on the ring. This module only draws and computes
// the pointer's effect; direct.js applies the result to the store.

import * as THREE from 'three';
import { rayPlaneHit, distanceToSegment, dot, sub, add, scale } from './geometry.js';
import { axisTurn, freeTurn } from './rotate-math.js';

export const AXIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
// Ring basis: e1 x e2 = axis, so a positive angle is a right-hand turn about the axis.
const BASIS = { x: { e1: [0, 1, 0], e2: [0, 0, 1] }, y: { e1: [0, 0, 1], e2: [1, 0, 0] }, z: { e1: [1, 0, 0], e2: [0, 1, 0] } };
const COLOR = { x: 0xe0555a, y: 0x5cc96a, z: 0x5a8ff0, view: 0xf08a3c, free: 0xf2f2f2, pivot: 0xff4d6d };
const ACTIVE = 0xffd23f;
const SAMPLES = 96;
const OUTER_RADIUS = 1.25;
const EDGE_ON = 0.12;          // a ring this close to edge-on cannot be grabbed (its angle is unstable)

export const DEFAULT_ROTATE_STYLE = {
  sizePx: 78,       // ring radius on screen
  thickness: 1,     // multiplier for ring and arc thickness
  opacity: 0.95,
  hitPx: 22,        // touch radius for rings
  freeHitPx: 18,    // touch radius for the centre sphere
  pivotHitPx: 14    // touch radius for the pivot dot
};

export function createRotateGizmo({ scene }) {
  const style = { ...DEFAULT_ROTATE_STYLE };
  const group = new THREE.Group();
  group.name = 'RotateGizmo';
  group.visible = false;
  scene.add(group);

  let center = [0, 0, 0];
  let unitsPerPx = 0;
  let camRight = [1, 0, 0];
  let camUp = [0, 1, 0];
  let toward = [0, 0, 1];
  let activeId = null;
  let arcMesh = null;
  let touchDot = null;

  const matOf = (color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: style.opacity, depthTest: false, side: THREE.DoubleSide });
  const basisMatrix = (e1, e2, axis) => new THREE.Matrix4().makeBasis(new THREE.Vector3(...e1), new THREE.Vector3(...e2), new THREE.Vector3(...axis));
  const innerRadius = () => 1 - 0.03 * style.thickness;

  // Rings
  const rings = {};
  for (const k of ['x', 'y', 'z']) {
    const mat = matOf(COLOR[k]);
    const mesh = new THREE.Mesh(new THREE.RingGeometry(innerRadius(), 1, SAMPLES), mat);
    mesh.quaternion.setFromRotationMatrix(basisMatrix(BASIS[k].e1, BASIS[k].e2, AXIS[k]));
    mesh.renderOrder = 30;
    mesh.name = `Rotate-${k}`;
    group.add(mesh);
    rings[k] = { mesh, mat, base: COLOR[k] };
  }
  // Outer ring (faces the viewer; its basis is updated from the camera every show())
  const viewMat = matOf(COLOR.view);
  const viewMesh = new THREE.Mesh(new THREE.RingGeometry(OUTER_RADIUS - 0.03 * style.thickness, OUTER_RADIUS, SAMPLES), viewMat);
  viewMesh.name = 'Rotate-view';
  viewMesh.renderOrder = 30;
  group.add(viewMesh);
  rings.view = { mesh: viewMesh, mat: viewMat, base: COLOR.view };

  // Free sphere and pivot dot
  const freeMat = matOf(COLOR.free);
  freeMat.opacity = 0.35;
  const freeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), freeMat);
  freeMesh.name = 'Rotate-free';
  freeMesh.renderOrder = 31;
  group.add(freeMesh);
  const pivotMat = matOf(COLOR.pivot);
  const pivotMesh = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), pivotMat);
  pivotMesh.name = 'Rotate-pivot';
  pivotMesh.renderOrder = 32;
  group.add(pivotMesh);
  const parts = { free: { mesh: freeMesh, mat: freeMat, base: COLOR.free, baseOpacity: 0.35 }, pivot: { mesh: pivotMesh, mat: pivotMat, base: COLOR.pivot, baseOpacity: style.opacity } };

  function setColours() {
    for (const [id, p] of Object.entries({ ...rings, ...parts })) {
      const isActive = activeId === id;
      p.mat.color.setHex(isActive ? ACTIVE : p.base);
      p.mat.opacity = isActive ? 0.9 : (p.baseOpacity ?? style.opacity);
      p.mesh.visible = activeId == null || isActive;
    }
    if (activeId === 'free') freeMat.opacity = 0.6;
  }

  // Yellow arc from the drag's start angle, plus the white dot where the finger is on the ring.
  function setArc(id, start, swept) {
    if (arcMesh) {
      group.remove(arcMesh);
      arcMesh.geometry.dispose();
      arcMesh.material.dispose();
      arcMesh = null;
    }
    if (!id || id === 'free' || id === 'pivot' || !rings[id]) return;
    const r = id === 'view' ? OUTER_RADIUS : 1;
    const thetaStart = swept >= 0 ? start : start + swept;
    const thetaLength = Math.min(Math.abs(swept), Math.PI * 2);
    const geo = new THREE.RingGeometry(r - 0.03 * style.thickness * 1.6, r, Math.max(8, Math.round(SAMPLES * (thetaLength / (Math.PI * 2)) + 8)), 1, thetaStart, Math.max(thetaLength, 1e-4));
    const mat = new THREE.MeshBasicMaterial({ color: ACTIVE, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide });
    arcMesh = new THREE.Mesh(geo, mat);
    arcMesh.renderOrder = 33;
    const b = id === 'view' ? { e1: camRight, e2: camUp, axis: toward } : { e1: BASIS[id].e1, e2: BASIS[id].e2, axis: AXIS[id] };
    arcMesh.quaternion.setFromRotationMatrix(basisMatrix(b.e1, b.e2, b.axis));
    group.add(arcMesh);
  }

  function setTouchDot(id, angle) {
    if (!touchDot) {
      touchDot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
      touchDot.renderOrder = 34;
      group.add(touchDot);
    }
    if (!id) { touchDot.visible = false; return; }
    const b = id === 'view' ? { e1: camRight, e2: camUp } : BASIS[id];
    const r = id === 'view' ? OUTER_RADIUS : 1;
    const p = add(scale(b.e1, r * Math.cos(angle)), scale(b.e2, r * Math.sin(angle)));
    touchDot.position.set(...p);
    touchDot.visible = true;
  }

  // Place the gizmo for the current frame. `frame` = { center, worldPerPx, camRight, camUp, toward }.
  function show(frame) {
    center = frame.center.slice();
    unitsPerPx = frame.worldPerPx;
    camRight = frame.camRight;
    camUp = frame.camUp;
    toward = frame.toward;
    group.visible = true;
    group.position.set(...center);
    group.scale.setScalar(style.sizePx * unitsPerPx);
    viewMesh.quaternion.setFromRotationMatrix(basisMatrix(camRight, camUp, toward));
    setColours();
  }

  function hide() {
    group.visible = false;
    activeId = null;
    setArc(null);
    setTouchDot(null);
  }

  function setStyle(partial) {
    Object.assign(style, partial);
    for (const p of [...Object.values(rings), ...Object.values(parts)]) p.mat.opacity = p.baseOpacity ?? style.opacity;
  }

  // Screen-space picking. Priority: pivot, then the centre, then the rings (closest one wins).
  function pick(clientX, clientY, toScreen) {
    if (!group.visible) return null;
    const p = { x: clientX, y: clientY };
    const S = style.sizePx * unitsPerPx;
    const pivotS = toScreen(center);
    if (Math.hypot(p.x - pivotS.x, p.y - pivotS.y) <= style.pivotHitPx) return 'pivot';
    if (Math.hypot(p.x - pivotS.x, p.y - pivotS.y) <= style.freeHitPx) return 'free';
    let best = null;
    for (const k of ['x', 'y', 'z', 'view']) {
      if (k !== 'view' && Math.abs(dot(AXIS[k], toward)) < EDGE_ON) continue;
      const d = ringDistance(k, p, S, toScreen);
      if (d <= style.hitPx && (!best || d < best.d)) best = { k, d };
    }
    return best ? best.k : null;
  }

  function ringDistance(k, p, S, toScreen) {
    const b = k === 'view' ? { e1: camRight, e2: camUp } : BASIS[k];
    const R = k === 'view' ? OUTER_RADIUS : 1;
    let best = Infinity;
    let prev = null;
    for (let i = 0; i <= SAMPLES; i++) {
      const t = (i / SAMPLES) * Math.PI * 2;
      const world = add(center, scale(add(scale(b.e1, Math.cos(t)), scale(b.e2, Math.sin(t))), R * S));
      const s = toScreen(world);
      if (prev) best = Math.min(best, distanceToSegment(p, prev, s));
      prev = s;
    }
    return best;
  }

  // Start a drag. `ray` is {origin, dir} arrays; `pointer` is {x, y} in client pixels.
  function begin(id, ray, pointer) {
    if (id === 'pivot') {
      const hit = rayPlaneHit(ray.origin, ray.dir, center, toward);
      if (!hit) return null;
      activeId = id;
      setColours();
      return { id, c: center.slice(), last: hit };
    }
    if (id === 'free') {
      activeId = id;
      setColours();
      return { id, lastX: pointer.x, lastY: pointer.y };
    }
    const b = id === 'view' ? { e1: camRight, e2: camUp, axis: toward } : { e1: BASIS[id].e1, e2: BASIS[id].e2, axis: AXIS[id] };
    const hit = rayPlaneHit(ray.origin, ray.dir, center, b.axis);
    if (!hit) return null;
    const v = sub(hit, center);
    const angle = Math.atan2(dot(v, b.e2), dot(v, b.e1));
    activeId = id;
    setColours();
    setArc(id, angle, 0);
    return { id, basis: b, start: angle, last: angle, swept: 0 };
  }

  // Returns what the drag did since the last update:
  //   { kind: 'turn', rd }     rotate the bone by the world rotation rd (quaternion) about its pivot
  //   { kind: 'pivot', delta } move the pivot by a world delta; the bone does not move
  //   null                     nothing changed
  function update(session, ray, clientX, clientY) {
    if (!session) return null;
    if (session.id === 'pivot') {
      const hit = rayPlaneHit(ray.origin, ray.dir, session.c, toward);
      if (!hit) return null;
      const delta = sub(hit, session.last);
      session.last = hit;
      session.c = add(session.c, delta);
      center = session.c.slice();
      return { kind: 'pivot', delta };
    }
    if (session.id === 'free') {
      const dx = clientX - session.lastX;
      const dy = clientY - session.lastY;
      session.lastX = clientX;
      session.lastY = clientY;
      if (dx === 0 && dy === 0) return null;
      return { kind: 'turn', rd: freeTurn(dx, dy, camRight, camUp) };
    }
    const { basis: b } = session;
    const hit = rayPlaneHit(ray.origin, ray.dir, center, b.axis);
    if (!hit) return null;
    const v = sub(hit, center);
    const angle = Math.atan2(dot(v, b.e2), dot(v, b.e1));
    let d = angle - session.last;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    session.last = angle;
    session.swept += d;
    setArc(session.id, session.start, session.swept);
    setTouchDot(session.id, angle);
    if (Math.abs(d) < 1e-12) return null;
    return { kind: 'turn', rd: axisTurn(b.axis, d) };
  }

  function end() {
    activeId = null;
    setArc(null);
    setTouchDot(null);
    setColours();
  }

  function dispose() {
    scene.remove(group);
    for (const p of [...Object.values(rings), ...Object.values(parts)]) {
      p.mesh.geometry.dispose();
      p.mat.dispose();
    }
    viewMesh.geometry.dispose();
    freeMesh.geometry.dispose();
    pivotMesh.geometry.dispose();
    if (arcMesh) { arcMesh.geometry.dispose(); arcMesh.material.dispose(); }
    if (touchDot) { touchDot.geometry.dispose(); touchDot.material.dispose(); }
    viewMat.dispose();
  }

  return {
    show, hide, setStyle, pick, begin, update, end, dispose,
    get style() { return style; },
    get visible() { return group.visible; }
  };
}
