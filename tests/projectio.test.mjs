import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectPayload, parseProjectPayload, bytesToBase64, base64ToBytes,
  safeFileBase, ProjectFileError, PROJECT_FORMAT
} from '../src/projectio.js';

test('base64 round-trips binary data, including large buffers', () => {
  const big = new Uint8Array(200000).map((_, i) => (i * 37) & 255);
  assert.deepEqual(base64ToBytes(bytesToBase64(big)), big);
  assert.deepEqual(base64ToBytes(bytesToBase64(new Uint8Array([0, 255, 128]))), new Uint8Array([0, 255, 128]));
});

test('payload round-trip keeps model, armatures and skin', () => {
  const modelBytes = new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0]);
  const armatures = { version: 1, nextId: 3, activeArmatureId: 'a1', armatures: [{ id: 'a1', name: 'Rig', bones: [] }] };
  const skin = { version: 1, meshes: { 0: { vertexCount: 3 } } };
  const text = JSON.stringify(buildProjectPayload({ name: 'Hero', fileName: 'hero.glb', fileType: 'model/gltf-binary', cameraState: { x: 1 }, armatures, skin, modelBytes }));
  const out = parseProjectPayload(text);
  assert.equal(out.format, PROJECT_FORMAT);
  assert.equal(out.name, 'Hero');
  assert.equal(out.fileName, 'hero.glb');
  assert.deepEqual(out.modelBytes, modelBytes);
  assert.deepEqual(out.armatures, armatures);
  assert.deepEqual(out.skin, skin);
  assert.deepEqual(out.cameraState, { x: 1 });
});

test('invalid project files are rejected with specific codes', () => {
  const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof ProjectFileError); return e.code; } return 'none'; };
  assert.equal(code(() => parseProjectPayload('not json')), 'badJson');
  assert.equal(code(() => parseProjectPayload('{"format":"other"}')), 'notProject');
  assert.equal(code(() => parseProjectPayload(JSON.stringify({ format: PROJECT_FORMAT, version: 99, model: 'AA==' }))), 'newerVersion');
  assert.equal(code(() => parseProjectPayload(JSON.stringify({ format: PROJECT_FORMAT, version: 1 }))), 'noModel');
});

test('older payloads without armatures or skin still parse', () => {
  const out = parseProjectPayload(JSON.stringify({ format: PROJECT_FORMAT, version: 1, model: 'AA==', fileName: 'a.glb' }));
  assert.equal(out.armatures, undefined);
  assert.equal(out.skin, undefined);
  assert.equal(out.modelBytes.length, 1);
});

test('safeFileBase keeps letters (including Arabic) and strips unsafe characters', () => {
  assert.equal(safeFileBase('مشروع 1/2: test!'), 'مشروع 1_2_ test_');
  assert.equal(safeFileBase('   '), 'project');
  assert.equal(safeFileBase(undefined), 'project');
});

import { readGLB, writeGLB, embedProject, readEmbeddedProject } from '../src/projectio.js';

test('writeGLB / readGLB round-trip JSON and binary chunk', () => {
  const bin = new Uint8Array([1, 2, 3, 4, 5]);
  const glb = writeGLB({ asset: { version: '2.0' }, note: 'x' }, bin);
  assert.equal(glb.byteLength % 4, 0);
  const back = readGLB(glb);
  assert.deepEqual(back.json, { asset: { version: '2.0' }, note: 'x' });
  assert.deepEqual(back.bin.subarray(0, 5), bin);
});

test('embedProject stores armatures and skin; readEmbeddedProject returns them', () => {
  const plain = writeGLB({ asset: { version: '2.0' } }, new Uint8Array(8));
  const armatures = { version: 1, nextId: 2, activeArmatureId: 'a1', armatures: [] };
  const skin = { version: 1, meshes: {} };
  const withProject = embedProject(plain, { armatures, skin });
  const found = readEmbeddedProject(withProject);
  assert.deepEqual(found.armatures, armatures);
  assert.deepEqual(found.skin, skin);
  assert.equal(readGLB(withProject).json.asset.version, '2.0');
  assert.equal(readEmbeddedProject(plain), null);
});

test('non-GLB bytes are rejected or ignored', () => {
  const junk = new TextEncoder().encode('{"format":"rigging-studio-project"}');
  assert.equal(readGLB(junk), null);
  assert.equal(readEmbeddedProject(junk), null);
  assert.throws(() => embedProject(junk, {}), (e) => e.code === 'notGlb');
});
