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

// The bone's own axes in world space, as unit vectors {x, y, z}. The gizmo is drawn along them,
// so it turns with the bone. y runs along the bone (the rest frame's +Y).
export function gizmoAxes(solvedBone) {
  const m = solvedBone.matrix;
  const unit = (i) => {
    const v = [m[i], m[i + 1], m[i + 2]];
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  return { x: unit(0), y: unit(4), z: unit(8) };
}

// Pose (rotation + translation) after turning the bone by the world rotation Rd about its pivot.
// Pose of one bone turned by Rd about a fixed world point `centre`.
export function turnedPoseAbout(armature, boneId, Rd, centre, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  const about = compose(Rd, vsub(centre, qrotate(Rd, centre)));
  const Mnew = mmul(rigidInverse(f.A), mmul(about, f.W));
  return { rot: qnorm(qFromMatrix(Mnew)), shift: translationOf(Mnew) };
}

export function turnedPose(armature, boneId, Rd, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  const c = transformPoint(f.W, f.pivotLocal);
  const about = compose(Rd, vsub(c, qrotate(Rd, c)));   // rotation about the world point c
  const Mnew = mmul(rigidInverse(f.A), mmul(about, f.W));
  return { rot: qnorm(qFromMatrix(Mnew)), shift: translationOf(Mnew) };
}

// Pose (rotation + translation) after moving the bone by a world delta. Only the pose changes:
// the rotation stays as it is and the translation grows by the delta, in the bone's own frame.
// Children follow through the parent's posed frame; the rest pose is not touched.
export function movedPose(armature, boneId, worldDelta, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  const T = compose([0, 0, 0, 1], worldDelta);
  const Mnew = mmul(rigidInverse(f.A), mmul(T, f.W));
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

// Arc drag, screen space. `tangent` = how far the arc's point moves on screen per radian (px/rad) at the
// grabbed point; `delta` = the pointer's movement in px. The arc turns by the part of the pointer's
// movement that runs along the arc on screen, so the arc follows the finger and never jumps.
// Where the arc is seen edge-on its tangent is (almost) zero and it does not move: no guessing of direction.
const ARC_MIN_TANGENT_SQ = 1;   // px²/rad²: below ~1 px per radian the arc is edge-on here
export function arcStep(tangent, delta) {
  const tt = tangent[0] * tangent[0] + tangent[1] * tangent[1];
  if (tt < ARC_MIN_TANGENT_SQ) return 0;
  return (delta[0] * tangent[0] + delta[1] * tangent[1]) / tt;
}
