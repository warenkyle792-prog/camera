import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyGesture, GestureTracker } from '../gestures.js';

function makeHand() {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8, z: 0, visibility: 0.9 }));
  lm[0] = { x: 0.5, y: 0.9 }; // wrist
  // thumb
  lm[1] = { x: 0.44, y: 0.84 };
  lm[2] = { x: 0.38, y: 0.78 };
  lm[3] = { x: 0.33, y: 0.72 };
  lm[4] = { x: 0.28, y: 0.66 };
  // index
  lm[5] = { x: 0.46, y: 0.7 };
  lm[6] = { x: 0.45, y: 0.6 };
  lm[7] = { x: 0.44, y: 0.54 };
  lm[8] = { x: 0.44, y: 0.48 };
  // middle
  lm[9] = { x: 0.51, y: 0.69 };
  lm[10] = { x: 0.51, y: 0.58 };
  lm[11] = { x: 0.51, y: 0.51 };
  lm[12] = { x: 0.51, y: 0.44 };
  // ring
  lm[13] = { x: 0.56, y: 0.7 };
  lm[14] = { x: 0.57, y: 0.6 };
  lm[15] = { x: 0.58, y: 0.54 };
  lm[16] = { x: 0.58, y: 0.48 };
  // pinky
  lm[17] = { x: 0.61, y: 0.73 };
  lm[18] = { x: 0.63, y: 0.65 };
  lm[19] = { x: 0.64, y: 0.6 };
  lm[20] = { x: 0.65, y: 0.55 };
  return lm;
}

function foldFinger(lm, pipIdx) {
  lm[pipIdx + 2] = { x: lm[pipIdx].x, y: lm[pipIdx].y + 0.04 };
  lm[pipIdx + 3] = { x: lm[pipIdx].x, y: lm[pipIdx].y + 0.07 };
}

function foldAll(lm) {
  foldFinger(lm, 6); // index
  foldFinger(lm, 10); // middle
  foldFinger(lm, 14); // ring
  foldFinger(lm, 18); // pinky
}

test('an open hand is recognised as Open palm', () => {
  const r = classifyGesture(makeHand());
  assert.equal(r.gesture, 'Open palm');
  assert.ok(r.confidence >= 0.75);
});

test('all fingers curled is recognised as Closed fist', () => {
  const lm = makeHand();
  foldAll(lm);
  lm[4] = { x: 0.36, y: 0.8 }; // thumb folded in
  const r = classifyGesture(lm);
  assert.equal(r.gesture, 'Closed fist');
});

test('extended thumb with curled fingers pointing up is Thumbs up', () => {
  const lm = makeHand();
  foldAll(lm);
  lm[4] = { x: 0.44, y: 0.58 }; // thumb up
  const r = classifyGesture(lm);
  assert.equal(r.gesture, 'Thumbs up');
});

test('extended thumb with curled fingers pointing down is Thumbs down', () => {
  const lm = makeHand();
  foldAll(lm);
  lm[3] = { x: 0.46, y: 0.93 };
  lm[4] = { x: 0.45, y: 0.99 };
  const r = classifyGesture(lm);
  assert.equal(r.gesture, 'Thumbs down');
});

test('index and middle extended with ring and pinky folded is a Peace sign', () => {
  const lm = makeHand();
  foldFinger(lm, 14);
  foldFinger(lm, 18);
  lm[4] = { x: 0.4, y: 0.74 }; // thumb out of the way
  lm[8] = { x: 0.42, y: 0.46 };
  lm[12] = { x: 0.58, y: 0.44 };
  const r = classifyGesture(lm);
  assert.equal(r.gesture, 'Peace sign');
});

test('only the index extended is recognised as Pointing', () => {
  const lm = makeHand();
  foldFinger(lm, 10);
  foldFinger(lm, 14);
  foldFinger(lm, 18);
  lm[4] = { x: 0.4, y: 0.76 };
  const r = classifyGesture(lm);
  assert.equal(r.gesture, 'Pointing');
});

test('too few landmarks yields None', () => {
  assert.equal(classifyGesture([{ x: 0, y: 0 }]).gesture, 'None');
});

test('GestureTracker requires a sustained vote before committing', () => {
  const tracker = new GestureTracker(20);
  const fist = makeHand();
  foldAll(fist);
  fist[4] = { x: 0.36, y: 0.8 };

  let last = null;
  for (let i = 0; i < 12; i += 1) last = tracker.push(fist, i * 80);
  assert.equal(last.gesture, 'Closed fist');
  assert.ok(last.confidence >= 0.5);
});

test('GestureTracker reports None when nothing is supplied', () => {
  const tracker = new GestureTracker();
  assert.equal(tracker.push(null, 0).gesture, 'None');
});
