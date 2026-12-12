// Armature UI controller: connects DOM controls, touch taps and the store.
// Loaded lazily together with the 3D engine. Every control below is wired to a real operation.

import { createArmatureView } from './view.js';
import { createDirectManipulation } from './direct.js';
import { createClassicManipulation } from './direct-classic.js';
import { solveArmature, MIN_BONE_LENGTH, pivotModeOf } from './skeleton.js';
import { ArmatureError } from './store.js';
import { vsub, vlen } from './math.js';

const NUDGE = 0.05;     // meters (scene units) per nudge press
const ROTATE_STEP = 15; // degrees per rotate press

const $ = (id) => document.getElementById(id);

export function mountArmatureUI({ viewport, store, container, t, toast, isPainting = () => false }) {
  const view = createArmatureView(viewport, container);

  const el = {
    bar: $('armBar'),
    modeBtn: $('armModeBtn'),
    addBtn: $('armAddBtn'),
    undoBtn: $('armUndoBtn'),
    redoBtn: $('armRedoBtn'),
    status: $('armStatus'),
    select: $('armSelect'),
    newBtn: $('armNewBtn'),
    delBtn: $('armDelBtn'),
    nameInput: $('armNameInput'),
    empty: $('armEmpty'),
    tree: $('boneTree'),
    boneSection: $('boneSection'),
    boneName: $('boneNameInput'),
    boneLength: $('boneLengthInput'),
    boneParent: $('boneParentSel'),
    childBtn: $('boneChildBtn'),
    dupBtn: $('boneDupBtn'),
    mirrorBtn: $('boneMirrorBtn'),
    delBoneBtn: $('boneDelBtn'),
    delRecBtn: $('boneDelRecBtn'),
    info: $('boneInfo'),
    editSection: $('editSection'),
    pivotSeg: $('pivotSeg'),
    pivotCustomBtn: $('pivotCustomBtn'),
    poseSection: $('poseSection'),
    poseX: $('poseX'),
    poseY: $('poseY'),
    poseZ: $('poseZ'),
    resetPoseBtn: $('resetPoseBtn'),
    showPoseNumbers: $('showPoseNumbers'),
    showLabels: $('showLabels'),
    showAxes: $('showAxes'),
    gizmoToggle: $('gizmoToggle')
  };

  let placing = null; // { armId, parentId, stage: 'head' | 'tail', head }
  // One-finger drags on bones and handles (edit/pose modes). Not used while placing new bones.
  // Two manipulation systems. The "gizmo" option picks the Nomad gizmo; off = the classic system.
  const GIZMO_KEY = 'rigStudio.gizmo';
  function readGizmoPref() {
    try { return localStorage.getItem(GIZMO_KEY) !== '0'; } catch (err) { return true; }
  }
  function saveGizmoPref(on) {
    try { localStorage.setItem(GIZMO_KEY, on ? '1' : '0'); } catch (err) { /* storage unavailable: keep the choice for this visit */ }
  }
  let gizmoOn = readGizmoPref();
  el.gizmoToggle.checked = gizmoOn;
  let direct = null;
  const shouldHandle = () => !placing && !isPainting();
  function mountDirect() {
    if (direct) direct.dispose();
    direct = gizmoOn
      ? createDirectManipulation({ viewport, store, container, shouldHandle })
      : createClassicManipulation({ viewport, store, container, shouldHandle });
  }
  mountDirect();
  const modesFor = () => ['object', 'edit', 'pose'];
  let statusText = '';

  // ---------- helpers ----------

  function sel() {
    return store.getSelection();
  }

  function currentArmId() {
    const s = store.getState();
    return sel().armatureId || s.activeArmatureId || null;
  }

  function setStatus(msg) {
    statusText = msg || '';
    render();
  }

  function attempt(fn, successMsg) {
    try {
      const r = fn();
      if (successMsg) toast(successMsg);
      return r;
    } catch (err) {
      const code = err instanceof ArmatureError ? err.code : 'unknown';
      const key = {
        zeroLength: 'arm.err.zeroLength',
        cycle: 'arm.err.cycle',
        exists: 'arm.err.exists',
        dupName: 'arm.err.dupName'
      }[code] || 'arm.err.generic';
      toast(t(key) + (err.message && code === 'unknown' ? ` (${err.message})` : ''), { error: true, ms: 4000 });
      return null;
    }
  }

  function fmt(v) {
    return (Math.round(v * 1000) / 1000).toFixed(3);
  }

  function descendantsOf(state, armId, boneId) {
    const arm = state.armatures.find((a) => a.id === armId);
    const out = new Set([boneId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of arm.bones) {
        if (b.parent != null && out.has(b.parent) && !out.has(b.id)) {
          out.add(b.id);
          grew = true;
        }
      }
    }
    return out;
  }

  // ---------- rendering ----------

  function render() {
    const state = store.getState();
    const selection = sel();
    const mode = store.getMode();
    const armId = currentArmId();
    const arm = state.armatures.find((a) => a.id === armId) || null;
    const activeBone = arm && selection.activeBoneId
      ? arm.bones.find((b) => b.id === selection.activeBoneId) || null
      : null;

    // mode button
    const modeLabel = { object: t('arm.mode.object'), edit: t('arm.mode.edit'), pose: t('arm.mode.pose') }[mode];
    el.modeBtn.textContent = modeLabel;
    el.modeBtn.dataset.mode = mode;

    el.addBtn.textContent = placing ? t('arm.cancelPlace') : t('arm.add');
    el.addBtn.classList.toggle('primary', !!placing);
    el.undoBtn.disabled = !store.canUndo();
    el.redoBtn.disabled = !store.canRedo();
    el.status.textContent = statusText || (mode === 'object' ? t('arm.hint.object') : '');
    el.status.hidden = !el.status.textContent;

    // armature selector
    el.select.innerHTML = '';
    for (const a of state.armatures) {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = a.name;
      o.selected = a.id === armId;
      el.select.appendChild(o);
    }
    el.empty.hidden = state.armatures.length > 0;
    el.nameInput.value = arm ? arm.name : '';
    el.nameInput.disabled = !arm;
    el.delBtn.disabled = !arm;

    // bone tree
    el.tree.innerHTML = '';
    if (arm) {
      const children = new Map();
      for (const b of arm.bones) {
        const k = b.parent ?? null;
        if (!children.has(k)) children.set(k, []);
        children.get(k).push(b);
      }
      const walk = (parentId, depth) => {
        for (const b of children.get(parentId) || []) {
          const row = document.createElement('button');
          row.className = 'tree-row';
          row.style.paddingInlineStart = `${10 + depth * 16}px`;
          const active = selection.activeBoneId === b.id;
          const picked = selection.boneIds.includes(b.id);
          row.classList.toggle('active', active);
          row.classList.toggle('picked', picked && !active);
          row.textContent = b.name;
          row.addEventListener('click', () => store.selectBone(arm.id, b.id));
          el.tree.appendChild(row);
          walk(b.id, depth + 1);
        }
      };
      walk(null, 0);
      if (!arm.bones.length) {
        const p = document.createElement('div');
        p.className = 'empty-list';
        p.textContent = t('arm.noBones');
        el.tree.appendChild(p);
      }
    }

    // bone properties
    el.boneSection.hidden = !activeBone;
    if (activeBone) {
      el.boneName.value = activeBone.name;
      el.boneLength.value = vlen(vsub(activeBone.tail, activeBone.head)).toFixed(3);
      const blocked = descendantsOf(state, arm.id, activeBone.id);
      el.boneParent.innerHTML = '';
      const none = document.createElement('option');
      none.value = '';
      none.textContent = t('arm.noParent');
      el.boneParent.appendChild(none);
      for (const b of arm.bones) {
        if (blocked.has(b.id)) continue;
        const o = document.createElement('option');
        o.value = b.id;
        o.textContent = b.name;
        o.selected = activeBone.parent === b.id;
        el.boneParent.appendChild(o);
      }
      if (activeBone.parent == null) el.boneParent.value = '';
      const solved = solveArmature(arm).get(activeBone.id);
      el.info.textContent =
        `${t('arm.info.world')}: H(${solved.world.head.map(fmt).join(', ')}) T(${solved.world.tail.map(fmt).join(', ')})\n` +
        `${t('arm.info.local')}: H(${solved.local.head.map(fmt).join(', ')}) T(${solved.local.tail.map(fmt).join(', ')})`;
      if (gizmoOn ? el.showPoseNumbers.checked : mode === 'pose') {
        const p = activeBone.pose || [0, 0, 0];
        el.poseX.value = p[0];
        el.poseY.value = p[1];
        el.poseZ.value = p[2];
      }
    }
    el.editSection.hidden = mode !== 'edit' || !activeBone;
    // The pivot choice lives in the top bar: centre, head, tail, or the stored custom point.
    // Shown in Edit and Pose for the active bone.
    el.pivotSeg.hidden = !activeBone || mode === 'object';
    if (activeBone) {
      const current = pivotModeOf(activeBone);
      el.pivotCustomBtn.hidden = !activeBone.pivot && current !== 'custom';
      for (const btn of el.pivotSeg.querySelectorAll('.seg-btn')) {
        const on = btn.dataset.pivot === current;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    el.poseSection.hidden = gizmoOn
      ? mode !== 'pose' || !activeBone || !el.showPoseNumbers.checked
      : mode !== 'pose' || !activeBone;
    el.showPoseNumbers.closest('label').hidden = !gizmoOn;
    // Reset is reachable in any mode while the character is posed (the bind error points here).
    const posedArmId = currentArmId();
    el.resetPoseBtn.disabled = !(posedArmId && store.isPosed(posedArmId));
    el.showAxes.closest('label').hidden = gizmoOn;

    // view
    view.remember(state);
    view.sync(state, {
      armatureId: armId,
      selectedIds: selection.boneIds,
      usePose: true   // bones are always drawn with their pose, so switching the gizmo never moves them
    });
    view.setShowLabels(el.showLabels.checked);
    view.setShowAxes(!gizmoOn && el.showAxes.checked);
  }

  // ---------- touch: tap vs drag ----------
  // A tap is a pointer that goes down and up with little movement and short duration.
  // Drags (camera rotate/pan/zoom) are left entirely to OrbitControls.

  const pointers = new Map();
  let down = null;

  container.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    down = pointers.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  });

  container.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) down = null;
  });

  container.addEventListener('pointerup', (e) => {
    pointers.delete(e.pointerId);
    if (!down || pointers.size > 0) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const dt = performance.now() - down.t;
    const tap = moved <= 10 && dt <= 350;
    down = null;
    if (tap) handleTap(e);
  });

  container.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    down = null;
  });

  function ndcOf(e) {
    const r = container.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * 2 - 1,
      y: -((e.clientY - r.top) / r.height) * 2 + 1
    };
  }

  function handleTap(e) {
    const mode = store.getMode();
    const ndc = ndcOf(e);
    const camera = viewport.camera;

    if (placing) {
      const point = view.pickSurface(ndc, camera, viewport.getModelObject());
      if (!point) {
        setStatus(t('arm.status.noSurface'));
        return;
      }
      if (placing.stage === 'head') {
        placing.head = point;
        placing.stage = 'tail';
        setStatus(t('arm.status.pickTail'));
        return;
      }
      if (vlen(vsub(point, placing.head)) < MIN_BONE_LENGTH * 10) {
        setStatus(t('arm.status.tooShort'));
        return;
      }
      const { armId, parentId, head } = placing;
      const id = attempt(() => store.addBone(armId, {
        name: t('arm.defaultBone'),
        head,
        tail: point,
        parent: parentId
      }));
      placing = null;
      if (id) {
        store.selectBone(armId, id);
        setStatus(t('arm.status.placed'));
        toast(t('arm.status.placed'));
      } else {
        setStatus('');
      }
      return;
    }

    if (mode === 'object') return;

    const hit = view.pickBone(ndc, camera);
    if (hit) {
      store.selectBone(hit.armatureId, hit.boneId, { additive: e.shiftKey });
    } else {
      const armId = currentArmId();
      if (armId) store.selectBone(armId, null);
    }
  }

  // ---------- buttons ----------

  el.modeBtn.addEventListener('click', () => {
    if (placing) placing = null;
    const modes = modesFor();
    const next = modes[(modes.indexOf(store.getMode()) + 1) % modes.length];
    store.setMode(next);
    setStatus(next === 'object' ? '' : t(`arm.hint.${next}`));
  });

  el.addBtn.addEventListener('click', () => {
    if (placing) {
      placing = null;
      setStatus('');
      return;
    }
    let armId = currentArmId();
    if (!armId) {
      armId = attempt(() => store.createArmature(t('arm.defaultArm')));
      if (!armId) return;
    }
    if (store.getMode() !== 'edit') store.setMode('edit');
    const selection = sel();
    placing = {
      armId,
      parentId: selection.armatureId === armId ? selection.activeBoneId : null,
      stage: 'head',
      head: null
    };
    setStatus(t('arm.status.pickHead'));
  });

  el.undoBtn.addEventListener('click', () => {
    placing = null;
    store.undo();
  });
  el.redoBtn.addEventListener('click', () => {
    placing = null;
    store.redo();
  });

  el.select.addEventListener('change', () => {
    placing = null;
    store.setActiveArmature(el.select.value);
  });

  el.newBtn.addEventListener('click', () => {
    placing = null;
    const id = attempt(() => store.createArmature(t('arm.defaultArm')));
    if (id) toast(t('arm.armCreated'));
  });

  el.nameInput.addEventListener('change', () => {
    const armId = currentArmId();
    if (armId) attempt(() => store.renameArmature(armId, el.nameInput.value));
  });

  el.delBtn.addEventListener('click', () => {
    const armId = currentArmId();
    if (!armId || !confirm(t('arm.confirmDeleteArm'))) return;
    placing = null;
    attempt(() => store.deleteArmature(armId), t('arm.armDeleted'));
  });

  function activeBoneRef() {
    const s = sel();
    const armId = s.armatureId;
    if (!armId || !s.activeBoneId) return null;
    return { armId, boneId: s.activeBoneId };
  }

  el.boneName.addEventListener('change', () => {
    const r = activeBoneRef();
    if (r) attempt(() => store.renameBone(r.armId, r.boneId, el.boneName.value));
  });

  el.boneLength.addEventListener('change', () => {
    const r = activeBoneRef();
    const v = Number(el.boneLength.value);
    if (r) attempt(() => store.setBoneLength(r.armId, r.boneId, v));
  });

  el.boneParent.addEventListener('change', () => {
    const r = activeBoneRef();
    if (r) attempt(() => store.setParent(r.armId, r.boneId, el.boneParent.value || null));
  });

  el.childBtn.addEventListener('click', () => {
    const r = activeBoneRef();
    if (!r) return;
    const id = attempt(() => store.addChildBone(r.armId, r.boneId, { length: 0.3 }));
    if (id) store.selectBone(r.armId, id);
  });

  el.dupBtn.addEventListener('click', () => {
    const r = activeBoneRef();
    if (!r) return;
    const id = attempt(() => store.duplicateBone(r.armId, r.boneId));
    if (id) store.selectBone(r.armId, id);
  });

  el.mirrorBtn.addEventListener('click', () => {
    const r = activeBoneRef();
    if (!r) return;
    const id = attempt(() => store.mirrorBone(r.armId, r.boneId, 'x'), t('arm.mirrored'));
    if (id) store.selectBone(r.armId, id);
  });

  el.delBoneBtn.addEventListener('click', () => {
    const r = activeBoneRef();
    if (r) attempt(() => store.deleteBone(r.armId, r.boneId, { mode: 'reparent' }), t('arm.boneDeleted'));
  });

  el.delRecBtn.addEventListener('click', () => {
    const r = activeBoneRef();
    if (!r || !confirm(t('arm.confirmDeleteRec'))) return;
    attempt(() => store.deleteBone(r.armId, r.boneId, { mode: 'recursive' }), t('arm.boneDeleted'));
  });

  // Edit mode: nudge and rotate the active bone.
  const moveVec = { x: [NUDGE, 0, 0], y: [0, NUDGE, 0], z: [0, 0, NUDGE] };
  document.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = activeBoneRef();
      if (!r) return;
      const [axis, sign] = [btn.dataset.move[0], btn.dataset.move[1] === '+' ? 1 : -1];
      const base = moveVec[axis];
      attempt(() => store.moveBone(r.armId, r.boneId, base.map((v) => v * sign)));
    });
  });

  document.querySelectorAll('[data-rot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = activeBoneRef();
      if (!r) return;
      const axis = btn.dataset.rot[0];
      const sign = btn.dataset.rot[1] === '+' ? 1 : -1;
      const euler = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[axis].map((v) => v * ROTATE_STEP * sign);
      attempt(() => store.rotateBoneEdit(r.armId, r.boneId, euler));
    });
  });

  // Pose mode: sliders commit on release (one undo step per adjustment).
  for (const input of [el.poseX, el.poseY, el.poseZ]) {
    input.addEventListener('change', () => {
      const r = activeBoneRef();
      if (!r) return;
      attempt(() => store.setPose(r.armId, r.boneId, [
        Number(el.poseX.value), Number(el.poseY.value), Number(el.poseZ.value)
      ]));
    });
  }

  el.resetPoseBtn.addEventListener('click', () => {
    const armId = currentArmId();
    if (armId) attempt(() => store.resetPose(armId), t('arm.poseReset'));
  });

  el.showPoseNumbers.addEventListener('change', render);
  // Pivot buttons: the bone stays selected; the gizmo centre moves at once (store notifies the view).
  el.pivotSeg.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.seg-btn');
    if (!btn || btn.hidden) return;
    const sel = store.getSelection();
    if (!sel.armatureId || !sel.activeBoneId) return;
    try {
      store.setPivotMode(sel.armatureId, sel.activeBoneId, btn.dataset.pivot);
    } catch (err) {
      toast(String(err.message || err), { error: true });
    }
    render();
  });
  el.showLabels.addEventListener('change', render);
  el.showAxes.addEventListener('change', render);

  // The gizmo option: switches the manipulation system and remembers the choice.
  el.gizmoToggle.addEventListener('change', () => {
    gizmoOn = el.gizmoToggle.checked;
    saveGizmoPref(gizmoOn);
    mountDirect();
    render();
  });

  // ---------- wiring ----------

  const unsubscribe = store.subscribe(() => {
    // drop a stale placement if its armature disappeared
    if (placing && !store.getState().armatures.some((a) => a.id === placing.armId)) placing = null;
    render();
  });

  render();

  return {
    render,
    dispose() {
      unsubscribe();
      direct.dispose();
      view.dispose();
    }
  };
}
