// Moving a bone by a world delta when its parent is posed: the bone must follow the delta exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { solveArmature } from '../src/armature/skeleton.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

function rig() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Parent', head: [0, 0, 0], tail: [0, 1, 0] });
  const parent = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Child', head: [0, 1, 0], tail: [0.5, 1.5, 0], parent });
  const child = store.getState().armatures[0].bones.at(-1).id;
  return { store, armId, parent, child };
}
const posedMid = (store, armId, id) => {
  const arm = store.getState().armatures[0];
  const p = solveArmature(arm).get(id).posed;
  return [0, 1, 2].map((i) => (p.head[i] + p.tail[i]) / 2);
};

for (const [label, rot] of [['unposed parent', [0, 0, 0, 1]], ['parent turned 180 degrees about z', [0, 0, 1, 0]]]) {
  test(`child follows a world move with ${label}`, () => {
    const { store, armId, parent, child } = rig();
    store.setPoseTransform(armId, parent, { rot, shift: [0, 0, 0] });
    const m0 = posedMid(store, armId, child);
    const d = [0.3, -0.2, 0.1];
    store.moveBone(armId, child, d);
    const m1 = posedMid(store, armId, child);
    for (let i = 0; i < 3; i++) close(m1[i] - m0[i], d[i]);
  });
}
