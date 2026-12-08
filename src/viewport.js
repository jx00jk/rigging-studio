// 3D viewport: renderer, camera, touch-friendly orbit controls, model placement.
// Loaded lazily by main.js so the UI still works if Three.js can't be fetched.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const TEXTURE_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
  'alphaMap', 'bumpMap', 'displacementMap', 'lightMap', 'specularMap',
  'clearcoatMap', 'clearcoatNormalMap', 'sheenColorMap', 'transmissionMap'
];

export function createViewport(container, { onCameraChange } = {}) {
  if (!THREE.WebGLRenderer) throw new Error('three not loaded');
  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) {
    throw Object.assign(new Error('no webgl'), { code: 'webgl' });
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181f);

  // Image-based lighting so PBR materials from GLB files look correct.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(3, 6, 4);
  scene.add(key);

  const grid = new THREE.GridHelper(10, 20, 0x3a4150, 0x262b35);
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
  camera.position.set(2.5, 1.6, 3.5);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = true;
  // One finger rotates; two fingers pinch to zoom and drag to pan (OrbitControls defaults).

  let modelRoot = null;     // wrapper Group that we position/center
  let modelObject = null;   // the object imported from the file
  let frames = 0;
  let fps = 0;
  let lastFpsTime = performance.now();

  if (onCameraChange) {
    controls.addEventListener('end', onCameraChange);
  }

  function resize() {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const frameListeners = new Set();

  function tick() {
    controls.update();
    renderer.render(scene, camera);
    for (const fn of frameListeners) fn(camera, renderer);
    frames += 1;
    const now = performance.now();
    if (now - lastFpsTime >= 1000) {
      fps = Math.round((frames * 1000) / (now - lastFpsTime));
      frames = 0;
      lastFpsTime = now;
    }
  }
  renderer.setAnimationLoop(tick);

  function disposeObject(root) {
    root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of TEXTURE_KEYS) {
          if (m[key]) m[key].dispose();
        }
        m.dispose();
      }
    });
  }

  function frameModel() {
    if (!modelRoot) return;
    const box = new THREE.Box3().setFromObject(modelRoot);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
    const dist = radius / Math.sin((camera.fov * Math.PI) / 360);

    controls.target.copy(center);
    camera.position.copy(center).add(new THREE.Vector3(dist * 0.6, dist * 0.35, dist));
    camera.near = Math.max(radius / 1000, 0.001);
    camera.far = Math.max(dist * 100, 100);
    camera.updateProjectionMatrix();
    controls.minDistance = radius * 0.05;
    controls.maxDistance = dist * 10;
    controls.update();
  }

  return {
    renderer,
    scene,
    camera,
    controls,

    // Places an imported object on the ground plane, centered on X/Z.
    setModel(object) {
      this.clearModel();
      const wrapper = new THREE.Group();
      wrapper.add(object);
      scene.add(wrapper);
      modelRoot = wrapper;
      modelObject = object;

      const box = new THREE.Box3().setFromObject(wrapper);
      if (!box.isEmpty()) {
        const c = box.getCenter(new THREE.Vector3());
        object.position.x -= c.x;
        object.position.z -= c.z;
        object.position.y -= box.min.y;
      }
      frameModel();
    },

    clearModel() {
      if (!modelRoot) return;
      scene.remove(modelRoot);
      disposeObject(modelRoot);
      modelRoot = null;
      modelObject = null;
    },

    hasModel() {
      return modelRoot !== null;
    },

    getModelObject() {
      return modelObject;
    },

    fitView() {
      frameModel();
    },

    resetCamera() {
      camera.position.set(2.5, 1.6, 3.5);
      controls.target.set(0, 0.8, 0);
      controls.update();
      if (modelRoot) frameModel();
    },

    getCameraState() {
      return {
        position: camera.position.toArray(),
        target: controls.target.toArray()
      };
    },

    setCameraState(state) {
      if (!state || !state.position || !state.target) return false;
      camera.position.fromArray(state.position);
      controls.target.fromArray(state.target);
      controls.update();
      return true;
    },

    getFps() {
      return fps;
    },

    // Called after each rendered frame with (camera, renderer). Returns an unsubscribe function.
    onFrame(fn) {
      frameListeners.add(fn);
      return () => frameListeners.delete(fn);
    },

    dispose() {
      renderer.setAnimationLoop(null);
      frameListeners.clear();
      ro.disconnect();
      controls.dispose();
      this.clearModel();
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}
