// Pure gizmo math: no Three.js and no DOM. Vectors are plain [x, y, z] arrays.
// Used by the gizmo drawing and drag code, and tested directly in Node.

export function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function len(a) { return Math.hypot(a[0], a[1], a[2]); }

// Scalar position s on the line lineO + s * lineD that is closest to the ray rayO + r * rayD (r >= 0 not enforced).
// Returns null when the ray is parallel to the line.
export function closestParamOnLine(rayO, rayD, lineO, lineD) {
  const a = dot(rayD, rayD);
  const b = dot(rayD, lineD);
  const c = dot(lineD, lineD);
  const w0 = sub(lineO, rayO);
  const d0 = dot(rayD, w0);
  const e0 = dot(lineD, w0);
  const denom = a * c - b * b;
  if (Math.abs(denom) < 1e-12 * Math.max(1, a * c)) return null;
  return (b * d0 - a * e0) / denom;
}

// Point where the ray meets the plane through planeO with normal planeN. Null when the ray is parallel to the plane.
export function rayPlaneHit(rayO, rayD, planeO, planeN) {
  const denom = dot(planeN, rayD);
  if (Math.abs(denom) < 1e-9) return null;
  const t = dot(planeN, sub(planeO, rayO)) / denom;
  return add(rayO, scale(rayD, t));
}

// Distance in pixels from point p to the segment a-b (all {x, y}).
export function distanceToSegment(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby || 1e-9;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}
