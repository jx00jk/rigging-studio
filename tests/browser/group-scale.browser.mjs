// Group scale: the orange ring scales every selected bone by the same factor, about the shared centre.
import assert from 'node:assert/strict';
import { openRig, len } from './harness.mjs';

const rig = await openRig();
try {
  await rig.selectNames(['Spine'], { multi: false });
  await rig.selectNames(['Spine.001'], { multi: true });
  await rig.page.waitForTimeout(300);
  // A point on the orange scale ring (radius 1.25 of the gizmo) at angle theta.
  const scalePoint = (theta) => rig.page.evaluate((theta) => {
    const rs = window.rigStudio; const g = rs.viewport.scene.getObjectByName('RotateGizmo');
    const cam = rs.viewport.camera; const m = cam.matrixWorld.elements; const r = rs.viewport.renderer.domElement.getBoundingClientRect();
    const R = g.scale.x * 1.25; const c = [g.position.x, g.position.y, g.position.z];
    const p = c.map((v, i) => v + R * (Math.cos(theta) * m[i] + Math.sin(theta) * m[4 + i]));
    const V = cam.position.constructor; const v = new V(...p).project(cam);
    return [(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top];
  }, theta);
  // Joints of the selected bones (their ends) on screen: a press near one would grab the joint instead.
  const jointPoints = () => rig.page.evaluate(() => {
    const rs = window.rigStudio; const arm = rs.armature.getState().armatures[0];
    const cam = rs.viewport.camera; const r = rs.viewport.renderer.domElement.getBoundingClientRect();
    const V = cam.position.constructor; const out = [];
    for (const n of ['Spine', 'Spine.001']) {
      const p = rs.posed(arm.id, arm.bones.find((b) => b.name === n).id);
      for (const q of [p.head, p.tail]) {
        const v = new V(...q).project(cam);
        out.push([(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top]);
      }
    }
    return out;
  });
  let scaled = null;
  for (const th of [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (5 * Math.PI) / 4, (3 * Math.PI) / 2, (7 * Math.PI) / 4]) {
    // Re-select the group before each try: a press that lands on a bone body changes the selection.
    await rig.selectNames(['Spine'], { multi: false });
    await rig.selectNames(['Spine.001'], { multi: true });
    const a = await rig.snap();
    const p = await scalePoint(th);
    const near = (await jointPoints()).some((j) => Math.hypot(j[0] - p[0], j[1] - p[1]) < 50);
    if (near) continue;   // a joint is grabbed there, not the ring
    await rig.touch(rig.dragPoints(p, 0, 60));   // pull outward: bigger
    const b = await rig.snap();
    const sel = await rig.page.evaluate(() => window.rigStudio.armature.getSelection().boneIds.length);
    if (b.rest !== a.rest && sel === 2) { scaled = { a, b }; break; }
  }
  assert.ok(scaled, 'a press on the orange ring must scale the selection');
  // Only the two selected bones are compared; their joined child (Hand.R) is scaled too but not selected.
  const ratios = [0, 1].map((i) => len(scaled.b.bones[i]) / len(scaled.a.bones[i]));
  assert.ok(ratios.every((r) => Math.abs(r - ratios[0]) < 1e-3), 'every selected bone scales by the same factor');
  assert.ok(ratios[0] !== 1, 'the lengths change');
  assert.equal(scaled.b.pose, scaled.a.pose, 'group scale is an edit: the pose stays');
  assert.deepEqual(rig.errors, []);
  console.log('ok group-scale');
} finally {
  await rig.close();
}
