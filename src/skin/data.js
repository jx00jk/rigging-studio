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
// Scales weights down only where a vertex's total is above 1. Unlike normalize(), it never scales a
// vertex up, so weight removed from one bone stays removed.
export function normalizeDown(sm) {
  for (let v = 0; v < sm.vertexCount; v++) {
    const { free, locked } = sums(sm, v);
    const room = Math.max(0, 1 - locked);
    if (free <= room + EPS) continue;
    const k = room / free;
    for (const [id, arr] of sm.groups) {
      if (!sm.locked.has(id)) arr[v] *= k;
    }
  }
}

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

// Automatic weights are local, like hand-painted limbs: every vertex belongs fully to the bone
// whose segment is nearest. Only around a joint (the head of a child bone) does a vertex share
// its weight with the parent bone, and that sharing fades out within `blend` units. Vertices
// far from a joint therefore never move with a bone they do not belong to.
// bones: [{ id, parent, head:[x,y,z], tail:[x,y,z] }] in the same space as positions.
// Connected pieces of a mesh (vertices linked by triangles). Returns { id: Int32Array, count }.
export function islandsOf(adjacency) {
  // accepts the neighbour lists directly, or the { neighbours, canon } object buildAdjacency returns.
  // Duplicate vertices (same position, split for normals or UVs) share the island of their welded copy.
  const list = Array.isArray(adjacency) ? adjacency : adjacency.neighbours;
  const canon = Array.isArray(adjacency) ? null : adjacency.canon;
  const n = list.length;
  const id = new Int32Array(n).fill(-1);
  let count = 0;
  for (let s = 0; s < n; s++) {
    if ((canon && canon[s] !== s) || id[s] >= 0) continue;
    const stack = [s];
    id[s] = count;
    while (stack.length) {
      const v = stack.pop();
      for (const u of list[v]) {
        if (id[u] < 0) { id[u] = count; stack.push(u); }
      }
    }
    count++;
  }
  if (canon) for (let v = 0; v < n; v++) id[v] = id[canon[v]];
  return { id, count };
}

// For each island, which bones may claim its vertices: a bone counts only if one of its points
// (head, middle, tail) lies inside the island's bounding box. This stops a hand bone from
// claiming the torso's corner just because that corner happens to be close to the wrist.
// An island with no bone inside its box falls back to every bone.
function allowedBonesPerIsland(positions, bones, islands) {
  const boxes = Array.from({ length: islands.count }, () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
  const n = islands.id.length;
  for (let v = 0; v < n; v++) {
    const box = boxes[islands.id[v]];
    for (let c = 0; c < 3; c++) {
      const x = positions[v * 3 + c];
      if (x < box.min[c]) box.min[c] = x;
      if (x > box.max[c]) box.max[c] = x;
    }
  }
  return boxes.map((box) => {
    const diag = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
    const margin = 0.02 * diag;
    const inside = (q) => [0, 1, 2].every((c) => q[c] >= box.min[c] - margin && q[c] <= box.max[c] + margin);
    const allowed = bones.map((b) => {
      const mid = [0, 1, 2].map((c) => (b.head[c] + b.tail[c]) / 2);
      return inside(b.head) || inside(b.tail) || inside(mid);
    });
    return allowed.some(Boolean) ? allowed : allowed.map(() => true);
  });
}

// A connected piece of mesh up to this many vertices is treated as one rigid part: every vertex of it
// follows the same bone (the bone nearest to the part on average). A box or a limb can then never be
// split between two bones, which is what stretched and tore the mannequin. Larger pieces (organic
// skins) keep the per-vertex choice, which lets joints share weight smoothly.
export const RIGID_PART_MAX = 1500;

export function autoWeights(sm, positions, bones, { smoothIterations = 0, adjacency = null, blend = null, islands = null } = {}) {
  const n = sm.vertexCount;
  const raw = bones.map(() => new Float32Array(n));
  const indexOf = new Map(bones.map((b, i) => [b.id, i]));
  const allowed = islands ? allowedBonesPerIsland(positions, bones, islands) : null;
  const B = bones.length;
  const partSize = islands ? new Int32Array(islands.count) : null;
  const partSum = islands ? Array.from({ length: islands.count }, () => new Float64Array(B)) : null;
  const nearestOf = new Int32Array(n);
  const dist = new Float64Array(B);
  const p = [0, 0, 0];

  // Pass 1: distance from each vertex to each allowed bone; nearest bone per vertex; part sums.
  for (let v = 0; v < n; v++) {
    p[0] = positions[v * 3]; p[1] = positions[v * 3 + 1]; p[2] = positions[v * 3 + 2];
    const isl = islands ? islands.id[v] : -1;
    const ok = allowed ? allowed[isl] : null;
    let nearest = 0, nearestD = Infinity;
    for (let b = 0; b < B; b++) {
      if (ok && !ok[b]) continue;
      const d = distToSegment(p, bones[b].head, bones[b].tail);
      dist[b] = d;
      if (d < nearestD) { nearestD = d; nearest = b; }
      if (partSum) partSum[isl][b] += d;
    }
    nearestOf[v] = nearest;
    if (partSize) partSize[isl]++;
  }

  // The bone each small part follows: the allowed bone with the smallest average distance.
  const partBone = islands ? new Int32Array(islands.count).fill(-1) : null;
  if (islands) {
    for (let k = 0; k < islands.count; k++) {
      if (!partSize[k] || partSize[k] > RIGID_PART_MAX) continue;
      const ok = allowed ? allowed[k] : null;
      let best = -1, bestAvg = Infinity;
      for (let b = 0; b < B; b++) {
        if (ok && !ok[b]) continue;
        const avg = partSum[k][b] / partSize[k];
        if (avg < bestAvg) { bestAvg = avg; best = b; }
      }
      partBone[k] = best;
    }
  }

  // Pass 2: each vertex starts fully on its nearest bone (per part, as above).
  for (let v = 0; v < n; v++) {
    const isl = islands ? islands.id[v] : -1;
    const nearest = partBone && partBone[isl] >= 0 ? partBone[isl] : nearestOf[v];
    raw[nearest][v] = 1;
  }

  // Pass 3: joint blend. At each joint (a bone's head, where it meets its parent), vertices within the
  // blend radius share weight between the child and the parent. The share depends on which side of the
  // joint the vertex lies along the child's axis: exactly 50/50 at the joint, moving smoothly to 100% on
  // the child's side and 0% on the parent's side at the radius. Vertices beyond the radius are unchanged.
  for (let bi = 0; bi < B; bi++) {
    const bone = bones[bi];
    const pi = bone.parent != null ? indexOf.get(bone.parent) : undefined;
    if (pi === undefined) continue;
    const R = blendOf(bone, bones[pi], blend);
    if (!(R > 0)) continue;
    const J = bone.head;
    const bl = Math.hypot(bone.tail[0] - J[0], bone.tail[1] - J[1], bone.tail[2] - J[2]) || 1;
    const dir = [(bone.tail[0] - J[0]) / bl, (bone.tail[1] - J[1]) / bl, (bone.tail[2] - J[2]) / bl];
    for (let v = 0; v < n; v++) {
      p[0] = positions[v * 3]; p[1] = positions[v * 3 + 1]; p[2] = positions[v * 3 + 2];
      const rx = p[0] - J[0], ry = p[1] - J[1], rz = p[2] - J[2];
      if (rx * rx + ry * ry + rz * rz >= R * R) continue;
      const axial = rx * dir[0] + ry * dir[1] + rz * dir[2];
      const sigma = Math.min(1, Math.max(-1, axial / R));
      const t = (sigma + 1) / 2;
      const share = t * t * (3 - 2 * t);          // smoothstep: 0 on the parent side, 1 on the child side
      for (let k = 0; k < B; k++) raw[k][v] = 0;
      raw[bi][v] = share;
      raw[pi][v] = 1 - share;
    }
  }
  for (let b = 0; b < B; b++) {
    sm.groups.set(bones[b].id, raw[b]);
  }
  if (adjacency && smoothIterations > 0) {
    smooth(sm, adjacency, { strength: 0.5, iterations: smoothIterations });
    normalize(sm);
  }
}

// Joint blending: near a joint (the child's head), a vertex shares weight with its parent bone, so the
// elbow moves gradually between the two bones. The radius scales with the smaller of the two bones,
// so a long bone does not pull a short one's neighbourhood. Vertices farther than that stay rigid.
// Callers can pass an explicit `blend` radius to override it (0 turns joint blending off).
export const JOINT_BLEND_FRACTION = 0.35;

function blendOf(bone, parent, explicit) {
  if (explicit != null) return explicit;
  if (!parent) return 0;
  const lb = Math.hypot(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]);
  const lp = Math.hypot(parent.tail[0] - parent.head[0], parent.tail[1] - parent.head[1], parent.tail[2] - parent.head[2]);
  return JOINT_BLEND_FRACTION * Math.min(lb, lp);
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
