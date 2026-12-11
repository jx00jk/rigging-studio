// Skinning UI: binding, automatic weights, weight painting with touch, weight tools, export.
// Every button calls a real operation in runtime.js. Painting is a separate mode: while it is
// on, one-finger strokes paint weights and bone dragging is disabled.

import { embedProject } from '../projectio.js';

const $ = (id) => document.getElementById(id);

export function mountSkinUI({ viewport, store, runtime, container, t, toast, flags, scheduleSave }) {
  const el = {
    bind: $('skinBindBtn'),
    auto: $('skinAutoBtn'),
    paint: $('skinPaintBtn'),
    view: $('skinViewBtn'),
    norm: $('skinNormBtn'),
    smooth: $('skinSmoothBtn'),
    mirror: $('skinMirrorBtn'),
    clear: $('skinClearBtn'),
    undo: $('skinUndoBtn'),
    export: $('skinExportBtn'),
    brushMode: $('skinBrushMode'),
    size: $('skinSize'),
    strength: $('skinStrength'),
    soft: $('skinSoft'),
    lock: $('skinLock'),
    info: $('skinInfo')
  };

  let stroke = null;   // { pointerId }
  let pointers = 0;

  function activeBone() {
    const sel = store.getSelection();
    const arm = store.getState().armatures.find((a) => a.id === sel.armatureId);
    if (!arm || !sel.activeBoneId) return null;
    return arm.bones.find((b) => b.id === sel.activeBoneId) || null;
  }

  function armId() {
    return store.getSelection().armatureId || store.getState().activeArmatureId || null;
  }

  function setInfo(msg) {
    const info = runtime.info();
    const base = runtime.has()
      ? `${t('skin.bound')}: ${info.meshes} · ${info.vertices} ${t('skin.vertices')}`
      : t('skin.notBound');
    el.info.textContent = msg ? `${msg}\n${base}` : base;
  }

  function run(fn, okMsg) {
    try {
      fn();
      if (okMsg) toast(okMsg);
    } catch (err) {
      toast(`${t('skin.error')}: ${err.message}`, { error: true, ms: 5000 });
    }
    render();
  }

  function render() {
    const bone = activeBone();
    el.paint.classList.toggle('primary', !!flags.painting);
    el.paint.setAttribute('aria-pressed', String(!!flags.painting));
    el.view.classList.toggle('primary', !!flags.weightView);
    el.lock.disabled = !bone || !runtime.has();
    el.lock.checked = !!bone && runtime.isLocked(bone.id);
    const hasModel = !!viewport.getModelObject();
    el.bind.disabled = !hasModel || !armId();
    for (const b of [el.auto, el.norm, el.smooth, el.mirror, el.clear, el.export]) b.disabled = !runtime.has();
    el.paint.disabled = !runtime.has() || !bone;
    el.undo.disabled = !runtime.info().undo;
    setInfo();
  }

  // ---------- buttons ----------

  el.bind.addEventListener('click', () => run(() => {
    const id = armId();
    // The weights are computed from the rest pose (restFrame), so a posed skeleton can be bound.
    // The pose stays and the bound body follows it.
    const n = runtime.bind(id, { auto: true });
    if (!n) throw new Error(t('skin.needModelAndArm'));
    const bone = activeBone();
    if (bone) runtime.setActiveBone(bone.id);
  }, t('skin.bound')));

  el.auto.addEventListener('click', () => run(() => runtime.autoWeightsAll(), t('skin.autoDone')));
  el.norm.addEventListener('click', () => run(() => runtime.normalizeAll(), t('skin.normDone')));
  el.smooth.addEventListener('click', () => run(() => runtime.smoothAll({ strength: 0.5, iterations: 2 }), t('skin.smoothDone')));
  el.mirror.addEventListener('click', () => run(() => runtime.mirrorAll(), t('skin.mirrorDone')));
  el.undo.addEventListener('click', () => run(() => {
    if (!runtime.undo()) throw new Error(t('skin.nothingToUndo'));
  }));
  el.clear.addEventListener('click', () => {
    const bone = activeBone();
    if (!bone) return toast(t('skin.selectBone'), { error: true });
    run(() => runtime.clearGroup(bone.id), t('skin.clearDone'));
  });

  el.view.addEventListener('click', () => {
    flags.weightView = !flags.weightView;
    runtime.setWeightView(flags.weightView);
    render();
  });

  el.paint.addEventListener('click', () => {
    if (!activeBone()) return toast(t('skin.selectBone'), { error: true });
    flags.painting = !flags.painting;
    if (flags.painting && !flags.weightView) {
      flags.weightView = true;
      runtime.setWeightView(true);
    }
    toast(flags.painting ? t('skin.paintOn') : t('skin.paintOff'));
    render();
  });

  el.lock.addEventListener('change', () => {
    const bone = activeBone();
    if (!bone) return;
    runtime.setLock(bone.id, el.lock.checked);
    render();
  });

  el.export.addEventListener('click', async () => {
    try {
      const buf = await runtime.exportGLB(armId());
      // The GLB also carries the bones, poses and weights, so it can be imported back for editing.
      const bytes = embedProject(new Uint8Array(buf), { armatures: store.getState(), skin: runtime.serialize() });
      const blob = new Blob([bytes], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'rigged.glb';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(t('skin.exported'));
    } catch (err) {
      toast(`${t('skin.error')}: ${err.message}`, { error: true, ms: 5000 });
    }
  });

  // ---------- painting with touch ----------

  function ndcOf(e) {
    const r = container.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
  }

  function brushParams() {
    const size = Number(el.size.value) / 100;
    return {
      mode: el.brushMode.value,
      radius: Math.max(runtime.modelRadius() * size * 0.5, 0.01),
      strength: (Number(el.strength.value) / 100) * 0.3,
      softness: Number(el.soft.value) / 100
    };
  }

  function stamp(e) {
    const changed = runtime.paintAt(ndcOf(e), brushParams());
    if (changed) setInfo();
  }

  container.addEventListener('pointerdown', (e) => {
    pointers++;
    if (pointers > 1) {
      // second finger: camera takes over, stop painting
      if (stroke) endStroke();
      return;
    }
    if (!flags.painting || e.button > 0 || !runtime.has() || !activeBone()) return;
    // Only a press on the body paints. Elsewhere the camera keeps the touch, so the view can still turn.
    if (!runtime.hitAt(ndcOf(e))) return;
    stroke = { pointerId: e.pointerId };
    viewport.controls.enabled = false;
    runtime.beginStroke();
    stamp(e);
    e.stopPropagation();
  }, { capture: true });

  window.addEventListener('pointermove', (e) => {
    if (stroke && e.pointerId === stroke.pointerId) stamp(e);
  });

  function endStroke() {
    stroke = null;
    viewport.controls.enabled = true;
    // Auto-normalize, as in Blender: weight added to this bone is taken from the others.
    if (runtime.has()) runtime.normalizeAfterStroke();
    scheduleSave();
    render();
  }

  window.addEventListener('pointerup', (e) => {
    pointers = Math.max(0, pointers - 1);
    if (stroke) endStroke();
  });
  window.addEventListener('pointercancel', () => {
    pointers = Math.max(0, pointers - 1);
    if (stroke) endStroke();
  });

  // ---------- wiring ----------

  const unsubscribe = store.subscribe(() => {
    const bone = activeBone();
    if (runtime.has()) runtime.setActiveBone(bone ? bone.id : null);
    if (!bone) flags.painting = false;
    render();
  });

  render();

  return {
    render,
    isPainting: () => !!flags.painting,
    dispose() {
      unsubscribe();
      if (stroke) endStroke();
    }
  };
}
