// Bone roll (twist about the bone): the rest frame, Y/X/Z turns in Edit mode, continuity through a
// straight-down pass, children carried with their parent, and old files. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmatureStore } from '../src/armature/store.js';
import { restFrame, restQuat, rollOf, boneDirection } from '../src/armature/skeleton.js';
import { axisTurn } from '../src/gizmo/rotate-math.js';
import { qFromTo, qrotate, qmul, compose, vclose } from '../src/armature/math.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `expected ${b} got ${a}`);
const close = (a, b, tol = 1e-9) => assert.ok(vclose(a, b, tol), `expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);
const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0]*b[0] + a[1]*b[1] + a[2]*b[2]))) * 180 / Math.PI;
const axesOf = (q) => ({ x: qrotate(q, [1, 0, 0]), y: qrotate(q, [0, 1, 0]), z: qrotate(q, [0, 0, 1]) });

function setup() {
  const st = createArmatureStore();
  st.createArmature('R');
  const armId = st.getState().activeArmatureId;
  st.addBone(armId, { name: 'Spine', head: [0, 0, 0], tail: [0, 1, 0] });
  const boneId = st.getState().armatures[0].bones[0].id;
  return { st, armId, boneId, bone: () => st.getState().armatures[0].bones.find((b) => b.id === boneId) };
}

test('no roll: the rest frame is the plain swing from +Y onto the bone (old files unchanged)', () => {
  const bone = { head: [1, 2, 3], tail: [1, 2 + 0.6, 3 + 0.8] };
  const dir = boneDirection(bone);
  const plain = compose(qFromTo([0, 1, 0], dir), bone.head);
  const withRoll = restFrame({ ...bone, roll: 0 });
  close(withRoll, plain);
  assert.equal(rollOf({}), 0);
});

test('Edit turn about the bone axis (Y): head and tail stay, roll changes, X and Z turn with it', () => {
  const { st, armId, boneId, bone } = setup();
  const before = axesOf(restQuat(bone()));
  const beforeEnds = [bone().head.slice(), bone().tail.slice()];
  st.rotateBoneRest(armId, boneId, axisTurn(before.y, 0.6));
  const after = axesOf(restQuat(bone()));
  close(bone().head, beforeEnds[0]);
  close(bone().tail, beforeEnds[1]);
  near(bone().roll, 0.6, 1e-9);
  close(after.y, before.y);                       // the bone's direction does not change
  near(angleBetween(after.x, before.x), 0.6 * 180 / Math.PI, 1e-6);   // X turned by the roll
  near(angleBetween(after.z, before.z), 0.6 * 180 / Math.PI, 1e-6);   // Z turned by the roll
});

test('a turn about X carries the whole frame exactly (X, Y and Z match the physical rotation)', () => {
  const { st, armId, boneId, bone } = setup();
  const q0 = restQuat(bone());
  const rd = axisTurn(axesOf(q0).x, 1.1);
  st.rotateBoneRest(armId, boneId, rd);
  const expected = axesOf(qmul(rd, q0));
  const got = axesOf(restQuat(bone()));
  close(got.x, expected.x, 1e-9);
  close(got.y, expected.y, 1e-9);
  close(got.z, expected.z, 1e-9);
});

test('a full 360 degree turn about X through straight-down has no jump in the frame', () => {
  const { st, armId, boneId, bone } = setup();
  let prev = axesOf(restQuat(bone()));
  let worst = 0;
  const N = 180;
  for (let i = 0; i < N; i++) {
    const cur0 = axesOf(restQuat(bone()));
    st.rotateBoneRest(armId, boneId, axisTurn(cur0.x, (2 * Math.PI) / N));
    const cur = axesOf(restQuat(bone()));
    for (const k of ['x', 'y', 'z']) worst = Math.max(worst, angleBetween(cur[k], prev[k]));
    prev = cur;
  }
  // One step is 2 degrees; the frame must move about that much, never a 90 or 180 degree jump.
  assert.ok(worst < 3, `largest per-step frame change ${worst} degrees`);
});

test('a child joined to the parent is turned with it and keeps its own frame', () => {
  const st = createArmatureStore();
  st.createArmature('R');
  const armId = st.getState().activeArmatureId;
  st.addBone(armId, { name: 'A', head: [0, 0, 0], tail: [0, 1, 0] });
  const a = st.getState().armatures[0].bones[0].id;
  st.addBone(armId, { name: 'B', head: [0, 1, 0], tail: [0.5, 1.5, 0], parent: a });
  const b = st.getState().armatures[0].bones[1].id;
  const bBefore = restQuat(st.getState().armatures[0].bones[1]);
  const rd = axisTurn([1, 0, 0], 0.7);
  st.rotateBoneRest(armId, a, rd);
  const bAfter = st.getState().armatures[0].bones.find((x) => x.id === b);
  const expected = axesOf(qmul(rd, bBefore));
  const got = axesOf(restQuat(bAfter));
  close(got.x, expected.x, 1e-9);
  close(got.y, expected.y, 1e-9);
  close(got.z, expected.z, 1e-9);
});

test('a bone with a stored roll keeps it when duplicated', () => {
  const { st, armId, boneId, bone } = setup();
  st.rotateBoneRest(armId, boneId, axisTurn(axesOf(restQuat(bone())).y, 0.4));
  const roll = bone().roll;
  const newId = st.duplicateBone(armId, boneId);
  const copy = st.getState().armatures[0].bones.find((x) => x.id === newId);
  near(rollOf(copy), roll, 1e-12);
});
