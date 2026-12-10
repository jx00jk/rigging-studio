// Save and restore: the rig must come back exactly as it was, through the project file and through a GLB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createArmatureStore } from '../src/armature/store.js';
import { solveArmature } from '../src/armature/skeleton.js';
import { qFromAxisAngle } from '../src/armature/math.js';
import {
  buildProjectPayload, parseProjectPayload, embedProject, readEmbeddedProject
} from '../src/projectio.js';

const closeVec = (a, b, eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${v} != ${b[i]}`));

// A rig with every kind of state: a rest turn, a pose with a translation, and a pivot.
function richRig() {
  const store = createArmatureStore();
  store.createArmature('Rig');
  const armId = store.getState().activeArmatureId;
  store.addBone(armId, { name: 'Spine', head: [0, 0, 0], tail: [0, 1, 0] });
  const spine = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Arm', head: [0, 1, 0], tail: [0.6, 1.4, 0], parent: spine });
  const arm = store.getState().armatures[0].bones.at(-1).id;
  store.addBone(armId, { name: 'Hand', head: [0.6, 1.4, 0], tail: [0.6, 1.9, 0], parent: arm });
  store.rotateBoneRest(armId, arm, qFromAxisAngle([0, 0, 1], 0.3));
  store.setPoseTransform(armId, spine, { rot: [0, 0, Math.sin(0.25), Math.cos(0.25)], shift: [0.05, 0, 0] });
  store.setPivot(armId, arm, [0, 0.1, 0]);
  store.setBoneRoll(armId, arm, 0.4);
  return store;
}

function assertSameRig(a, b) {
  const A = a.getState().armatures, B = b.getState().armatures;
  assert.equal(A.length, B.length);
  for (let i = 0; i < A.length; i++) {
    assert.equal(A[i].name, B[i].name);
    assert.deepEqual(A[i].bones.map((x) => x.id), B[i].bones.map((x) => x.id));
    for (let j = 0; j < A[i].bones.length; j++) {
      const x = A[i].bones[j], y = B[i].bones[j];
      closeVec(x.head, y.head); closeVec(x.tail, y.tail);
      assert.equal(x.parent, y.parent);
      // JSON keeps numbers exactly, so pose data must match bit for bit.
      assert.deepEqual(x.rot ?? null, y.rot ?? null);
      assert.deepEqual(x.poseShift ?? null, y.poseShift ?? null);
      assert.deepEqual(x.pivot ?? null, y.pivot ?? null);
      assert.equal(x.roll ?? 0, y.roll ?? 0);
    }
    const pa = solveArmature(A[i]), pb = solveArmature(B[i]);
    for (const [id, s] of pa) {
      closeVec(s.posed.head, pb.get(id).posed.head);
      closeVec(s.posed.tail, pb.get(id).posed.tail);
    }
  }
}

test('project file round trip keeps rest shape, pose, pivot, and posed positions', () => {
  const store = richRig();
  const text = JSON.stringify(buildProjectPayload({
    name: 'Hero', fileName: 'hero.glb', fileType: 'model/gltf-binary',
    armatures: store.getState(), skin: null, modelBytes: new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0])
  }));
  const out = parseProjectPayload(text);
  const restored = createArmatureStore(out.armatures);
  assertSameRig(store, restored);
});

test('GLB round trip (embedded project) keeps the same rig', () => {
  const store = richRig();
  const glb = new Uint8Array(readFileSync(new URL('./fixtures/triangle.glb', import.meta.url)));
  const embedded = embedProject(glb, { armatures: store.getState(), skin: null });
  const back = readEmbeddedProject(embedded);
  assert.ok(back, 'project data is found in the GLB');
  assertSameRig(store, createArmatureStore(back.armatures));
});

test('a project saved before pose and pivot existed still restores (pose defaults to identity)', () => {
  const old = {
    version: 1, nextId: 3, activeArmatureId: 'a1',
    armatures: [{ id: 'a1', name: 'Old', bones: [
      { id: 'b1', name: 'Root', parent: null, head: [0, 0, 0], tail: [0, 1, 0] },
      { id: 'b2', name: 'Kid', parent: 'b1', head: [0, 1, 0], tail: [0, 2, 0] }
    ] }]
  };
  const text = JSON.stringify(buildProjectPayload({ name: 'Old', fileName: 'o.glb', armatures: old, skin: null, modelBytes: new Uint8Array(8) }));
  const restored = createArmatureStore(parseProjectPayload(text).armatures);
  const posed = solveArmature(restored.getState().armatures[0]);
  closeVec(posed.get('b2').posed.tail, [0, 2, 0]);
});
