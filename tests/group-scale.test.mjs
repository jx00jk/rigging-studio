// Group scale: selected bones scale about one shared centre; joined bones stay joined.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore, ArmatureError } from '../src/armature/store.js';
import { boneLength } from '../src/armature/skeleton.js';

const closeNum = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const close = (a, b, eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${v} != ${b[i]}`));
const last = (store) => store.getState().armatures[0].bones.at(-1).id;
const bone = (store, id) => store.getState().armatures[0].bones.find((b) => b.id === id);

function rig() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  const root = last(store);
  store.addBone(armId, { name: 'Kid', head: [0, 1, 0], tail: [0, 2, 0], parent: root });
  const kid = last(store);
  store.addBone(armId, { name: 'Loose', head: [1, 0, 0], tail: [1, 1, 0] });
  const loose = last(store);
  return { store, armId, root, kid, loose };
}

const snapOf = (store, ids) => Object.fromEntries(ids.map((id) => [id, { head: [...bone(store, id).head], tail: [...bone(store, id).tail] }]));

test('group scale: joined children are included and stay joined; lengths scale by the factor', () => {
  const { store, armId, root, kid, loose } = rig();
  const ids = store.jointedClosure(armId, [root, loose]);
  assert.deepEqual(ids.sort(), [root, kid, loose].sort());
  const snap = snapOf(store, ids);
  const centre = [0, 0.5, 0];
  store.scaleBones(armId, snap, centre, 1.5);
  close(bone(store, kid).head, bone(store, root).tail);
  closeNum(boneLength(bone(store, root)), 1.5);
  closeNum(boneLength(bone(store, kid)), 1.5);
  closeNum(boneLength(bone(store, loose)), 1.5);
  // The root's middle stays at the centre (the centre is the root's middle).
  close(bone(store, root).head.map((v, i) => (v + bone(store, root).tail[i]) / 2), centre);
});

test('group scale is from the start, not compounded between steps', () => {
  const { store, armId, root, loose } = rig();
  const snap = snapOf(store, store.jointedClosure(armId, [root, loose]));
  store.scaleBones(armId, snap, [0, 0.5, 0], 2);
  store.scaleBones(armId, snap, [0, 0.5, 0], 2);
  closeNum(boneLength(bone(store, loose)), 2);
});

test('group scale below the minimum length is refused and changes nothing', () => {
  const { store, armId, root, loose } = rig();
  const before = JSON.stringify(store.getState());
  const snap = snapOf(store, store.jointedClosure(armId, [root, loose]));
  assert.throws(() => store.scaleBones(armId, snap, [0, 0.5, 0], 1e-6), (e) => e instanceof ArmatureError && e.code === 'zeroLength');
  assert.equal(JSON.stringify(store.getState()), before);
});
