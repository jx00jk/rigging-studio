// Arc drag maths: the turn is the signed angle, about the arc's own axis, between the pointer's
// hits on the rotation plane (measured from the pivot). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planeHit, signedAngleAbout, arcAngleStep } from '../src/gizmo/rotate-math.js';
import { axisTurn } from '../src/gizmo/rotate-math.js';
import { qrotate, vclose } from '../src/armature/math.js';

const close = (a, b, tol = 1e-9) => assert.ok(vclose(a, b, tol), `expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `expected ${b} got ${a}`);

test('signed angle: a quarter turn about +Z is positive, and reversing the vectors flips the sign', () => {
  const z = [0, 0, 1];
  near(signedAngleAbout(z, [1, 0, 0], [0, 1, 0]), Math.PI / 2);
  near(signedAngleAbout(z, [0, 1, 0], [1, 0, 0]), -Math.PI / 2);
  near(signedAngleAbout([0, 0, -1], [1, 0, 0], [0, 1, 0]), -Math.PI / 2, 1e-9, 'flipped axis flips the sign');
});

test('plane hit: the pointer ray meets the rotation plane at the right point', () => {
  const p = planeHit([0, 0, 5], [0, 0, -1], [0, 0, 0], [0, 0, 1]);
  close(p, [0, 0, 0]);
  const q = planeHit([2, 3, 5], [0, 0, -1], [1, 1, 1], [0, 0, 1]);
  close(q, [2, 3, 1]);
});

test('plane hit: a ray nearly parallel to the plane gives no hit (the caller falls back)', () => {
  assert.equal(planeHit([0, 0, 5], [1, 0, 0], [0, 0, 0], [0, 0, 1]), null);
});

test('no jump at the start: a pointer that does not move gives a zero step', () => {
  const h = [1, 0, 0];
  near(arcAngleStep([0, 0, 1], [0, 0, 0], h, h), 0);
});

test('a finger that goes round the centre turns the bone by exactly the swept angle', () => {
  const axis = [0, 0, 1], c = [1, 2, 3], R = 0.8;
  let total = 0, prev = null;
  for (let i = 0; i <= 36; i++) {
    const t = (i / 36) * (Math.PI / 2); // a quarter turn in 36 steps
    const hit = [c[0] + R * Math.cos(t), c[1] + R * Math.sin(t), c[2]];
    const d = arcAngleStep(axis, c, prev, hit);
    if (d !== null) total += d;
    prev = hit;
  }
  near(total, Math.PI / 2, 1e-9);
});

test('pointer off the arc (further out than the ring) still turns by the angle around the centre', () => {
  const axis = [0, 0, 1], c = [0, 0, 0];
  const a = [3, 0, 0], b = [0, 3, 0]; // far from the ring, at the same plane
  near(arcAngleStep(axis, c, a, b), Math.PI / 2, 1e-9);
});

test('tilted axis: the step rotates a point on the plane onto the pointer hit, about that axis only', () => {
  const axis = [1 / Math.SQRT2, 1 / Math.SQRT2, 0];
  const e1 = [0, 0, 1];
  const e2 = [1 / Math.SQRT2, -1 / Math.SQRT2, 0];
  const c = [0.2, -0.4, 0.7];
  const at = (t) => [0, 1, 2].map((i) => c[i] + 0.9 * (Math.cos(t) * e1[i] + Math.sin(t) * e2[i]));
  const d = arcAngleStep(axis, c, at(0.1), at(0.5));
  near(d, 0.4, 1e-9);
  const q = axisTurn(axis, d);
  const u = at(0.1).map((v, i) => v - c[i]);
  const r = qrotate(q, u);
  close(r, at(0.5).map((v, i) => v - c[i]), 1e-9);
});

test('a near-centre hit gives no direction (no spin from noise at the centre)', () => {
  near(arcAngleStep([0, 0, 1], [0, 0, 0], [1e-9, 0, 0], [0, 1, 0]), 0);
});

// ---------- fixed-axis rings: no drift, no other axes ----------

import { qmul } from '../src/armature/math.js';

test('a ring turns about its own axis only: many steps compose to one turn about that axis', () => {
  for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    // Random-looking but fixed sequence of steps (the pointer wanders around the ring).
    const steps = [0.3, -0.1, 0.7, 0.2, -0.4, 0.5, 0.05, 0.9];
    let q = [0, 0, 0, 1];
    for (const d of steps) q = qmul(axisTurn(axis, d), q);
    const total = steps.reduce((a, b) => a + b, 0);
    const expected = axisTurn(axis, total);
    for (let i = 0; i < 4; i++) near(q[i], expected[i], 1e-9);
    // The axis of the composed turn is the ring's axis (the other two components vanish).
    const s = Math.hypot(q[0], q[1], q[2]);
    for (let i = 0; i < 3; i++) if (Math.abs(axis[i]) < 0.5) near(q[i], 0, 1e-9);
    assert.ok(s > 0);
  }
});

test('a finger that wanders across 180 degrees and past 360 keeps turning smoothly (no jump)', () => {
  const axis = [0, 0, 1], c = [0, 0, 0];
  let prev = [1, 0, 0], total = 0, maxStep = 0;
  for (let i = 1; i <= 800; i++) {
    const t = (i / 800) * 2 * Math.PI * 1.25; // 1.25 turns
    const hit = [Math.cos(t), Math.sin(t), 0];
    const d = arcAngleStep(axis, c, prev, hit);
    maxStep = Math.max(maxStep, Math.abs(d));
    total += d;
    prev = hit;
  }
  assert.ok(maxStep < 0.02, `no large steps, largest ${maxStep}`);
  near(total, 2 * Math.PI * 1.25, 1e-6);
});

// Frame continuity: the carried frame turns with the bone (its y follows the bone) and stays
// orthonormal and continuous when the bone passes straight down.
import { transportAxes } from '../src/gizmo/rotate-math.js';
const unitAxes = (ang) => ({ x: [Math.cos(ang), 0, -Math.sin(ang)], y: [Math.sin(ang), 0, Math.cos(ang)], z: [0, 1, 0] });
test('transportAxes: no previous frame returns the solver frame', () => {
  const f = { x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] };
  assert.deepEqual(transportAxes(null, f), f);
});
test('transportAxes: y follows the new bone direction and the frame stays orthonormal', () => {
  let prev = null;
  for (let i = 0; i <= 40; i++) {
    const ang = (i / 40) * Math.PI * 1.2;      // the bone swings past straight down
    const next = unitAxes(ang);
    const out = transportAxes(prev, next);
    close(out.y, next.y);
    near(out.x[0] * out.y[0] + out.x[1] * out.y[1] + out.x[2] * out.y[2], 0, 1e-9);
    near(out.z[0] * out.z[0] + out.z[1] * out.z[1] + out.z[2] * out.z[2], 1, 1e-9);
    prev = out;
  }
});
test('transportAxes: a small bone turn moves the frame a small amount (no jump near straight down)', () => {
  const a = transportAxes(unitAxes(Math.PI - 0.002), unitAxes(Math.PI - 0.002));
  const b = transportAxes(a, unitAxes(Math.PI + 0.002));
  const d = Math.acos(Math.min(1, b.x[0] * a.x[0] + b.x[1] * a.x[1] + b.x[2] * a.x[2]));
  assert.ok(d < 0.01, `frame moved ${d} rad for a 0.004 rad bone turn`);
});
