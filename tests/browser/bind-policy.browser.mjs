// Binding while posed is refused with a message; binding at rest works.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  const page = rig.page;
  const toast = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; });
  const bindClick = () => page.evaluate(() => document.getElementById('skinBindBtn').click());
  await page.evaluate(() => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    const b = arm.bones.find((x) => x.name === 'Spine.001');
    rs.armature.setPoseTransform(arm.id, b.id, { rot: [0, 0, Math.sin(0.2), Math.cos(0.2)], shift: [0, 0, 0] });
  });
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => window.rigStudio.skin.info().meshes);
  const groupsBefore = JSON.stringify(await page.evaluate(() => window.rigStudio.skin.weightsOf('0')));
  await bindClick();
  await page.waitForTimeout(500);
  assert.ok(await page.evaluate(() => window.rigStudio.skin.isPosed(window.rigStudio.armature.getState().activeArmatureId)));
  assert.notEqual(await toast(), '', 'a warning must be shown when binding a posed rig');
  assert.equal(await page.evaluate(() => window.rigStudio.skin.info().meshes), before, 'a refused bind must not change the meshes');
  assert.equal(JSON.stringify(await page.evaluate(() => window.rigStudio.skin.weightsOf('0'))), groupsBefore);

  await page.evaluate(() => { const rs = window.rigStudio; rs.armature.resetPose(rs.armature.getState().activeArmatureId); });
  await page.waitForTimeout(400);
  await bindClick();
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.rigStudio.skin.info().meshes), before, 'binding at rest keeps the meshes');
  assert.deepEqual(rig.errors, []);
  console.log('ok bind-policy');
} finally {
  await rig.close();
}
