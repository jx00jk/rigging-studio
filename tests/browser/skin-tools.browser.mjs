// Skin tools after rig edits: weights stay valid, no stale meshes, and undo restores the weights exactly.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  const page = rig.page;
  const check = () => page.evaluate(() => {
    const rs = window.rigStudio; const info = rs.skin.info();
    const ids = new Set(rs.armature.getState().armatures[0].bones.map((b) => b.id));
    const res = { meshes: info.meshes, badValues: 0, badKeys: 0, skinnedInScene: 0 };
    for (let k = 0; k < info.meshes; k++) {
      const w = rs.skin.weightsOf(String(k));
      if (!w) { res.badValues++; continue; }
      for (const id of Object.keys(w)) if (!ids.has(id)) res.badKeys++;
      const n = Math.max(0, ...Object.values(w).map((a) => a.length));
      for (let v = 0; v < n; v++) {
        for (const a of Object.values(w)) {
          const x = a[v] || 0;
          if (!Number.isFinite(x) || x < -1e-9) res.badValues++;
        }
      }
    }
    res.skinnedInScene = rs.viewport.scene.children.filter((c) => c.userData && c.userData.skinRuntime).length;
    return res;
  });
  const allWeights = () => page.evaluate(() => JSON.stringify([0, 1, 2, 3].map((k) => window.rigStudio.skin.weightsOf(String(k)))));
  const ids = await rig.idsByName();

  const start = await check();
  assert.equal(start.meshes, 4, 'the test model has four meshes');
  assert.equal(start.badValues, 0);

  // Rest edits after binding, then the tools.
  await page.evaluate(([spine, hand]) => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    rs.armature.rotateBoneRest(arm.id, spine, [0, 0, Math.sin(0.2), Math.cos(0.2)]);
    rs.armature.moveBone(arm.id, hand, [0.05, 0, 0]);
  }, [ids['Spine.001'], ids['Hand.R']]);
  for (const step of [
    () => window.rigStudio.skin.autoWeightsAll(),
    () => { const rs = window.rigStudio; rs.skin.normalizeAll(); rs.skin.smoothAll(); rs.skin.mirrorAll(); }
  ]) {
    await page.evaluate(step);
    const r = await check();
    assert.equal(r.badValues, 0, 'weights must be finite and non-negative');
    assert.equal(r.badKeys, 0, 'no weight group may refer to a missing bone');
    assert.equal(r.skinnedInScene, 4, 'no stale skinned meshes');
  }

  // Parent change, re-weight, then undo must restore the exact weights.
  const beforeParent = await allWeights();
  await page.evaluate(([hand, spine]) => {
    const rs = window.rigStudio; rs.armature.setParent(rs.armature.getState().armatures[0].id, hand, spine);
  }, [ids['Hand.R'], ids['Spine']]);
  await page.evaluate(() => window.rigStudio.skin.autoWeightsAll());
  const afterParent = await check();
  assert.equal(afterParent.badValues, 0);
  assert.equal(afterParent.badKeys, 0);
  await page.evaluate(() => window.rigStudio.skin.undo());
  assert.equal(await allWeights(), beforeParent, 'undo must restore the weights exactly');
  assert.deepEqual(rig.errors, []);
  console.log('ok skin-tools');
} finally {
  await rig.close();
}
