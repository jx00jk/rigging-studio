// Armature data store: the single source of truth for bones.
// Every mutation goes through commit(), which validates the result, records
// undo history, and notifies listeners. Selection and mode are not undoable.

import { MIN_BONE_LENGTH, boneLength, boneDirection, restFrame, poseQuat, solveArmature } from './skeleton.js';
import { qFromEulerDeg as qFromEulerDegLocal, qrotate as qrotateLocal, eulerDegFromQuat, qnorm, qFromMatrix, compose, mmul, rigidInverse, transformPoint, qmul, qFromTo, qFromAxisAngle, vnorm } from './math.js';

const HISTORY_LIMIT = 100;
export const STATE_VERSION = 1;

export class ArmatureError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function emptyState() {
  return { version: STATE_VERSION, nextId: 1, activeArmatureId: null, armatures: [] };
}

function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

function findArmature(state, armId) {
  const arm = state.armatures.find((a) => a.id === armId);
  if (!arm) throw new ArmatureError('noArmature', 'armature not found');
  return arm;
}

function findBone(arm, boneId) {
  const b = arm.bones.find((x) => x.id === boneId);
  if (!b) throw new ArmatureError('noBone', 'bone not found');
  return b;
}

function newId(state, prefix) {
  const id = `${prefix}${state.nextId}`;
  state.nextId += 1;
  return id;
}

function uniqueName(arm, base, exceptId = null) {
  const taken = new Set(arm.bones.filter((b) => b.id !== exceptId).map((b) => b.name));
  if (!base || !base.trim()) base = 'Bone';
  base = base.trim();
  if (!taken.has(base)) return base;
  let i = 1;
  while (taken.has(`${base}.${String(i).padStart(3, '0')}`)) i += 1;
  return `${base}.${String(i).padStart(3, '0')}`;
}

function isDescendant(arm, candidateId, ancestorId) {
  // true if candidateId is ancestorId or sits below it
  let cur = arm.bones.find((b) => b.id === candidateId);
  const seen = new Set();
  while (cur && cur.parent != null) {
    if (cur.parent === ancestorId) return true;
    if (seen.has(cur.id)) return true;
    seen.add(cur.id);
    cur = arm.bones.find((b) => b.id === cur.parent);
  }
  return candidateId === ancestorId;
}

// Left/right name mirroring: Arm.L <-> Arm.R, _L/_R, -L/-R, Left/Right.
export function mirrorName(name) {
  const swaps = [
    [/\.L$/, '.R'], [/\.R$/, '.L'],
    [/_L$/, '_R'], [/_R$/, '_L'],
    [/-L$/, '-R'], [/-R$/, '-L'],
    [/Left/, 'Right'], [/Right/, 'Left'],
    [/left/, 'right'], [/right/, 'left']
  ];
  for (const [re, rep] of swaps) {
    if (re.test(name)) return name.replace(re, rep);
  }
  return `${name}_mirror`;
}

// Reflection matrix (column-major) across the plane perpendicular to `axis`.
function reflectMatrix(axis) {
  const i = { x: 0, y: 1, z: 2 }[axis];
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  m[i * 5] = -1;
  return m;
}

// Rotation part of a rest frame (translation dropped), as a 4x4 matrix.
function rotationOnly(m) {
  return [m[0], m[1], m[2], 0, m[4], m[5], m[6], 0, m[8], m[9], m[10], 0, 0, 0, 0, 1];
}

// Roll of the mirrored bone, so its rest frame is the reflection of the source frame. A reflection alone
// is not a rotation, so the frame is reflected once more across the x axis (which keeps the bone's own
// y axis). The turn left about y is the roll.
function mirroredRoll(src, shape, axis) {
  const M = reflectMatrix(axis);
  const srcFrame = rotationOnly(restFrame(src));
  const fix = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const qWanted = qFromMatrix(mmul(M, mmul(srcFrame, fix)));
  const dir = vnorm([shape.tail[0] - shape.head[0], shape.tail[1] - shape.head[1], shape.tail[2] - shape.head[2]]);
  const qDir = qFromTo([0, 1, 0], dir);
  const rel = qmul([-qDir[0], -qDir[1], -qDir[2], qDir[3]], qWanted);   // qDir^-1 * qWanted, a turn about y
  return 2 * Math.atan2(rel[1], rel[3]);
}

// Roll is stored only when it is not zero, so files without roll stay exactly as they were.
function rollField(roll) {
  const r = Math.atan2(Math.sin(roll), Math.cos(roll));
  return Math.abs(r) < 1e-12 ? {} : { roll: r };
}

// The mirrored bone's pose: the rotation is conjugated through the reflection, so the mirrored
// pose moves like the source pose did, even when the two rest frames differ in roll.
function mirroredRot(src, shape, axis) {
  if (!src.rot) return null;
  const M = reflectMatrix(axis);
  const srcFrame = rotationOnly(restFrame(src));
  const dstFrame = rotationOnly(restFrame({ head: shape.head, tail: shape.tail, roll: shape.roll }));
  const poseRot = compose(poseQuat(src), [0, 0, 0]);
  const world = mmul(M, mmul(srcFrame, mmul(poseRot, mmul(rigidInverse(srcFrame), M))));
  return qFromMatrix(mmul(rigidInverse(dstFrame), mmul(world, dstFrame)));
}

// The mirrored bone's pose translation (a vector in the rest frame, mirrored like a position).
function mirroredShift(src, shape, axis) {
  if (!src.poseShift) return null;
  const M = reflectMatrix(axis);
  const srcFrame = rotationOnly(restFrame(src));
  const dstFrame = rotationOnly(restFrame({ head: shape.head, tail: shape.tail, roll: shape.roll }));
  const world = transformPoint(M, transformPoint(srcFrame, src.poseShift));
  return transformPoint(rigidInverse(dstFrame), world);
}

// The mirrored bone's pivot, in its own rest-frame coordinates.
function mirroredPivot(src, shape, axis) {
  if (!src.pivot) return null;
  const world = transformPoint(restFrame(src), src.pivot);
  const mirrored = mirrorPoint(world, axis);
  return transformPoint(rigidInverse(restFrame({ head: shape.head, tail: shape.tail, roll: shape.roll })), mirrored);
}

function mirrorPoint(p, axis) {
  const q = [...p];
  const i = { x: 0, y: 1, z: 2 }[axis];
  q[i] = -q[i];
  return q;
}

const CONNECT_EPS = 1e-6;

function sameSpot(a, b) {
  return Math.abs(a[0] - b[0]) < CONNECT_EPS && Math.abs(a[1] - b[1]) < CONNECT_EPS && Math.abs(a[2] - b[2]) < CONNECT_EPS;
}

// Translates `bone` by delta, then the children connected to its old tail, recursively.
// A world-space move of a bone, written in the bone's rest coordinates (rest points are stored that way).
// A posed parent turns the child, so the move is first turned back into the parent's rest frame:
//   rest move = R(parent rest) * R(parent posed)^T * world move
// Then the child moves in the world exactly as asked, whatever the parent's pose.
function restMoveFor(arm, bone, worldDelta, solved) {
  const parent = bone.parent != null ? arm.bones.find((b) => b.id === bone.parent) : null;
  if (!parent) return worldDelta;
  const restM = restFrame(parent);
  const posedM = solved.get(parent.id).matrix;
  // R(posed)^T * d : dot of each column with d
  const d = worldDelta;
  const w = [
    posedM[0] * d[0] + posedM[1] * d[1] + posedM[2] * d[2],
    posedM[4] * d[0] + posedM[5] * d[1] + posedM[6] * d[2],
    posedM[8] * d[0] + posedM[9] * d[1] + posedM[10] * d[2]
  ];
  // R(rest) * w
  return [
    restM[0] * w[0] + restM[4] * w[1] + restM[8] * w[2],
    restM[1] * w[0] + restM[5] * w[1] + restM[9] * w[2],
    restM[2] * w[0] + restM[6] * w[1] + restM[10] * w[2]
  ];
}

// Turns the rest shape of a bone about the centre c by the rotation rd. The connected children turn
// with it, so joints stay joined and lengths stay the same. Used by edit mode: the pose is not touched.
function turnRestWithConnected(arm, bone, rd, c, seen) {
  if (seen.has(bone.id)) return;
  seen.add(bone.id);
  const oldTail = bone.tail.slice();
  const connected = arm.bones.filter((ch) => ch.parent === bone.id && sameSpot(ch.head, oldTail));
  const turn = (p) => vadd3(c, qrotateLocal(rd, [p[0] - c[0], p[1] - c[1], p[2] - c[2]]));
  bone.head = turn(bone.head);
  bone.tail = turn(bone.tail);
  for (const child of connected) turnRestWithConnected(arm, child, rd, c, seen);
}

// Moves a bone by a world delta, and the children connected at its tail with it.
function translateWithConnected(arm, bone, worldDelta, seen, solved) {
  if (seen.has(bone.id)) return;
  seen.add(bone.id);
  const oldTail = bone.tail.slice();
  const connected = arm.bones.filter((c) => c.parent === bone.id && sameSpot(c.head, oldTail));
  const delta = restMoveFor(arm, bone, worldDelta, solved);
  bone.head = vadd3(bone.head, delta);
  bone.tail = vadd3(bone.tail, delta);
  for (const child of connected) translateWithConnected(arm, child, worldDelta, seen, solved);
}

export function createArmatureStore(initial = null) {
  let state = initial ? cloneState(initial) : emptyState();
  // Gesture key: consecutive commits with the same key (one drag) share one undo step.
  let gestureKey = null;
  const past = [];
  const future = [];
  const listeners = new Set();
  let selection = { armatureId: null, boneIds: [], activeBoneId: null };
  let multiSelect = false;
  let mode = 'object'; // 'object' | 'edit' | 'pose'

  function emit() {
    for (const fn of listeners) fn(api);
  }

  // Drop any selection that points at an armature or bone no longer present (after undo/redo/load).
  function sanitizeSelection() {
    const arm = state.armatures.find((a) => a.id === selection.armatureId);
    if (!arm) {
      selection = { armatureId: null, boneIds: [], activeBoneId: null };
      return;
    }
    const ids = new Set(arm.bones.map((b) => b.id));
    const boneIds = selection.boneIds.filter((id) => ids.has(id));
    const activeBoneId = ids.has(selection.activeBoneId) ? selection.activeBoneId : (boneIds[boneIds.length - 1] ?? null);
    selection = { armatureId: arm.id, boneIds, activeBoneId };
    if (state.activeArmatureId == null || !state.armatures.some((a) => a.id === state.activeArmatureId)) {
      state.activeArmatureId = arm.id;
    }
  }

  function commit(mutator, gesture = null) {
    const next = cloneState(state);
    const result = mutator(next);
    validate(next);
    if (!(gesture && gesture === gestureKey)) {
      past.push(state);
      if (past.length > HISTORY_LIMIT) past.shift();
    }
    gestureKey = gesture;
    future.length = 0;
    state = next;
    sanitizeSelection();
    emit();
    return result;
  }

  function validate(s) {
    for (const arm of s.armatures) {
      const names = new Set();
      const ids = new Set();
      for (const b of arm.bones) {
        if (ids.has(b.id)) throw new ArmatureError('dupId', 'duplicate bone id');
        ids.add(b.id);
        if (names.has(b.name)) throw new ArmatureError('dupName', 'duplicate bone name');
        names.add(b.name);
        if (b.parent != null && !arm.bones.some((x) => x.id === b.parent)) {
          throw new ArmatureError('badParent', 'parent missing');
        }
        if (boneLength(b) < MIN_BONE_LENGTH) throw new ArmatureError('zeroLength', 'bone too short');
      }
      // cycle check
      for (const b of arm.bones) {
        let cur = b, steps = 0;
        while (cur && cur.parent != null) {
          cur = arm.bones.find((x) => x.id === cur.parent);
          if (++steps > arm.bones.length) throw new ArmatureError('cycle', 'cycle in hierarchy');
        }
      }
    }
  }

  const api = {
    // ---------- read ----------
    getState: () => cloneState(state),
    getSelection: () => ({ ...selection, boneIds: [...selection.boneIds] }),
    getMode: () => mode,
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    getArmature(armId) {
      const a = state.armatures.find((x) => x.id === armId);
      return a ? cloneState(a) : null;
    },
    activeArmature() {
      return state.armatures.find((a) => a.id === state.activeArmatureId) || null;
    },

    // ---------- load / persist ----------
    load(newState) {
      state = newState ? cloneState(newState) : emptyState();
      validate(state);
      past.length = 0;
      future.length = 0;
      selection = { armatureId: null, boneIds: [], activeBoneId: null };
      emit();
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    // ---------- selection & mode (not undoable) ----------
    setMode(next) {
      if (!['object', 'edit', 'pose'].includes(next)) throw new ArmatureError('badMode');
      mode = next;
      emit();
    },

    // Roll: turns the bone about its own axis (radians). The head and tail do not move.
    setBoneRoll(armId, boneId, roll, gesture = null) {
      if (!Number.isFinite(roll)) throw new ArmatureError('badRoll', 'roll must be a number');
      commit((s) => {
        const bone = findBone(findArmature(s, armId), boneId);
        const r = Math.atan2(Math.sin(roll), Math.cos(roll));   // keep it in (-pi, pi]
        if (Math.abs(r) < 1e-12) delete bone.roll; else bone.roll = r;
      }, gesture);
    },

    // Multi-select is a device preference (not part of undo): while on, each tap toggles a bone in the selection.
    setMultiSelect(on) {
      multiSelect = !!on;
      emit();
    },
    getMultiSelect: () => multiSelect,

    selectBone(armId, boneId, { additive = multiSelect } = {}) {
      const arm = findArmature(state, armId);
      if (boneId == null) {
        selection = { armatureId: armId, boneIds: [], activeBoneId: null };
      } else {
        findBone(arm, boneId);
        let ids = additive && selection.armatureId === armId ? [...selection.boneIds] : [];
        if (ids.includes(boneId)) ids = ids.filter((x) => x !== boneId);
        else ids.push(boneId);
        selection = {
          armatureId: armId,
          boneIds: ids,
          activeBoneId: ids.includes(boneId) ? boneId : (ids[ids.length - 1] ?? null)
        };
      }
      state.activeArmatureId = armId;
      emit();
    },

    setActiveArmature(armId) {
      findArmature(state, armId);
      state.activeArmatureId = armId;
      selection = { armatureId: armId, boneIds: [], activeBoneId: null };
      emit();
    },

    // ---------- armatures ----------
    createArmature(name = 'Armature') {
      return commit((s) => {
        const id = newId(s, 'a');
        const n = s.armatures.filter((a) => a.name.startsWith(name)).length;
        s.armatures.push({ id, name: n ? `${name}.${String(n + 1).padStart(3, '0')}` : name, bones: [] });
        s.activeArmatureId = id;
        return id;
      });
    },

    renameArmature(armId, name) {
      commit((s) => {
        findArmature(s, armId).name = (name || '').trim() || 'Armature';
      });
    },

    deleteArmature(armId) {
      commit((s) => {
        findArmature(s, armId);
        s.armatures = s.armatures.filter((a) => a.id !== armId);
        if (s.activeArmatureId === armId) s.activeArmatureId = s.armatures[0]?.id ?? null;
      });
    },

    // ---------- bones ----------
    // Adds a bone with explicit head/tail (armature space).
    addBone(armId, { name, head, tail, parent = null }) {
      return commit((s) => {
        const arm = findArmature(s, armId);
        if (parent != null) findBone(arm, parent);
        const id = newId(s, 'b');
        arm.bones.push({
          id,
          name: uniqueName(arm, name || 'Bone'),
          parent,
          head: [...head],
          tail: [...tail],
          pose: [0, 0, 0]
        });
        return id;
      });
    },

    // Adds a child that continues the parent's direction for `length`.
    addChildBone(armId, parentId, { length = 0.3, name } = {}) {
      return commit((s) => {
        const arm = findArmature(s, armId);
        const parent = findBone(arm, parentId);
        const dir = boneLength(parent) > MIN_BONE_LENGTH ? boneDirection(parent) : [0, 1, 0];
        const head = [...parent.tail];
        const tail = [head[0] + dir[0] * length, head[1] + dir[1] * length, head[2] + dir[2] * length];
        const id = newId(s, 'b');
        arm.bones.push({
          id,
          name: uniqueName(arm, name || `${parent.name}.child`),
          parent: parentId,
          head,
          tail,
          pose: [0, 0, 0]
        });
        return id;
      });
    },

    renameBone(armId, boneId, name) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const bone = findBone(arm, boneId);
        bone.name = uniqueName(arm, name, boneId);
      });
    },

    // mode 'reparent': children move to the deleted bone's parent.
    // mode 'recursive': the whole subtree is removed.
    deleteBone(armId, boneId, { mode = 'reparent' } = {}) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const bone = findBone(arm, boneId);
        if (mode === 'recursive') {
          const doomed = new Set([boneId]);
          let grew = true;
          while (grew) {
            grew = false;
            for (const b of arm.bones) {
              if (b.parent != null && doomed.has(b.parent) && !doomed.has(b.id)) {
                doomed.add(b.id);
                grew = true;
              }
            }
          }
          arm.bones = arm.bones.filter((b) => !doomed.has(b.id));
        } else {
          for (const b of arm.bones) if (b.parent === boneId) b.parent = bone.parent;
          arm.bones = arm.bones.filter((b) => b.id !== boneId);
        }
      });
      if (selection.boneIds.includes(boneId)) {
        selection = { armatureId: armId, boneIds: [], activeBoneId: null };
        emit();
      }
    },

    duplicateBone(armId, boneId) {
      return commit((s) => {
        const arm = findArmature(s, armId);
        const src = findBone(arm, boneId);
        const id = newId(s, 'b');
        const offset = [0.05, 0, 0];
        arm.bones.push({
          id,
          name: uniqueName(arm, src.name),
          parent: src.parent,
          head: vadd3(src.head, offset),
          tail: vadd3(src.tail, offset),
          pose: [...(src.pose || [0, 0, 0])],
          rot: src.rot ? [...src.rot] : null,
          poseShift: src.poseShift ? [...src.poseShift] : null,
          pivot: src.pivot ? [...src.pivot] : null,
          ...rollField(src.roll || 0)
        });
        return id;
      });
    },

    setBonePoints(armId, boneId, { head, tail }, gesture = null) {
      commit((s) => {
        const bone = findBone(findArmature(s, armId), boneId);
        if (head) bone.head = [...head];
        if (tail) bone.tail = [...tail];
      }, gesture);
    },

    // Moves a bone and the children connected to it (their head sits on this bone's tail).
    // The parent does not move. Unconnected children stay where they are.
    moveBone(armId, boneId, delta, gesture = null) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const solved = solveArmature(arm);
        translateWithConnected(arm, findBone(arm, boneId), delta, new Set(), solved);
      }, gesture);
    },

    // Edit mode: moves several bones by the same world delta in one undo step. A bone reached through
    // a connected parent is moved only once, so nothing moves twice.
    moveBones(armId, boneIds, delta, gesture = null) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const solved = solveArmature(arm);
        const seen = new Set();
        for (const id of boneIds) translateWithConnected(arm, findBone(arm, id), delta, seen, solved);
      }, gesture);
    },

    // Edit mode: turns several bones' rest shapes by rd about one fixed point (the group's centre).
    // Each bone is turned once; connected children turn with their parent. The pose is untouched.
    rotateBones(armId, boneIds, rd, centre, gesture = null) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const q = qnorm(rd);
        const seen = new Set();
        for (const id of boneIds) turnRestWithConnected(arm, findBone(arm, id), q, centre, seen);
      }, gesture);
    },

    // Edit mode turn: rotates the bone's rest shape by the world rotation rd about its middle.
    // Length is kept, connected children turn with it, and the pose is never changed.
    rotateBoneRest(armId, boneId, rd, gesture = null) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const bone = findBone(arm, boneId);
        const c = [0, 1, 2].map((i) => (bone.head[i] + bone.tail[i]) / 2);
        turnRestWithConnected(arm, bone, qnorm(rd), c, new Set());
      }, gesture);
    },

    // Scales a bone about its middle, in length and thickness together (Nomad's outer ring).
    // head0/tail0 are the points at the start of the drag, so every step applies to the same shape.
    // Children connected at this bone's tail follow the new tail.
    // The given bones plus every bone joined to them, recursively (connected children at a tail).
    jointedClosure(armId, ids) {
      const arm = findArmature(state, armId);
      const out = new Set();
      const visit = (bone) => {
        if (out.has(bone.id)) return;
        out.add(bone.id);
        for (const c of arm.bones) if (c.parent === bone.id && sameSpot(c.head, bone.tail)) visit(c);
      };
      for (const id of ids) visit(findBone(arm, id));
      return [...out];
    },

    // Edit mode: scales several bones about one shared centre. snap = {boneId: {head, tail}} taken at the
    // start of the drag, so each step scales from the start, not from the last step. Joints stay joined
    // because a joined pair is scaled from the same point.
    scaleBones(armId, snap, centre, factor, gesture = null) {
      if (!Number.isFinite(factor) || factor <= 0) throw new ArmatureError('badScale', 'scale factor must be positive');
      commit((s) => {
        const arm = findArmature(s, armId);
        for (const id of Object.keys(snap)) {
          const bone = findBone(arm, id);
          const head = centre.map((c, i) => c + (snap[id].head[i] - c) * factor);
          const tail = centre.map((c, i) => c + (snap[id].tail[i] - c) * factor);
          const length = Math.hypot(tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]);
          if (!(length >= MIN_BONE_LENGTH)) throw new ArmatureError('zeroLength', 'bone would be too short');
          bone.head = head;
          bone.tail = tail;
        }
      }, gesture);
    },

    scaleBone(armId, boneId, { head0, tail0, factor }, gesture = null) {
      if (!Number.isFinite(factor) || factor <= 0) throw new ArmatureError('badScale', 'scale factor must be positive');
      commit((s) => {
        const arm = findArmature(s, armId);
        const bone = findBone(arm, boneId);
        const oldTail = bone.tail.slice();
        const mid = [0, 1, 2].map((i) => (head0[i] + tail0[i]) / 2);
        const head = mid.map((m, i) => m + (head0[i] - m) * factor);
        const tail = mid.map((m, i) => m + (tail0[i] - m) * factor);
        const length = Math.hypot(tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]);
        if (!(length >= MIN_BONE_LENGTH)) throw new ArmatureError('zeroLength', 'bone would be too short');
        for (const child of arm.bones) {
          if (child.parent === boneId && sameSpot(child.head, oldTail)) child.head = tail.slice();
        }
        bone.head = head;
        bone.tail = tail;
      }, gesture);
    },

    // Ends the current drag so the next gesture starts a new undo step.
    endGesture() {
      gestureKey = null;
    },

    // Rotates the bone around its head (edit mode). Euler degrees in armature space.
    rotateBoneEdit(armId, boneId, eulerDeg) {
      commit((s) => {
        const bone = findBone(findArmature(s, armId), boneId);
        bone.tail = rotateAround(bone.tail, bone.head, eulerDeg);
      });
    },

    setBoneLength(armId, boneId, length) {
      commit((s) => {
        if (!(length >= MIN_BONE_LENGTH)) throw new ArmatureError('zeroLength', 'length too small');
        const bone = findBone(findArmature(s, armId), boneId);
        const dir = boneDirection(bone);
        const d = dir.some((v) => v !== 0) ? dir : [0, 1, 0];
        bone.tail = [bone.head[0] + d[0] * length, bone.head[1] + d[1] * length, bone.head[2] + d[2] * length];
      });
    },

    setParent(armId, boneId, parentId) {
      commit((s) => {
        const arm = findArmature(s, armId);
        const bone = findBone(arm, boneId);
        if (parentId != null) {
          findBone(arm, parentId);
          if (isDescendant(arm, parentId, boneId)) {
            throw new ArmatureError('cycle', 'a bone cannot be parented to its own descendant');
          }
        }
        bone.parent = parentId ?? null;
      });
    },

    // Creates the mirrored counterpart across X (or reuses an existing one by name).
    mirrorBone(armId, boneId, axis = 'x') {
      return commit((s) => {
        const arm = findArmature(s, armId);
        const src = findBone(arm, boneId);
        const wanted = mirrorName(src.name);
        if (arm.bones.some((b) => b.name === wanted)) {
          throw new ArmatureError('exists', `mirror name already exists: ${wanted}`);
        }
        // The mirror needs its parent's mirror too; without it the hierarchy would silently change.
        const srcParent = src.parent != null ? arm.bones.find((x) => x.id === src.parent) : null;
        const mirroredParent = srcParent
          ? arm.bones.find((b) => b.name === mirrorName(srcParent.name))
          : null;
        if (srcParent && !mirroredParent) {
          throw new ArmatureError('noMirrorParent', `mirror of the parent is missing: ${mirrorName(srcParent.name)}`);
        }
        const id = newId(s, 'b');
        const shape = { head: mirrorPoint(src.head, axis), tail: mirrorPoint(src.tail, axis) };
        shape.roll = mirroredRoll(src, shape, axis);
        arm.bones.push({
          id,
          name: wanted,
          parent: mirroredParent ? mirroredParent.id : null,
          head: shape.head,
          tail: shape.tail,
          pose: [src.pose?.[0] ?? 0, -(src.pose?.[1] ?? 0), -(src.pose?.[2] ?? 0)],
          rot: mirroredRot(src, shape, axis),
          poseShift: mirroredShift(src, shape, axis),
          pivot: mirroredPivot(src, shape, axis),
          ...rollField(shape.roll)
        });
        return id;
      });
    },

    // Pose mode: sets the bone's euler rotation (degrees). Keeps the quaternion in step.
    setPose(armId, boneId, eulerDeg, gesture = null) {
      commit((s) => {
        const bone = findBone(findArmature(s, armId), boneId);
        bone.pose = eulerDeg.map((v) => Number(v) || 0);
        bone.rot = qFromEulerDegLocal(bone.pose);
      }, gesture);
    },

    // Pose mode (gizmo): sets the bone's pose transform: rotation quaternion [x, y, z, w] and the
    // translation `shift` (rest-frame coordinates). The euler mirror is updated for the numeric fields.
    setPoseTransform(armId, boneId, { rot, shift }, gesture = null) {
      commit((s) => {
        const bone = findBone(findArmature(s, armId), boneId);
        const q = qnorm(rot);
        if (!shift.every((v) => Number.isFinite(v))) throw new ArmatureError('badShift', 'shift must be finite');
        bone.rot = q;
        bone.pose = eulerDegFromQuat(q);
        bone.poseShift = [shift[0], shift[1], shift[2]];
      }, gesture);
    },

    // Pivot: the point the bone turns around in pose mode, in the bone's rest-frame coordinates.
    setPivot(armId, boneId, point, gesture = null) {
      commit((s) => {
        const bone = findBone(findArmature(s, armId), boneId);
        if (!point.every((v) => Number.isFinite(v))) throw new ArmatureError('badPivot', 'pivot must be finite');
        bone.pivot = [point[0], point[1], point[2]];
      }, gesture);
    },

    // Puts the pivot back on the bone's head (the joint).
    resetPivot(armId, boneId) {
      commit((s) => {
        findBone(findArmature(s, armId), boneId).pivot = null;
      });
    },

    resetPose(armId) {
      commit((s) => {
        for (const b of findArmature(s, armId).bones) {
          b.pose = [0, 0, 0];
          b.rot = [0, 0, 0, 1];
          b.poseShift = [0, 0, 0];
        }
      });
    },

    // ---------- history ----------
    undo() {
      if (!past.length) return false;
      gestureKey = null;
      future.push(state);
      state = past.pop();
      sanitizeSelection();
      emit();
      return true;
    },

    redo() {
      if (!future.length) return false;
      gestureKey = null;
      past.push(state);
      state = future.pop();
      sanitizeSelection();
      emit();
      return true;
    }
  };

  return api;
}

function vadd3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

// Rotates point p around pivot by euler degrees (XYZ order), using the same math as the solver.
function rotateAround(p, pivot, eulerDeg) {
  const q = qFromEulerDegLocal(eulerDeg);
  const v = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
  const r = qrotateLocal(q, v);
  return [pivot[0] + r[0], pivot[1] + r[1], pivot[2] + r[2]];
}

