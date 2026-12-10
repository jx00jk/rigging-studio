// Free (trackball) turn: a pointer move turns the bone by a unit rotation; no movement means no turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeTurn } from '../src/gizmo/rotate-math.js';

test('no pointer movement is the identity turn', () => {
  const q = freeTurn(0, 0, [1, 0, 0], [0, 1, 0]);
  assert.deepEqual(q.map((v) => Math.round(v * 1e9) / 1e9), [0, 0, 0, 1]);
});

test('a free turn is a unit quaternion and turns about the screen axes', () => {
  const q = freeTurn(30, -12, [1, 0, 0], [0, 1, 0]);
  const n = Math.hypot(...q);
  assert.ok(Math.abs(n - 1) < 1e-9);
  // Moving right (dx > 0) turns about the screen up axis: the y part of the quaternion dominates.
  assert.ok(Math.abs(q[1]) > Math.abs(q[0]));
});
