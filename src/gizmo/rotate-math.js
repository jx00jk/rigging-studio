// Rotation math for bones, independent of Three.js and of the pointer.
//
// A bone's world transform is W = A * M, where
//   A = parent's posed frame * the bone's rest-local frame (does not depend on the bone's own pose),
//   M = poseTransform(bone) = rotation followed by the stored translation (rest-frame coordinates).
// The pivot is a rest-frame point p. Its world position is W(p). Turns happen about that point.

import { solveArmature, restFrame, poseTransform, pivotLocalOf } from '../armature/skeleton.js';
import {
  mmul, rigidInverse, transformPoint, compose, qFromMatrix, qnorm, qFromAxisAngle, qrotate, qFromTo,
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
  return { bone, A, M, W: mmul(A, M), pivotLocal: pivotLocalOf(bone) };
}

// World position of the pivot in the current pose.
export function pivotWorld(armature, boneId, solved = solveArmature(armature)) {
  const f = boneFrames(armature, solved, boneId);
  return transformPoint(f.W, f.pivotLocal);
}

// The gizmo frame is carried along the bone instead of being re-derived from the solver each time.
// The solver's frame is built from the bone direction alone, so it twists sharply when the bone passes
// straight down; carrying the frame keeps it continuous. Each step the previous frame is turned by the
// smallest rotation that takes the old bone direction (y) to the new one, which is what a bone's
// local axes do when the bone turns. With no previous frame the solver frame is used as it is.
export function transportAxes(prev, next) {
  if (!prev) return next;
  const turn = qFromTo(prev.y, next.y);
  const carry = (v) => qrotate(turn, v);
  return { x: carry(prev.x), y: next.y.slice(), z: carry(prev.z) };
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

// ---------- arc angle (pointer on the rotation plane) ----------

// Where the pointer's ray meets the plane through `centre` with normal `axis`. Null when the ray is
// (nearly) parallel to the plane, because then the hit point slides away and the angle is not usable.
export function planeHit(origin, dir, centre, axis) {
  const den = dir[0] * axis[0] + dir[1] * axis[1] + dir[2] * axis[2];
  if (Math.abs(den) < ARC_MIN_FACING) return null;
  const t = ((centre[0] - origin[0]) * axis[0] + (centre[1] - origin[1]) * axis[1] + (centre[2] - origin[2]) * axis[2]) / den;
  return [origin[0] + t * dir[0], origin[1] + t * dir[1], origin[2] + t * dir[2]];
}

// Signed angle (radians) that turns vector u onto vector v about `axis`: positive is a right-handed
// turn about the axis. Both vectors are taken from the centre. Returns 0 when either is too short to
// have a direction (the pointer is on the centre), so a step near the centre never jumps.
export function signedAngleAbout(axis, u, v) {
  const lu = Math.hypot(u[0], u[1], u[2]), lv = Math.hypot(v[0], v[1], v[2]);
  if (lu < ARC_MIN_RADIUS || lv < ARC_MIN_RADIUS) return 0;
  const cx = u[1] * v[2] - u[2] * v[1], cy = u[2] * v[0] - u[0] * v[2], cz = u[0] * v[1] - u[1] * v[0];
  const sin = (cx * axis[0] + cy * axis[1] + cz * axis[2]) / (lu * lv);
  const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv);
  return Math.atan2(sin, cos);
}

// Angle step from the previous pointer hit to the current one, around the arc's axis.
// Returns null when either hit is missing, so the caller can fall back to the screen tangent.
export function arcAngleStep(axis, centre, prevHit, curHit) {
  if (!prevHit || !curHit) return null;
  const u = [prevHit[0] - centre[0], prevHit[1] - centre[1], prevHit[2] - centre[2]];
  const v = [curHit[0] - centre[0], curHit[1] - centre[1], curHit[2] - centre[2]];
  return signedAngleAbout(axis, u, v);
}

// Facing limits: below this dot product the pointer ray is too close to the plane.
const ARC_MIN_FACING = 0.25;
// Pointer hits closer than this (world units) to the centre give no direction.
const ARC_MIN_RADIUS = 1e-6;
