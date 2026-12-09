// Rotate gizmo for bones, in the style of Nomad Sculpt.
//
// Parts (ids):
//   'x' 'y' 'z'  coloured arcs with an arrow: turn the bone around that world axis
//   'view'       dark arc, no arrow: turns the bone around the axis pointing at the viewer
//   'scale'      orange outer ring: scales the bone about its middle (pull out = bigger, in = smaller)
//
// Arcs are drawn as thin tubes, so an arc seen edge-on stays visible and can still be grabbed.
// Arcs facing the viewer fade a little. A part being dragged turns yellow and draws a yellow arc.
//
// This module draws and computes only. direct.js owns the pointer and applies the results.

import * as THREE from 'three';
import { rayPlaneHit, distanceToSegment, dot, sub, add, scale } from './geometry.js';
import { axisTurn } from './rotate-math.js';

export const AXIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
// Ring basis: e1 x e2 = axis, so a positive angle is a right-hand turn about the axis.
const BASIS = { x: { e1: [0, 1, 0], e2: [0, 0, 1] }, y: { e1: [0, 0, 1], e2: [1, 0, 0] }, z: { e1: [1, 0, 0], e2: [0, 1, 0] } };
const COLOR = { x: 0xe0555a, y: 0x5cc96a, z: 0x5a8ff0, view: 0x6f6f6f, scale: 0xc98a5a };
const ACTIVE_COLOR = 0xffd23f;
const DIMMED_OPACITY = 0.2;
const RADIUS = { x: 1, y: 1, z: 1, view: 1, scale: 1.25 };   // in gizmo units
const RING_IDS = ['x', 'y', 'z', 'view', 'scale'];
const ARROW_IDS = ['x', 'y', 'z'];
const TUBE = 0.022;          // arc thickness in gizmo units
const ARC_SEGMENTS = 128;
const MIN_SCALE = 0.1;
const MAX_SCALE = 10;
const MIN_PX = 20;           // pull distance treated as the start of a scale drag

export const DEFAULT_ROTATE_STYLE = {
  sizePx: 78,       // ring radius on screen
  opacity: 0.95,    // arc opacity when idle (faces the viewer fade a little more)
  hitPx: 22         // touch distance that grabs an arc
};

function basisMatrix(e1, e2, axis) {
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(...e1), new THREE.Vector3(...e2), new THREE.Vector3(...axis));
}

export function createRotateGizmo({ scene }) {
  const style = { ...DEFAULT_ROTATE_STYLE };
  const group = new THREE.Group();
  group.name = 'RotateGizmo';
  group.visible = false;
  scene.add(group);

  const torusGeo = {};
  for (const id of RING_IDS) torusGeo[id] = new THREE.TorusGeometry(1, TUBE, 8, ARC_SEGMENTS);
  const coneGeo = new THREE.ConeGeometry(0.07, 0.18, 10);

  const parts = {};   // id -> { mesh, mat, base }
  for (const id of RING_IDS) {
    const mat = new THREE.MeshBasicMaterial({ color: COLOR[id], transparent: true, opacity: style.opacity, depthTest: false });
    const mesh = new THREE.Mesh(torusGeo[id], mat);
    mesh.name = `Rotate-${id}`;
    mesh.renderOrder = 30;
    mesh.scale.setScalar(RADIUS[id]);
    if (ARROW_IDS.includes(id)) {
      // Arrow at the arc's start, pointing along the direction of a positive turn (+y in ring space).
      const arrow = new THREE.Mesh(coneGeo, mat);
      arrow.position.set(1, 0, 0);
      arrow.renderOrder = 30;
      mesh.add(arrow);
    }
    group.add(mesh);
    parts[id] = { mesh, mat, base: COLOR[id] };
  }

  let cur = null;          // last frame: { center, worldPerPx, camRight, camUp, toward }
  let activeId = null;     // part being dragged by this gizmo
  let busy = false;        // a part of the move gizmo is being dragged
  let arcMesh = null;      // yellow arc drawn during a drag

  function basisFor(id, frame) {
    if (id === 'view' || id === 'scale') return { e1: frame.camRight, e2: frame.camUp, axis: frame.toward };
    return { e1: BASIS[id].e1, e2: BASIS[id].e2, axis: AXIS[id] };
  }

  function refreshColours() {
    const engaged = activeId != null || busy;
    for (const id of RING_IDS) {
      const p = parts[id];
      const isActive = id === activeId;
      let opacity = style.opacity;
      if (cur && !isActive) {
        // An arc facing the viewer (its axis points at us) fades a little, but stays visible.
        const facing = Math.abs(dot(basisFor(id, cur).axis, cur.toward));
        opacity *= 1 - 0.4 * facing;
      }
      if (engaged && !isActive) opacity = DIMMED_OPACITY;
      p.mat.color.setHex(isActive ? ACTIVE_COLOR : p.base);
      p.mat.opacity = opacity;
    }
  }

  function clearArc() {
    if (!arcMesh) return;
    group.remove(arcMesh);
    arcMesh.geometry.dispose();
    arcMesh.material.dispose();
    arcMesh = null;
  }

  // Yellow arc from `start` through `swept` radians, drawn in the ring's own plane.
  function drawArc(id, start, swept) {
    clearArc();
    if (!cur || Math.abs(swept) < 1e-6) return;
    const n = Math.max(8, Math.ceil((Math.abs(swept) / (Math.PI * 2)) * ARC_SEGMENTS));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = start + (swept * i) / n;
      pts.push(new THREE.Vector3(Math.cos(t) * RADIUS[id], Math.sin(t) * RADIUS[id], 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, n * 2, TUBE * 1.4, 6, false);
    const mat = new THREE.MeshBasicMaterial({ color: ACTIVE_COLOR, transparent: true, opacity: 0.95, depthTest: false });
    arcMesh = new THREE.Mesh(geo, mat);
    arcMesh.renderOrder = 33;
    const b = basisFor(id, cur);
    arcMesh.quaternion.setFromRotationMatrix(basisMatrix(b.e1, b.e2, b.axis));
    arcMesh.scale.setScalar(1);
    group.add(arcMesh);
  }

  // `frame` = { center, worldPerPx, camRight, camUp, toward }. Called every frame and after edits.
  function show(frame) {
    cur = frame;
    group.visible = true;
    group.position.set(...frame.center);
    group.scale.setScalar(style.sizePx * frame.worldPerPx);
    for (const id of RING_IDS) {
      const b = basisFor(id, frame);
      parts[id].mesh.quaternion.setFromRotationMatrix(basisMatrix(b.e1, b.e2, b.axis));
    }
    refreshColours();
  }

  function hide() {
    group.visible = false;
    activeId = null;
    clearArc();
  }

  function setStyle(partial) {
    Object.assign(style, partial);
    refreshColours();
  }

  function setBusy(on) {
    busy = !!on;
    refreshColours();
  }

  // Screen distance from the pointer to a ring's outline (sampled).
  function ringDistance(id, p, toScreen) {
    const b = basisFor(id, cur);
    const R = RADIUS[id] * style.sizePx * cur.worldPerPx;
    let best = Infinity;
    let prev = null;
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
      const t = (i / ARC_SEGMENTS) * Math.PI * 2;
      const world = add(cur.center, scale(add(scale(b.e1, Math.cos(t)), scale(b.e2, Math.sin(t))), R));
      const s = toScreen(world);
      if (prev) best = Math.min(best, distanceToSegment(p, prev, s));
      prev = s;
    }
    return best;
  }

  // Screen-space pick. The closest outline within reach wins, so overlapping arcs are still easy to grab.
  function pick(clientX, clientY, toScreen) {
    if (!group.visible || !cur) return null;
    const p = { x: clientX, y: clientY };
    let best = null;
    for (const id of RING_IDS) {
      const d = ringDistance(id, p, toScreen);
      if (d <= style.hitPx && (!best || d < best.d)) best = { id, d };
    }
    return best ? best.id : null;
  }

  // Starts a drag on a part. `ray` = {origin, dir} arrays; `pointer` = {x, y}; `toScreen` maps world to client px.
  function begin(id, ray, pointer, toScreen) {
    if (!cur) return null;
    if (id === 'scale') {
      const c = toScreen(cur.center);
      const d0 = Math.max(MIN_PX, Math.hypot(pointer.x - c.x, pointer.y - c.y));
      activeId = id;
      refreshColours();
      return { id, c, d0 };
    }
    const b = basisFor(id, cur);
    const hit = rayPlaneHit(ray.origin, ray.dir, cur.center, b.axis);
    if (!hit) return null;
    const v = sub(hit, cur.center);
    const angle = Math.atan2(dot(v, b.e2), dot(v, b.e1));
    activeId = id;
    refreshColours();
    drawArc(id, angle, 0);
    return { id, basis: b, start: angle, last: angle, swept: 0 };
  }

  // Returns what the drag did since the last update:
  //   { kind: 'turn', rd }     turn the bone by the world rotation rd (about its pivot)
  //   { kind: 'scale', factor } scale the bone about its middle by factor (1 = unchanged)
  //   null                     nothing changed
  function update(session, ray, clientX, clientY) {
    if (!session || !cur) return null;
    if (session.id === 'scale') {
      const d = Math.hypot(clientX - session.c.x, clientY - session.c.y);
      const factor = Math.min(MAX_SCALE, Math.max(MIN_SCALE, d / session.d0));
      return { kind: 'scale', factor };
    }
    const { basis: b } = session;
    const hit = rayPlaneHit(ray.origin, ray.dir, cur.center, b.axis);
    if (!hit) return null;
    const v = sub(hit, cur.center);
    const angle = Math.atan2(dot(v, b.e2), dot(v, b.e1));
    let d = angle - session.last;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    session.last = angle;
    session.swept += d;
    drawArc(session.id, session.start, session.swept);
    if (Math.abs(d) < 1e-12) return null;
    return { kind: 'turn', rd: axisTurn(b.axis, d) };
  }

  function end() {
    activeId = null;
    clearArc();
    refreshColours();
  }

  function dispose() {
    scene.remove(group);
    for (const id of RING_IDS) {
      torusGeo[id].dispose();
      parts[id].mat.dispose();
    }
    coneGeo.dispose();
    clearArc();
  }

  return {
    show, hide, setStyle, setBusy, pick, begin, update, end, dispose,
    get style() { return style; },
    get visible() { return group.visible; }
  };
}
