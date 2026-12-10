// Joint drag: the dragged end lands on the finger's point in the posed scene, the far end stays put,
// and joined bones follow, for unposed and posed bones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore, ArmatureError } from '../src/armature/store.js';
import { solveArmature } from '../src/armature/skeleton.js';
import { qFromAxisAngle } from '../src/armature/math.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const closeV = (a, b, eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((v, i) => close(v, b[i], eps)); };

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
const bone = (store, id) => store.getState().armatures[0].bones.find((b) => b.id === id);
const posed = (store, id) => solveArmature(store.getState().armatures[0]).get(id).posed;

test('unposed bone: dragging the tail moves only the tail, onto the target', () => {
  const { store, armId, lower } = rig();
  const head0 = posed(store, lower).head.slice();
  store.dragJoint(armId, lower, 'tail', [0.4, -0.7, 0.2]);
  closeV(posed(store, lower).tail, [0.4, -0.7, 0.2]);
  closeV(posed(store, lower).head, head0);
});

test('unposed bone: dragging the head moves only the head, onto the target', () => {
  const { store, armId, lower } = rig();
  const tail0 = posed(store, lower).tail.slice();
  store.dragJoint(armId, lower, 'head', [0.2, 0.6, -0.1]);
  closeV(posed(store, lower).head, [0.2, 0.6, -0.1]);
  closeV(posed(store, lower).tail, tail0);
});

test('posed bone: its own far end stays fixed while the dragged joint reaches the target', () => {
  const { store, armId, lower } = rig();
  store.setPoseTransform(armId, lower, { rot: qFromAxisAngle([0, 0, 1], 0.7), shift: [0, 0, 0] });
  const head0 = posed(store, lower).head.slice();
  const target = [posed(store, lower).tail[0] + 0.3, posed(store, lower).tail[1] - 0.2, 0.1];
  store.dragJoint(armId, lower, 'tail', target);
  closeV(posed(store, lower).tail, target);
  closeV(posed(store, lower).head, head0);
});

test('posed parent: a joined child joint follows the finger and keeps its far end', () => {
  const { store, armId, upper, lower } = rig();
  store.setPoseTransform(armId, upper, { rot: qFromAxisAngle([0, 0, 1], 0.5), shift: [0, 0, 0] });
  const tail0 = posed(store, lower).tail.slice();
  const target = [posed(store, lower).head[0] - 0.25, posed(store, lower).head[1] + 0.1, 0.05];
  store.dragJoint(armId, lower, 'head', target);
  closeV(posed(store, lower).head, target);
  closeV(posed(store, lower).tail, tail0);
});

test('joined children follow a moved joint, so the joint stays connected', () => {
  const { store, armId, upper, lower } = rig();
  store.dragJoint(armId, upper, 'tail', [0.1, 0.4, 0]);
  closeV(bone(store, lower).head, bone(store, upper).tail);
});

test('joined parent follows when the child head is dragged', () => {
  const { store, armId, upper, lower } = rig();
  store.dragJoint(armId, lower, 'head', [0.05, 1.3, 0]);
  closeV(bone(store, upper).tail, bone(store, lower).head);
});

test('an unreachable target is refused with a named error and nothing changes', () => {
  const { store, armId, lower } = rig();
  const before = JSON.stringify(store.getState());
  assert.throws(() => store.dragJoint(armId, lower, 'tail', [NaN, 0, 0]), ArmatureError);
  assert.equal(JSON.stringify(store.getState()), before);
});

test('posed state is reported and reset returns the bones to rest', () => {
  const { store, armId, lower } = rig();
  assert.equal(store.isPosed(armId), false);
  store.setPoseTransform(armId, lower, { rot: qFromAxisAngle([0, 0, 1], 0.3), shift: [0, 0, 0] });
  assert.equal(store.isPosed(armId), true);
  store.resetPose(armId);
  assert.equal(store.isPosed(armId), false);
});
