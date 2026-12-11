// Armature engine tests: math, solver (rest/pose/local/world) and store operations.
// Run with: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  vclose, qFromTo, qFromEulerDeg, qrotate, compose, rigidInverse, mmul,
  transformPoint, identity
} from '../src/armature/math.js';
import { solveArmature, worldToLocal, localToWorld, boneLength, restFrame as restFrameOf, pivotLocalOf as pivotLocalOfTest, pivotModeOf } from '../src/armature/skeleton.js';
import { createArmatureStore, mirrorName, ArmatureError } from '../src/armature/store.js';

const close = (a, b, tol = 1e-6) => assert.ok(vclose(a, b, tol), `expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);

// ---------- math ----------

test('qFromTo rotates Y onto the requested direction', () => {
  const dirs = [[1, 0, 0], [0, -1, 0], [0.3, 0.7, -0.2], [0, 0, 1]];
  for (const d of dirs) {
    const q = qFromTo([0, 1, 0], d);
    const r = qrotate(q, [0, 1, 0]);
    const n = Math.hypot(...d);
    close(r, d.map((v) => v / n));
  }
});

test('euler rotation: 90 degrees about Z maps X to Y', () => {
  const q = qFromEulerDeg([0, 0, 90]);
  close(qrotate(q, [1, 0, 0]), [0, 1, 0]);
});

test('rigidInverse really inverts a rotation+translation', () => {
  const m = compose(qFromEulerDeg([20, -35, 60]), [1, 2, -3]);
  const id = mmul(m, rigidInverse(m));
  for (let i = 0; i < 16; i++) {
    const expected = i === 0 || i === 5 || i === 10 || i === 15 ? 1 : 0;
    assert.ok(Math.abs(id[i] - expected) < 1e-9, `element ${i}`);
  }
});

test('identity transform leaves points unchanged', () => {
  close(transformPoint(identity(), [3, -2, 7]), [3, -2, 7]);
});

// ---------- solver ----------

function chain() {
  return {
    id: 'a1',
    name: 'Test',
    bones: [
      { id: 'b1', name: 'Root', parent: null, head: [0, 0, 0], tail: [0, 1, 0], pose: [0, 0, 0] },
      { id: 'b2', name: 'Child', parent: 'b1', head: [0, 1, 0], tail: [0, 2, 0], pose: [0, 0, 0] },
      { id: 'b3', name: 'Leaf', parent: 'b2', head: [0, 2, 0], tail: [0, 2.5, 0], pose: [0, 0, 0] }
    ]
  };
}

test('solver: zero pose reproduces the stored rest positions', () => {
  const out = solveArmature(chain());
  close(out.get('b2').posed.head, [0, 1, 0]);
  close(out.get('b2').posed.tail, [0, 2, 0]);
  close(out.get('b3').posed.tail, [0, 2.5, 0]);
});

test('solver: child local rest coordinates are relative to the parent rest frame', () => {
  const out = solveArmature(chain());
  // parent's frame: origin at its head, +Y along its length -> child head sits at local (0,1,0)
  close(out.get('b2').local.head, [0, 1, 0]);
  close(out.get('b2').local.tail, [0, 2, 0]);
});

test('solver: rotating a child pose moves its tail, keeping its length', () => {
  const arm = chain();
  arm.bones[1].pose = [0, 0, 90];
  const out = solveArmature(arm);
  const posed = out.get('b2').posed;
  close(posed.head, [0, 1, 0]);
  close(posed.tail, [-1, 1, 0]);
  const len = Math.hypot(posed.tail[0] - posed.head[0], posed.tail[1] - posed.head[1], posed.tail[2] - posed.head[2]);
  assert.ok(Math.abs(len - 1) < 1e-6);
});

test('solver: rotating a parent carries its children along', () => {
  const arm = chain();
  arm.bones[0].pose = [0, 0, 90];
  const out = solveArmature(arm);
  close(out.get('b2').posed.head, [-1, 0, 0]);
  close(out.get('b2').posed.tail, [-2, 0, 0]);
});

test('solver: world/local helpers round-trip', () => {
  const arm = chain();
  const p = [0.4, 1.7, -0.6];
  const local = worldToLocal(arm, 'b2', p);
  close(localToWorld(arm, 'b2', local), p);
});

test('solver: root bones have local == world', () => {
  const out = solveArmature(chain());
  close(out.get('b1').local.tail, [0, 1, 0]);
});

test('solver: detects cycles', () => {
  const arm = chain();
  arm.bones[0].parent = 'b3';
  assert.throws(() => solveArmature(arm), /cycle/);
});

// ---------- naming ----------

test('mirrorName swaps left/right suffixes and words', () => {
  assert.equal(mirrorName('Arm.L'), 'Arm.R');
  assert.equal(mirrorName('Arm_R'), 'Arm_L');
  assert.equal(mirrorName('Leg-L'), 'Leg-R');
  assert.equal(mirrorName('LeftHand'), 'RightHand');
  assert.equal(mirrorName('Spine'), 'Spine_mirror');
});

// ---------- store ----------

function newStoreWithArm() {
  const store = createArmatureStore();
  const armId = store.createArmature('Human');
  return { store, armId };
}

test('store: add, rename, unique names', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 2, 0] });
  const arm = store.getArmature(armId);
  assert.equal(arm.bones.find((x) => x.id === a).name, 'Arm');
  assert.equal(arm.bones.find((x) => x.id === b).name, 'Arm.001');
  store.renameBone(armId, b, 'Forearm');
  assert.equal(store.getArmature(armId).bones.find((x) => x.id === b).name, 'Forearm');
});

test('store: rejects zero-length bones', () => {
  const { store, armId } = newStoreWithArm();
  assert.throws(() => store.addBone(armId, { head: [1, 1, 1], tail: [1, 1, 1] }), /too short/);
});

test('store: addChildBone continues the parent direction', () => {
  const { store, armId } = newStoreWithArm();
  const root = store.addBone(armId, { name: 'Spine', head: [0, 0, 0], tail: [0, 1, 0] });
  const child = store.addChildBone(armId, root, { length: 0.5, name: 'Neck' });
  const bone = store.getArmature(armId).bones.find((b) => b.id === child);
  assert.equal(bone.parent, root);
  close(bone.head, [0, 1, 0]);
  close(bone.tail, [0, 1.5, 0]);
});

test('store: setParent blocks cycles', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0, 2, 0], parent: a });
  assert.throws(() => store.setParent(armId, a, b), ArmatureError);
  store.setParent(armId, b, null);
  assert.equal(store.getArmature(armId).bones.find((x) => x.id === b).parent, null);
});

test('store: deleteBone reparents children by default', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0, 2, 0], parent: a });
  store.addBone(armId, { name: 'C', head: [0, 2, 0], tail: [0, 3, 0], parent: b });
  store.deleteBone(armId, b);
  const bones = store.getArmature(armId).bones;
  assert.equal(bones.length, 2);
  assert.equal(bones.find((x) => x.name === 'C').parent, a);
});

test('store: deleteBone recursive removes the subtree', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0, 2, 0], parent: a });
  store.addBone(armId, { name: 'C', head: [0, 2, 0], tail: [0, 3, 0], parent: b });
  store.deleteBone(armId, b, { mode: 'recursive' });
  assert.deepEqual(store.getArmature(armId).bones.map((x) => x.name), ['A']);
});

test('store: duplicateBone creates a unique copy', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'Hand', head: [0, 0, 0], tail: [0, 1, 0] });
  const copy = store.duplicateBone(armId, a);
  const bone = store.getArmature(armId).bones.find((x) => x.id === copy);
  assert.equal(bone.name, 'Hand.001');
  assert.notDeepEqual(bone.head, [0, 0, 0]);
});

test('store: mirrorBone creates the opposite side with negated X', () => {
  const { store, armId } = newStoreWithArm();
  const shoulder = store.addBone(armId, { name: 'Shoulder.L', head: [0.2, 1.4, 0], tail: [0.6, 1.4, 0] });
  store.mirrorBone(armId, shoulder, 'x');
  const mirrored = store.getArmature(armId).bones.find((b) => b.name === 'Shoulder.R');
  assert.ok(mirrored, 'mirrored bone created');
  close(mirrored.head, [-0.2, 1.4, 0]);
  close(mirrored.tail, [-0.6, 1.4, 0]);
});

test('store: mirror keeps hierarchy when the parent has a mirrored twin', () => {
  const { store, armId } = newStoreWithArm();
  const armL = store.addBone(armId, { name: 'Arm.L', head: [0.5, 1.4, 0], tail: [0.8, 1.2, 0] });
  const forearmL = store.addBone(armId, { name: 'Forearm.L', head: [0.8, 1.2, 0], tail: [1.0, 1.0, 0], parent: armL });
  store.mirrorBone(armId, armL, 'x');
  store.mirrorBone(armId, forearmL, 'x');
  const bones = store.getArmature(armId).bones;
  const armR = bones.find((b) => b.name === 'Arm.R');
  const forearmR = bones.find((b) => b.name === 'Forearm.R');
  assert.equal(forearmR.parent, armR.id);
});

test('store: mirror refuses to overwrite an existing name', () => {
  const { store, armId } = newStoreWithArm();
  const l = store.addBone(armId, { name: 'Leg.L', head: [0.1, 0, 0], tail: [0.1, 1, 0] });
  store.addBone(armId, { name: 'Leg.R', head: [-0.1, 0, 0], tail: [-0.1, 1, 0] });
  assert.throws(() => store.mirrorBone(armId, l), /already exists/);
});

test('store: setBoneLength keeps direction and origin', () => {
  const { store, armId } = newStoreWithArm();
  const b = store.addBone(armId, { name: 'X', head: [0, 0, 0], tail: [0, 2, 0] });
  store.setBoneLength(armId, b, 0.5);
  const bone = store.getArmature(armId).bones.find((x) => x.id === b);
  close(bone.tail, [0, 0.5, 0]);
  assert.ok(Math.abs(boneLength(bone) - 0.5) < 1e-9);
});

test('store: rotateBoneEdit rotates the tail around the head', () => {
  const { store, armId } = newStoreWithArm();
  const b = store.addBone(armId, { name: 'X', head: [1, 1, 0], tail: [2, 1, 0] });
  store.rotateBoneEdit(armId, b, [0, 0, 90]);
  const bone = store.getArmature(armId).bones.find((x) => x.id === b);
  close(bone.tail, [1, 2, 0]);
  close(bone.head, [1, 1, 0]);
});

test('store: moveBone translates head and tail together', () => {
  const { store, armId } = newStoreWithArm();
  const b = store.addBone(armId, { name: 'X', head: [0, 0, 0], tail: [0, 1, 0] });
  store.moveBone(armId, b, [1, 2, 3]);
  const bone = store.getArmature(armId).bones.find((x) => x.id === b);
  close(bone.head, [1, 2, 3]);
  close(bone.tail, [1, 3, 3]);
});

test('store: undo and redo restore exact states', () => {
  const { store, armId } = newStoreWithArm();
  const before = store.getState();
  store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const afterAdd = store.getState();
  assert.ok(store.undo());
  assert.deepEqual(store.getState(), before);
  assert.ok(store.redo());
  assert.deepEqual(store.getState(), afterAdd);
});

test('store: a failed operation leaves state and history unchanged', () => {
  const { store, armId } = newStoreWithArm();
  const snapshot = store.getState();
  assert.throws(() => store.addBone(armId, { head: [0, 0, 0], tail: [0, 0, 0] }));
  assert.deepEqual(store.getState(), snapshot);
});

test('store: serialize and restore round-trip', () => {
  const { store, armId } = newStoreWithArm();
  store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const saved = JSON.stringify(store.getState());
  const restored = createArmatureStore(JSON.parse(saved));
  assert.equal(JSON.stringify(restored.getState()), saved);
});

test('store: multiple armatures are independent', () => {
  const store = createArmatureStore();
  const a1 = store.createArmature('Human');
  const a2 = store.createArmature('Dog');
  store.addBone(a1, { name: 'Spine', head: [0, 0, 0], tail: [0, 1, 0] });
  assert.equal(store.getArmature(a1).bones.length, 1);
  assert.equal(store.getArmature(a2).bones.length, 0);
  store.deleteArmature(a2);
  assert.equal(store.getState().armatures.length, 1);
});

test('store: mode and selection are not undoable', () => {
  const { store, armId } = newStoreWithArm();
  const b = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  store.selectBone(armId, b);
  store.setMode('pose');
  assert.equal(store.getMode(), 'pose');
  assert.deepEqual(store.getSelection().boneIds, [b]);
  store.undo();
  assert.equal(store.getArmature(armId).bones.length, 0);
});

test('store: setPose feeds the solver', () => {
  const { store, armId } = newStoreWithArm();
  const root = store.addBone(armId, { name: 'Root', head: [0, 0, 0], tail: [0, 1, 0] });
  store.addBone(armId, { name: 'Tip', head: [0, 1, 0], tail: [0, 2, 0], parent: root });
  store.setPose(armId, root, [0, 0, 90]);
  const out = solveArmature(store.getArmature(armId));
  const tip = [...out.values()].find((v, i) => i === 1);
  close(tip.posed.head, [-1, 0, 0]);
});

test('store: a failing operation never reaches the solver with cycles', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0, 2, 0], parent: a });
  assert.throws(() => store.setParent(armId, a, b));
  solveArmature(store.getArmature(armId));
});

test('store: undo clears a selection that points at a removed bone', () => {
  const { store, armId } = newStoreWithArm();
  const b = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  store.selectBone(armId, b);
  store.undo();
  assert.deepEqual(store.getSelection().boneIds, []);
  assert.equal(store.getSelection().activeBoneId, null);
});

test('store: deleting a bone removes it from the selection', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0, 2, 0], parent: a });
  store.selectBone(armId, b);
  store.deleteBone(armId, b);
  assert.deepEqual(store.getSelection().boneIds, []);
});

test('store: a bone is still selectable after toggling with additive', () => {
  const { store, armId } = newStoreWithArm();
  const a = store.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const b = store.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0, 2, 0] });
  store.selectBone(armId, a);
  store.selectBone(armId, b, { additive: true });
  assert.deepEqual(store.getSelection().boneIds.sort(), [a, b].sort());
  store.selectBone(armId, a, { additive: true });
  assert.deepEqual(store.getSelection().boneIds, [b]);
});

test('a bone posed only by its Euler angles counts as posed (same as the bind check)', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Spine', head: [0, 0, 0], tail: [0, 1, 0] });
  // An older save: Euler pose present, no quaternion stored.
  const st = JSON.parse(JSON.stringify(store.getState()));
  st.armatures[0].bones[0].pose = [0, 0, 40];
  delete st.armatures[0].bones[0].rot;
  store.load(st);
  assert.equal(store.isPosed(armId), true);
  store.resetPose(armId);
  assert.equal(store.isPosed(armId), false);
});

// ---------- Edit vs Pose separation ----------

test('edit mode: turning a bone changes its Rest points and creates no Pose Transform', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const id = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 1, 0] });
  store.setMode('edit');
  const rd = qFromEulerDeg([0, 0, 90]);
  store.rotateBoneRest(armId, id, rd);
  const bone = store.getState().armatures[0].bones[0];
  // Default pivot is the bone's centre (0, 0.5, 0): the centre stays, the ends turn about it.
  close(bone.head, [0.5, 0.5, 0]);
  close(bone.tail, [-0.5, 0.5, 0]);
  close(bone.tail.map((v, i) => (v + bone.head[i]) / 2), [0, 0.5, 0]);
  assert.equal(store.isPosed(armId), false, 'edit turn must not be recorded as a pose');
  assert.ok(!bone.rot || (bone.rot.every((v, i) => Math.abs(v - [0, 0, 0, 1][i]) < 1e-9)), 'rot stays identity');
});

test('edit mode: a child connected at the tail follows the turned parent rigidly', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const parent = store.addBone(armId, { name: 'Spine', head: [0, 0, 0], tail: [0, 1, 0] });
  const child = store.addBone(armId, { name: 'Head', head: [0, 1, 0], tail: [0, 2, 0], parent });
  store.setMode('edit');
  const rd = qFromEulerDeg([0, 0, 30]);
  store.rotateBoneRest(armId, parent, rd);
  const [pb, cb] = store.getState().armatures[0].bones;
  close(cb.head, pb.tail, 1e-6);
  // The child turns about the parent's centre (0, 0.5, 0), as a rigid part of the chain.
  const c = [0, 0.5, 0];
  const turn = (p) => { const r = qrotate(rd, [p[0] - c[0], p[1] - c[1], p[2] - c[2]]); return [c[0] + r[0], c[1] + r[1], c[2] + r[2]]; };
  close(cb.tail, turn([0, 2, 0]));
  close(pb.tail, turn([0, 1, 0]));
});

test('pose mode: a pose turn does not change the Rest points', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const id = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 1, 0] });
  store.setMode('pose');
  const before = store.getState().armatures[0].bones[0];
  store.setPoseTransform(armId, id, { rot: qFromEulerDeg([0, 0, 40]), shift: [0, 0, 0] });
  const after = store.getState().armatures[0].bones[0];
  close(after.head, before.head);
  close(after.tail, before.tail);
  assert.equal(store.isPosed(armId), true);
});

// ---------- pivot modes ----------

test('pivot modes: centre, head and tail select the rotation point; the bone itself is unchanged', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const id = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 2, 0] });
  const pivotOf = (mode) => {
    store.setPivotMode(armId, id, mode);
    const arm = store.getState().armatures[0];
    const b = arm.bones[0];
    return { head: b.head.slice(), tail: b.tail.slice(), point: pivotWorldOf(arm, id) };
  };
  close(pivotOf('center').point, [0, 1, 0]);
  close(pivotOf('head').point, [0, 0, 0]);
  close(pivotOf('tail').point, [0, 2, 0]);
  const after = pivotOf('tail');
  close(after.head, [0, 0, 0]); close(after.tail, [0, 2, 0]);
});

test('pivot: a stored custom point is used only in custom mode, and is kept for later', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const id = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 2, 0] });
  store.setPivot(armId, id, [0.5, 0, 0]);
  assert.equal(store.getState().armatures[0].bones[0].pivotMode, 'custom');
  store.setPivotMode(armId, id, 'head');
  assert.equal(store.getState().armatures[0].bones[0].pivot[0], 0.5, 'custom point kept');
  store.setPivotMode(armId, id, 'custom');
  close(pivotWorldOf(store.getState().armatures[0], id), [0.5, 0, 0]);
  store.resetPivot(armId, id);
  const b = store.getState().armatures[0].bones[0];
  assert.equal(b.pivot, null);
  assert.equal(b.pivotMode, 'center');
  assert.throws(() => store.setPivotMode(armId, id, 'custom'), /no custom pivot/);
  assert.throws(() => store.setPivotMode(armId, id, 'bogus'), /unknown pivot mode/);
});

test('pivot: old files without pivotMode behave as before (centre, or the stored custom point)', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 2, 0] });
  const st = JSON.parse(JSON.stringify(store.getState()));
  delete st.armatures[0].bones[0].pivotMode;
  store.load(st);
  close(pivotWorldOf(store.getState().armatures[0], store.getState().armatures[0].bones[0].id), [0, 1, 0]);
  st.armatures[0].bones[0].pivot = [0, 0, 0.3];
  store.load(st);
  close(pivotWorldOf(store.getState().armatures[0], store.getState().armatures[0].bones[0].id), [0, 0, 0.3]);
});

test('pivot survives save and restore, and a pivot-turned bone keeps its length', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const id = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 2, 0] });
  store.setPivotMode(armId, id, 'tail');
  store.setMode('edit');
  store.rotateBoneRest(armId, id, qFromEulerDeg([0, 0, 40]));
  const saved = JSON.parse(JSON.stringify(store.getState()));
  const restored = createArmatureStore();
  restored.load(saved);
  const b = restored.getState().armatures[0].bones[0];
  assert.equal(b.pivotMode, 'tail');
  assert.ok(Math.abs(Math.hypot(...b.tail.map((v, i) => v - b.head[i])) - 2) < 1e-6, 'length kept');
  // Tail pivot: the tail stays put when the bone turns, and the head swings about it.
  close(b.tail, [0, 2, 0]);
});

// World position of the bone's pivot (rest pose, no pose transform).
function pivotWorldOf(arm, boneId) {
  const solved = solveArmature(arm);
  const bone = arm.bones.find((x) => x.id === boneId);
  const local = pivotLocalOfTest(bone);
  return transformPoint(restFrameOf(bone), local);
}

test('pivot mode change can be undone and redone', () => {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  const id = store.addBone(armId, { name: 'Arm', head: [0, 0, 0], tail: [0, 2, 0] });
  store.setPivotMode(armId, id, 'tail');
  assert.equal(store.getState().armatures[0].bones[0].pivotMode, 'tail');
  store.undo();
  assert.equal(pivotModeOf(store.getState().armatures[0].bones[0]), 'center');
  store.redo();
  assert.equal(store.getState().armatures[0].bones[0].pivotMode, 'tail');
});
