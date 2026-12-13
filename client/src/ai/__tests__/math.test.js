import test from 'node:test';
import assert from 'node:assert/strict';
import { bboxIou, angleAt, slope, RingBuffer, clamp, torsoAngle, bboxOf, bboxCenter } from '../math.js';

test('bboxIou is 1 for identical boxes and 0 for disjoint boxes', () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(bboxIou(a, { x: 0, y: 0, w: 10, h: 10 }), 1);
  assert.equal(bboxIou(a, { x: 50, y: 50, w: 10, h: 10 }), 0);
});

test('bboxIou is symmetric and within [0,1]', () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  const b = { x: 5, y: 5, w: 10, h: 10 };
  assert.ok(bboxIou(a, b) > 0 && bboxIou(a, b) < 1);
  assert.equal(bboxIou(a, b), bboxIou(b, a));
});

test('angleAt returns 90 degrees for a right angle', () => {
  const deg = angleAt({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 });
  assert.ok(Math.abs(deg - 90) < 1e-9);
});

test('torsoAngle reports 0 for a perfectly upright torso', () => {
  assert.equal(torsoAngle({ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.5 }), 0);
  const tilted = torsoAngle({ x: 0.5, y: 0.2 }, { x: 0.7, y: 0.5 });
  assert.ok(tilted > 30 && tilted < 40, `expected ~34 deg, got ${tilted}`);
});

test('slope detects a rising trend', () => {
  assert.ok(slope([1, 2, 3, 4, 5]) > 0.9);
  assert.ok(slope([5, 4, 3, 2, 1]) < -0.9);
  assert.equal(slope([2, 2, 2]), 0);
  assert.equal(slope([1, 2]), 0, 'needs at least three samples');
});

test('RingBuffer keeps only the newest N items', () => {
  const rb = new RingBuffer(3);
  rb.push(1); rb.push(2); rb.push(3); rb.push(4);
  assert.deepEqual(rb.all, [2, 3, 4]);
  assert.equal(rb.last, 4);
  assert.equal(rb.length, 3);
  rb.clear();
  assert.equal(rb.length, 0);
});

test('clamp bounds values', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0.5, 0, 1), 0.5);
});

test('bboxOf / bboxCenter round-trip', () => {
  const b = bboxOf([{ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.9 }]);
  assert.ok(Math.abs(b.x - 0.2) < 1e-9);
  assert.ok(Math.abs(b.y - 0.3) < 1e-9);
  assert.ok(Math.abs(b.w - 0.4) < 1e-9);
  assert.ok(Math.abs(b.h - 0.6) < 1e-9);
  const c = bboxCenter({ x: 0, y: 0, w: 2, h: 2 });
  assert.deepEqual(c, { x: 1, y: 1 });
});
