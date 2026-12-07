# Rigging Studio

Mobile-first PWA for preparing 3D characters for animation. Phase 1 covers the
foundation: app shell, 3D viewport, GLB / glTF / OBJ import, local projects.

## Phase 1 status

| Feature | Status |
|---|---|
| Installable PWA (manifest, icons, service worker) | Built. Not yet tested on a real Android device. |
| Offline use after first load | Built (cache-first service worker). |
| Import GLB | Built with three.js GLTFLoader. Rendering not yet verified (needs vendor/three). |
| Import glTF (self-contained) | Built. Files with external `.bin` or images are rejected with a message. |
| Import OBJ | Built. Materials are replaced with a neutral PBR material (no MTL support). |
| 3D viewport: rotate, pinch zoom, pan | Built on OrbitControls. Not yet tested on a touch screen. |
| Scene info: meshes, vertices, triangles, materials, textures, bones, animations, FPS, memory | Built. Counting logic is unit-tested. |
| Remove model / import another | Built. |
| Local projects (IndexedDB), reopen, delete | Built. Store round-trip tested in headless Chrome. |
| Camera position saved per project | Built. |
| Arabic (RTL) and English UI | Built. |
| Rig-system extension point | Built as an empty registry (`src/rig/registry.js`). No rigging UI yet. |

Not in Phase 1: armature, skinning, weight painting, IK/FK, constraints,
controllers, shape keys, drivers, animation timeline, auto-rigging, export.

## Three.js is vendored (hosted in this repo)

The app loads Three.js from `vendor/three/`, not from a CDN. The folder is
created by a GitHub Action, so you don't need a computer:

1. Open the repository on GitHub (phone browser is fine).
2. Actions → **Vendor Three.js** → **Run workflow** (version `0.160.0`).
3. Wait about a minute. The bot commits `vendor/three/` to the repository.

Until this runs, the app opens and shows an explanatory message instead of
the 3D view. The UI itself never depends on Three.js loading.

## Run locally (optional, needs a computer)

```bash
npm test            # unit tests (no dependencies)
npm run serve       # http://localhost:8080
```

## Deploy to GitHub Pages (from the phone)

1. Create a new repository and upload this folder's contents (or push via git).
2. Run the **Vendor Three.js** workflow once (see above).
3. Settings → Pages → Source: **Deploy from a branch** → branch `main`, folder `/ (root)` → Save.
4. After a minute the site is live at `https://<your-user>.github.io/<repo>/`.
5. Open that address in Chrome on Android → menu ⋮ → **Install app** / **Add to Home screen**.

Paths are relative, so the app works from a sub-path such as `/<repo>/`.
A `.nojekyll` file tells GitHub Pages to serve the files as-is.

## Test model

`assets/test_mannequin.glb` is a small skinned character (72 triangles,
4 materials, 3 bones). Tap **Try a sample model** on the empty screen, or
import it from your phone's files.

## Layout

```
index.html              app shell and UI markup
styles.css              mobile-first dark theme
manifest.webmanifest    PWA manifest
sw.js                   service worker (offline cache)
src/
  main.js               wiring: UI <-> viewport, importer, projects
  viewport.js           three.js renderer, camera, controls (lazy-loaded)
  importer.js           GLB / glTF / OBJ parsing (lazy-loaded)
  stats.js              scene statistics (no three.js dependency)
  fileTypes.js          extension and size helpers (no dependencies)
  project.js            IndexedDB project storage
  i18n.js               Arabic / English strings
  rig/registry.js       extension point for future rigging systems
tests/
  unit.test.mjs         unit tests (node --test)
  fixtures/             triangle.glb, cube.obj, external.gltf
icons/                  PWA icons
vendor/three/           three.js r160, copied by the Vendor Three.js workflow
assets/                 sample model (test_mannequin.glb)
.github/workflows/      Vendor Three.js workflow
```

## Notes

- The code is plain ES modules, not TypeScript yet. TypeScript and a build
  step come later, once the data model settles.
- The service worker uses a version string (`CACHE_VERSION` in `sw.js`).
  Bump it whenever app files change so phones pick up the new version.
- All data stays on the device (IndexedDB). Nothing is uploaded.
