// Scaling a bone about its middle (the orange outer ring).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const closeV = (a, b, eps = 1e-9) => a.forEach((v, i) => close(v, b[i], eps));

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

test('scaling about the middle keeps the middle and doubles the length', () => {
  const { store, armId, upper } = rig();
  const head0 = [0, 2, 0], tail0 = [0, 1, 0];
  store.scaleBone(armId, upper, { head0, tail0, factor: 2 });
  closeV(bone(store, upper).head, [0, 2.5, 0]);
  closeV(bone(store, upper).tail, [0, 0.5, 0]);
});

test('a scale step uses the drag-start shape, so repeated steps do not compound', () => {
  const { store, armId, upper } = rig();
  const head0 = [0, 2, 0], tail0 = [0, 1, 0];
  store.scaleBone(armId, upper, { head0, tail0, factor: 1.5 }, 'g');
  store.scaleBone(armId, upper, { head0, tail0, factor: 0.8 }, 'g');
  closeV(bone(store, upper).head, [0, 1.9, 0]);
  closeV(bone(store, upper).tail, [0, 1.1, 0]);
});

test('a child connected at the tail follows the new tail', () => {
  const { store, armId, upper, lower } = rig();
  const head0 = [0, 2, 0], tail0 = [0, 1, 0];
  store.scaleBone(armId, upper, { head0, tail0, factor: 2 });
  closeV(bone(store, lower).head, [0, 0.5, 0]);
  closeV(bone(store, lower).tail, [0, 0, 0]);
});

test('a scale that would make the bone too short is refused and changes nothing', () => {
  const { store, armId, upper } = rig();
  const before = JSON.stringify(bone(store, upper));
  assert.throws(() => store.scaleBone(armId, upper, { head0: [0, 2, 0], tail0: [0, 1, 0], factor: 1e-6 }));
  assert.equal(JSON.stringify(bone(store, upper)), before);
});
