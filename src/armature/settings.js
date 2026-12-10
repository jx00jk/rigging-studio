// Manipulation options, remembered on this device. Defaults keep the behaviour the app had before the options.
//   jointScale   : dragging a joint may change the bone's length (off = the bone keeps its length)
//   rotatePivot  : the point the gizmo's arcs turn about: 'middle' | 'head' (upper joint) | 'tail' (lower joint)
//   gizmoScale   : the orange outer ring may scale the bone (gizmo on, edit mode)

const KEY = 'rigStudio.settings';
export const PIVOTS = ['middle', 'head', 'tail'];
const DEFAULTS = { jointScale: true, rotatePivot: 'middle', gizmoScale: true };

let cache = null;

function load() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { raw = null; }
  const s = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    if (typeof raw.jointScale === 'boolean') s.jointScale = raw.jointScale;
    if (PIVOTS.includes(raw.rotatePivot)) s.rotatePivot = raw.rotatePivot;
    if (typeof raw.gizmoScale === 'boolean') s.gizmoScale = raw.gizmoScale;
  }
  return s;
}

export function getSettings() {
  if (!cache) cache = load();
  return { ...cache };
}

export function setSetting(key, value) {
  if (!(key in DEFAULTS)) return;
  cache = { ...getSettings(), [key]: value };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage may be blocked; the choice still works this visit */ }
}
