// Unit tests for the pure (no-three.js) modules.
// Run with: npm test   (Node 18+, no dependencies)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  getExtension, isSupported, baseName, formatBytes, findExternalUris
} from '../src/fileTypes.js';
import { computeStats } from '../src/stats.js';
import { getRigSystems, registerRigSystem, getRigSystem } from '../src/rig/registry.js';

const here = dirname(fileURLToPath(import.meta.url));

// ---------- fileTypes ----------

test('getExtension lowercases and handles missing extension', () => {
  assert.equal(getExtension('Hero.GLB'), 'glb');
  assert.equal(getExtension('scene.v2.gltf'), 'gltf');
  assert.equal(getExtension('noext'), '');
  assert.equal(getExtension(''), '');
  assert.equal(getExtension(undefined), '');
});

test('isSupported accepts only glb, gltf, obj', () => {
  assert.ok(isSupported('a.glb'));
  assert.ok(isSupported('a.GLTF'));
  assert.ok(isSupported('a.obj'));
  assert.ok(!isSupported('a.fbx'));
  assert.ok(!isSupported('a.stl'));
  assert.ok(!isSupported('a'));
});

test('baseName strips the extension and falls back to a default', () => {
  assert.equal(baseName('hero.glb'), 'hero');
  assert.equal(baseName('my.model.obj'), 'my.model');
  assert.equal(baseName(''), 'Untitled');
});

test('formatBytes picks a sensible unit', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(NaN), '—');
});

test('findExternalUris ignores data: URIs and reports file references', () => {
  const selfContained = {
    buffers: [{ uri: 'data:application/octet-stream;base64,AAAA' }],
    images: [{ uri: 'data:image/png;base64,AAAA' }]
  };
  assert.deepEqual(findExternalUris(selfContained), []);

  const external = {
    buffers: [{ uri: 'triangle.bin' }],
    images: [{ uri: 'textures/skin.png' }, { mimeType: 'image/png', bufferView: 2 }]
  };
  assert.deepEqual(findExternalUris(external), ['triangle.bin', 'textures/skin.png']);
  assert.deepEqual(findExternalUris({}), []);
});

// ---------- stats (duck-typed fake scene graph) ----------

function fakeMesh({ geometry, material, skinned = false, bones = [] }) {
  return { isMesh: true, isSkinnedMesh: skinned, geometry, material, skeleton: skinned ? { bones } : undefined };
}

function fakeGroup(children) {
  return {
    children,
    traverse(fn) {
      fn(this);
      for (const c of this.children) c.traverse ? c.traverse(fn) : fn(c);
    }
  };
}

test('computeStats counts meshes, vertices, triangles, materials and textures', () => {
  const tex = { id: 'tex1' };
  const matA = { map: tex };
  const matB = { normalMap: { id: 'tex2' } };
  const geoIndexed = { attributes: { position: { count: 8 } }, index: { count: 36 } };
  const geoRaw = { attributes: { position: { count: 9 } } };

  const root = fakeGroup([
    fakeMesh({ geometry: geoIndexed, material: matA }),
    fakeMesh({ geometry: geoRaw, material: [matA, matB] })
  ]);

  const s = computeStats(root);
  assert.equal(s.meshes, 2);
  assert.equal(s.vertices, 17);
  assert.equal(s.triangles, 12 + 3);
  assert.equal(s.materials, 2);
  assert.equal(s.textures, 2);
  assert.equal(s.bones, 0);
  assert.equal(s.skinnedMeshes, 0);
});

test('computeStats does not double count shared geometry and bones', () => {
  const geo = { attributes: { position: { count: 6 } } };
  const boneA = { isBone: true };
  const boneB = { isBone: true };
  const root = fakeGroup([
    boneA,
    boneB,
    fakeMesh({ geometry: geo, material: {}, skinned: true, bones: [boneA, boneB] }),
    fakeMesh({ geometry: geo, material: {}, skinned: true, bones: [boneA, boneB] })
  ]);
  const s = computeStats(root, { animations: 3 });
  assert.equal(s.meshes, 2);
  assert.equal(s.skinnedMeshes, 2);
  assert.equal(s.vertices, 6);
  assert.equal(s.bones, 2);
  assert.equal(s.animations, 3);
  assert.equal(s.materials, 2);
});

test('computeStats handles an empty graph', () => {
  const s = computeStats(fakeGroup([]));
  assert.equal(s.meshes, 0);
  assert.equal(s.vertices, 0);
  assert.equal(s.triangles, 0);
});

// ---------- rig registry (extension point) ----------

test('rig registry starts empty and accepts well-formed systems only', () => {
  assert.deepEqual(getRigSystems(), []);
  assert.throws(() => registerRigSystem({}), TypeError);
  registerRigSystem({ id: 'test-system', title: 'Test' });
  assert.equal(getRigSystem('test-system').title, 'Test');
  assert.throws(() => registerRigSystem({ id: 'test-system' }), /already registered/);
});

// ---------- fixtures exist and are well formed ----------

test('GLB fixture has the glTF magic header and correct length', () => {
  const buf = readFileSync(join(here, 'fixtures', 'triangle.glb'));
  assert.equal(buf.toString('ascii', 0, 4), 'glTF');
  assert.equal(buf.readUInt32LE(4), 2);
  assert.equal(buf.readUInt32LE(8), buf.length);
});

test('external glTF fixture is detected as external', () => {
  const json = JSON.parse(readFileSync(join(here, 'fixtures', 'external.gltf'), 'utf8'));
  assert.deepEqual(findExternalUris(json), ['triangle.bin']);
});
