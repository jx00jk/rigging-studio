import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSkinMesh, ensureGroup, setLocked, setVertexWeight, normalize, buildAdjacency,
  smooth, buildMirrorMap, mirrorWeights, autoWeights, brushStamp, toInfluences,
  serializeSkinMesh, deserializeSkinMesh, pruneGroups, MAX_INFLUENCES
} from '../src/skin/data.js';

const sum = (sm, v) => [...sm.groups.values()].reduce((s, a) => s + a[v], 0);

test('setVertexWeight redistributes the rest across other unlocked groups', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'A')[0] = 1;
  ensureGroup(sm, 'B')[0] = 0;
  setVertexWeight(sm, 0, 'B', 0.25);
  assert.ok(Math.abs(sm.groups.get('B')[0] - 0.25) < 1e-6);
  assert.ok(Math.abs(sum(sm, 0) - 1) < 1e-6);
});

test('locked groups keep their weight when painting another group', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'A')[0] = 0.5;
  ensureGroup(sm, 'B')[0] = 0.5;
  setLocked(sm, 'A', true);
  setVertexWeight(sm, 0, 'B', 1);
  assert.equal(sm.groups.get('A')[0], 0.5);
  assert.ok(sm.groups.get('B')[0] <= 0.5 + 1e-6);
});

test('painting a locked group does nothing', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'A')[0] = 0.2;
  setLocked(sm, 'A', true);
  setVertexWeight(sm, 0, 'A', 1);
  assert.ok(Math.abs(sm.groups.get('A')[0] - 0.2) < 1e-6);
});

test('normalize makes every vertex total 1 while respecting locks', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 3 });
  ensureGroup(sm, 'A').set([2, 0, 0.5]);
  ensureGroup(sm, 'B').set([2, 0, 0.5]);
  ensureGroup(sm, 'C').set([0, 0, 0]);
  setLocked(sm, 'C', true);
  normalize(sm);
  // vertices with any weight total 1; a vertex with no weight stays empty (nothing to scale)
  assert.ok(Math.abs(sum(sm, 0) - 1) < 1e-6, 'vertex 0');
  assert.ok(Math.abs(sum(sm, 2) - 1) < 1e-6, 'vertex 2');
  assert.equal(sum(sm, 1), 0, 'vertex 1 stays empty');
  assert.equal(sm.groups.get('C')[0], 0);
});

test('smooth reduces a single-vertex spike', () => {
  // a fan of 4 triangles around vertex 0
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0]);
  const idx = new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
  const adj = buildAdjacency(pos, idx);
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 5 });
  ensureGroup(sm, 'A').set([1, 0, 0, 0, 0]);
  smooth(sm, adj, { strength: 0.5, iterations: 1 });
  assert.ok(sm.groups.get('A')[0] < 1, 'spike lowered');
  assert.ok(sm.groups.get('A')[1] > 0, 'neighbour raised');
});

test('mirror copies weights to the mirrored vertex with swapped bone names', () => {
  // vertices 0 (x=+1) and 1 (x=-1) are mirror images
  const pos = new Float32Array([1, 0, 0, -1, 0, 0]);
  const map = buildMirrorMap(pos);
  assert.equal(map[0], 1);
  assert.equal(map[1], 0);
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 2 });
  ensureGroup(sm, 'ArmL').set([1, 0]);
  ensureGroup(sm, 'ArmR').set([0, 0]);
  mirrorWeights(sm, map, new Map([['ArmL', 'ArmR'], ['ArmR', 'ArmL']]));
  assert.equal(sm.groups.get('ArmR')[1], 1, 'right arm gets left arm weight on mirrored vertex');
  assert.equal(sm.groups.get('ArmL')[1], 0);
});

test('autoWeights: each vertex totals 1, at most 4 influences, nearest bone dominates', () => {
  const pos = new Float32Array([0, 0.1, 0, 0, 0.9, 0, 0.05, 0.5, 0]);
  const bones = [
    { id: 'low', head: [0, 0, 0], tail: [0, 0.4, 0] },
    { id: 'high', head: [0, 0.6, 0], tail: [0, 1, 0] },
    { id: 'b3', head: [1, 0, 0], tail: [1, 1, 0] },
    { id: 'b4', head: [2, 0, 0], tail: [2, 1, 0] },
    { id: 'b5', head: [3, 0, 0], tail: [3, 1, 0] }
  ];
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 3 });
  autoWeights(sm, pos, bones, { smoothIterations: 0 });
  for (let v = 0; v < 3; v++) {
    assert.ok(Math.abs(sum(sm, v) - 1) < 1e-5, `sum at ${v}`);
    const nonZero = [...sm.groups.values()].filter((a) => a[v] > 1e-9).length;
    assert.ok(nonZero <= MAX_INFLUENCES, 'max influences');
  }
  assert.ok(sm.groups.get('low')[0] > sm.groups.get('high')[0], 'vertex 0 belongs to low bone');
  assert.ok(sm.groups.get('high')[1] > sm.groups.get('low')[1], 'vertex 1 belongs to high bone');
});

test('autoWeights is local: a vertex far from a bone gets no weight from it', () => {
  const pos = new Float32Array([0, 0.5, 0, 10, 0.5, 0]);
  const bones = [
    { id: 'near', head: [0, 0, 0], tail: [0, 1, 0] },
    { id: 'far', head: [10, 0, 0], tail: [10, 1, 0] }
  ];
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 2 });
  autoWeights(sm, pos, bones, { smoothIterations: 0 });
  assert.equal(sm.groups.get('far')[0], 0, 'vertex at x=0 is not influenced by the bone at x=10');
  assert.equal(sm.groups.get('near')[1], 0, 'vertex at x=10 is not influenced by the bone at x=0');
  assert.equal(sm.groups.get('near')[0], 1);
  assert.equal(sm.groups.get('far')[1], 1);
});

test('brush add increases the active group only near the centre', () => {
  const pos = new Float32Array([0, 0, 0, 5, 0, 0]);
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 2 });
  ensureGroup(sm, 'A');
  ensureGroup(sm, 'B').set([1, 1]);
  const changed = brushStamp(sm, pos, { boneId: 'A', center: [0, 0, 0], radius: 1, strength: 1, softness: 0, mode: 'add' });
  assert.deepEqual(changed, [0]);
  assert.equal(sm.groups.get('A')[0], 1);
  assert.equal(sm.groups.get('A')[1], 0);
  assert.ok(Math.abs(sum(sm, 0) - 1) < 1e-6);
});

test('brush sub reduces the active group and gives weight to the others', () => {
  const pos = new Float32Array([0, 0, 0]);
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'A')[0] = 1;
  ensureGroup(sm, 'B')[0] = 0;
  brushStamp(sm, pos, { boneId: 'A', center: [0, 0, 0], radius: 1, strength: 1, softness: 0, mode: 'sub' });
  assert.ok(sm.groups.get('A')[0] < 1);
  assert.ok(sm.groups.get('B')[0] > 0);
  assert.ok(Math.abs(sum(sm, 0) - 1) < 1e-6);
});

test('toInfluences: a vertex with no weight follows the first bone instead of collapsing', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'A');
  const { index, weight } = toInfluences(sm, new Map([['A', 0]]));
  assert.equal(index[0], 0);
  assert.equal(weight[0], 1);
});

test('toInfluences returns sorted, normalized top-4 per vertex', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'A')[0] = 0.1;
  ensureGroup(sm, 'B')[0] = 0.5;
  ensureGroup(sm, 'C')[0] = 0.3;
  ensureGroup(sm, 'D')[0] = 0.05;
  ensureGroup(sm, 'E')[0] = 0.05;
  const ids = new Map([['A', 0], ['B', 1], ['C', 2], ['D', 3], ['E', 4]]);
  const { index, weight } = toInfluences(sm, ids);
  assert.deepEqual([...index.slice(0, 4)], [1, 2, 0, 3]);
  const total = [...weight.slice(0, 4)].reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(total - 1) < 1e-6);
});

test('serialize / deserialize round-trips weights, locks and armature id', () => {
  const sm = createSkinMesh({ armatureId: 'arm1', vertexCount: 4 });
  ensureGroup(sm, 'A').set([0.25, 0.5, 0.75, 1]);
  ensureGroup(sm, 'Empty');
  setLocked(sm, 'A', true);
  const data = JSON.parse(JSON.stringify(serializeSkinMesh(sm)));
  assert.ok(!('Empty' in data.groups), 'empty groups are not stored');
  const back = deserializeSkinMesh(data);
  assert.equal(back.armatureId, 'arm1');
  assert.equal(back.vertexCount, 4);
  assert.deepEqual([...back.groups.get('A')], [0.25, 0.5, 0.75, 1]);
  assert.ok(back.locked.has('A'));
});

test('pruneGroups drops groups of deleted bones', () => {
  const sm = createSkinMesh({ armatureId: 'a', vertexCount: 1 });
  ensureGroup(sm, 'keep');
  ensureGroup(sm, 'gone');
  setLocked(sm, 'gone', true);
  pruneGroups(sm, new Set(['keep']));
  assert.ok(sm.groups.has('keep'));
  assert.ok(!sm.groups.has('gone'));
  assert.ok(!sm.locked.has('gone'));
});
