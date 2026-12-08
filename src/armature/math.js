// Pure linear algebra for the armature engine. No three.js dependency.
// Vectors: [x, y, z]. Quaternions: [x, y, z, w]. Matrices: 4x4, column-major (16 numbers).

export const EPS = 1e-9;
export const DEG = Math.PI / 180;

// ---------- vectors ----------

export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vcross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
export const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
export const vnorm = (a) => {
  const l = vlen(a);
  return l < EPS ? [0, 0, 0] : vscale(a, 1 / l);
};
export const vclose = (a, b, tol = 1e-6) =>
  Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol && Math.abs(a[2] - b[2]) < tol;

// ---------- quaternions ----------

export function qnorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l < EPS ? [0, 0, 0, 1] : q.map((v) => v / l);
}

export function qmul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ];
}

export function qFromAxisAngle(axis, angle) {
  const a = vnorm(axis);
  const s = Math.sin(angle / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
}

// Shortest-arc rotation taking direction `from` onto direction `to`.
export function qFromTo(from, to) {
  const f = vnorm(from);
  const t = vnorm(to);
  const d = vdot(f, t);
  if (d > 1 - 1e-12) return [0, 0, 0, 1];
  if (d < -1 + 1e-12) {
    let axis = vcross([1, 0, 0], f);
    if (vlen(axis) < 1e-6) axis = vcross([0, 1, 0], f);
    return qFromAxisAngle(axis, Math.PI);
  }
  const c = vcross(f, t);
  return qnorm([c[0], c[1], c[2], 1 + d]);
}

// Euler angles in degrees, applied in X, then Y, then Z order.
export function qFromEulerDeg([rx, ry, rz]) {
  const qx = qFromAxisAngle([1, 0, 0], rx * DEG);
  const qy = qFromAxisAngle([0, 1, 0], ry * DEG);
  const qz = qFromAxisAngle([0, 0, 1], rz * DEG);
  return qnorm(qmul(qz, qmul(qy, qx)));
}

// Rotate vector v by unit quaternion q.
export function qrotate(q, v) {
  const u = [q[0], q[1], q[2]];
  const t = vscale(vcross(u, v), 2);
  return vadd(vadd(v, vscale(t, q[3])), vcross(u, t));
}

// ---------- matrices (column-major) ----------

export const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mmul(a, b) {
  const r = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[c * 4 + k];
      r[c * 4 + row] = s;
    }
  }
  return r;
}

// Rotation (quaternion) + translation into a 4x4 matrix.
export function compose(q, t) {
  const [x, y, z, w] = q;
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy), 0,
    2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx), 0,
    2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy), 0,
    t[0], t[1], t[2], 1
  ];
}

// Inverse of a rigid transform (rotation + translation only).
export function rigidInverse(m) {
  const r = new Array(16).fill(0);
  // transpose of the 3x3 rotation part
  for (let c = 0; c < 3; c++) {
    for (let row = 0; row < 3; row++) {
      r[c * 4 + row] = m[row * 4 + c];
    }
  }
  const t = [m[12], m[13], m[14]];
  r[12] = -(r[0] * t[0] + r[4] * t[1] + r[8] * t[2]);
  r[13] = -(r[1] * t[0] + r[5] * t[1] + r[9] * t[2]);
  r[14] = -(r[2] * t[0] + r[6] * t[1] + r[10] * t[2]);
  r[15] = 1;
  return r;
}

export function transformPoint(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
  ];
}

export function translationOf(m) {
  return [m[12], m[13], m[14]];
}
