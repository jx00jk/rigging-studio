// Group turn: selected bones turn about one shared centre. Edit keeps lengths and joints; pose keeps the rest.
import assert from 'node:assert/strict';
import { openRig, len } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine'], { multi: false });
  await rig.selectNames(['Spine.001'], { multi: true });

  await rig.page.waitForTimeout(300);
  const e0 = await rig.snap();
  await rig.touch(rig.dragPoints(await rig.ringPoint(Math.PI / 4), 36, 24));
  const e1 = await rig.snap();
  assert.notEqual(e1.rest, e0.rest, 'the group turn must change the rest shape');
  assert.equal(e1.pose, e0.pose, 'edit group turn must not change the pose');
  e0.bones.forEach((b, i) => assert.ok(Math.abs(len(b) - len(e1.bones[i])) < 1e-4, `length of ${b.name} must be kept`));

  await rig.setMode('pose');
  await rig.page.waitForTimeout(400);
  const p0 = await rig.snap();
  await rig.touch(rig.dragPoints(await rig.ringPoint(Math.PI / 4), 36, 24));
  const p1 = await rig.snap();
  assert.equal(p1.rest, p0.rest, 'pose group turn must not change the rest shape');
  assert.notEqual(p1.pose, p0.pose, 'pose group turn must change the pose');
  assert.deepEqual(rig.errors, []);
  console.log('ok group-turn');
} finally {
  await rig.close();
}
