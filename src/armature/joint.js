// Joint drag: the user moves one end of a bone (its joint) to a point in the posed view.
// The rest points of the bone are solved so that:
//   - the dragged end lands exactly on the target (in the posed scene), and
//   - the other end stays where it is in the posed scene.
// Parents and pose transforms are taken into account, so the result is correct for posed bones too.
// Solved with Newton steps and a numeric Jacobian over the bone's six rest coordinates (head, tail).

import { solveArmature } from './skeleton.js';

const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6;

// The bone at this end's joint, if any: for a head joint, its parent when the parent's tail sits on it;
// for a tail joint, the children whose head sits on it. Those share the joint, so they move with it.
function linkedBones(arm, bone, end) {
  if (end === 'head') {
    const parent = bone.parent != null ? arm.bones.find((b) => b.id === bone.parent) : null;
    return parent && near(parent.tail, bone.head) ? [{ id: parent.id, end: 'tail' }] : [];
  }
  return arm.bones.filter((c) => c.parent === bone.id && near(c.head, bone.tail)).map((c) => ({ id: c.id, end: 'head' }));
}

// Armature with the bone's rest points set to x = [head, tail] and its joined neighbours' ends moved to the joint.
function withRest(arm, boneId, x, links) {
  const head = x.slice(0, 3), tail = x.slice(3);
  return {
    ...arm,
    bones: arm.bones.map((b) => {
      if (b.id === boneId) return { ...b, head, tail };
      const link = links.find((l) => l.id === b.id);
      // A joined child's head sits on this bone's tail; a joined parent's tail sits on this bone's head.
      return link ? { ...b, [link.end]: link.end === 'head' ? tail : head } : b;
    })
  };
}

function posedEnds(arm, boneId) {
  const p = solveArmature(arm).get(boneId).posed;
  return [p.head, p.tail];
}

// Gaussian elimination with partial pivoting. Returns null when the system is singular.
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Returns { head, tail } (rest points) or null when no valid solution exists.
export function solveJointDrag(arm, boneId, end, target) {
  const bone = arm.bones.find((b) => b.id === boneId);
  if (!bone || (end !== 'head' && end !== 'tail')) return null;
  if (!target || target.some((v) => !Number.isFinite(v))) return null;

  const links = linkedBones(arm, bone, end);
  const [ph0, pt0] = posedEnds(arm, boneId);
  const goal = end === 'head' ? [...target, ...pt0] : [...ph0, ...target];
  const length = Math.hypot(...bone.tail.map((v, i) => v - bone.head[i]));
  const h = 1e-6 * Math.max(1, length);

  const F = (x) => {
    const [ph, pt] = posedEnds(withRest(arm, boneId, x, links), boneId);
    return [...ph, ...pt];
  };

  // Levenberg–Marquardt: damped Gauss-Newton steps, so a near-singular Jacobian (a bone pointing almost
  // straight along the rest axis) does not throw the solution away.
  let x = [...bone.head, ...bone.tail];
  let f = F(x);
  let lambda = 1e-3;
  const cost = (fv) => goal.reduce((acc, g, i) => acc + (g - fv[i]) ** 2, 0);
  for (let iter = 0; iter < 60; iter++) {
    const r = goal.map((g, i) => g - f[i]);
    if (Math.max(...r.map(Math.abs)) < 1e-10) break;
    const J = Array.from({ length: 6 }, () => new Array(6).fill(0));
    for (let c = 0; c < 6; c++) {
      const xp = x.slice();
      xp[c] += h;
      const fp = F(xp);
      for (let row = 0; row < 6; row++) J[row][c] = (fp[row] - f[row]) / h;
    }
    // Normal equations with damping: (JᵀJ + λ·diag) dx = Jᵀ r
    const JtJ = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => {
      let v = 0; for (let k = 0; k < 6; k++) v += J[k][i] * J[k][j]; return v;
    }));
    const Jtr = Array.from({ length: 6 }, (_, i) => { let v = 0; for (let k = 0; k < 6; k++) v += J[k][i] * r[k]; return v; });
    let accepted = false;
    for (let tries = 0; tries < 12 && !accepted; tries++) {
      const A = JtJ.map((row, i) => row.map((v, j) => (i === j ? v + lambda * (v + 1e-12) : v)));
      const dx = solveLinear(A, Jtr);
      if (!dx) { lambda *= 10; continue; }
      const xn = x.map((v, i) => v + dx[i]);
      const fn = F(xn);
      if (cost(fn) < cost(f)) {
        x = xn; f = fn; lambda = Math.max(lambda / 3, 1e-9); accepted = true;
      } else {
        lambda *= 4;
      }
    }
    if (!accepted) break;
  }
  if (goal.some((g, i) => Math.abs(g - f[i]) > 1e-6)) return null;
  // The joint itself: the dragged end's new point, which the linked neighbour's end takes.
  const joint = end === 'head' ? x.slice(0, 3) : x.slice(3);
  return { head: x.slice(0, 3), tail: x.slice(3), links: links.map((l) => ({ ...l, point: joint })) };
}

// Joint drag with the bone's length kept: the target is moved onto the sphere around the far end, so the
// joint slides over the sphere and the bone keeps its posed length. Posed length equals rest length.
export function lengthKeptTarget(arm, boneId, end, target) {
  const bone = arm.bones.find((b) => b.id === boneId);
  if (!bone) return target;
  const [ph, pt] = posedEnds(arm, boneId);
  const other = end === 'head' ? pt : ph;
  const L = Math.hypot(pt[0] - ph[0], pt[1] - ph[1], pt[2] - ph[2]);
  const d = [target[0] - other[0], target[1] - other[1], target[2] - other[2]];
  const n = Math.hypot(d[0], d[1], d[2]);
  if (n < 1e-12 || L < 1e-12) return target;
  return [other[0] + (d[0] / n) * L, other[1] + (d[1] / n) * L, other[2] + (d[2] / n) * L];
}
