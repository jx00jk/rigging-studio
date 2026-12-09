import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closestParamOnLine, rayPlaneHit, distanceToSegment } from '../src/gizmo/geometry.js';
import { createArmatureStore } from '../src/armature/store.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('closestParamOnLine: ray crossing the X axis at x=2 gives s=2', () => {
  // X axis through origin; ray from above (y=5) pointing down at x=2
  const s = closestParamOnLine([2, 5, 0], [0, -1, 0], [0, 0, 0], [1, 0, 0]);
  close(s, 2);
});

test('closestParamOnLine: ray that is skew to the line picks the nearest point', () => {
  const s = closestParamOnLine([0, 0, 3], [0, 1, 0], [0, 0, 0], [1, 0, 0]);
  close(s, 0);
});

test('closestParamOnLine: returns null for a ray parallel to the line', () => {
  assert.equal(closestParamOnLine([0, 1, 0], [1, 0, 0], [0, 0, 0], [1, 0, 0]), null);
});

test('closestParamOnLine: scale of the line direction does not change the result', () => {
  const a = closestParamOnLine([2, 5, 0], [0, -1, 0], [0, 0, 0], [1, 0, 0]);
  const b = closestParamOnLine([2, 5, 0], [0, -1, 0], [0, 0, 0], [3, 0, 0]);
  close(a, 2);
  close(b * 3, 2);
});

test('rayPlaneHit: ray down onto the XZ plane', () => {
  const p = rayPlaneHit([1, 4, 2], [0, -1, 0], [0, 0, 0], [0, 1, 0]);
  assert.deepEqual(p.map((v) => +v.toFixed(9)), [1, 0, 2]);
});

test('rayPlaneHit: ray parallel to plane returns null', () => {
  assert.equal(rayPlaneHit([0, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]), null);
});

test('distanceToSegment: midpoint and end cases', () => {
  close(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
  close(distanceToSegment({ x: -4, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 4);
});

// Store: moving a bone carries connected children, leaves the parent and unconnected children.
function chain() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  const root = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Mid', head: [0, 1, 0], tail: [0, 2, 0], parent: root });
  const mid = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Leaf', head: [0, 2, 0], tail: [0, 3, 0], parent: mid });
  store.addBone(armId, { name: 'Loose', head: [5, 0, 0], tail: [5, 1, 0], parent: root });
  return { store, armId };
}

test('moveBone moves the bone and its connected chain, not the parent or loose children', () => {
  const { store, armId } = chain();
  const byName = (n) => store.getState().armatures[0].bones.find((b) => b.name === n);
  store.moveBone(armId, byName('Mid').id, [1, 0, 0]);
  assert.deepEqual(byName('Mid').head, [1, 1, 0]);
  assert.deepEqual(byName('Mid').tail, [1, 2, 0]);
  assert.deepEqual(byName('Leaf').head, [1, 2, 0]);
  assert.deepEqual(byName('Leaf').tail, [1, 3, 0]);
  assert.deepEqual(byName('Root').head, [0, 0, 0]);
  assert.deepEqual(byName('Root').tail, [0, 1, 0]);
  assert.deepEqual(byName('Loose').head, [5, 0, 0]);
});

test('moveBone on a root bone moves its connected descendants', () => {
  const { store, armId } = chain();
  const byName = (n) => store.getState().armatures[0].bones.find((b) => b.name === n);
  store.moveBone(armId, byName('Root').id, [0, 0, 2]);
  assert.deepEqual(byName('Root').tail, [0, 1, 2]);
  assert.deepEqual(byName('Mid').head, [0, 1, 2]);
  assert.deepEqual(byName('Leaf').tail, [0, 3, 2]);
  assert.deepEqual(byName('Loose').head, [5, 0, 0]);
});
