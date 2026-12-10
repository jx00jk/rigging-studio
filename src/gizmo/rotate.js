// Rotate gizmo for bones, in the style of Nomad Sculpt.
//
// Parts (ids):
//   'x' 'y' 'z'  coloured arcs: turn the bone around the bone's own axis of that name
//   'view'       dark arc: turns the bone around the axis pointing at the viewer
//   'scale'      orange outer ring: scales the bone about its middle (pull out = bigger, in = smaller)
//
// The arcs use the same axes as the move arrows (show() takes them from the bone), so the whole
// gizmo turns with the bone. Arcs are thin tubes, so an arc seen edge-on stays visible and can still
// be grabbed. Arcs facing the viewer fade a little. A part being dragged turns yellow.
//
// This module draws and computes only. direct.js owns the pointer and applies the results.

import * as THREE from 'three';
import { distanceToSegment, dot, add, scale } from './geometry.js';
import { axisTurn, freeTurn, arcStep } from './rotate-math.js';

// Colours match the move arrows (move.js).
const COLOR = { x: 0xf06a62, y: 0x9dff8e, z: 0x8c9cff, view: 0x3a3f46, scale: 0xc1855a };
const ACTIVE_COLOR = 0xffd23f;
const DIMMED_OPACITY = 0.2;
const RADIUS = { x: 1, y: 1, z: 1, view: 1, scale: 1.25 };   // in gizmo units (1 = ring radius on screen)
const RING_IDS = ['x', 'y', 'z', 'view', 'scale'];
const TUBE = 0.02;           // arc thickness in gizmo units
const ARC_SEGMENTS = 128;
const MIN_SCALE = 0.1;
const MAX_SCALE = 10;
const MIN_PX = 20;           // pull distance treated as the start of a scale drag
const TRACKBALL_FRACTION = 0.7;   // inside this fraction of the ring radius, a press turns freely (trackball)
const PICK_FACING_BIAS = 0.5;     // among overlapping arcs, a face-on arc beats an edge-on one by up to this x hitPx
const TANGENT_STEP = 1e-3;        // radians used to measure how an arc runs on screen

export const DEFAULT_ROTATE_STYLE = {
  sizePx: 52,       // ring radius on screen (same as the move gizmo); the app lets the user change it
  opacity: 0.95,    // arc opacity when idle (faces the viewer fade a little more)
  hitPx: 18         // touch distance that grabs an arc (a band 36 px wide, so a thin arc is still easy to hit)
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

  const parts = {};   // id -> { mesh, mat, base }
  for (const id of RING_IDS) {
    const mat = new THREE.MeshBasicMaterial({ color: COLOR[id], transparent: true, opacity: style.opacity, depthTest: false });
    const mesh = new THREE.Mesh(torusGeo[id], mat);
    mesh.name = `Rotate-${id}`;
    mesh.renderOrder = 30;
    mesh.scale.setScalar(RADIUS[id]);
    group.add(mesh);
    parts[id] = { mesh, mat, base: COLOR[id] };
  }

  let cur = null;          // last frame: { center, worldPerPx, camRight, camUp, toward, axes }
  let activeId = null;     // part being dragged by this gizmo
  let busy = false;        // a part of the move gizmo is being dragged
  let arcMesh = null;      // yellow arc drawn during a drag

  // Ring basis (e1, e2, axis) with e1 x e2 = axis, so a positive angle is a right-hand turn.
  function basisFor(id, frame) {
    if (id === 'view' || id === 'scale') return { e1: frame.camRight, e2: frame.camUp, axis: frame.toward };
    const a = frame.axes;
    if (id === 'x') return { e1: a.y, e2: a.z, axis: a.x };
    if (id === 'y') return { e1: a.z, e2: a.x, axis: a.y };
    return { e1: a.x, e2: a.y, axis: a.z };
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
    group.add(arcMesh);
  }

  // `frame` = { center, worldPerPx, camRight, camUp, toward, axes }. Called every frame and after edits.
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

  // The outer scale ring is shown only where scaling is allowed (edit mode).
  function setScaleShown(on) {
    parts.scale.mesh.visible = !!on;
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

  // Ring point at parameter t (radians in the ring's own plane), in world space.
  function ringWorld(id, t) {
    const b = basisFor(id, cur);
    const R = RADIUS[id] * style.sizePx * cur.worldPerPx;
    return add(cur.center, scale(add(scale(b.e1, Math.cos(t)), scale(b.e2, Math.sin(t))), R));
  }

  // The ring point nearest the pointer on screen: { d (px), t (radians) }. Sampled, so it is cheap and exact enough.
  function ringNearest(id, p, toScreen) {
    let best = { d: Infinity, t: 0 };
    let prev = null;
    let prevT = 0;
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
      const t = (i / ARC_SEGMENTS) * Math.PI * 2;
      const s = toScreen(ringWorld(id, t));
      if (prev) {
        const d = distanceToSegment(p, prev, s);
        if (d < best.d) best = { d, t: prevT + (t - prevT) * segmentFraction(p, prev, s) };
      }
      prev = s;
      prevT = t;
    }
    return best;
  }

  // How far along the segment a→b the point p lies, clamped to [0, 1].
  function segmentFraction(p, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    if (len2 === 0) return 0;
    return Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
  }

  // How the arc runs on screen at parameter t: pixels per radian (x, y).
  function ringTangentPx(id, t, toScreen) {
    const a = toScreen(ringWorld(id, t - TANGENT_STEP));
    const b = toScreen(ringWorld(id, t + TANGENT_STEP));
    return [(b.x - a.x) / (2 * TANGENT_STEP), (b.y - a.y) / (2 * TANGENT_STEP)];
  }

  // Screen-space pick. Overlapping arcs: the nearest one wins, but a face-on arc is preferred to an
  // edge-on one that lies under the same finger, since edge-on arcs are hard to aim at.
  function pick(clientX, clientY, toScreen) {
    if (!group.visible || !cur) return null;
    const p = { x: clientX, y: clientY };
    let best = null;
    for (const id of RING_IDS) {
      if (!parts[id].mesh.visible) continue;
      const { d } = ringNearest(id, p, toScreen);
      if (d > style.hitPx) continue;
      const facing = Math.abs(dot(basisFor(id, cur).axis, cur.toward));
      const score = d + (1 - facing) * style.hitPx * PICK_FACING_BIAS;
      if (!best || score < best.score) best = { id, score };
    }
    if (best) return best.id;
    // Inside the rings and away from them: a free (trackball) turn.
    const c = toScreen(cur.center);
    if (Math.hypot(clientX - c.x, clientY - c.y) <= style.sizePx * TRACKBALL_FRACTION) return 'trackball';
    return null;
  }

  // Starts a drag on a part. `ray` = {origin, dir} arrays; `pointer` = {x, y}; `toScreen` maps world to client px.
  function begin(id, ray, pointer, toScreen) {
    if (!cur) return null;
    if (id === 'trackball') {
      activeId = id;
      refreshColours();
      return { id, last: { x: pointer.x, y: pointer.y } };
    }
    if (id === 'scale') {
      const c = toScreen(cur.center);
      const d0 = Math.max(MIN_PX, Math.hypot(pointer.x - c.x, pointer.y - c.y));
      activeId = id;
      refreshColours();
      return { id, c, d0 };
    }
    // The arc follows the pointer on screen. The grabbed point is the arc's nearest point to the finger.
    const b = basisFor(id, cur);
    const t0 = ringNearest(id, pointer, toScreen).t;
    activeId = id;
    refreshColours();
    drawArc(id, t0, 0);
    return { id, basis: b, toScreen, start: t0, t: t0, last: { x: pointer.x, y: pointer.y }, swept: 0 };
  }

  // Returns what the drag did since the last update:
  //   { kind: 'turn', rd }     turn the bone by the world rotation rd (about its pivot)
  //   { kind: 'scale', factor } scale the bone about its middle by factor (1 = unchanged)
  //   null                     nothing changed
  function update(session, ray, clientX, clientY) {
    if (!session || !cur) return null;
    if (session.id === 'trackball') {
      // Moving the pointer turns the bone about the screen axes, by the pointer's movement.
      const dx = clientX - session.last.x, dy = clientY - session.last.y;
      session.last = { x: clientX, y: clientY };
      if (dx === 0 && dy === 0) return null;
      return { kind: 'turn', rd: freeTurn(dx, dy, cur.camRight, cur.camUp) };
    }
    if (session.id === 'scale') {
      const d = Math.hypot(clientX - session.c.x, clientY - session.c.y);
      const factor = Math.min(MAX_SCALE, Math.max(MIN_SCALE, d / session.d0));
      return { kind: 'scale', factor };
    }
    // Only the pointer's movement along the arc on screen turns it (see arcStep). No ray, no flips.
    const { basis: b, toScreen } = session;
    const delta = [clientX - session.last.x, clientY - session.last.y];
    session.last = { x: clientX, y: clientY };
    const d = arcStep(ringTangentPx(session.id, session.t, toScreen), delta);
    if (Math.abs(d) < 1e-12) return null;
    session.t += d;
    session.swept += d;
    drawArc(session.id, session.start, session.swept);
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
    clearArc();
  }

  return {
    show, hide, setStyle, setBusy, setScaleShown, pick, begin, update, end, dispose,
    get style() { return style; },
    get visible() { return group.visible; }
  };
}
