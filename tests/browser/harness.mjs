// Shared browser harness for the end-to-end checks. Needs Chromium through Playwright.
// Finds Playwright via PLAYWRIGHT_MODULE, then 'playwright', then the usual global install path.
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const CANDIDATES = [process.env.PLAYWRIGHT_MODULE, 'playwright', '/opt/node22/lib/node_modules/playwright'].filter(Boolean);

export class SkipError extends Error {}

export function loadPlaywright() {
  for (const c of CANDIDATES) {
    try { return require(c); } catch { /* try the next one */ }
  }
  throw new SkipError('Playwright not found. Install it or set PLAYWRIGHT_MODULE.');
}

export const BASE = process.env.RIG_URL || 'http://127.0.0.1:8790/index.html?debug=1';

// Opens the app on a phone-sized touch screen, loads the sample model and builds the test rig:
// Spine (root), Spine.001 (child, not joined), Hand.R (child of Spine.001, joined at its tail).
// The rig is bound at rest, the bone Spine is selected, and the mode is edit.
export async function openRig() {
  const pw = loadPlaywright();
  const browser = await pw.chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.click('[data-sample="test_mannequin.glb"]');
  await page.waitForTimeout(6000);
  await page.evaluate(() => {
    const obj = window.rigStudio.viewport.getModelObject(); obj.updateMatrixWorld(true);
    const V = obj.position.constructor; const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    obj.traverse((o) => {
      if (!o.isMesh) return; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const v = new V(x, y, z).applyMatrix4(o.matrixWorld);
        [v.x, v.y, v.z].forEach((c, i) => { mn[i] = Math.min(mn[i], c); mx[i] = Math.max(mx[i], c); });
      }
    });
    window.__b = { mn, mx };
  });
  await page.evaluate(() => {
    const { mn, mx } = window.__b; const W = mx[0] - mn[0], H = mx[1] - mn[1], cx = (mx[0] + mn[0]) / 2, cz = (mx[2] + mn[2]) / 2, y0 = mn[1];
    const s = window.rigStudio.armature; s.createArmature('Rig'); const armId = s.getState().activeArmatureId;
    const at = (x, yf, z = cz) => [x, y0 + yf * H, z];
    s.addBone(armId, { name: 'Spine', head: at(cx, 0.5), tail: at(cx, 0.82) });
    const spine = s.getState().armatures[0].bones.find((b) => b.name === 'Spine').id;
    const sx = mx[0] - 0.12 * W, wx = mx[0] - 0.1 * W;
    s.addBone(armId, { name: 'Spine', head: at(sx, 0.8), tail: at(wx, 0.5), parent: spine });
    const arm = s.getState().armatures[0].bones.find((b) => b.name === 'Spine').id;
    s.addBone(armId, { name: 'Hand.R', head: at(wx, 0.5), tail: at(wx, 0.42), parent: arm });
    window.rigStudio.skin.bind(armId);
  });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    const bone = arm.bones.find((b) => b.name === 'Spine');
    rs.armature.selectBone(arm.id, bone.id); rs.armature.setMode('edit');
  });
  await page.waitForTimeout(500);

  const cdp = await context.newCDPSession(page);
  const rig = {
    browser, page, errors, cdp,
    close: () => browser.close(),
    // Touch one finger along a list of [x, y] screen points.
    async touch(points) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: points[0][0], y: points[0][1], id: 1 }] });
      for (const [x, y] of points.slice(1)) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] });
        await page.waitForTimeout(40);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(300);
    },
    // A straight drag of n steps from a screen point.
    dragPoints(from, dx, dy, n = 12) {
      const pts = [];
      for (let i = 0; i <= n; i++) pts.push([from[0] + (i * dx) / n, from[1] + (i * dy) / n]);
      return pts;
    },
    // Screen point of the gizmo centre (the middle, or the pivot in pose mode).
    centre() {
      return page.evaluate(() => {
        const rs = window.rigStudio; const g = rs.viewport.scene.getObjectByName('RotateGizmo');
        const cam = rs.viewport.camera; const r = rs.viewport.renderer.domElement.getBoundingClientRect();
        const V = cam.position.constructor; const v = new V(g.position.x, g.position.y, g.position.z).project(cam);
        return [(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top];
      });
    },
    // Screen point on the gizmo's view ring at angle theta (the ring is 78 px around the centre).
    ringPoint(theta) {
      return page.evaluate((theta) => {
        const rs = window.rigStudio; const g = rs.viewport.scene.getObjectByName('RotateGizmo');
        const cam = rs.viewport.camera; const m = cam.matrixWorld.elements; const r = rs.viewport.renderer.domElement.getBoundingClientRect();
        const R = g.scale.x; const c = [g.position.x, g.position.y, g.position.z];
        const p = c.map((v, i) => v + R * (Math.cos(theta) * m[i] + Math.sin(theta) * m[4 + i]));
        const V = cam.position.constructor; const v = new V(...p).project(cam);
        return [(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top];
      }, theta);
    },
    // Full bone state as JSON text (rest, pose), for exact comparisons.
    snap() {
      return page.evaluate(() => {
        const arm = window.rigStudio.armature.getState().armatures[0];
        return {
          rest: JSON.stringify(arm.bones.map((b) => [b.head, b.tail])),
          pose: JSON.stringify(arm.bones.map((b) => [b.rot || null, b.poseShift || null])),
          bones: arm.bones.map((b) => ({ name: b.name, head: b.head.slice(), tail: b.tail.slice(), rot: b.rot || null, shift: b.poseShift || null, roll: b.roll || 0 }))
        };
      });
    },
    idsByName() {
      return page.evaluate(() => {
        const arm = window.rigStudio.armature.getState().armatures[0];
        return Object.fromEntries(arm.bones.map((b) => [b.name, b.id]));
      });
    },
    selectNames(names, { multi = false } = {}) {
      return page.evaluate(([names, multi]) => {
        const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
        const c = document.getElementById('multiSelect'); c.checked = multi; c.dispatchEvent(new Event('change'));
        for (const n of names) rs.armature.selectBone(arm.id, arm.bones.find((b) => b.name === n).id);
      }, [names, multi]);
    },
    setMode(mode) {
      return page.evaluate((mode) => window.rigStudio.armature.setMode(mode), mode);
    }
  };
  return rig;
}

export const len = (b) => Math.hypot(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
