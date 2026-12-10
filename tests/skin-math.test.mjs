// Skinning transform used by the runtime: skin matrix = posed bone matrix * inverse(rest frame at bind).
// At bind time (rest pose) every skin matrix must be the identity, so the mesh does not move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { solveArmature, restFrame } from '../src/armature/skeleton.js';
import { mmul, rigidInverse, transformPoint, qFromAxisAngle } from '../src/armature/math.js';

const eps = 1e-6;
const closeVec = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${v} != ${b[i]}`));
const isIdentity = (m) => m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < eps);

// Skin matrices as the runtime builds them: one inverse per bone, taken at bind time.
function bindSkins(arm) {
  return new Map(arm.bones.map((b) => [b.id, rigidInverse(restFrame(b))]));
}
function skinMatrices(arm, inverses) {
  const solved = solveArmature(arm);
  return new Map(arm.bones.map((b) => [b.id, mmul(solved.get(b.id).matrix, inverses.get(b.id))]));
}

function rig() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  const root = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Kid', head: [0, 1, 0], tail: [0.5, 1.6, 0.2], parent: root });
  const kid = store.getState().armatures[0].bones.at(-1).id;
  return { store, armId, root, kid };
}

test('at bind (rest pose) every skin matrix is the identity, including after a rest edit', () => {
  const { store, armId, root, kid } = rig();
  store.rotateBoneRest(armId, root, qFromAxisAngle([0, 0, 1], 0.4));   // rest edited before binding
  const arm = store.getState().armatures[0];
  for (const m of skinMatrices(arm, bindSkins(arm)).values()) assert.ok(isIdentity(m));
});

test('a posed bone deforms its vertices by exactly its pose', () => {
  const { store, armId, root, kid } = rig();
  const arm0 = store.getState().armatures[0];
  const inverses = bindSkins(arm0);                       // bound at rest
  store.setPoseTransform(armId, root, { rot: [0, 0, Math.sin(0.3), Math.cos(0.3)], shift: [0, 0, 0] });
  const arm = store.getState().armatures[0];
  const posed = solveArmature(arm);
  const skin = skinMatrices(arm, inverses);
  // A vertex at the kid's rest tail moves to the kid's posed tail.
  const kidRestTail = arm0.bones.find((b) => b.id === kid).tail;
  closeVec(transformPoint(skin.get(kid), kidRestTail), posed.get(kid).posed.tail);
  // A vertex at the root's rest tail moves to the root's posed tail.
  const rootRestTail = arm0.bones.find((b) => b.id === root).tail;
  closeVec(transformPoint(skin.get(root), rootRestTail), posed.get(root).posed.tail);
});

test('after a rest edit without rebinding, the mesh follows the moved bone (bind is the reference)', () => {
  const { store, armId, root } = rig();
  const inverses = bindSkins(store.getState().armatures[0]);
  store.moveBone(armId, root, [0.5, 0, 0]);
  const skin = skinMatrices(store.getState().armatures[0], inverses);
  assert.ok(!isIdentity(skin.get(root)));
});

test('after rebinding, a rest edit leaves the mesh where it is', () => {
  const { store, armId, root } = rig();
  store.moveBone(armId, root, [0.5, 0, 0]);
  const arm = store.getState().armatures[0];
  for (const m of skinMatrices(arm, bindSkins(arm)).values()) assert.ok(isIdentity(m));
});
