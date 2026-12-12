// Skeleton solver: converts stored bone data into world/local/posed transforms.
//
// Stored data (per bone, in armature space):
//   head, tail : rest positions (world = armature space)
//   parent     : id of parent bone or null
//   pose       : [rx, ry, rz] euler degrees, relative to the bone's rest frame (legacy; mirrors rot)
//   rot        : [x, y, z, w] unit quaternion, relative to the rest frame (authoritative when present)
//   poseShift  : translation of the pose, in the bone's rest-frame coordinates (default [0,0,0])
//   pivot      : rotation centre for gizmo turns, in the bone's REST-frame coordinates (null = head).
//                It does not affect the solved pose; it only says where turns happen.
//
// Rest frame of a bone: origin at head, +Y axis along head->tail, length = |tail-head|.
// Local (rest) transform of a child = inverse(parent rest frame) * child rest frame.

import {
  vsub, vlen, vnorm, qFromTo, qFromEulerDeg, compose, identity,
  mmul, rigidInverse, transformPoint, translationOf, qnorm, qmul, qFromAxisAngle
} from './math.js';

// Rotation of a bone's pose as a quaternion: rot when stored, otherwise the legacy Euler angles.
export function poseQuat(bone) {
  return bone.rot ? qnorm(bone.rot) : qFromEulerDeg(bone.pose || [0, 0, 0]);
}

// Pose transform in the bone's rest frame: the rotation followed by the stored translation.
export function poseTransform(bone) {
  return compose(poseQuat(bone), bone.poseShift || [0, 0, 0]);
}

export const MIN_BONE_LENGTH = 1e-4;

export function boneLength(bone) {
  return vlen(vsub(bone.tail, bone.head));
}

export function boneDirection(bone) {
  return vnorm(vsub(bone.tail, bone.head));
}

// Twist of the bone about its own length (its roll), in radians. Old files have none: 0.
export function rollOf(bone) {
  return Number.isFinite(bone.roll) ? bone.roll : 0;
}

// Rest orientation: local +Y runs along the bone, then the bone is turned by its roll about that line.
// With roll 0 this is the plain swing from +Y onto the bone direction, as before.
export function restQuat(bone) {
  const dir = boneDirection(bone);
  const q = qFromTo([0, 1, 0], dir.some((v) => v !== 0) ? dir : [0, 1, 0]);
  const r = rollOf(bone);
  return r === 0 ? q : qmul(q, qFromAxisAngle([0, 1, 0], r));
}

export function restFrame(bone) {
  return compose(restQuat(bone), bone.head);
}

// The roll that makes a bone pointing along `dir` have orientation `frameQuat`.
// The orientation must already have +Y along dir; only its twist about +Y is kept.
export function rollForFrame(dir, frameQuat) {
  const n = dir.some((v) => v !== 0) ? dir : [0, 1, 0];
  const q = qFromTo([0, 1, 0], n);
  const conj = [-q[0], -q[1], -q[2], q[3]];
  const m = qmul(conj, frameQuat);
  return 2 * Math.atan2(m[1], m[3]);
}

// Pivot modes: 'center' (default), 'head', 'tail', or 'custom' (a stored bone.pivot point).
// Old files have neither field; they behave as 'center', or as 'custom' when a pivot is stored.
export const PIVOT_MODES = ['center', 'head', 'tail', 'custom'];

export function pivotModeOf(bone) {
  if (PIVOT_MODES.includes(bone.pivotMode)) return bone.pivotMode;
  return bone.pivot ? 'custom' : 'center';
}

// The rotation centre in the bone's REST-frame coordinates (y runs along the bone).
export function pivotLocalOf(bone) {
  const mode = pivotModeOf(bone);
  if (mode === 'custom' && bone.pivot) return [...bone.pivot];
  const length = boneLength(bone);
  if (mode === 'head') return [0, 0, 0];
  if (mode === 'tail') return [0, length, 0];
  return [0, length / 2, 0];
}

// Parents before children. Bones unreachable from a root (cycle) are rejected.
export function topologicalOrder(armature) {
  const children = new Map();
  for (const b of armature.bones) {
    const key = b.parent ?? null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(b);
  }
  const order = [];
  const queue = [...(children.get(null) || [])];
  while (queue.length) {
    const b = queue.shift();
    order.push(b);
    for (const c of children.get(b.id) || []) queue.push(c);
  }
  if (order.length !== armature.bones.length) {
    throw new Error('armature has a cycle or a missing parent');
  }
  return order;
}

// Returns Map<boneId, { world, local, posed }> where each entry has:
//   world:  { head, tail }   rest positions in armature space
//   local:  { head, tail }   rest positions in the parent's rest frame (root: same as world)
//   posed:  { head, tail }   positions after applying each bone's pose
//   matrix: posed bone frame (origin at head, +Y along the bone)
export function solveArmature(armature) {
  const byId = new Map(armature.bones.map((b) => [b.id, b]));
  const order = topologicalOrder(armature);

  const restWorld = new Map();   // id -> matrix
  const restLocal = new Map();   // id -> matrix (relative to parent rest frame)
  const posedWorld = new Map();  // id -> matrix (after pose)
  const result = new Map();

  for (const bone of order) {
    const rw = restFrame(bone);
    restWorld.set(bone.id, rw);

    const parent = bone.parent != null ? byId.get(bone.parent) : null;
    const local = parent ? mmul(rigidInverse(restWorld.get(parent.id)), rw) : rw;
    restLocal.set(bone.id, local);

    const pose = poseTransform(bone);
    const parentPosed = parent ? posedWorld.get(parent.id) : identity();
    const pw = mmul(parentPosed, mmul(local, pose));
    posedWorld.set(bone.id, pw);

    const L = boneLength(bone);
    const restTail = transformPoint(rw, [0, L, 0]);
    const localHead = translationOf(local);
    const localTail = transformPoint(local, [0, L, 0]);

    result.set(bone.id, {
      world: { head: [...bone.head], tail: [...bone.tail] },
      local: { head: localHead, tail: localTail },
      restTail,
      posed: {
        head: translationOf(pw),
        tail: transformPoint(pw, [0, L, 0])
      },
      matrix: pw
    });
  }
  return result;
}

// Convenience: world->local conversion for a single bone relative to its parent's rest frame.
export function worldToLocal(armature, boneId, point) {
  const bone = armature.bones.find((b) => b.id === boneId);
  if (!bone) throw new Error('unknown bone');
  if (bone.parent == null) return [...point];
  const parent = armature.bones.find((b) => b.id === bone.parent);
  return transformPoint(rigidInverse(restFrame(parent)), point);
}

export function localToWorld(armature, boneId, point) {
  const bone = armature.bones.find((b) => b.id === boneId);
  if (!bone) throw new Error('unknown bone');
  if (bone.parent == null) return [...point];
  const parent = armature.bones.find((b) => b.id === bone.parent);
  return transformPoint(restFrame(parent), point);
}

export { vsub, vnorm };
