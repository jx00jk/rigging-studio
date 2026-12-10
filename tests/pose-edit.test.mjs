// Edit mode and pose mode of the gizmo must touch different data.
//   edit turn : rest shape turns (length kept, connected children follow), pose unchanged
//   pose move : pose translation changes so the bone moves by the world delta, rest unchanged
//   pose turn : pose rotation changes, rest unchanged
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { solveArmature, boneLength } from '../src/armature/skeleton.js';
import { movedPose, turnedPose, pivotWorld } from '../src/gizmo/rotate-math.js';
import { qFromAxisAngle } from '../src/armature/math.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const closeVec = (a, b, eps = 1e-6) => a.forEach((v, i) => close(v, b[i], eps));

function rig() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Parent', head: [0, 0, 0], tail: [0, 1, 0] });
  const parent = store.getState().armatures[0].bones.at(-1).id;
  // Child connected at the parent's tail (joint), and a grandchild connected to the child.
  store.addBone(armId, { name: 'Child', head: [0, 1, 0], tail: [0.5, 1.5, 0], parent });
  const child = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Grand', head: [0.5, 1.5, 0], tail: [0.5, 2.5, 0], parent: child });
  const grand = store.getState().armatures[0].bones.at(-1).id;
  return { store, armId, parent, child, grand };
}

const armOf = (store) => store.getState().armatures[0];
const boneOf = (store, id) => armOf(store).bones.find((b) => b.id === id);
const posedOf = (store, id) => solveArmature(armOf(store)).get(id).posed;
const restSnapshot = (store) => armOf(store).bones.map((b) => ({ id: b.id, head: [...b.head], tail: [...b.tail] }));

test('edit turn keeps length, keeps joints connected, and leaves the pose alone', () => {
  const { store, armId, parent, child, grand } = rig();
  store.setPoseTransform(armId, parent, { rot: [0, 0, Math.sin(0.2), Math.cos(0.2)], shift: [0, 0, 0] });
  const poseOf = (b) => ({ id: b.id, rot: b.rot ? [...b.rot] : null, poseShift: b.poseShift ? [...b.poseShift] : null });
  const poseBefore = armOf(store).bones.map(poseOf);
  const lenBefore = boneLength(boneOf(store, child));
  const rd = qFromAxisAngle([0, 0, 1], 0.5);
  store.rotateBoneRest(armId, child, rd);
  const c = boneOf(store, child);
  close(boneLength(c), lenBefore);
  closeVec(boneOf(store, grand).head, c.tail);   // grandchild still joined at the child's tail
  const poseAfter = armOf(store).bones.map(poseOf);
  assert.deepEqual(poseAfter, poseBefore);
});

test('edit turn with an unposed armature changes the rest shape only', () => {
  const { store, armId, child } = rig();
  const before = restSnapshot(store);
  store.rotateBoneRest(armId, child, qFromAxisAngle([0, 0, 1], 0.7));
  const after = restSnapshot(store);
  assert.notDeepEqual(after, before);
  for (const b of armOf(store).bones) {
    assert.deepEqual(b.rot ?? [0, 0, 0, 1], [0, 0, 0, 1]);
    assert.deepEqual(b.poseShift ?? [0, 0, 0], [0, 0, 0]);
  }
});

test('pose move: the bone moves by the world delta, its rest shape is untouched', () => {
  const { store, armId, parent, child } = rig();
  store.setPoseTransform(armId, parent, { rot: [0, 0, Math.sin(0.4), Math.cos(0.4)], shift: [0, 0, 0] });
  const rest0 = restSnapshot(store);
  const p0 = posedOf(store, child).head;
  const d = [0.3, -0.2, 0.1];
  const pose = movedPose(armOf(store), child, d);
  store.setPoseTransform(armId, child, pose);
  const p1 = posedOf(store, child).head;
  closeVec(p1, [p0[0] + d[0], p0[1] + d[1], p0[2] + d[2]], 1e-5);
  assert.deepEqual(restSnapshot(store), rest0);
});

test('pose move: parent pose is not changed, and the grandchild follows the moved child', () => {
  const { store, armId, parent, child, grand } = rig();
  store.setPoseTransform(armId, parent, { rot: [0, 0, Math.sin(0.4), Math.cos(0.4)], shift: [0, 0, 0] });
  const parentPose = [...boneOf(store, parent).rot];
  const d = [0, 0.4, 0];
  const grandBefore = posedOf(store, grand).head;
  store.setPoseTransform(armId, child, movedPose(armOf(store), child, d));
  assert.deepEqual(boneOf(store, parent).rot, parentPose);
  // The grandchild's own pose is identity and it hangs from the child's tail, so it moves by d too.
  const grandAfter = posedOf(store, grand).head;
  closeVec(grandAfter, [grandBefore[0] + d[0], grandBefore[1] + d[1], grandBefore[2] + d[2]], 1e-5);
});

test('pose turn about the pivot keeps the pivot in place and the rest shape', () => {
  const { store, armId, child } = rig();
  const rest0 = restSnapshot(store);
  const arm = armOf(store);
  const solved = solveArmature(arm);
  const c0 = pivotWorld(arm, child, solved);
  const rd = qFromAxisAngle([0, 0, 1], 0.6);
  store.setPoseTransform(armId, child, turnedPose(arm, child, rd, solved));
  const c1 = pivotWorld(armOf(store), child);
  closeVec(c1, c0, 1e-5);
  assert.deepEqual(restSnapshot(store), rest0);
});
