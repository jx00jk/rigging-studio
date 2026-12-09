// Move gizmo: three axis arrows, three plane handles and one free handle, drawn at a point.
//
// This module draws the gizmo and turns a drag into a world-space delta. It does not touch the
// store and does not read pointer events. direct.js owns pointer input and applies the deltas.
//
// Handles (ids):
//   'x' | 'y' | 'z'    arrows: slide along that world axis
//   'xy' | 'yz' | 'zx' squares: slide inside that plane
//   'free'             centre dot: slide freely in the plane facing the camera

import * as THREE from 'three';
import { closestParamOnLine, rayPlaneHit, distanceToSegment, add, sub, scale, len } from './geometry.js';

export const AXIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
// Each plane is spanned by two axes, with the third one as its normal.
export const PLANES = {
  xy: { u: 'x', v: 'y', n: 'z' },
  yz: { u: 'y', v: 'z', n: 'x' },
  zx: { u: 'z', v: 'x', n: 'y' }
};
const COLOR = { x: 0xe0555a, y: 0x5cc96a, z: 0x5a8ff0, free: 0x9c6b4b };  // free disk is brown, as in Nomad
const FREE_OPACITY = 0.55;
const ACTIVE_COLOR = 0xffd23f;   // the handle being dragged turns yellow, as in Nomad
const DIMMED_OPACITY = 0.2;       // other handles fade while one is dragged

// Sizes are in screen pixels, so the gizmo keeps the same size on any zoom level.
// Phone defaults are larger than a desktop tool would use, so a finger can hit them.
export const DEFAULT_STYLE = {
  sizePx: 72,       // arrow length
  thickness: 1,     // multiplier for arrow shaft and plane size
  opacity: 0.95,    // handle opacity when idle
  hitPx: 28         // touch radius that grabs a handle
};

const AXIS_INDEX = { x: 0, y: 1, z: 2 };
const PLANE_OFFSET = 0.32;  // plane squares sit this far along each axis (in gizmo units)
const PLANE_SIZE = 0.22;

export function createMoveGizmo({ scene }) {
  const style = { ...DEFAULT_STYLE };
  const group = new THREE.Group();
  group.name = 'MoveGizmo';
  group.visible = false;
  scene.add(group);

  const shaftGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.8, 8);
  const tipGeo = new THREE.ConeGeometry(0.075, 0.2, 10);
  const planeGeo = new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE);
  const freeGeo = new THREE.SphereGeometry(0.2, 18, 12);

  const handles = {};   // id -> { object, mats: [material...], base: colour }

  function makeMat(color) {
    return new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: style.opacity });
  }

  for (const k of ['x', 'y', 'z']) {
    const mat = makeMat(COLOR[k]);
    const g = new THREE.Group();
    g.name = `Move-${k}`;
    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.position.y = 0.4;
    const tip = new THREE.Mesh(tipGeo, mat);
    tip.position.y = 0.9;
    g.add(shaft, tip);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...AXIS[k]));
    g.renderOrder = 30;
    group.add(g);
    handles[k] = { object: g, mats: [mat], base: COLOR[k] };
  }

  for (const [id, def] of Object.entries(PLANES)) {
    const mat = makeMat(COLOR[def.n]);
    mat.side = THREE.DoubleSide;
    const m = new THREE.Mesh(planeGeo, mat);
    const off = [0, 0, 0];
    off[AXIS_INDEX[def.u]] = PLANE_OFFSET;
    off[AXIS_INDEX[def.v]] = PLANE_OFFSET;
    m.position.set(...off);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...AXIS[def.n]));
    m.renderOrder = 30;
    group.add(m);
    handles[id] = { object: m, mats: [mat], base: COLOR[def.n] };
  }

  {
    const mat = makeMat(COLOR.free);
    const m = new THREE.Mesh(freeGeo, mat);
    m.renderOrder = 31;
    group.add(m);
    handles.free = { object: m, mats: [mat], base: COLOR.free };
  }

  let origin = [0, 0, 0];
  let unitsPerPx = 0;      // world units per screen pixel at the gizmo's origin
  let activeId = null;
  let busy = false;        // a part of the other gizmo is being dragged

  // Position the gizmo at `point` and size it so it stays `style.sizePx` on screen.
  function show(point, worldPerPx) {
    origin = point.slice();
    unitsPerPx = worldPerPx;
    group.visible = true;
    group.position.set(...origin);
    group.scale.setScalar(style.sizePx * worldPerPx);
    // Thickness multiplies the shaft and plane squares on top of the overall size.
    for (const k of ['x', 'y', 'z']) {
      const obj = handles[k].object;
      obj.children[0].scale.set(style.thickness, 1, style.thickness);
      obj.children[1].scale.set(style.thickness, 1, style.thickness);
    }
    for (const id of Object.keys(PLANES)) handles[id].object.scale.setScalar(style.thickness);
    refreshColours();
  }

  function hide() {
    group.visible = false;
    activeId = null;
  }

  function setStyle(partial) {
    Object.assign(style, partial);
    refreshColours();
  }

  // Colours: the part being dragged turns yellow; while anything is engaged, the rest fade.
  function refreshColours() {
    const engaged = activeId != null || busy;
    for (const [id, h] of Object.entries(handles)) {
      const isActive = id === activeId;
      const idle = id === 'free' ? FREE_OPACITY : style.opacity;
      const opacity = engaged && !isActive ? DIMMED_OPACITY : idle;
      for (const m of h.mats) {
        m.color.setHex(isActive ? ACTIVE_COLOR : h.base);
        m.opacity = opacity;
      }
    }
  }

  // The rotate gizmo calls this while one of its parts is dragged, so these handles fade.
  function setBusy(on) {
    busy = !!on;
    refreshColours();
  }

  // Pick the handle under the pointer. `toScreen(worldPoint)` returns {x, y} in client pixels.
  // Priority when several are close: free > planes > axes, so the centre is easy to grab.
  function pick(clientX, clientY, toScreen) {
    if (!group.visible) return null;
    const p = { x: clientX, y: clientY };
    const L = style.sizePx * unitsPerPx;
    let best = null;
    const consider = (id, dist, priority) => {
      if (dist > style.hitPx) return;
      if (!best || priority < best.priority || (priority === best.priority && dist < best.dist)) {
        best = { id, dist, priority };
      }
    };
    consider('free', Math.hypot(p.x - toScreen(origin).x, p.y - toScreen(origin).y), 0);
    for (const [id, def] of Object.entries(PLANES)) {
      const off = [0, 0, 0];
      off[AXIS_INDEX[def.u]] = PLANE_OFFSET * L;
      off[AXIS_INDEX[def.v]] = PLANE_OFFSET * L;
      const c = toScreen(add(origin, off));
      consider(id, Math.hypot(p.x - c.x, p.y - c.y), 1);
    }
    const a = toScreen(origin);
    for (const k of ['x', 'y', 'z']) {
      const tip = toScreen(add(origin, scale(AXIS[k], L)));
      consider(k, distanceToSegment(p, a, tip), 2);
    }
    return best ? best.id : null;
  }

  // Start a drag on `id`. The ray argument is {origin, dir} arrays for the pointer.
  // `viewNormal` is the camera's forward direction, used by the free handle.
  // The drag plane or axis is fixed at the gizmo origin when the drag starts.
  function begin(id, ray, viewNormal) {
    const r0 = ray;
    const session = { id, origin: origin.slice(), last: null, viewNormal };
    if (id === 'free' || PLANES[id]) {
      const n = id === 'free' ? viewNormal : AXIS[PLANES[id].n];
      session.normal = n;
      const p0 = rayPlaneHit(r0.origin, r0.dir, session.origin, n);
      if (!p0) return null;
      session.last = p0;
    } else {
      session.axis = AXIS[id];
      const s0 = closestParamOnLine(r0.origin, r0.dir, session.origin, session.axis);
      if (s0 === null) return null;
      session.last = s0;
    }
    activeId = id;
    refreshColours();
    return session;
  }

  // Returns the world delta since the previous update, or null when nothing changed.
  function update(session, ray) {
    if (!session) return null;
    if (session.axis) {
      const s = closestParamOnLine(ray.origin, ray.dir, session.origin, session.axis);
      if (s === null) return null;
      const step = s - session.last;
      session.last = s;
      return step === 0 ? null : scale(session.axis, step);
    }
    const p = rayPlaneHit(ray.origin, ray.dir, session.origin, session.normal);
    if (!p) return null;
    const delta = sub(p, session.last);
    session.last = p;
    return len(delta) === 0 ? null : delta;
  }

  function end() {
    activeId = null;
    refreshColours();
  }

  function dispose() {
    scene.remove(group);
    shaftGeo.dispose();
    tipGeo.dispose();
    planeGeo.dispose();
    freeGeo.dispose();
    for (const h of Object.values(handles)) for (const m of h.mats) m.dispose();
  }

  return { show, hide, setStyle, setBusy, pick, begin, update, end, dispose, get style() { return style; }, get visible() { return group.visible; } };
}

