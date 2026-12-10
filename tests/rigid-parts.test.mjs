// A box-shaped part (a connected mesh piece) follows one bone only, so it can never be split and stretched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoWeights, createSkinMesh, buildAdjacency, islandsOf } from '../src/skin/data.js';

// A unit cube at (cx, 0.5, 0) as 12 triangles (36 vertices, duplicated per face), positions only.
function cube(cx) {
  const c = [[-0.5,-0.5,-0.5],[0.5,-0.5,-0.5],[0.5,0.5,-0.5],[-0.5,0.5,-0.5],[-0.5,-0.5,0.5],[0.5,-0.5,0.5],[0.5,0.5,0.5],[-0.5,0.5,0.5]];
  const tris = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[0,4,7],[0,7,3]];
  const out = [];
  for (const t of tris) for (const i of t) out.push(c[i][0] + cx, c[i][1] + 0.5, c[i][2]);
  return out;
}

test('each box follows a single bone', () => {
  const pos = Float32Array.from([...cube(0), ...cube(3)]);
  const n = pos.length / 3;
  const islands = islandsOf(buildAdjacency(pos, Array.from({ length: n }, (_, i) => i)));
  assert.equal(islands.count, 2);
  // Two bones, one on each side of the first box: a per-vertex choice would split that box between them.
  const bones = [
    { id: 'a', parent: null, head: [-0.8, 0, 0], tail: [-0.8, 1, 0] },
    { id: 'b', parent: null, head: [0.8, 0, 0], tail: [0.8, 1, 0] }
  ];
  const sm = createSkinMesh({ armatureId: 'x', vertexCount: n });
  autoWeights(sm, pos, bones, { islands });
  for (let v = 0; v < n; v++) {
    const wa = sm.groups.get('a')[v], wb = sm.groups.get('b')[v];
    assert.ok(wa === 1 || wb === 1, `vertex ${v} is not fully on one bone`);
  }
  for (let k = 0; k < 2; k++) {
    const first = [];
    for (let v = 0; v < n; v++) if (islands.id[v] === k) first.push(sm.groups.get('a')[v] === 1 ? 'a' : 'b');
    assert.ok(first.every((x) => x === first[0]), `part ${k} is split between bones`);
  }
});
