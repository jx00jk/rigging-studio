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

// ---- gizmo pivot turns (edit mode) and the length option ----
import { qrotate } from '../src/armature/math.js';
import { lengthKeptTarget } from '../src/armature/joint.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('edit turn about the head keeps the head and the length; the tail turns', () => {
  const { store, armId, lower } = rig();
  const rd = qFromAxisAngle([0, 0, 1], 0.6);
  const h0 = posed(store, lower).head.slice(), t0 = posed(store, lower).tail.slice();
  store.rotateBoneRest(armId, lower, rd, null, 'head');
  closeV(posed(store, lower).head, h0);
  closeV(posed(store, lower).tail, [h0[0], h0[1], h0[2]].map((v, i) => v + qrotate(rd, t0.map((x, j) => x - h0[j]))[i]));
  close(dist(posed(store, lower).head, posed(store, lower).tail), dist(h0, t0));
});

test('edit turn about the middle keeps the middle fixed', () => {
  const { store, armId, lower } = rig();
  const p0 = posed(store, lower);
  const mid0 = p0.head.map((v, i) => (v + p0.tail[i]) / 2);
  store.rotateBoneRest(armId, lower, qFromAxisAngle([1, 0, 0], 0.4), null, 'middle');
  const p1 = posed(store, lower);
  closeV(p1.head.map((v, i) => (v + p1.tail[i]) / 2), mid0);
});

test('edit turn under a posed parent turns the bone by the world rotation about the pivot', () => {
  const { store, armId, upper, lower } = rig();
  store.setPoseTransform(armId, upper, { rot: qFromAxisAngle([0, 0, 1], 0.5), shift: [0, 0, 0] });
  const rd = qFromAxisAngle([0, 0, 1], 0.8);
  const p0 = posed(store, lower);
  store.rotateBoneRest(armId, lower, rd, null, 'head');
  const p1 = posed(store, lower);
  closeV(p1.head, p0.head);
  closeV(p1.tail, p0.head.map((v, i) => v + qrotate(rd, p0.tail.map((x, j) => x - p0.head[j]))[i]));
});

test('a joined child follows the parent when the parent turns about its middle', () => {
  const { store, armId, upper, lower } = rig();
  store.rotateBoneRest(armId, upper, qFromAxisAngle([0, 0, 1], 0.3), null, 'middle');
  closeV(bone(store, lower).head, bone(store, upper).tail);
});

test('length kept: the target moves onto the sphere around the far end at the bone length', () => {
  const { store, armId, lower } = rig();
  const arm = store.getState().armatures[0];
  const p = posed(store, lower);
  const L = dist(p.head, p.tail);
  const t = lengthKeptTarget(arm, lower, 'tail', [p.head[0] + 3, p.head[1], p.head[2]]);
  close(dist(t, p.head), L, 1e-9);
  closeV(t.map((v, i) => v - p.head[i]).map((v) => v / L), [1, 0, 0], 1e-9);
});
