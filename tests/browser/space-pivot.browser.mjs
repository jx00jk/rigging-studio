// Gizmo space (world) and pivot (tail in pose mode) options.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  const page = rig.page;
  await rig.selectNames(['Spine.001']);
  await rig.setMode('edit');
  await page.waitForTimeout(400);
  const xAxis = () => page.evaluate(() => {
    const g = window.rigStudio.viewport.scene.getObjectByName('Rotate-x')
      || window.rigStudio.viewport.scene.getObjectByName('RotateGizmo').children.find((c) => c.name === 'Rotate-x');
    const e = g.matrixWorld.elements;
    const l = Math.hypot(e[8], e[9], e[10]) || 1;
    return [e[8] / l, e[9] / l, e[10] / l];
  });
  await page.evaluate(() => { const s = document.getElementById('gizmoSpace'); s.value = 'world'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  const wx = await xAxis();
  assert.ok(Math.abs(Math.abs(wx[0]) - 1) < 1e-3 && Math.abs(wx[1]) < 1e-3 && Math.abs(wx[2]) < 1e-3, 'world space: the X ring follows the world X axis');
  assert.equal(await page.evaluate(() => localStorage.getItem('rigStudio.gizmoSpace')), 'world');

  await rig.setMode('pose');
  await page.waitForTimeout(300);
  await page.evaluate(() => { const s = document.getElementById('gizmoPivot'); s.value = 'tail'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(300);
  const onTail = await page.evaluate(() => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    const p = rs.posed(arm.id, arm.bones.find((b) => b.name === 'Spine.001').id).tail;
    const g = rs.viewport.scene.getObjectByName('RotateGizmo');
    return Math.hypot(g.position.x - p[0], g.position.y - p[1], g.position.z - p[2]) < 1e-3;
  });
  assert.ok(onTail, 'pivot tail: the gizmo centre sits at the posed tail');
  assert.deepEqual(rig.errors, []);
  console.log('ok space-pivot');
} finally {
  await rig.close();
}
