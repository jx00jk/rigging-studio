// Group move, mirror rules and multi-select.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore, ArmatureError } from '../src/armature/store.js';

const close = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${v} != ${b[i]}`));

function chain() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  const last = () => store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  const root = last();
  store.addBone(armId, { name: 'Kid', head: [0, 1, 0], tail: [0, 2, 0], parent: root });   // connected
  const kid = last();
  store.addBone(armId, { name: 'Loose', head: [1, 0, 0], tail: [1, 1, 0], parent: root }); // not connected
  const loose = last();
  return { store, armId, root, kid, loose };
}

const bone = (store, id) => store.getState().armatures[0].bones.find((b) => b.id === id);

test('group move: a connected chain moves once, not twice', () => {
  const { store, armId, root, kid } = chain();
  store.moveBones(armId, [root, kid], [0.5, 0, 0]);
  close(bone(store, root).head, [0.5, 0, 0]);
  close(bone(store, kid).head, [0.5, 1, 0]);      // moved by the delta exactly once
  close(bone(store, kid).tail, [0.5, 2, 0]);
});

test('group move: unconnected selected bones each move by the delta', () => {
  const { store, armId, root, loose } = chain();
  store.moveBones(armId, [root, loose], [0, 0, 0.25]);
  close(bone(store, loose).head, [1, 0, 0.25]);
  close(bone(store, root).head, [0, 0, 0.25]);
});

test('group move is one undo step', () => {
  const { store, armId, root, kid } = chain();
  const before = JSON.stringify(store.getState());
  store.moveBones(armId, [root, kid], [0.5, 0, 0], 'drag');
  store.moveBones(armId, [root, kid], [0.5, 0, 0], 'drag');
  store.endGesture();
  store.undo();
  assert.equal(JSON.stringify(store.getState()), before);
});

test('mirror refuses when the parent has no mirror, and keeps the hierarchy as it was', () => {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  const root = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Shoulder.L', head: [0, 1, 0], tail: [0.5, 1, 0], parent: root });
  const sh = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Arm.L', head: [0.5, 1, 0], tail: [1, 1, 0], parent: sh });
  const arm = store.getState().armatures[0].bones.at(-1).id;
  const before = JSON.stringify(store.getState());
  assert.throws(() => store.mirrorBone(armId, arm, 'x'), (e) => e instanceof ArmatureError && e.code === 'noMirrorParent');
  assert.equal(JSON.stringify(store.getState()), before);
});

test('multi-select: while on, each selection toggles a bone; off, a selection replaces the bones', () => {
  const { store, armId, root, kid } = chain();
  store.selectBone(armId, root);
  store.setMultiSelect(true);
  store.selectBone(armId, kid);
  assert.deepEqual(store.getSelection().boneIds, [root, kid]);
  store.selectBone(armId, root);
  assert.deepEqual(store.getSelection().boneIds, [kid]);
  store.setMultiSelect(false);
  store.selectBone(armId, root);
  assert.deepEqual(store.getSelection().boneIds, [root]);
});
