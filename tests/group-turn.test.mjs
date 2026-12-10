// Group turn: several selected bones turn about one shared centre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { solveArmature, boneLength } from '../src/armature/skeleton.js';
import { turnedPose, turnedPoseAbout, pivotWorld } from '../src/gizmo/rotate-math.js';
import { qFromAxisAngle, qrotate } from '../src/armature/math.js';

const close = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${v} != ${b[i]}`));
const bone = (store, id) => store.getState().armatures[0].bones.find((b) => b.id === id);
const last = (store) => store.getState().armatures[0].bones.at(-1).id;

test('edit group turn: selected bones turn about the shared centre, lengths kept, joints kept', () => {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  const root = last(store);
  store.addBone(armId, { name: 'Kid', head: [0, 1, 0], tail: [0, 2, 0], parent: root });
  const kid = last(store);
  store.addBone(armId, { name: 'Loose', head: [1, 0, 0], tail: [1, 1, 0] });
  const loose = last(store);
  const rd = qFromAxisAngle([0, 0, 1], Math.PI / 2);
  const centre = [0, 0.5, 0];                       // the root's middle at the start of the drag
  const lenLoose = boneLength(bone(store, loose));
  store.rotateBones(armId, [root, loose], rd, centre);
  close(bone(store, kid).head, bone(store, root).tail);                  // still joined
  assert.ok(Math.abs(boneLength(bone(store, loose)) - lenLoose) < 1e-9);
  // The loose bone's head (1,0,0) turns by 90 degrees about (0,0.5,0): (1,0,0)-c = (1,-0.5,0) -> (0.5,1,0) -> c + = (0.5,1.5,0).
  close(bone(store, loose).head, [0.5, 1.5, 0]);
});

test('edit group turn is one undo step', () => {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const a = last(store);
  store.addBone(armId, { name: 'B', head: [1, 0, 0], tail: [1, 1, 0] });
  const b = last(store);
  const before = JSON.stringify(store.getState());
  const rd = qFromAxisAngle([0, 0, 1], 0.2);
  store.rotateBones(armId, [a, b], rd, [0, 0.5, 0], 'turn');
  store.rotateBones(armId, [a, b], rd, [0, 0.5, 0], 'turn');
  store.endGesture();
  store.undo();
  assert.equal(JSON.stringify(store.getState()), before);
});

test('turnedPoseAbout with the bone pivot equals turnedPose', () => {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const a = last(store);
  store.setPoseTransform(armId, a, { rot: [0, 0, Math.sin(0.3), Math.cos(0.3)], shift: [0.1, 0, 0] });
  const arm = store.getState().armatures[0];
  const solved = solveArmature(arm);
  const rd = qFromAxisAngle([1, 0, 0], 0.4);
  const p = turnedPose(arm, a, rd, solved);
  const q = turnedPoseAbout(arm, a, rd, pivotWorld(arm, a, solved), solved);
  close(p.rot, q.rot);
  close(p.shift, q.shift);
});

test('pose group turn: unrelated roots turn about the same point, distances and angles kept', () => {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'R1', head: [0, 0, 0], tail: [0, 1, 0] });
  const r1 = last(store);
  store.addBone(armId, { name: 'R2', head: [2, 0, 0], tail: [2, 1, 0] });
  const r2 = last(store);
  const C = [1, 0, 0];
  const rd = qFromAxisAngle([0, 0, 1], 0.9);
  const before = solveArmature(store.getState().armatures[0]);
  const p1 = before.get(r1).posed.head, p2 = before.get(r2).posed.head;
  for (const id of [r1, r2]) {
    const arm = store.getState().armatures[0];
    store.setPoseTransform(armId, id, turnedPoseAbout(arm, id, rd, C, solveArmature(arm)));
  }
  const after = solveArmature(store.getState().armatures[0]);
  // Each point turns about C: the new point is C + R(p - C).
  const turn = (p) => { const v = qrotate(rd, [p[0] - C[0], p[1] - C[1], p[2] - C[2]]); return [C[0] + v[0], C[1] + v[1], C[2] + v[2]]; };
  close(after.get(r1).posed.head, turn(p1));
  close(after.get(r2).posed.head, turn(p2));
});
