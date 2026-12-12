// Move gizmo (Nomad style): one straight arrow per axis with a diamond tip, three plane squares and
// a centre disk. Drawn at a point and turned to the bone's own axes.
//
// This module draws the gizmo and turns a drag into a world-space delta. It does not touch the
// store and does not read pointer events. direct.js owns pointer input and applies the deltas.
//
// Handles (ids):
//   'x' | 'y' | 'z'    arrows: slide along that axis (the axis is given by show())
//   'xy' | 'yz' | 'zx' squares: slide inside that plane
//   'free'             centre disk: slide freely in the plane facing the camera

import * as THREE from 'three';
import { closestParamOnLine, rayPlaneHit, distanceToSegment, add, sub, scale, len } from './geometry.js';

// Each plane is spanned by two axes, with the third one as its normal.
export const PLANES = {
  xy: { u: 'x', v: 'y', n: 'z' },
  yz: { u: 'y', v: 'z', n: 'x' },
  zx: { u: 'z', v: 'x', n: 'y' }
};
// Colours follow the rotate gizmo's arcs, so an arrow and its arc match.
export const COLOR = { x: 0xf06a62, y: 0x9dff8e, z: 0x8c9cff, free: 0xa0705a };
const FREE_OPACITY = 0.55;
const ACTIVE_COLOR = 0xffd23f;   // the handle being dragged turns yellow
const DIMMED_OPACITY = 0.2;      // other handles fade while one is dragged
const ARROW_LENGTH = 1.4;        // arrow shaft length, in gizmo units (1 unit = ring radius)
const TIP_START = 1.4;           // diamond tip sits beyond the ring, so it is outside the arc
const TIP_LENGTH = 0.22;
const ARROW_GRAB_FROM = 1.4;     // arrows are grabbable only at their outer end, clear of the arc band
const ARROW_HIT_PX = 12;         // and only within this radius, so the band (about 22 px) stays with the arc

// Sizes are in screen pixels, so the gizmo keeps the same size on any zoom level.
export const DEFAULT_STYLE = {
  sizePx: 78,       // ring radius on screen; arrows scale with it
  thickness: 1,     // multiplier for shaft and plane size
  opacity: 0.95,    // handle opacity when idle
  hitPx: 26         // touch radius that grabs a handle
};

const AXIS_INDEX = { x: 0, y: 1, z: 2 };
const PLANE_OFFSET = 0.35;  // plane squares sit this far along each of their two axes (gizmo units)
const PLANE_SIZE = 0.2;
const FREE_HIT_PX = 20;     // the centre disk: first priority, sized to its drawn disk plus a finger margin
const PLANE_HIT_PX = 14;    // a plane square is grabbed only on its own footprint, clear of the arc band

export function createMoveGizmo({ scene }) {
  const style = { ...DEFAULT_STYLE };
  const group = new THREE.Group();
  group.name = 'MoveGizmo';
  group.visible = false;
  scene.add(group);

  // Axes of the bone (world unit vectors). Set by show().
  let axes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

  const shaftGeo = new THREE.CylinderGeometry(0.022, 0.022, 1, 8);
  const tipGeo = new THREE.OctahedronGeometry(1, 0);      // diamond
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
    // shaft from the centre to ARROW_LENGTH along +Y of the arrow's own group
    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.position.y = ARROW_LENGTH / 2;
    shaft.scale.set(style.thickness, ARROW_LENGTH, style.thickness);
    const tip = new THREE.Mesh(tipGeo, mat);
    tip.position.y = TIP_START + TIP_LENGTH / 2;
    tip.scale.set(0.08, TIP_LENGTH / 2, 0.08);
    g.add(shaft, tip);
    g.renderOrder = 30;
    group.add(g);
    handles[k] = { object: g, mats: [mat], base: COLOR[k] };
  }

  for (const [id, def] of Object.entries(PLANES)) {
    const mat = makeMat(COLOR[def.n]);
    mat.side = THREE.DoubleSide;
    const m = new THREE.Mesh(planeGeo, mat);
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
  let busy = false;        // a part of the rotate gizmo is being dragged

  // Unit vector of an axis in world space.
  function axisOf(k) { return axes[k]; }

  // Position the gizmo at `point`, turned to `frameAxes` = {x, y, z} (world unit vectors of the bone).
  function show(point, worldPerPx, frameAxes) {
    origin = point.slice();
    unitsPerPx = worldPerPx;
    if (frameAxes) axes = frameAxes;
    group.visible = true;
    group.position.set(...origin);
    group.scale.setScalar(style.sizePx * worldPerPx);
    const yAxis = new THREE.Vector3(0, 1, 0);
    for (const k of ['x', 'y', 'z']) {
      handles[k].object.quaternion.setFromUnitVectors(yAxis, new THREE.Vector3(...axes[k]));
    }
    for (const [id, def] of Object.entries(PLANES)) {
      const m = handles[id].object;
      const off = add(scale(axes[def.u], PLANE_OFFSET), scale(axes[def.v], PLANE_OFFSET));
      m.position.set(...off);
      const zAxis = new THREE.Vector3(0, 0, 1);
      m.quaternion.setFromUnitVectors(zAxis, new THREE.Vector3(...axes[def.n]));
    }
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
  // Priority when several are close: free > planes > arrows, so the centre is easy to grab.
  function pick(clientX, clientY, toScreen) {
    if (!group.visible) return null;
    const p = { x: clientX, y: clientY };
    const L = style.sizePx * unitsPerPx;
    let best = null;
    const consider = (id, dist, priority, radius = style.hitPx) => {
      if (dist > radius) return;
      if (!best || priority < best.priority || (priority === best.priority && dist < best.dist)) {
        best = { id, dist, priority };
      }
    };
    const c0 = toScreen(origin);
    consider('free', Math.hypot(p.x - c0.x, p.y - c0.y), 0, FREE_HIT_PX);
    for (const [id, def] of Object.entries(PLANES)) {
      const off = add(scale(axes[def.u], PLANE_OFFSET * L), scale(axes[def.v], PLANE_OFFSET * L));
      const c = toScreen(add(origin, off));
      consider(id, Math.hypot(p.x - c.x, p.y - c.y), 1, PLANE_HIT_PX);
    }
    // An arrow is grabbed only beyond its arc's band (from ARROW_GRAB_FROM on), so the arrow never
    // competes with any arc: inside the rings, a press always belongs to the arc.
    for (const k of ['x', 'y', 'z']) {
      const from = toScreen(add(origin, scale(axisOf(k), ARROW_GRAB_FROM * L)));
      const tip = toScreen(add(origin, scale(axisOf(k), TIP_START * L + TIP_LENGTH * L)));
      consider(k, distanceToSegment(p, from, tip), 2, ARROW_HIT_PX);
    }
    return best ? best.id : null;
  }

  // Start a drag on `id`. The ray argument is {origin, dir} arrays for the pointer.
  // `viewNormal` is the camera's forward direction, used by the free handle.
  // The drag plane or axis is fixed at the gizmo origin when the drag starts.
  function begin(id, ray, viewNormal) {
    const session = { id, origin: origin.slice(), last: null, viewNormal };
    if (id === 'free' || PLANES[id]) {
      const n = id === 'free' ? viewNormal : axisOf(PLANES[id].n);
      session.normal = n;
      const p0 = rayPlaneHit(ray.origin, ray.dir, session.origin, n);
      if (!p0) return null;
      session.last = p0;
    } else {
      session.axis = axisOf(id);
      const s0 = closestParamOnLine(ray.origin, ray.dir, session.origin, session.axis);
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
