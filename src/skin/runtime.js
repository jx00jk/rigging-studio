// Skinning runtime: connects skin data (src/skin/data.js) to three.js.
//
// Every mesh of the imported model becomes a THREE.SkinnedMesh whose skeleton mirrors the
// armature's bones. Deformation is real vertex skinning (linear blend) done by the GPU;
// this file only keeps bone matrices current and uploads changed weight attributes.
// The skin data itself lives in plain arrays (see data.js) and is what gets saved.

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { solveArmature, restFrame, poseQuat } from '../armature/skeleton.js';
import { mirrorName } from '../armature/store.js';
import {
  createSkinMesh, ensureGroup, pruneGroups, autoWeights, normalize, normalizeDown, smooth, buildAdjacency, islandsOf,
  buildMirrorMap, mirrorWeights, brushStamp, toInfluences, groupValues,
  serializeSkinMesh, deserializeSkinMesh
} from './data.js';

const UNDO_LIMIT = 20;
const BASE_COLOR = 0xb8c0cc;

// Blue (0) -> cyan -> green -> yellow -> red (1)
function heat(w, out, i) {
  const stops = [[0, 0, 1], [0, 1, 1], [0, 1, 0], [1, 1, 0], [1, 0, 0]];
  const x = Math.min(Math.max(w, 0), 1) * (stops.length - 1);
  const k = Math.min(Math.floor(x), stops.length - 2);
  const f = x - k;
  for (let c = 0; c < 3; c++) out[i + c] = stops[k][c] * (1 - f) + stops[k + 1][c] * f;
}

function topologySignature(arm) {
  return arm.bones.map((b) => b.id).sort().join('|');
}

export function createSkinRuntime({ viewport, store, onChange = () => {} }) {
  const entries = new Map();     // meshKey -> entry
  let boundObject = null;
  let activeBoneId = null;       // the group being painted / shown
  let weightView = false;
  let lastPaint = null;         // diagnostics for the last paint stamp
  let dirtyPose = true;
  const undoStack = [];
  const raycaster = new THREE.Raycaster();
  const probeMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // ---------- helpers ----------

  function armature(armId) {
    return store.getState().armatures.find((a) => a.id === armId) || null;
  }

  function meshesOf(object) {
    const out = [];
    object.traverse((o) => {
      if (o.isMesh && !o.userData.skinRuntime) out.push(o);
    });
    return out;
  }

  // Bone objects + inverse rest matrices for one armature, in armature order.
  function skeletonFor(arm) {
    const solved = solveArmature(arm);
    const bones = [];
    const inverses = [];
    const index = new Map();
    for (const b of arm.bones) {
      const bone = new THREE.Bone();
      bone.name = b.name;
      index.set(b.id, bones.length);
      bones.push(bone);
      const rest = new THREE.Matrix4().fromArray(restFrame(b));
      inverses.push(rest.clone().invert());
    }
    return { bones, inverses, index, solved };
  }

  function restFromObject(mesh) {
    mesh.updateWorldMatrix(true, false);
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    return geo;
  }

  function positionsOf(geo) {
    return geo.attributes.position.array;
  }

  // Creates (or re-creates) the SkinnedMesh of one entry from its skin data and armature.
  function buildSkinned(entry) {
    const arm = armature(entry.sm.armatureId);
    if (!arm) return;
    const sk = skeletonFor(arm);
    const geo = entry.restGeo.clone();
    const inf = toInfluences(entry.sm, sk.index);
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(inf.index, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(inf.weight, 4));
    const color = new Float32Array(entry.sm.vertexCount * 3);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));

    const material = Array.isArray(entry.original.material)
      ? entry.original.material.map((m) => m.clone())
      : entry.original.material.clone();
    const applyVertexColors = (m) => { m.vertexColors = weightView; m.needsUpdate = true; };
    (Array.isArray(material) ? material : [material]).forEach(applyVertexColors);

    const skinned = new THREE.SkinnedMesh(geo, material);
    skinned.name = `${entry.original.name || 'Mesh'} (skinned)`;
    skinned.userData.skinRuntime = true;
    skinned.frustumCulled = false;
    const skeleton = new THREE.Skeleton(sk.bones, sk.inverses);
    skinned.bind(skeleton, new THREE.Matrix4());
    skinned.userData.armatureId = arm.id;

    disposeSkinned(entry);
    entry.skinned = skinned;
    entry.skeleton = skeleton;
    entry.boneIndex = sk.index;
    entry.topology = topologySignature(arm);
    entry.original.visible = false;
    viewport.scene.add(skinned);
    refreshColors(entry);
    dirtyPose = true;
  }

  function disposeSkinned(entry) {
    if (!entry.skinned) return;
    viewport.scene.remove(entry.skinned);
    entry.skinned.geometry.dispose();
    (Array.isArray(entry.skinned.material) ? entry.skinned.material : [entry.skinned.material]).forEach((m) => m.dispose());
    entry.skinned = null;
  }

  function uploadInfluences(entry) {
    const inf = toInfluences(entry.sm, entry.boneIndex);
    const g = entry.skinned.geometry;
    g.attributes.skinIndex.array.set(inf.index);
    g.attributes.skinIndex.needsUpdate = true;
    g.attributes.skinWeight.array.set(inf.weight);
    g.attributes.skinWeight.needsUpdate = true;
  }

  function refreshColors(entry) {
    if (!entry.skinned) return;
    const colorAttr = entry.skinned.geometry.attributes.color;
    const arr = colorAttr.array;
    if (weightView && activeBoneId && entry.sm.groups.has(activeBoneId)) {
      const w = groupValues(entry.sm, activeBoneId);
      for (let v = 0; v < entry.sm.vertexCount; v++) heat(w[v], arr, v * 3);
    } else {
      for (let v = 0; v < entry.sm.vertexCount; v++) {
        arr[v * 3] = 0.72; arr[v * 3 + 1] = 0.75; arr[v * 3 + 2] = 0.8;
      }
    }
    colorAttr.needsUpdate = true;
    for (const m of [].concat(entry.skinned.material)) {
      m.vertexColors = weightView;
      m.needsUpdate = true;
    }
  }

  function refreshAll() {
    dirtySkin = true;
    for (const e of entries.values()) {
      uploadInfluences(e);
      refreshColors(e);
    }
    onChange();
  }

  function entryList(armId = null) {
    return [...entries.values()].filter((e) => !armId || e.sm.armatureId === armId);
  }

  function adjacencyOf(entry) {
    if (!entry.adjacency) {
      const idx = entry.restGeo.index ? entry.restGeo.index.array : null;
      entry.adjacency = buildAdjacency(positionsOf(entry.restGeo), idx);
    }
    return entry.adjacency;
  }

  // ---------- undo ----------

  function checkpoint() {
    const snap = [...entries.entries()].map(([key, e]) => [key, new Map([...e.sm.groups].map(([id, a]) => [id, a.slice()])), new Set(e.sm.locked)]);
    undoStack.push(snap);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  }

  function undo() {
    const snap = undoStack.pop();
    if (!snap) return false;
    for (const [key, groups, locked] of snap) {
      const e = entries.get(key);
      if (!e) continue;
      e.sm.groups = groups;
      e.sm.locked = locked;
    }
    refreshAll();
    return true;
  }

  // ---------- binding ----------

  // True when any bone of the armature is away from its rest pose (rotation or shift).
  // Binding is refused then, because the bind would be computed from a posed skeleton.
  function isPosed(armId) {
    const arm = armature(armId);
    if (!arm) return false;
    return arm.bones.some((b) => {
      const q = poseQuat(b);
      const s = b.poseShift || [0, 0, 0];
      const turned = Math.abs(q[0]) + Math.abs(q[1]) + Math.abs(q[2]) > 1e-9 || Math.abs(q[3] - 1) > 1e-9;
      return turned || s.some((v) => Math.abs(v) > 1e-9);
    });
  }

  // Binds every mesh of the model to an armature. Each mesh gets automatic weights.
  function bind(armId, { auto = true } = {}) {
    const object = viewport.getModelObject();
    const arm = armature(armId);
    if (!object || !arm) return 0;
    // Re-binding replaces the previous binding: old SkinnedMeshes are removed from the scene first.
    clear();
    boundObject = object;
    let count = 0;
    meshesOf(object).forEach((mesh, i) => {
      const key = String(i);
      const restGeo = restFromObject(mesh);
      const n = restGeo.attributes.position.count;
      const sm = createSkinMesh({ armatureId: armId, vertexCount: n });
      const entry = { key, original: mesh, restGeo, sm, skinned: null, adjacency: null, boneIndex: null };
      entries.set(key, entry);
      if (auto) runAuto(entry, arm);
      buildSkinned(entry);
      count++;
    });
    checkpoint();
    dirtyPose = true;
    onChange();
    return count;
  }

  function runAuto(entry, arm) {
    const solved = solveArmature(arm);
    const bones = arm.bones.map((b) => ({
      id: b.id,
      parent: b.parent,
      head: solved.get(b.id).world.head,
      tail: solved.get(b.id).world.tail
    }));
    autoWeights(entry.sm, positionsOf(entry.restGeo), bones, {
      adjacency: adjacencyOf(entry),
      islands: islandsOf(adjacencyOf(entry)),
      smoothIterations: 0
    });
  }

  function autoWeightsAll() {
    checkpoint();
    for (const e of entryList()) {
      const arm = armature(e.sm.armatureId);
      if (!arm) continue;
      runAuto(e, arm);
    }
    refreshAll();
  }

  // ---------- per-group tools ----------

  function setActiveBone(boneId) {
    if (boneId === activeBoneId) return;   // store changes fire constantly; only real switches cost work
    activeBoneId = boneId;
    for (const e of entries.values()) if (boneId) ensureGroup(e.sm, boneId);
    refreshAll();
  }

  function setWeightView(on) {
    weightView = !!on;
    refreshAll();
  }

  function setLock(boneId, on) {
    for (const e of entries.values()) {
      if (on) e.sm.locked.add(boneId);
      else e.sm.locked.delete(boneId);
    }
    onChange();
  }

  function isLocked(boneId) {
    return entryList().some((e) => e.sm.locked.has(boneId));
  }

  function normalizeAll() {
    checkpoint();
    for (const e of entryList()) normalize(e.sm);
    refreshAll();
  }

  // Called at the end of a paint stroke (the stroke already made its undo step): keeps every vertex's
  // weights summing to 1, so weight added to one bone is taken from the others.
  function normalizeAfterStroke() {
    for (const e of entryList()) normalizeDown(e.sm);
    refreshAll();
  }

  function smoothAll({ strength = 0.5, iterations = 2 } = {}) {
    checkpoint();
    for (const e of entryList()) smooth(e.sm, adjacencyOf(e), { strength, iterations });
    refreshAll();
  }

  function mirrorAll() {
    checkpoint();
    for (const e of entryList()) {
      const arm = armature(e.sm.armatureId);
      if (!arm) continue;
      if (!e.vertexMap) e.vertexMap = buildMirrorMap(positionsOf(e.restGeo));
      const byName = new Map(arm.bones.map((b) => [b.name, b.id]));
      const boneMirror = new Map();
      for (const b of arm.bones) {
        const other = byName.get(mirrorName(b.name));
        if (other) boneMirror.set(b.id, other);
      }
      mirrorWeights(e.sm, e.vertexMap, boneMirror);
    }
    refreshAll();
  }

  function clearGroup(boneId) {
    checkpoint();
    for (const e of entryList()) {
      const arr = e.sm.groups.get(boneId);
      if (!arr) continue;
      const removed = arr.slice();
      arr.fill(0);
      // hand the removed share back to the other unlocked groups
      for (let v = 0; v < e.sm.vertexCount; v++) {
        if (removed[v] > 0) {
          const others = [...e.sm.groups.entries()].filter(([id]) => id !== boneId && !e.sm.locked.has(id));
          const total = others.reduce((s, [, a]) => s + a[v], 0);
          if (total > 1e-9) for (const [, a] of others) a[v] += removed[v] * (a[v] / total);
        }
      }
      normalize(e.sm);
    }
    refreshAll();
  }

  // ---------- painting ----------

  // Skinned positions of every vertex (CPU copy of the GPU linear blend), used for picking.
  function posedPositions(entry) {
    const g = entry.skinned.geometry;
    const si = g.attributes.skinIndex.array;
    const sw = g.attributes.skinWeight.array;
    const bm = entry.skeleton.boneMatrices;
    const rest = positionsOf(entry.restGeo);
    const n = entry.sm.vertexCount;
    const out = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) {
      const x = rest[v * 3], y = rest[v * 3 + 1], z = rest[v * 3 + 2];
      let px = 0, py = 0, pz = 0;
      for (let j = 0; j < 4; j++) {
        const w = sw[v * 4 + j];
        if (w === 0) continue;
        const o = si[v * 4 + j] * 16;
        px += w * (bm[o] * x + bm[o + 4] * y + bm[o + 8] * z + bm[o + 12]);
        py += w * (bm[o + 1] * x + bm[o + 5] * y + bm[o + 9] * z + bm[o + 13]);
        pz += w * (bm[o + 2] * x + bm[o + 6] * y + bm[o + 10] * z + bm[o + 14]);
      }
      out[v * 3] = px; out[v * 3 + 1] = py; out[v * 3 + 2] = pz;
    }
    return out;
  }

  // Paints at a pointer position (NDC). Picks the posed surface as it is displayed, then paints
  // the rest-pose vertices around the nearest rest point to the hit.
  // True when the pointer (NDC) is over a skinned mesh. Used to decide whether a touch paints or turns the camera.
  function hitAt(ndc) {
    if (!activeBoneId) return false;
    raycaster.setFromCamera(ndc, viewport.camera);
    for (const entry of entries.values()) {
      if (!entry.skinned) continue;
      const pos = posedPositions(entry);
      const probe = new THREE.Mesh(new THREE.BufferGeometry(), probeMaterial);
      probe.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      if (entry.restGeo.index) probe.geometry.setIndex(entry.restGeo.index);
      const hit = raycaster.intersectObject(probe, false)[0];
      probe.geometry.dispose();
      if (hit) return true;
    }
    return false;
  }

  function paintAt(ndc, { mode = 'add', radius, strength = 0.5, softness = 0.5 } = {}) {
    lastPaint = { hit: false, changed: 0, activeBoneId };
    if (!activeBoneId) return 0;
    raycaster.setFromCamera(ndc, viewport.camera);
    let best = null;
    for (const entry of entries.values()) {
      if (!entry.skinned) continue;
      const pos = posedPositions(entry);
      const probe = new THREE.Mesh(new THREE.BufferGeometry(), probeMaterial);
      probe.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      if (entry.restGeo.index) probe.geometry.setIndex(entry.restGeo.index);
      const hit = raycaster.intersectObject(probe, false)[0];
      probe.geometry.dispose();
      if (hit && (!best || hit.distance < best.hit.distance)) best = { hit, entry, pos };
    }
    if (!best) return 0;
    lastPaint.hit = true;
    // nearest vertex of the hit triangle -> its rest-pose position is the brush centre
    const f = best.hit.face;
    const cands = [f.a, f.b, f.c];
    const p = best.hit.point;
    let vBest = cands[0], dBest = Infinity;
    for (const v of cands) {
      const dx = best.pos[v * 3] - p.x, dy = best.pos[v * 3 + 1] - p.y, dz = best.pos[v * 3 + 2] - p.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < dBest) { dBest = d; vBest = v; }
    }
    const rest = positionsOf(best.entry.restGeo);
    const c = [rest[vBest * 3], rest[vBest * 3 + 1], rest[vBest * 3 + 2]];
    let changed = 0;
    for (const e of entryList()) {
      ensureGroup(e.sm, activeBoneId);
      if (e.sm.locked.has(activeBoneId)) continue;
      const list = brushStamp(e.sm, positionsOf(e.restGeo), {
        boneId: activeBoneId, center: c, radius, strength, softness, mode
      });
      if (list.length) {
        changed += list.length;
        uploadInfluences(e);
        refreshColors(e);
      }
    }
    lastPaint.changed = changed;
    if (changed) onChange();
    return changed;
  }

  function beginStroke() {
    checkpoint();
  }

  // Radius helper: brush size as a fraction of the model's size.
  function modelRadius() {
    let r = 0.5;
    for (const e of entryList()) {
      e.restGeo.computeBoundingSphere();
      r = Math.max(r, e.restGeo.boundingSphere.radius);
    }
    return r;
  }

  // ---------- per-frame pose sync ----------

  function syncPose() {
    for (const e of entries.values()) {
      if (!e.skeleton) continue;
      const arm = armature(e.sm.armatureId);
      if (!arm || topologySignature(arm) !== e.topology) continue;
      const solved = solveArmature(arm);
      arm.bones.forEach((b, i) => {
        const bone = e.skeleton.bones[i];
        bone.matrixWorld.fromArray(solved.get(b.id).matrix);
      });
      e.skeleton.update();
    }
    dirtyPose = false;
  }

  // Keep bindings consistent with the armature: rebuild when bones are added/removed,
  // drop everything when the armature is deleted.
  function reconcile(state) {
    for (const e of [...entries.values()]) {
      const arm = state.armatures.find((a) => a.id === e.sm.armatureId);
      if (!arm) {
        disposeSkinned(e);
        e.original.visible = true;
        entries.delete(e.key);
        continue;
      }
      pruneGroups(e.sm, new Set(arm.bones.map((b) => b.id)));
      if (topologySignature(arm) !== e.topology) buildSkinned(e);
    }
    dirtyPose = true;
  }

  const unsubStore = store.subscribe((s) => {
    if (entries.size) reconcile(s.getState ? s.getState() : store.getState());
  });

  // Set whenever skin data changes; the project save reads and clears it.
  let dirtySkin = false;
  function consumeDirty() {
    const was = dirtySkin;
    dirtySkin = false;
    return was;
  }

  const unsubFrame = viewport.onFrame(() => {
    const obj = viewport.getModelObject();
    if (entries.size && obj !== boundObject) clear();   // model was replaced
    if (dirtyPose && entries.size) syncPose();
  });

  // ---------- save / restore ----------

  function serialize() {
    const meshes = {};
    for (const [key, e] of entries) meshes[key] = serializeSkinMesh(e.sm);
    return { version: 1, meshes };
  }

  // Restores bindings for the currently loaded model. Keys are mesh indices in traversal order.
  function restore(data, object) {
    clear();
    if (!data || !data.meshes || !object) return 0;
    boundObject = object;
    const list = meshesOf(object);
    let count = 0;
    list.forEach((mesh, i) => {
      const saved = data.meshes[String(i)];
      if (!saved || !armature(saved.armatureId)) return;
      const restGeo = restFromObject(mesh);
      if (restGeo.attributes.position.count !== saved.vertexCount) return; // model changed
      const sm = deserializeSkinMesh(saved);
      const entry = { key: String(i), original: mesh, restGeo, sm, skinned: null, adjacency: null, boneIndex: null };
      entries.set(entry.key, entry);
      buildSkinned(entry);
      count++;
    });
    dirtyPose = true;
    undoStack.length = 0;
    onChange();
    return count;
  }

  function clear() {
    for (const e of entries.values()) {
      disposeSkinned(e);
      if (e.original) e.original.visible = true;
    }
    entries.clear();
    boundObject = null;
    undoStack.length = 0;
  }

  // ---------- export ----------

  // Builds a clean export scene: bone hierarchy (rest pose) + skinned meshes, then GLB bytes.
  function exportGLB(armId) {
    return new Promise((resolve, reject) => {
      const arm = armature(armId);
      const list = entryList(armId);
      if (!arm || !list.length) return reject(new Error('nothing to export'));
      const scene = new THREE.Group();
      scene.name = arm.name || 'Armature';
      const solvedRest = new Map();
      const bones = new Map();
      // rest transforms relative to parents
      for (const b of arm.bones) {
        const rw = new THREE.Matrix4().fromArray(restFrame(b));
        solvedRest.set(b.id, rw);
      }
      for (const b of arm.bones) {
        const bone = new THREE.Bone();
        bone.name = b.name;
        bones.set(b.id, bone);
      }
      for (const b of arm.bones) {
        const bone = bones.get(b.id);
        const rw = solvedRest.get(b.id);
        if (b.parent != null) {
          const local = solvedRest.get(b.parent).clone().invert().multiply(rw);
          const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
          local.decompose(p, q, s);
          bone.position.copy(p); bone.quaternion.copy(q); bone.scale.copy(s);
          bones.get(b.parent).add(bone);
        } else {
          const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
          rw.decompose(p, q, s);
          bone.position.copy(p); bone.quaternion.copy(q); bone.scale.copy(s);
          scene.add(bone);
        }
      }
      const ordered = arm.bones.map((b) => bones.get(b.id));
      const inverses = arm.bones.map((b) => solvedRest.get(b.id).clone().invert());
      for (const e of list) {
        const inf = toInfluences(e.sm, new Map(arm.bones.map((b, i) => [b.id, i])));
        const geo = e.restGeo.clone();
        geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(inf.index, 4));
        geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(inf.weight, 4));
        const mat = Array.isArray(e.original.material) ? e.original.material.map((m) => m.clone()) : e.original.material.clone();
        const sm = new THREE.SkinnedMesh(geo, mat);
        sm.name = e.original.name || `Mesh${e.key}`;
        sm.bind(new THREE.Skeleton(ordered, inverses), new THREE.Matrix4());
        scene.add(sm);
      }
      new GLTFExporter().parse(
        scene,
        (result) => resolve(result),
        (err) => reject(err),
        { binary: true, onlyVisible: true }
      );
    });
  }

  function info() {
    let vertices = 0;
    const groups = new Set();
    for (const e of entries.values()) {
      vertices += e.sm.vertexCount;
      for (const id of e.sm.groups.keys()) groups.add(id);
    }
    return { meshes: entries.size, vertices, groups: groups.size, undo: undoStack.length, lastPaint };
  }

  return {
    bind,
    isPosed,
    autoWeightsAll,
    setActiveBone,
    setWeightView,
    setLock,
    isLocked,
    normalizeAll,
    smoothAll,
    mirrorAll,
    clearGroup,
    paintAt,
    hitAt,
    normalizeAfterStroke,
    // Debug/inspection: weights of every group for one mesh, keyed by bone id.
    weightsOf(key) {
      const e = entries.get(String(key));
      if (!e) return null;
      const out = {};
      for (const [id, arr] of e.sm.groups) out[id] = Array.from(arr);
      return out;
    },
    posedPositionsAll() {
      return entryList().filter((e) => e.skinned).map((e) => ({ key: e.key, rest: positionsOf(e.restGeo), posed: posedPositions(e) }));
    },
    beginStroke,
    modelRadius,
    undo,
    serialize,
    consumeDirty,
    restore,
    clear,
    exportGLB,
    info,
    has: () => entries.size > 0,
    dispose() {
      unsubStore();
      unsubFrame();
      clear();
    }
  };
}
