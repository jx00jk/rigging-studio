// A second finger during a drag cancels it and restores the bone exactly.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine.001']);
  await rig.setMode('edit');
  await rig.page.waitForTimeout(400);
  const before = await rig.snap();
  const c = await rig.centre();
  const cdp = rig.cdp;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c[0], y: c[1], id: 1 }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c[0] + i * 6, y: c[1], id: 1 }] });
    await rig.page.waitForTimeout(40);
  }
  const during = await rig.snap();
  assert.notEqual(during.rest, before.rest, 'the drag must have moved the bone before the second finger');
  // The second finger lands outside the viewport, too.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c[0] + 48, y: c[1], id: 1 }, { x: c[0] + 200, y: c[1] + 200, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c[0] + 60, y: c[1], id: 1 }, { x: c[0] + 210, y: c[1] + 200, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await rig.page.waitForTimeout(300);
  const after = await rig.snap();
  assert.equal(after.rest, before.rest, 'after a second finger the rest must be exactly as before the drag');
  assert.equal(after.pose, before.pose);
  assert.deepEqual(rig.errors, []);
  console.log('ok second-finger');
} finally {
  await rig.close();
}
