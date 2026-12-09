// Rotation math for bones, independent of Three.js and of the pointer.
//
// A bone's world transform is W = A * M, where
//   A = parent's posed frame * the bone's rest-local frame (does not depend on the bone's own pose),
//   M = poseTransform(bone) = rotation followed by the stored translation (rest-frame coordinates).
// The pivot is a rest-frame point p. Its world position is W(p). Turns happen about that point.

import { solveArmature, restFrame, poseTransform } from '../armature/skeleton.js';
import {
  mmul, rigidInverse, transformPoint, compose, qFromMatrix, qnorm, qFromAxisAngle, qrotate,
  translationOf, identity, vsub, qmul
} from '../armature/math.js';

export function boneFrames(armature, solved, boneId) {
  const bone = armature.bones.find((b) => b.id === boneId);
  if (!bone) throw new Error('unknown bone');
  const parent = bone.parent != null ? armature.bones.find((b) => b.id === bone.parent) : null;
  const rw = restFrame(bone);
  const local = parent ? mmul(rigidInverse(restFrame(parent)), rw) : rw;
  const parentPosed = parent ? solved.get(parent.id).matrix : identity();
  const A = mmul(parentPosed, local);
  const M = poseTransform(bone);
  // Default rotation centre: the middle of the bone (rest-frame y runs along the bone).
  // A stored pivot, if any, overrides it.
  const length = Math.hypot(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]);
  return { bone, A, M, W: mmul(A, M), pivotLocal: bone.pivot || [0, length / 2, 0] };
}

// World position of the pivot in the current pose.
export function pivotWorld(armature, boneId, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  return transformPoint(f.W, f.pivotLocal);
}

// Pose (rotation + translation) after turning the bone by the world rotation Rd about its pivot.
export function turnedPose(armature, boneId, Rd, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  const c = transformPoint(f.W, f.pivotLocal);
  const about = compose(Rd, vsub(c, qrotate(Rd, c)));   // rotation about the world point c
  const Mnew = mmul(rigidInverse(f.A), mmul(about, f.W));
  return { rot: qnorm(qFromMatrix(Mnew)), shift: translationOf(Mnew) };
}

// New rest-frame pivot after moving the pivot by a world delta. The bone itself does not move.
export function movedPivot(armature, boneId, worldDelta, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  const c = transformPoint(f.W, f.pivotLocal);
  const target = [c[0] + worldDelta[0], c[1] + worldDelta[1], c[2] + worldDelta[2]];
  const y = transformPoint(rigidInverse(f.A), target);
  return transformPoint(rigidInverse(f.M), y);
}

// Rotation about a world axis by an angle (radians), right-hand rule.
export function axisTurn(axis, angle) {
  return qFromAxisAngle(axis, angle);
}

export const FREE_RAD_PER_PX = 0.01;

// Free (trackball-like) turn for a pointer move of (dxPx, dyPx) on screen. Moving right turns the
// near side of the object to the right, moving down turns it down (screen y grows downwards).
export function freeTurn(dxPx, dyPx, camRight, camUp) {
  const qy = qFromAxisAngle(camUp, dxPx * FREE_RAD_PER_PX);
  const qx = qFromAxisAngle(camRight, dyPx * FREE_RAD_PER_PX);
  return qnorm(qmul(qy, qx));
}
