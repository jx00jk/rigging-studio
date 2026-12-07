// Extension point for future rigging systems (armature, skinning, IK/FK, ...).
//
// A system is a plain object:
//   { id: 'armature', title: 'Armature', mount(ctx) {...}, unmount() {...} }
//
// Phase 1 registers no systems and exposes no UI for them, so nothing here
// pretends to work yet. Later phases call registerRigSystem() and the app
// shell will mount them. ctx exposes { viewport, getModel(), store }.

const systems = new Map();

export function registerRigSystem(system) {
  if (!system || typeof system.id !== 'string' || !system.id) {
    throw new TypeError('rig system needs a string id');
  }
  if (systems.has(system.id)) {
    throw new Error(`rig system "${system.id}" already registered`);
  }
  systems.set(system.id, system);
  return system;
}

export function getRigSystems() {
  return [...systems.values()];
}

export function getRigSystem(id) {
  return systems.get(id) || null;
}
