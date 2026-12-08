// Skinning data: per-vertex bone weights, independent of rendering.
//
// A SkinMesh holds one Float32Array per bone group (one value per vertex, 0..1).
// Algorithms here are pure functions over these arrays so they can be unit-tested
// without three.js. The renderer reads them via toInfluences() (top-4 per vertex).

export const MAX_INFLUENCES = 4;
const EPS = 1e-9;

// ---------- creation / groups ----------

export function createSkinMesh({ armatureId, vertexCount }) {
  return { armatureId, vertexCount, groups: new Map(), locked: new Set() };
}

export function ensureGroup(sm, boneId) {
  if (!sm.groups.has(boneId)) sm.groups.set(boneId, new Float32Array(sm.vertexCount));
  return sm.groups.get(boneId);
}

// Drop groups for bones that no longer exist (after a bone was deleted).
export function pruneGroups(sm, validBoneIds) {
  for (const id of [...sm.groups.keys()]) {
    if (!validBoneIds.has(id)) sm.groups.delete(id);
  }
  for (const id of [...sm.locked]) {
    if (!validBoneIds.has(id)) sm.locked.delete(id);
  }
}

export function setLocked(sm, boneId, on) {
  if (on) sm.locked.add(boneId);
  else sm.locked.delete(boneId);
}

// ---------- weight operations ----------

// Sum of unlocked and locked weights at vertex v.
function sums(sm, v) {
  let free = 0, locked = 0;
  for (const [id, arr] of sm.groups) {
    if (sm.locked.has(id)) locked += arr[v];
    else free += arr[v];
  }
  return { free, locked };
}

// Sets bone `boneId` to `value` at vertex v and redistributes the rest across the other
// unlocked groups in proportion to their current weights (Blender-style weight paint).
export function setVertexWeight(sm, v, boneId, value) {
  const target = ensureGroup(sm, boneId);
  if (sm.locked.has(boneId)) return;
  const room = Math.max(0, 1 - sums(sm, v).locked);
  const val = Math.min(Math.max(value, 0), room);
  const others = [...sm.groups.entries()].filter(([id]) => id !== boneId && !sm.locked.has(id));
  const otherSum = others.reduce((s, [, arr]) => s + arr[v], 0);
  const remaining = room - val;
  target[v] = val;
  if (otherSum > EPS) {
    for (const [, arr] of others) arr[v] = (arr[v] / otherSum) * remaining;
  } else if (others.length) {
    // nothing else to hand the rest to: give it to the first unlocked group
    others[0][1][v] = remaining;
  }
}

// Scales every unlocked group so each vertex totals 1 (locked groups keep their share).
export function normalize(sm) {
  for (let v = 0; v < sm.vertexCount; v++) {
    const { free, locked } = sums(sm, v);
    const room = Math.max(0, 1 - locked);
    if (free <= EPS) continue;
    const k = room / free;
    for (const [id, arr] of sm.groups) {
      if (!sm.locked.has(id)) arr[v] *= k;
    }
  }
}

// Builds vertex adjacency (welded by position) from a triangle index list or non-indexed positions.
export function buildAdjacency(positions, indices) {
  const n = positions.length / 3;
  const key = (i) => `${Math.round(positions[i * 3] * 1e5)},${Math.round(positions[i * 3 + 1] * 1e5)},${Math.round(positions[i * 3 + 2] * 1e5)}`;
  const canon = new Array(n);
  const firstByKey = new Map();
  for (let i = 0; i < n; i++) {
    const k = key(i);
    if (!firstByKey.has(k)) firstByKey.set(k, i);
    canon[i] = firstByKey.get(k);
  }
  const adj = Array.from({ length: n }, () => new Set());
  const link = (a, b) => {
    const ca = canon[a], cb = canon[b];
    if (ca === cb) return;
    adj[ca].add(cb);
    adj[cb].add(ca);
  };
  const triCount = indices ? indices.length / 3 : n / 3;
  for (let t = 0; t < triCount; t++) {
    const a = indices ? indices[t * 3] : t * 3;
    const b = indices ? indices[t * 3 + 1] : t * 3 + 1;
    const c = indices ? indices[t * 3 + 2] : t * 3 + 2;
    link(a, b); link(b, c); link(c, a);
  }
  // every vertex takes the neighbours of its welded representative, so duplicates stay in sync
  const neighbours = new Array(n);
  for (let i = 0; i < n; i++) {
    const c = canon[i];
    neighbours[i] = i === c ? [...adj[c]] : null;
  }
  for (let i = 0; i < n; i++) if (neighbours[i] === null) neighbours[i] = neighbours[canon[i]];
  return { neighbours, canon };
}

// Smooths the unlocked groups: each vertex moves toward the average of its neighbours.
export function smooth(sm, adjacency, { strength = 0.5, iterations = 1 } = {}) {
  const { neighbours, canon } = adjacency;
  for (const [id, arr] of sm.groups) {
    if (sm.locked.has(id)) continue;
    for (let it = 0; it < iterations; it++) {
      const next = new Float32Array(arr.length);
      for (let v = 0; v < arr.length; v++) {
        const nb = neighbours[v];
        if (!nb || nb.length === 0) { next[v] = arr[v]; continue; }
        let avg = 0;
        for (const u of nb) avg += arr[u];
        avg /= nb.length;
        next[v] = arr[v] * (1 - strength) + avg * strength;
      }
      // welded duplicates share the representative's value
      for (let v = 0; v < arr.length; v++) arr[v] = next[canon[v]];
    }
  }
}

// Builds a per-vertex map to the mirrored vertex (x -> -x), within tolerance.
export function buildMirrorMap(positions, tol = 1e-4) {
  const n = positions.length / 3;
  const cell = Math.max(tol * 10, 1e-3);
  const grid = new Map();
  const cellKey = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < n; i++) {
    const k = cellKey(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  const map = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const x = -positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    let best = -1, bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (!bucket) continue;
      for (const j of bucket) {
        const ex = positions[j * 3] - x, ey = positions[j * 3 + 1] - y, ez = positions[j * 3 + 2] - z;
        const d = ex * ex + ey * ey + ez * ez;
        if (d < bestD) { bestD = d; best = j; }
      }
    }
    map[i] = bestD <= tol * tol ? best : -1;
  }
  return map;
}

// Mirrors weights: vertex v takes the weights of its mirror vertex, with bone groups
// swapped to their mirrored bone (e.g. Arm.L <-> Arm.R). Unmapped bones stay as they are.
export function mirrorWeights(sm, vertexMap, boneMirror) {
  const snapshot = new Map([...sm.groups].map(([id, arr]) => [id, arr.slice()]));
  for (const [id, arr] of sm.groups) {
    if (sm.locked.has(id)) continue;
    const srcId = boneMirror.get(id) ?? id;
    const src = snapshot.get(srcId);
    if (!src) { arr.fill(0); continue; }
    for (let v = 0; v < sm.vertexCount; v++) {
      const m = vertexMap[v];
      arr[v] = m >= 0 ? src[m] : arr[v];
    }
  }
}

// ---------- automatic weights ----------

function distToSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const len2 = abx * abx + aby * aby + abz * abz || EPS;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2));
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Automatic weights with local influence. Each bone pulls on vertices near its segment with a
// Gaussian falloff whose width follows the bone's length, so a bone moves only its own part of
// the body. Weights below WEIGHT_CUTOFF are dropped, and each vertex keeps its strongest
// MAX_INFLUENCES bones and is normalized to 1. A vertex far from every bone follows the nearest one.
// bones: [{ id, head:[x,y,z], tail:[x,y,z] }] in the same space as positions.
export const WEIGHT_CUTOFF = 0.02;

export function autoWeights(sm, positions, bones, { smoothIterations = 2, adjacency = null } = {}) {
  const n = sm.vertexCount;
  const raw = bones.map(() => new Float32Array(n));
  const sigma = bones.map((b) => {
    const len = Math.hypot(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
    return Math.max(0.4 * len, 0.06);
  });
  const p = [0, 0, 0];
  for (let v = 0; v < n; v++) {
    p[0] = positions[v * 3]; p[1] = positions[v * 3 + 1]; p[2] = positions[v * 3 + 2];
    let nearest = 0, nearestD = Infinity, total = 0;
    for (let b = 0; b < bones.length; b++) {
      const d = distToSegment(p, bones[b].head, bones[b].tail);
      if (d < nearestD) { nearestD = d; nearest = b; }
      const g = Math.exp(-0.5 * (d / sigma[b]) * (d / sigma[b]));
      raw[b][v] = g;
      total += g;
    }
    if (total < 1e-12) {
      // far from every bone: follow the nearest one entirely
      for (let b = 0; b < bones.length; b++) raw[b][v] = b === nearest ? 1 : 0;
      continue;
    }
    // keep the strongest influences, drop tiny ones, normalize
    const order = bones.map((_, b) => b).sort((x, y) => raw[y][v] - raw[x][v]);
    let kept = 0;
    for (let k = 0; k < order.length; k++) {
      const b = order[k];
      const w = k < MAX_INFLUENCES ? raw[b][v] / total : 0;
      raw[b][v] = w >= WEIGHT_CUTOFF ? w : 0;
      kept += raw[b][v];
    }
    for (let b = 0; b < bones.length; b++) raw[b][v] = kept > EPS ? raw[b][v] / kept : 0;
  }
  for (let b = 0; b < bones.length; b++) {
    sm.groups.set(bones[b].id, raw[b]);
  }
  if (adjacency && smoothIterations > 0) {
    smooth(sm, adjacency, { strength: 0.5, iterations: smoothIterations });
    normalize(sm);
  }
}

// ---------- brush ----------

// Applies a brush stamp: vertices within radius of `center` (positions array, world space).
// mode: 'add' | 'sub' | 'replace'. Returns the list of changed vertex indices.
export function brushStamp(sm, positions, { boneId, center, radius, strength, softness, mode }) {
  const changed = [];
  const soft = Math.min(Math.max(softness, 0), 1);
  const inner = radius * (1 - soft);
  const cur = ensureGroup(sm, boneId);
  const r2 = radius * radius;
  for (let v = 0; v < sm.vertexCount; v++) {
    const dx = positions[v * 3] - center[0];
    const dy = positions[v * 3 + 1] - center[1];
    const dz = positions[v * 3 + 2] - center[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r2) continue;
    const d = Math.sqrt(d2);
    // full strength inside the soft inner radius, smooth falloff to the edge
    const f = d <= inner ? 1 : 1 - (d - inner) / Math.max(radius - inner, EPS);
    const amount = strength * f;
    let value;
    if (mode === 'add') value = cur[v] + amount * (1 - cur[v]);
    else if (mode === 'sub') value = cur[v] - amount * cur[v];
    else value = cur[v] + (1 - cur[v]) * amount; // replace: move toward full weight
    if (mode === 'replace' && amount >= 1) value = 1;
    if (Math.abs(value - cur[v]) < 1e-6) continue;
    setVertexWeight(sm, v, boneId, value);
    changed.push(v);
  }
  return changed;
}

// ---------- GPU influences ----------

// Top-4 influences per vertex, normalized. Returns { index: Uint16Array(4n), weight: Float32Array(4n) }.
// boneIndexOf: Map(boneId -> index in the skeleton's bone list).
export function toInfluences(sm, boneIndexOf) {
  const n = sm.vertexCount;
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);
  const entries = [...sm.groups.entries()].filter(([id]) => boneIndexOf.has(id));
  for (let v = 0; v < n; v++) {
    const top = [];
    for (const [id, arr] of entries) {
      const w = arr[v];
      if (w > 1e-6) top.push([boneIndexOf.get(id), w]);
    }
    top.sort((a, b) => b[1] - a[1]);
    // A vertex with no weight at all would collapse to the origin under skinning, so it
    // follows the first bone instead (documented limitation: paint or normalize to fix it).
    const k = top.length ? top.slice(0, MAX_INFLUENCES) : [[0, 1]];
    const sum = k.reduce((s, [, w]) => s + w, 0) || 1;
    for (let j = 0; j < MAX_INFLUENCES; j++) {
      if (j < k.length) {
        index[v * 4 + j] = k[j][0];
        weight[v * 4 + j] = k[j][1] / sum;
      } else {
        index[v * 4 + j] = 0;
        weight[v * 4 + j] = 0;
      }
    }
  }
  return { index, weight };
}

// Weight of one group as a 0..1 array (for visualisation).
export function groupValues(sm, boneId) {
  return sm.groups.get(boneId) || new Float32Array(sm.vertexCount);
}

// ---------- serialization ----------

function toBase64(f32) {
  const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

function fromBase64(b64, n) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const out = new Float32Array(n);
  new Uint8Array(out.buffer).set(bytes.subarray(0, n * 4));
  return out;
}

// Stores only groups that have any weight, so empty bones cost nothing.
export function serializeSkinMesh(sm) {
  const groups = {};
  for (const [id, arr] of sm.groups) {
    if (arr.some((w) => w > 0)) groups[id] = toBase64(arr);
  }
  return {
    armatureId: sm.armatureId,
    vertexCount: sm.vertexCount,
    locked: [...sm.locked],
    groups
  };
}

export function deserializeSkinMesh(data) {
  const sm = createSkinMesh({ armatureId: data.armatureId, vertexCount: data.vertexCount });
  for (const [id, b64] of Object.entries(data.groups || {})) {
    sm.groups.set(id, fromBase64(b64, data.vertexCount));
  }
  for (const id of data.locked || []) sm.locked.add(id);
  return sm;
}
