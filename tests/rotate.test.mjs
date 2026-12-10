import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { solveArmature } from '../src/armature/skeleton.js';
import { turnedPose, pivotWorld, movedPivot, axisTurn, freeTurn, arcStep } from '../src/gizmo/rotate-math.js';
import { eulerDegFromQuat, qFromEulerDeg, compose, transformPoint } from '../src/armature/math.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const closeV = (a, b, eps = 1e-6) => a.forEach((v, i) => close(v, b[i], eps));

function rig() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Upper', head: [0, 2, 0], tail: [0, 1, 0] });
  const upper = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Lower', head: [0, 1, 0], tail: [0, 0, 0], parent: upper });
  const lower = store.getState().armatures[0].bones.at(-1).id;
  return { store, armId, upper, lower };
}
const armOf = (store) => store.getState().armatures[0];

test('euler and quaternion helpers agree', () => {
  for (const e of [[30, 0, 0], [10, -20, 45], [-60, 70, -15]]) {
    const back = eulerDegFromQuat(qFromEulerDeg(e));
    back.forEach((v, i) => close(v, e[i], 1e-6));
  }
});

test('turning about the head keeps the head fixed and moves the tail', () => {
  const { store, armId, upper } = rig();
  store.setPivot(armId, upper, [0, 0, 0]);   // this test is about turning at the joint (the head)
  const arm = armOf(store);
  const before = solveArmature(arm).get(upper).posed;
  const pose = turnedPose(arm, upper, axisTurn([0, 0, 1], Math.PI / 2));
  store.setPoseTransform(armId, upper, pose);
  const after = solveArmature(armOf(store)).get(upper).posed;
  closeV(after.head, before.head);
  // tail started at (0,1,0) relative to head (0,2,0): rotating 90 degrees about Z gives (1,0,0) offset
  closeV(after.tail, [1, 2, 0]);
});

test('turning about a moved pivot keeps the pivot fixed in the world', () => {
  const { store, armId, upper } = rig();
  // pivot at the middle of the upper bone (rest coordinates: length 1, so local (0,0.5,0))
  store.setPivot(armId, upper, [0, 0.5, 0]);
  const arm = armOf(store);
  const pivot0 = pivotWorld(arm, upper);
  closeV(pivot0, [0, 1.5, 0]);
  const pose = turnedPose(arm, upper, axisTurn([0, 0, 1], 0.7));
  store.setPoseTransform(armId, upper, pose);
  const pivot1 = pivotWorld(armOf(store), upper);
  closeV(pivot1, pivot0, 1e-6);
  // the solved posed frame has the same pivot point (sanity check against the solver)
  const solved = solveArmature(armOf(store)).get(upper);
  const viaSolver = transformPoint(solved.matrix, [0, 0.5, 0]);
  closeV(viaSolver, pivot0, 1e-6);
});

test('moving the pivot does not move the bone, and the pivot follows the drag', () => {
  const { store, armId, upper } = rig();
  store.setPoseTransform(armId, upper, turnedPose(armOf(store), upper, axisTurn([1, 0, 0], 0.4)));
  const posed0 = solveArmature(armOf(store)).get(upper).posed;
  const c0 = pivotWorld(armOf(store), upper);
  const delta = [0.3, -0.2, 0.1];
  const newPivot = movedPivot(armOf(store), upper, delta);
  store.setPivot(armId, upper, newPivot);
  const posed1 = solveArmature(armOf(store)).get(upper).posed;
  closeV(posed1.head, posed0.head);
  closeV(posed1.tail, posed0.tail);
  closeV(pivotWorld(armOf(store), upper), [c0[0] + delta[0], c0[1] + delta[1], c0[2] + delta[2]], 1e-6);
});

test('turning a parent carries its child, and the child keeps its own pose', () => {
  const { store, armId, upper, lower } = rig();
  store.setPivot(armId, lower, [0, 0, 0]);   // the child turns at its joint, so it stays attached to the parent
  store.setPoseTransform(armId, lower, turnedPose(armOf(store), lower, axisTurn([0, 0, 1], 0.5)));
  const lowerTail0 = solveArmature(armOf(store)).get(lower).posed.tail;
  store.setPoseTransform(armId, upper, turnedPose(armOf(store), upper, axisTurn([0, 0, 1], 0.3)));
  const solved = solveArmature(armOf(store));
  // the lower bone's head still sits on the upper bone's posed tail
  closeV(solved.get(lower).posed.head, solved.get(upper).posed.tail, 1e-6);
  assert.notDeepEqual(solved.get(lower).posed.tail, lowerTail0);
});

test('free rotation sign: dragging right turns the near side to the right, down turns it down', () => {
  const right = [1, 0, 0], up = [0, 1, 0];          // camera looks down -Z, so the near side is +Z
  const near = (q) => transformPoint(compose(q, [0, 0, 0]), [0, 0, 1]);
  assert.ok(near(freeTurn(10, 0, right, up))[0] > 0, 'rightward drag moves the near point to +X');
  assert.ok(near(freeTurn(0, 10, right, up))[1] < 0, 'downward drag moves the near point to -Y');
  assert.ok(near(freeTurn(-10, 0, right, up))[0] < 0, 'leftward drag moves it to -X');
});

// Arc drag: the arc follows the finger along its own screen direction.
test('arc step follows the pointer along the arc on screen', () => {
  // Arc runs straight up the screen: 100 px per radian.
  close(arcStep([0, 100], [0, -5]), -0.05);
  close(arcStep([0, 100], [0, 5]), 0.05);
  // Sideways movement across a vertical arc does nothing.
  close(arcStep([0, 100], [5, 0]), 0);
  // Diagonal movement: only its component along the arc counts.
  close(arcStep([100, 0], [4, 9]), 0.04);
});

test('arc step is zero where the arc is seen edge-on (no guessed direction)', () => {
  assert.equal(arcStep([0.2, 0.1], [30, 30]), 0);
  assert.equal(arcStep([0, 0], [10, 10]), 0);
});

test('arc step never flips when the same movement is repeated along a run', () => {
  // Pointer moving steadily up the screen; the arc's screen direction stays the same, so every step has the same sign.
  const steps = [];
  for (let i = 0; i < 10; i++) steps.push(arcStep([0, 60], [0, -4]));
  assert.ok(steps.every((s) => s < 0));
});
