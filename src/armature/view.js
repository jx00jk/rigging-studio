// Armature view: draws bones into the three.js scene. Reads solver output and the
// store's state; never mutates data. Loaded lazily together with viewport.js.

import * as THREE from 'three';
import { solveArmature, boneLength } from './skeleton.js';
import { vnorm, vsub } from './math.js';

const COLOR = {
  bone: 0x7f8a99,
  activeArmature: 0x3fb8a8,
  selected: 0xf2c14e,
  pose: 0xa98bff
};

// Octahedral bone shape from head to tail (the familiar rigging look).
export function boneGeometry(head, tail) {
  const d = vsub(tail, head);
  const L = Math.hypot(d[0], d[1], d[2]);
  const dir = vnorm(d);
  const ref = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = vnorm([
    dir[1] * ref[2] - dir[2] * ref[1],
    dir[2] * ref[0] - dir[0] * ref[2],
    dir[0] * ref[1] - dir[1] * ref[0]
  ]);
  const v = [
    dir[1] * u[2] - dir[2] * u[1],
    dir[2] * u[0] - dir[0] * u[2],
    dir[0] * u[1] - dir[1] * u[0]
  ];
  const w = Math.max(L * 0.1, 0.005);
  const mid = [head[0] + dir[0] * L * 0.2, head[1] + dir[1] * L * 0.2, head[2] + dir[2] * L * 0.2];
  const p = [
    [mid[0] + u[0] * w, mid[1] + u[1] * w, mid[2] + u[2] * w],
    [mid[0] + v[0] * w, mid[1] + v[1] * w, mid[2] + v[2] * w],
    [mid[0] - u[0] * w, mid[1] - u[1] * w, mid[2] - u[2] * w],
    [mid[0] - v[0] * w, mid[1] - v[1] * w, mid[2] - v[2] * w]
  ];
  const verts = [];
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4];
    verts.push(...head, ...a, ...b);
    verts.push(...tail, ...b, ...a);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

export function createArmatureView(viewport, container) {
  const root = new THREE.Group();
  root.name = 'ArmatureRoot';
  viewport.scene.add(root);

  const axesGroup = new THREE.Group();
  viewport.scene.add(axesGroup);

  const labelLayer = document.createElement('div');
  labelLayer.className = 'bone-labels';
  container.appendChild(labelLayer);

  let labels = [];          // { el, boneId, point }
  let showLabels = true;
  let showAxes = true;
  let lastOptions = null;
  let lastState = null;
  const raycaster = new THREE.Raycaster();

  function clearGroup(g) {
    while (g.children.length) {
      const c = g.children.pop();
      c.geometry?.dispose();
      c.material?.dispose();
    }
  }

  function rebuildLabels(entries) {
    labelLayer.innerHTML = '';
    labels = entries.map((e) => {
      const el = document.createElement('div');
      el.className = 'bone-label' + (e.selected ? ' selected' : '');
      el.textContent = e.name;
      labelLayer.appendChild(el);
      return { el, point: e.point, visible: true };
    });
    labelLayer.hidden = !showLabels;
  }

  // Redraw everything for the current armature state.
  // options: { armatureId, selectedIds, mode, usePose }
  function sync(state, options) {
    lastOptions = options;
    lastState = state;
    clearGroup(root);
    clearGroup(axesGroup);
    const entries = [];

    for (const arm of state.armatures) {
      const solved = solveArmature(arm);
      const isActiveArm = arm.id === options.armatureId;
      const bones = arm.bones;

      for (const bone of bones) {
        const s = solved.get(bone.id);
        const pts = options.usePose ? s.posed : s.world;
        if (boneLength(bone) < 1e-6) continue;

        const selected = isActiveArm && options.selectedIds.includes(bone.id);
        const color = selected ? COLOR.selected
          : (options.usePose && bone.pose && bone.pose.some((v) => v !== 0)) ? COLOR.pose
          : isActiveArm ? COLOR.activeArmature
          : COLOR.bone;

        const mesh = new THREE.Mesh(
          boneGeometry(pts.head, pts.tail),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: isActiveArm ? 0.92 : 0.45, depthTest: false })
        );
        mesh.renderOrder = 10;
        mesh.userData.boneId = bone.id;
        mesh.userData.armatureId = arm.id;
        root.add(mesh);

        // joints at head and tail
        const jointGeo = new THREE.SphereGeometry(Math.max(boneLength(bone) * 0.06, 0.008), 10, 8);
        const jointMat = new THREE.MeshBasicMaterial({ color: selected ? COLOR.selected : 0xffffff, depthTest: false });
        for (const p of [pts.head, pts.tail]) {
          const j = new THREE.Mesh(jointGeo, jointMat);
          j.position.set(p[0], p[1], p[2]);
          j.renderOrder = 11;
          root.add(j);
        }

        if (showAxes && selected) {
          const L = boneLength(bone);
          const m = s.matrix;
          const o = [m[12], m[13], m[14]];
          const size = L * 0.35;
          const axes = [
            { dir: [m[0], m[1], m[2]], color: 0xff4d4d },
            { dir: [m[4], m[5], m[6]], color: 0x4dff74 },
            { dir: [m[8], m[9], m[10]], color: 0x4d8dff }
          ];
          for (const ax of axes) {
            const end = [o[0] + ax.dir[0] * size, o[1] + ax.dir[1] * size, o[2] + ax.dir[2] * size];
            const g = new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(...o), new THREE.Vector3(...end)
            ]);
            axesGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: ax.color, depthTest: false })));
          }
        }

        const mid = [(pts.head[0] + pts.tail[0]) / 2, (pts.head[1] + pts.tail[1]) / 2, (pts.head[2] + pts.tail[2]) / 2];
        entries.push({ name: bone.name, point: mid, selected });
      }
    }
    rebuildLabels(entries);
  }

  // Projects label anchors to screen space each frame.
  const unsubscribe = viewport.onFrame((camera) => {
    if (!showLabels || !labels.length) return;
    const rect = container.getBoundingClientRect();
    const v = new THREE.Vector3();
    for (const l of labels) {
      v.set(l.point[0], l.point[1], l.point[2]).project(camera);
      const behind = v.z > 1;
      const x = (v.x * 0.5 + 0.5) * rect.width;
      const y = (-v.y * 0.5 + 0.5) * rect.height;
      l.el.style.display = behind ? 'none' : '';
      l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  });

  return {
    sync,
    setShowLabels(on) {
      showLabels = !!on;
      labelLayer.hidden = !showLabels;
    },
    setShowAxes(on) {
      showAxes = !!on;
      this.refresh();
    },
    refresh() {
      if (lastState && lastOptions) sync(lastState, lastOptions);
    },

    // Keeps the latest document state so refresh() can redraw it (called by the UI).
    remember(state) {
      lastState = state;
    },

    // Returns the bone id under a pointer (canvas-relative NDC), preferring bone shapes.
    // Returns { boneId, armatureId } or null. Only bone bodies are pickable, not joints.
    pickBone(ndc, camera) {
      raycaster.setFromCamera(ndc, camera);
      const bodies = root.children.filter((c) => c.isMesh && c.userData.boneId);
      const hits = raycaster.intersectObjects(bodies, false);
      if (!hits.length) return null;
      const u = hits[0].object.userData;
      return { boneId: u.boneId, armatureId: u.armatureId };
    },

    // Raycast the model (not the bones) and return a world-space point, or null.
    pickSurface(ndc, camera, object) {
      if (!object) return null;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(object, true);
      return hits.length ? [hits[0].point.x, hits[0].point.y, hits[0].point.z] : null;
    },

    dispose() {
      unsubscribe();
      clearGroup(root);
      clearGroup(axesGroup);
      viewport.scene.remove(root);
      viewport.scene.remove(axesGroup);
      labelLayer.remove();
    }
  };
}
