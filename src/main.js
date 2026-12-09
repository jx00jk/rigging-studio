// App shell: wires the UI to the viewport, importer and project store.
// The 3D engine (three.js) is loaded lazily, so if the CDN is unreachable the
// UI still opens and explains what is missing instead of showing a blank page.

import { t, setLang, getLang, applyI18n } from './i18n.js';
import { computeStats } from './stats.js';
import { createProjectStore } from './project.js';
import { baseName, formatBytes } from './fileTypes.js';
import { getRigSystems } from './rig/registry.js';
import { createArmatureStore } from './armature/store.js';
import { solveArmature } from './armature/skeleton.js';
import { buildProjectPayload, parseProjectPayload, readEmbeddedProject, ProjectFileError, safeFileBase } from './projectio.js';

const $ = (id) => document.getElementById(id);
const els = {
  viewport: $('viewport'),
  empty: $('emptyState'),
  fileInput: $('fileInput'),
  sampleBtn: $('sampleBtn'),
  resetCam: $('resetCamBtn'),
  removeBtn: $('removeBtn'),
  panelBtn: $('panelBtn'),
  closePanel: $('closePanelBtn'),
  langBtn: $('langBtn'),
  panel: $('panel'),
  infoTab: $('infoTab'),
  projectsTab: $('projectsTab'),
  armatureTab: $('armatureTab'),
  fileLine: $('fileLine'),
  statsGrid: $('statsGrid'),
  importErrors: $('importErrors'),
  projectList: $('projectList'),
  exportProjBtn: $('exportProjBtn'),
  importProjBtn: $('importProjBtn'),
  projectInput: $('projectInput'),
  toast: $('toast')
};

const store = createProjectStore();
const armStore = createArmatureStore();
let armUI = null;          // mounted when the 3D engine loads
let armLoading = false;    // suppress autosave while loading a project's armature
let armSaveTimer = null;
let skinRuntime = null;   // binding + weights (loaded with the 3D engine)
let skinUI = null;
const skinFlags = { painting: false, weightView: false };

// Autosave the armature into the current project (debounced, bound to the project at change time).
let skinPending = false;   // skin data changed since the last save
function scheduleArmSave(skinChanged = false) {
  if (armLoading || !current) return;
  if (skinChanged) skinPending = true;
  const projectId = current.id;
  const snapshot = armStore.getState();
  clearTimeout(armSaveTimer);
  armSaveTimer = setTimeout(async () => {
    try {
      // Skin weights are large: only re-serialized when they actually changed.
      const patch = { armatures: snapshot };
      if (skinPending && skinRuntime && skinRuntime.consumeDirty()) {
        patch.skin = skinRuntime.serialize();
      }
      skinPending = false;
      await store.update(projectId, patch);
    } catch (err) {
      console.error('armature save failed', err);
    }
  }, 400);
}

function loadArmature(state) {
  armLoading = true;
  try {
    armStore.load(state || null);
  } finally {
    armLoading = false;
  }
  try {
    armUI?.render();
  } catch (err) {
    // Armature UI problems must never hide the imported model.
    console.error('armature render failed', err);
    toast(`Armature: ${err.message}`, { error: true, ms: 8000 });
  }
}

let viewport = null;          // created once the 3D engine loads
let viewportError = null;
let engineModule = null;      // { createViewport } from viewport.js
let importerModule = null;    // { parseModelFile } from importer.js
let current = null;           // open project meta (null when nothing is open)
let liveStats = null;         // stats for the model currently in the scene
let cameraSaveTimer = null;
let infoTimer = null;

// ---------- helpers ----------

let toastTimer = null;
function toast(message, { error = false, ms = 2600 } = {}) {
  els.toast.textContent = message;
  els.toast.classList.toggle('error', error);
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

function setEmpty(visible) {
  els.empty.classList.toggle('hidden', !visible);
}

async function ensureEngine() {
  if (viewport) return viewport;
  if (viewportError) throw viewportError;
  try {
    engineModule ||= await import('./viewport.js');
    importerModule ||= await import('./importer.js');
    viewport = engineModule.createViewport(els.viewport, { onCameraChange: scheduleCameraSave });
    try {
      const ui = await import('./armature/ui.js');
      armUI = ui.mountArmatureUI({
        viewport, store: armStore, container: els.viewport, t, toast,
        isPainting: () => skinFlags.painting
      });
      // Only reveal armature controls once they are wired to the live engine.
      document.getElementById('armBar').hidden = false;
      document.querySelector('.tab[data-tab="armature"]').hidden = false;
    } catch (err) {
      // The armature tools are optional: the viewer keeps working without them.
      console.error('armature UI failed to load', err);
      toast(`Armature: ${err.message}`, { error: true, ms: 8000 });
    }
    try {
      const rt = await import('./skin/runtime.js');
      skinRuntime = rt.createSkinRuntime({
        viewport, store: armStore,
        onChange: () => { scheduleArmSave(true); skinUI?.render(); }
      });
      const sui = await import('./skin/ui.js');
      skinUI = sui.mountSkinUI({
        viewport, store: armStore, runtime: skinRuntime, container: els.viewport,
        t, toast, flags: skinFlags, scheduleSave: scheduleArmSave
      });
    } catch (err) {
      // Skinning is optional: a failure here must never hide the model or the bones.
      console.error('skin UI failed to load', err);
      toast(`Skin: ${err.message}`, { error: true, ms: 8000 });
    }
    return viewport;
  } catch (err) {
    viewportError = err;
    throw err;
  }
}

function errorMessage(err) {
  if (err?.code === 'webgl') return t('webglFailed');
  if (err?.code && t(`errors.${err.code}`) !== `errors.${err.code}`) return t(`errors.${err.code}`);
  if (err instanceof TypeError || /three|Failed to fetch|import/i.test(String(err?.message))) {
    return `${t('engineFailed')} [${err?.message}]`;
  }
  return t('unknownError');
}

// ---------- stats panel ----------

function renderStats() {
  const s = liveStats;
  const fileInfo = current
    ? `${current.fileName} · ${formatBytes(current.fileSize)}`
    : t('noFile');
  els.fileLine.textContent = fileInfo;

  const labels = t('statsLabels');
  const fmt = (n) => (typeof n === 'number' ? n.toLocaleString(getLang() === 'ar' ? 'ar-EG' : 'en-US') : '—');
  const memory = performance.memory ? (performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1) : '—';

  const rows = [
    ['meshes', s?.meshes],
    ['vertices', s?.vertices],
    ['triangles', s?.triangles],
    ['materials', s?.materials],
    ['textures', s?.textures],
    ['bones', s?.bones],
    ['skinnedMeshes', s?.skinnedMeshes],
    ['animations', s?.animations],
    ['objects', s?.objects],
    ['fps', viewport ? viewport.getFps() : '—'],
    ['memory', memory]
  ];

  els.statsGrid.innerHTML = rows
    .map(([key, val]) => `<div class="stat"><div class="v">${fmt(val)}</div><div class="k">${labels[key]}</div></div>`)
    .join('');
}

function startInfoRefresh() {
  stopInfoRefresh();
  infoTimer = setInterval(() => {
    if (!els.panel.hidden && !els.infoTab.hidden) renderStats();
  }, 700);
}
function stopInfoRefresh() {
  clearInterval(infoTimer);
  infoTimer = null;
}

// ---------- projects panel ----------

async function renderProjects() {
  const projects = await store.list();
  const activeId = current?.id;
  if (!projects.length) {
    els.projectList.innerHTML = `<div class="empty-list">${t('noProjects')}</div>`;
    return;
  }
  els.projectList.innerHTML = '';
  for (const p of projects) {
    const card = document.createElement('div');
    card.className = 'project' + (p.id === activeId ? ' active' : '');

    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = p.name;

    const meta = document.createElement('div');
    meta.className = 'meta';
    const date = new Date(p.updatedAt).toLocaleString(getLang() === 'ar' ? 'ar-EG' : 'en-US');
    meta.textContent = `${p.fileName} · ${formatBytes(p.fileSize)} · ${date}`;

    const row = document.createElement('div');
    row.className = 'row';

    const openBtn = document.createElement('button');
    openBtn.className = 'btn primary';
    openBtn.textContent = t('open');
    openBtn.disabled = p.id === activeId;
    openBtn.addEventListener('click', () => openProject(p.id));

    const delBtn = document.createElement('button');
    delBtn.className = 'btn danger';
    delBtn.textContent = t('delete');
    delBtn.addEventListener('click', () => deleteProject(p.id));

    row.append(openBtn, delBtn);
    card.append(name, meta, row);
    els.projectList.appendChild(card);
  }
}

async function deleteProject(id) {
  if (!confirm(t('confirmDelete'))) return;
  await store.remove(id);
  if (current?.id === id) closeCurrent();
  toast(t('deleted'));
  renderProjects();
}

// ---------- portable project files (.rigproj) ----------

async function exportProject() {
  if (!current) {
    toast(t('projNoCurrent'), { error: true });
    return;
  }
  try {
    const modelFile = await store.getFile(current.id);
    if (!modelFile) throw new Error('missing model');
    const payload = buildProjectPayload({
      name: current.name,
      fileName: current.fileName,
      fileType: current.fileType,
      cameraState: viewport?.getCameraState?.() ?? current.cameraState,
      armatures: armStore.getState(),
      skin: skinRuntime ? skinRuntime.serialize() : null,
      modelBytes: new Uint8Array(await modelFile.arrayBuffer())
    });
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileBase(current.name)}.rigproj`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(t('projExported'));
  } catch (err) {
    console.error(err);
    toast(errorMessage(err), { error: true, ms: 5000 });
  }
}

function showProjectError(err) {
  console.error(err);
  const msg = err instanceof ProjectFileError ? t('projErr_' + err.code) : errorMessage(err);
  toast(msg, { error: true, ms: 5000 });
}

// Creates a project from a model file plus its armatures and skin, then opens it.
async function runProjectImport(data) {
  toast(t('loading'), { ms: 60000 });
  try {
    const modelFile = new File([data.modelBytes], data.fileName || 'model', { type: data.fileType || '' });
    const meta = await store.create({
      name: data.name || baseName(modelFile.name),
      file: modelFile,
      stats: null,
      cameraState: data.cameraState ?? null
    });
    await store.update(meta.id, { armatures: data.armatures ?? null, skin: data.skin ?? null });
    await openProject(meta.id);
    renderProjects();
    if (current?.id !== meta.id) throw new Error(t('projImportFailed'));
    toast(t('projImported'));
  } catch (err) {
    showProjectError(err);
  }
}

async function importProject(file) {
  let data;
  try {
    data = parseProjectPayload(await file.text());
  } catch (err) {
    showProjectError(err);
    return;
  }
  await runProjectImport({ ...data, name: data.name, cameraState: data.cameraState });
}

// ---------- open / import / close ----------

async function importFile(file) {
  if (/\.rigproj$/i.test(file.name)) return importProject(file);
  // A GLB exported by this app carries its bones and weights: open it as a project.
  if (/\.glb$/i.test(file.name)) {
    let embedded = null;
    try {
      embedded = readEmbeddedProject(new Uint8Array(await file.arrayBuffer()));
    } catch (err) {
      showProjectError(err);
      return;
    }
    if (embedded) {
      return runProjectImport({ ...embedded, name: baseName(file.name), fileName: file.name, fileType: file.type, cameraState: null });
    }
  }
  toast(t('loading'), { ms: 60000 });
  try {
    await ensureEngine();
    const { object, animations, format } = await importerModule.parseModelFile(file);
    const stats = computeStats(object, { animations: animations.length });

    const meta = await store.create({
      name: baseName(file.name),
      file,
      stats,
      cameraState: null
    });

    skinRuntime?.clear();
    viewport.setModel(object);
    liveStats = stats;
    current = meta;
    loadArmature(null);
    setEmpty(false);
    els.importErrors.hidden = true;
    renderStats();
    renderProjects();
    toast(`${t('imported')} · ${format}`);
  } catch (err) {
    console.error(err);
    els.importErrors.hidden = false;
    els.importErrors.textContent = errorMessage(err);
    toast(errorMessage(err), { error: true, ms: 5000 });
  }
}

async function openProject(id) {
  toast(t('loading'), { ms: 60000 });
  try {
    const meta = await store.getMeta(id);
    const file = await store.getFile(id);
    if (!meta || !file) throw new Error('missing project');
    await ensureEngine();
    const { object, animations } = await importerModule.parseModelFile(file);
    const stats = computeStats(object, { animations: animations.length });

    skinRuntime?.clear();
    viewport.setModel(object);
    if (meta.cameraState) viewport.setCameraState(meta.cameraState);
    liveStats = stats;
    current = meta;
    loadArmature(meta.armatures || null);
    skinRuntime?.restore(meta.skin || null, viewport.getModelObject());
    store.setLastProjectId(id);
    setEmpty(false);
    els.importErrors.hidden = true;
    renderStats();
    renderProjects();
    toast(t('imported'));
  } catch (err) {
    console.error(err);
    toast(errorMessage(err), { error: true, ms: 5000 });
  }
}

function closeCurrent() {
  skinRuntime?.clear();
  skinFlags.painting = false;
  viewport?.clearModel();
  current = null;
  loadArmature(null);
  liveStats = null;
  store.setLastProjectId(null);
  setEmpty(true);
  renderStats();
}

function removeModel() {
  if (!current && !viewport?.hasModel()) return;
  closeCurrent();
  toast(t('removed'));
  renderProjects();
}

function scheduleCameraSave() {
  if (!current || !viewport) return;
  clearTimeout(cameraSaveTimer);
  cameraSaveTimer = setTimeout(async () => {
    if (!current) return;
    await store.update(current.id, { cameraState: viewport.getCameraState() });
  }, 500);
}

// ---------- panel / tabs ----------

function showPanel(tab) {
  els.panel.hidden = false;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  els.infoTab.hidden = tab !== 'info';
  els.armatureTab.hidden = tab !== 'armature';
  els.projectsTab.hidden = tab !== 'projects';
  if (tab === 'armature') armUI?.render();
  if (tab === 'info') {
    renderStats();
    startInfoRefresh();
  } else {
    stopInfoRefresh();
    renderProjects();
  }
}

function hidePanel() {
  els.panel.hidden = true;
  stopInfoRefresh();
}

// ---------- wiring ----------

els.fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = ''; // allow picking the same file again
  if (file) importFile(file);
});

els.resetCam.addEventListener('click', () => {
  if (!viewport) return;
  viewport.resetCamera();
  scheduleCameraSave();
});

els.removeBtn.addEventListener('click', removeModel);

els.exportProjBtn.addEventListener('click', exportProject);
els.importProjBtn.addEventListener('click', () => els.projectInput.click());
els.projectInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) importProject(file);
});

async function loadSample(name) {
  try {
    const res = await fetch(`./assets/${name}`);
    if (!res.ok) throw new Error('sample missing');
    const blob = await res.blob();
    await importFile(new File([blob], name, { type: 'model/gltf-binary' }));
  } catch (err) {
    console.error(err);
    toast(t('unknownError'), { error: true, ms: 5000 });
  }
}

document.querySelectorAll('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => loadSample(btn.dataset.sample));
});

els.panelBtn.addEventListener('click', () => {
  if (els.panel.hidden) showPanel('info');
  else hidePanel();
});
els.closePanel.addEventListener('click', hidePanel);

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => showPanel(btn.dataset.tab));
});

els.langBtn.addEventListener('click', () => {
  setLang(getLang() === 'ar' ? 'en' : 'ar');
  els.langBtn.textContent = getLang() === 'ar' ? 'EN' : 'AR';
  renderStats();
  renderProjects();
});

// ---------- startup ----------

async function restoreLastProject() {
  const id = store.getLastProjectId();
  if (!id) return;
  const meta = await store.getMeta(id);
  if (meta) await openProject(id);
  else store.setLastProjectId(null);
}

async function boot() {
  setLang(getLang());
  applyI18n(document);
  els.langBtn.textContent = getLang() === 'ar' ? 'EN' : 'AR';
  setEmpty(true);
  renderStats();

  // Armature edits are saved to the current project automatically.
  armStore.subscribe(() => scheduleArmSave());

  // Expose rig-system slots for later phases (none registered yet).
  window.rigstudio = { store, getRigSystems };

  try {
    await restoreLastProject();
  } catch (err) {
    console.error(err);
    toast(errorMessage(err), { error: true, ms: 5000 });
  }

  if ('serviceWorker' in navigator) {
    // When a new version of the app takes over, reload once so the phone shows the new tools
    // without the user clearing the cache. First visits have no previous controller, so no reload there.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) {
        reloaded = true;
        location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => reg.update().catch(() => {}))
      .catch((err) => console.warn('SW failed', err));
  }
}

boot();

// Test hook: only with ?debug=1 (used by automated browser checks, harmless otherwise).
if (new URLSearchParams(location.search).has('debug')) {
  window.rigStudio = {
    get skin() { return skinRuntime; },
    get viewport() { return viewport; },
    get armature() { return armStore; },
    // posed head/tail of a bone, as the solver draws them (rest values in the store do not move with a pose)
    posed(armId, boneId) {
      const arm = armStore.getState().armatures.find((a) => a.id === armId);
      const r = solveArmature(arm).get(boneId);
      return { head: r.posed.head, tail: r.posed.tail };
    }
  };
}

