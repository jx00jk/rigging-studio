// Pose mode moves the pose only; edit mode turns the rest shape only.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine.001']);
  await rig.setMode('pose');
  await rig.page.waitForTimeout(400);

  // Pose: drag the centre disk. Rest stays; pose changes.
  const s0 = await rig.snap();
  const c = await rig.centre();
  await rig.touch(rig.dragPoints(c, 60, 0));
  const s1 = await rig.snap();
  assert.equal(s1.rest, s0.rest, 'pose move must not change the rest shape');
  assert.notEqual(s1.pose, s0.pose, 'pose move must change the pose');

  // Pose: pressing a joint changes nothing.
  const hd = await rig.page.evaluate(() => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    const p = rs.posed(arm.id, arm.bones.find((b) => b.name === 'Spine.001').id).head;
    const cam = rs.viewport.camera; const r = rs.viewport.renderer.domElement.getBoundingClientRect();
    const V = cam.position.constructor; const v = new V(...p).project(cam);
    return [(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top];
  });
  const s2 = await rig.snap();
  await rig.touch([[hd[0], hd[1]], [hd[0] + 30, hd[1] + 10], [hd[0] + 60, hd[1] + 20]]);
  const s3 = await rig.snap();
  assert.equal(s3.rest, s2.rest, 'a joint press in pose mode must not change the rest shape');

  // Edit: press the view ring at several angles. The pose must never change; some press turns the rest.
  await rig.setMode('edit');
  await rig.page.waitForTimeout(400);
  let restChanged = false;
  for (const th of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2, Math.PI / 4]) {
    const a = await rig.snap();
    await rig.touch(rig.dragPoints(await rig.ringPoint(th), 36, 24));
    const b = await rig.snap();
    assert.equal(b.pose, a.pose, 'edit mode must never change the pose');
    if (b.rest !== a.rest) restChanged = true;
  }
  assert.ok(restChanged, 'at least one view-ring press must turn the rest shape');
  assert.deepEqual(rig.errors, []);
  console.log('ok gizmo-modes');
} finally {
  await rig.close();
}
