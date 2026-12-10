// Trackball: a press inside the rings, away from the arrows and the centre disk, turns the bone freely.
// A turn changes the bone's direction; a move only shifts it. So a direction change proves a turn happened.
import assert from 'node:assert/strict';
import { openRig } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine.001']);
  await rig.setMode('edit');
  await rig.page.waitForTimeout(400);
  const dirOf = (snap) => {
    const b = snap.bones.find((x) => x.name === 'Spine.001');
    return [b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]];
  };
  const c = await rig.centre();
  let turned = false;
  for (const ang of [0.3, 1.2, 2.2, 3.4, 4.5, 5.6]) {
    const before = await rig.snap();
    // Band between the centre disk (18 px) and the inner edge of the ring (52 - 18 px) at the default size.
    const p = [c[0] + 26 * Math.cos(ang), c[1] + 26 * Math.sin(ang)];
    await rig.touch(rig.dragPoints(p, 40, 24));
    const after = await rig.snap();
    const d0 = dirOf(before), d1 = dirOf(after);
    const changed = Math.hypot(d1[0] - d0[0], d1[1] - d0[1], d1[2] - d0[2]) > 1e-4;
    if (changed) { turned = true; break; }
  }
  assert.ok(turned, 'a press inside the rings must turn the bone (trackball)');
  assert.deepEqual(rig.errors, []);
  console.log('ok trackball');
} finally {
  await rig.close();
}
