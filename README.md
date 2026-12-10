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

## Phase 2: Armature engine

Implemented (data, math, UI, persistence):

| Feature | Where |
|---|---|
| Armatures (create, rename, delete, switch; several per project) | `store.js` |
| Bones: add by tapping start and end on the model surface | `ui.js` (placement) |
| Child bones along the parent's direction | `store.addChildBone` |
| Rename, delete (reparent children, or delete with children), duplicate | `store.js` |
| Parent/child relations, with cycle protection | `store.setParent` |
| Move (nudge 0.05), rotate (15° steps), set length, edit numerically | `ui.js` + `store.js` |
| Mirror across X with .L/.R naming | `store.mirrorBone` |
| Pose mode: rotate bones with sliders; children follow parents | `skeleton.js` |
| Hierarchy list, bone names, axes, world and local coordinates | `ui.js`, `view.js` |
| Tap to select (drag still rotates the camera) | `ui.js` tap detection |
| Undo / redo for every bone operation (mode and selection excluded) | `store.js` |
| Saved per project (IndexedDB) and restored on reopen | `main.js` |

Not in phase 2 (on purpose): skinning, weight painting, IK/FK, constraints, controllers, shape keys, drivers, animation, auto-rigging, export.

Limits to know about:
- Bones are stored in scene coordinates. A model reloaded from the same file lines up again, because it is centered the same way.
- Roll (twist of a bone around its own axis) is not editable yet; it is always 0.
- Pose changes move bones only. The mesh does not deform until skinning (phase 3).

Test human: `assets/test_human.glb` has no skeleton. Use **نموذج بشري بلا هيكل** to build one by hand.

## Tests

```bash
npm test   # unit.test.mjs (11) + armature.test.mjs (35)
```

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
  armature/math.js      vectors, quaternions, matrices (no three.js)
  armature/skeleton.js rest/local/pose solver (no three.js)
  armature/store.js     bone data, operations, undo/redo
  armature/view.js      bone drawing, picking, labels (three.js)
  armature/ui.js        controls, tap handling, wiring
tests/
  unit.test.mjs         unit tests (node --test)
  armature.test.mjs     armature engine tests
  fixtures/             triangle.glb, cube.obj, external.gltf
icons/                  PWA icons
vendor/three/           three.js r160, copied by the Vendor Three.js workflow
assets/                 sample models (test_mannequin.glb, test_human.glb)
.github/workflows/      Vendor Three.js workflow
```

## Notes

- The code is plain ES modules, not TypeScript yet. TypeScript and a build
  step come later, once the data model settles.
- The service worker uses a version string (`CACHE_VERSION` in `sw.js`).
  Bump it whenever app files change so phones pick up the new version.
- All data stays on the device (IndexedDB). Nothing is uploaded.

## المرحلة 2 (محدّثة): التفاعل المباشر بالإصبع

- مع خيار "gizmo" مفعّلاً، تظهر أداة واحدة على العظمة المختارة في وضعي التحرير والوضعية:
  - **وضع التحرير** يغيّر الشكل الأصلي (rest) فقط: الأسهم والمربعات والقرص الوسطي تنقل العظمة، والأقواس تدورها حول منتصفها مع بقاء طولها، والحلقة البرتقالية تكبّرها أو تصغّرها. الأبناء المتصلون بطرف العظمة يتبعونها. الوضعية لا تتغير.
  - **وضع الوضعية** يغيّر الوضعية فقط: النقل والتدوير حول المحور (pivot) دون أي تغيير في الشكل الأصلي. الحلقة البرتقالية لا تظهر هنا.
  - المفاصل (الرأس والذيل) تعمل في وضع التحرير فقط.
  - **تحديد متعدد**: خانة "تحديد متعدد" تجعل كل نقرة على عظمة تضيفها إلى التحديد أو تُزيلها. سحب الأداة يحرّك كل العظام المحددة بالإزاحة نفسها (في الوضعية يتبع الابن أباه المحدد ولا يُحرَّك مرتين).
  - **دوران المجموعة**: الأقواس تدور كل العظام المحددة حول مركز واحد ثابت، تُحسب عند بداية السحب. في وضع التحرير تبقى الأطوال كما هي والمفاصل متصلة، وفي الوضعية يتبع الابن أباه المحدد. التحجيم الجماعي غير متاح بعد.
  - **الدوران الحر (trackball)**: الضغط داخل الحلقات وبعيداً عن الأسهم والقرص الوسطي يدير العظمة بحركة الإصبع في أي اتجاه على الشاشة.
  - **التحجيم الجماعي**: الحلقة البرتقالية تحجّم كل العظام المحددة من مركز العظمة النشطة، مع أبنائها المتصلين، وتبقى المفاصل متصلة. تعمل في وضع التحرير فقط.
  - **اللف (roll)**: حقل "اللف (درجة)" يدير العظمة حول محورها، والرأس والذيل لا يتحركان. القلب (mirror) يحسب لف العظمة المقلوبة بحيث يطابق انعكاس الإطار الأصلي.
  - **المحاذاة** (العظمة / الأب / العالم): تحدد محاور الأسهم والحلقات. تُحفظ على الجهاز.
  - **الحجم** (صغير / متوسط / كبير): حجم الأداة على الشاشة، ويُحفظ على الجهاز. الافتراضي متوسط، وهو الأصغر الذي يترك مساحة للعمل.
  - **سحب القوس**: يتحرك القوس بالحركة التي تقع على طوله في الشاشة، فيتبع الإصبع ولا ينقلب. القوس الذي يبدو على حافته يصعب سحبه، لذلك يُفضَّل القوس المواجه للشاشة عند تداخل الأقواس.
  - **المحور** (المنتصف / الرأس / الذيل): نقطة دوران الوضعية، وتظهر في وضع الوضعية فقط. الحلقة البرتقالية لا تظهر في الوضعية.
- نسخ العظمة يضيف نسخة مزاحة قليلاً مع الأوزان والوضعية. قلب العظمة (x) يحتاج أن يكون أب العظمة المقلوبة موجوداً بالاسم المعكوس، وإلا يتوقف القلب بتنبيه بدل تغيير الهيكل بصمت.
- بدون خيار "gizmo" تعمل طريقة التحريك الكلاسيكية كما كانت.
- أزرار الموضع والتدوير التقليدية ما زالت تعمل.
- كل سحبة تُحسب خطوة تراجع واحدة.
- الكاميرا لا تتحرك أثناء سحب العظام، وتعود عند رفع الإصبع أو عند استخدام إصبعين.
- وضع الإصبع الثاني أثناء السحب يلغي السحب كله ويُرجع التغيير (خطوة تراجع واحدة)، ثم تتولى الكاميرا الحركة.

## المرحلة 3: Skinning

| الميزة | الحالة |
|---|---|
| ربط كل Mesh في المجسم بالهيكل (SkinnedMesh حقيقي) | مُنفّذ ومُختبر |
| مجموعة وزن لكل عظمة | مُنفّذ |
| أوزان تلقائية (مسافة معكوسة إلى أجزاء العظام، أقوى 4 تأثيرات) | مُنفّذ، طريقة مبسّطة |
| رسم الأوزان باللمس (إضافة / طرح / استبدال، حجم، قوة، نعومة) | مُنفّذ ومُختبر |
| تطبيع، تنعيم، مرآة (حسب أسماء .L / .R) | مُنفّذ |
| قفل مجموعة العظمة | مُنفّذ |
| عرض الأوزان بتدرج لوني | مُنفّذ |
| تشوه حي عند تحريك العظام | مُختبر (مصفوفات العظام تتغير) |
| عدة Meshes مرتبطة بالهيكل نفسه | مُنفّذ ومُختبر |
| حفظ واستعادة بيانات الـSkinning مع المشروع | مُختبر (إعادة تحميل) |
| تصدير GLB مع الهيكل والأوزان | مُنفّذ ومُختبر (يُقرأ بمحمّل GLTF) |
| Dual Quaternion Skinning | غير مُنفّذ (الهيكل مهيأ لإضافته لاحقًا) |

**قيود معروفة:**
- الأوزان التلقائية مسافة معكوسة، وليست Heat Diffusion من Blender.
- الرؤوس التي يصبح وزنها صفرًا تتبع العظمة الأولى، لأن الانهيار إلى نقطة الأصل أسوأ.
- الفرشاة تعمل على الرؤوس، فالمجسمات منخفضة الدقة تحتاج فرشاة أكبر.
- المرآة تفترض أن المجسم متمركز على المحور X=0.
- لا يُعدَّل Roll للعظمة بعد.

**الاختبارات:** `npm test` يشغّل 59 اختبار وحدات (إعدادات، هيكل، تفاعل، أوزان). الاختبارات المرئية والتفاعلية نُفّذت في Chrome مع مجسم الاختبار.

## الاختبارات

- `npm test`: اختبارات الوحدة والتكامل داخل Node (لا تحتاج متصفحاً).
- `npm run test:browser`: فحوص تشغيل كاملة في Chromium عبر Playwright، باللمس، على نموذج الاختبار. تشغّل خادماً محلياً تلقائياً، أو تستخدم `RIG_URL` إن أردت.
