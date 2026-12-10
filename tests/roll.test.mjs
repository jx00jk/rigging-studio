// Bone roll: turns the rest frame about the bone's own axis; head and tail stay; mirror and duplicate keep it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { restFrame } from '../src/armature/skeleton.js';
import { mmul, compose, qFromAxisAngle, transformPoint } from '../src/armature/math.js';

const close = (a, b, eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${v} != ${b[i]}`));
// The 3x3 rotation columns of a column-major 4x4 matrix.
const cols = (m) => [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11)];
const rot = (m) => [m[0], m[1], m[2], 0, m[4], m[5], m[6], 0, m[8], m[9], m[10], 0, 0, 0, 0, 1];
const bone = (store, id) => store.getState().armatures[0].bones.find((b) => b.id === id);
const last = (store) => store.getState().armatures[0].bones.at(-1).id;

function rig() {
  const store = createArmatureStore();
  store.createArmature('A');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Shoulder.L', head: [0, 0, 0], tail: [0.3, 1, 0.2] });
  const sh = last(store);
  store.addBone(armId, { name: 'Arm.L', head: [0.3, 1, 0.2], tail: [0.9, 1.6, 0.1], parent: sh });
  const arm = last(store);
  return { store, armId, sh, arm };
}

test('roll turns the frame about the bone axis and keeps head and tail', () => {
  const { store, armId, arm } = rig();
  const b0 = { ...bone(store, arm) };
  const R0 = rot(restFrame(b0));
  store.setBoneRoll(armId, arm, 0.6);
  const b1 = bone(store, arm);
  close(b1.head, b0.head); close(b1.tail, b0.tail);
  const R1 = rot(restFrame(b1));
  // R1 = R0 * Ry(roll): the y column (the bone axis) is unchanged, the other two turn.
  close(cols(R1)[1], cols(R0)[1]);
  close(R1, mmul(R0, rot(compose(qFromAxisAngle([0, 1, 0], 0.6), [0, 0, 0]))));
});

test('roll of zero is removed from the bone, so old files stay as they were', () => {
  const { store, armId, arm } = rig();
  store.setBoneRoll(armId, arm, 0.6);
  store.setBoneRoll(armId, arm, 0);
  assert.equal(bone(store, arm).roll, undefined);
});

test('mirror: the mirrored frame is the reflection of the source frame', () => {
  const { store, armId, sh, arm } = rig();
  store.setBoneRoll(armId, arm, 0.45);
  store.mirrorBone(armId, sh, 'x');     // the parent first, so the child's mirror has a parent
  store.mirrorBone(armId, arm, 'x');
  const src = bone(store, arm);
  const mir = store.getState().armatures[0].bones.find((b) => b.name === 'Arm.R');
  assert.ok(mir, 'the mirrored bone exists');
  const M = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const D = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];   // reflection across x, keeps y
  const wanted = mmul(M, mmul(rot(restFrame(src)), D));
  const got = rot(restFrame(mir));
  // The mirrored frame must be the source frame, reflected and then fixed: compare the columns.
  const wc = cols(wanted), gc = cols(got);
  for (let i = 0; i < 3; i++) close(gc[i], wc[i], 1e-6);
});

test('duplicate keeps the roll', () => {
  const { store, armId, arm } = rig();
  store.setBoneRoll(armId, arm, 0.3);
  store.duplicateBone(armId, arm);
  const copy = store.getState().armatures[0].bones.at(-1);
  assert.ok(Math.abs(copy.roll - 0.3) < 1e-12);
});

test('mirror: the mirrored pivot is the reflection of the source pivot in world space (with roll)', () => {
  const { store, armId, sh, arm } = rig();
  store.setBoneRoll(armId, arm, 0.45);
  store.setPivot(armId, arm, [0, 0.4, 0.05]);
  store.mirrorBone(armId, sh, 'x');
  store.mirrorBone(armId, arm, 'x');
  const src = bone(store, arm);
  const mir = store.getState().armatures[0].bones.find((b) => b.name === 'Arm.R');
  const worldSrc = transformPoint(restFrame(src), src.pivot);
  const worldMir = transformPoint(restFrame(mir), mir.pivot);
  close(worldMir, [-worldSrc[0], worldSrc[1], worldSrc[2]], 1e-6);
});
