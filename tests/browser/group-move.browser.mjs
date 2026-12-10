// Multi-select and group move: selected bones move by the same delta, in edit and pose modes.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine'], { multi: false });
  await rig.selectNames(['Spine.001'], { multi: true });
  const selected = await rig.page.evaluate(() => window.rigStudio.armature.getSelection().boneIds.length);
  assert.equal(selected, 2, 'multi-select must keep both bones');
  const N = ['Spine', 'Spine.001'];
  const heads = () => rig.page.evaluate((names) => {
    const arm = window.rigStudio.armature.getState().armatures[0];
    return names.map((n) => arm.bones.find((b) => b.name === n).head.slice());
  }, N);
  const posed = () => rig.page.evaluate((names) => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    return names.map((n) => rs.posed(arm.id, arm.bones.find((b) => b.name === n).id).head.slice());
  }, N);
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const close = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])) < 1e-3;

  // Edit: both bones move by the same world delta.
  const h0 = await heads();
  await rig.touch(rig.dragPoints(await rig.centre(), 60, 0));
  const h1 = await heads();
  const d = h0.map((h, i) => sub(h1[i], h));
  assert.ok(Math.hypot(...d[0]) > 1e-3 && Math.hypot(...d[1]) > 1e-3, 'both bones must move');
  assert.ok(close(d[0], d[1]), 'both bones must move by the same delta');

  // Pose: the posed positions of both bones move by the same delta, and the rest stays.
  await rig.setMode('pose');
  await rig.page.waitForTimeout(400);
  const r0 = await rig.snap(); const p0 = await posed();
  await rig.touch(rig.dragPoints(await rig.centre(), 60, 0));
  const r1 = await rig.snap(); const p1 = await posed();
  const pd = p0.map((p, i) => sub(p1[i], p));
  assert.ok(close(pd[0], pd[1]), 'posed positions must move by the same delta');
  assert.ok(Math.hypot(...pd[0]) > 1e-3);
  assert.equal(r1.rest, r0.rest, 'group pose move must not change the rest shape');
  assert.deepEqual(rig.errors, []);
  console.log('ok group-move');
} finally {
  await rig.close();
}
