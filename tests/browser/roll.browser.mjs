// Roll input: setting degrees turns the bone about its own axis; head and tail do not move.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine.001']);
  await rig.page.waitForTimeout(300);
  const before = await rig.snap();
  await rig.page.evaluate(() => { const i = document.getElementById('boneRollInput'); i.value = '30'; i.dispatchEvent(new Event('change')); });
  await rig.page.waitForTimeout(300);
  const after = await rig.snap();
  const b0 = before.bones.find((b) => b.name === 'Spine.001');
  const b1 = after.bones.find((b) => b.name === 'Spine.001');
  assert.ok(Math.abs(b1.roll - Math.PI / 6) < 1e-9, `roll must be 30 degrees, got ${b1.roll}`);
  assert.deepEqual(b1.head, b0.head);
  assert.deepEqual(b1.tail, b0.tail);
  assert.deepEqual(rig.errors, []);
  console.log('ok roll');
} finally {
  await rig.close();
}
