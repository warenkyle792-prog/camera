import test from 'node:test';
import assert from 'node:assert/strict';
import { MultiPersonTracker } from '../tracker.js';

const frame = { width: 640, height: 480 };

test('a stable detection keeps the same temporary ID', () => {
  const t = new MultiPersonTracker();
  const box = { x: 0.4, y: 0.1, w: 0.2, h: 0.8 };
  const first = t.update([{ bbox: box }], frame);
  const id1 = first.get(0);
  assert.ok(id1);

  const second = t.update([{ bbox: { ...box, x: 0.41 } }], frame);
  assert.equal(second.get(0), id1, 'ID must persist across frames');
});

test('two simultaneous people get two distinct IDs', () => {
  const t = new MultiPersonTracker();
  const map = t.update(
    [
      { bbox: { x: 0.05, y: 0.1, w: 0.2, h: 0.8 } },
      { bbox: { x: 0.7, y: 0.1, w: 0.2, h: 0.8 } },
    ],
    frame
  );
  assert.notEqual(map.get(0), map.get(1));
  assert.equal(t.active().length, 2);
});

test('crossed identities are not swapped when boxes stay separated', () => {
  const t = new MultiPersonTracker();
  const a = { x: 0.1, y: 0.1, w: 0.15, h: 0.7 };
  const b = { x: 0.6, y: 0.1, w: 0.15, h: 0.7 };
  const m1 = t.update([{ bbox: a }, { bbox: b }], frame);
  const idA = m1.get(0);
  const idB = m1.get(1);

  const m2 = t.update([{ bbox: { ...a, x: 0.11 } }, { bbox: { ...b, x: 0.61 } }], frame);
  assert.equal(m2.get(0), idA);
  assert.equal(m2.get(1), idB);
});

test('a new person entering the frame receives a fresh ID', () => {
  const t = new MultiPersonTracker();
  const m1 = t.update([{ bbox: { x: 0.1, y: 0.1, w: 0.15, h: 0.7 } }], frame);
  const m2 = t.update(
    [
      { bbox: { x: 0.1, y: 0.1, w: 0.15, h: 0.7 } },
      { bbox: { x: 0.75, y: 0.1, w: 0.15, h: 0.7 } },
    ],
    frame
  );
  assert.equal(m2.get(0), m1.get(0));
  assert.notEqual(m2.get(1), m1.get(0));
});

test('a track is dropped after being lost for longer than maxAge', () => {
  const t = new MultiPersonTracker({ maxAge: 3 });
  t.update([{ bbox: { x: 0.1, y: 0.1, w: 0.15, h: 0.7 } }], frame);
  for (let i = 0; i < 6; i += 1) t.update([], frame);
  assert.equal(t.active().length, 0);
});

test('reset clears all state', () => {
  const t = new MultiPersonTracker();
  t.update([{ bbox: { x: 0.1, y: 0.1, w: 0.15, h: 0.7 } }], frame);
  t.reset();
  assert.equal(t.active().length, 0);
});
