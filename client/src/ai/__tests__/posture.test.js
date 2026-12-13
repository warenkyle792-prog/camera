import test from 'node:test';
import assert from 'node:assert/strict';
import { PostureAnalyzer, classifyWindow, extractFeatures } from '../posture.js';

/** Build a 33-landmark pose from a compact joint specification. */
function pose(spec) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
  const set = (i, x, y) => {
    lm[i] = { x, y, z: 0, visibility: 0.9 };
  };
  set(0, spec.nose?.[0] ?? 0.5, spec.nose?.[1] ?? 0.1);
  set(11, spec.shoulderL[0], spec.shoulderL[1]);
  set(12, spec.shoulderR[0], spec.shoulderR[1]);
  set(13, spec.elbowL[0], spec.elbowL[1]);
  set(14, spec.elbowR[0], spec.elbowR[1]);
  set(15, spec.wristL[0], spec.wristL[1]);
  set(16, spec.wristR[0], spec.wristR[1]);
  set(23, spec.hipL[0], spec.hipL[1]);
  set(24, spec.hipR[0], spec.hipR[1]);
  set(25, spec.kneeL[0], spec.kneeL[1]);
  set(26, spec.kneeR[0], spec.kneeR[1]);
  set(27, spec.ankleL[0], spec.ankleL[1]);
  set(28, spec.ankleR[0], spec.ankleR[1]);
  return lm;
}

const STANDING = {
  nose: [0.5, 0.1],
  shoulderL: [0.45, 0.22], shoulderR: [0.55, 0.22],
  elbowL: [0.4, 0.34], elbowR: [0.6, 0.34],
  wristL: [0.38, 0.46], wristR: [0.62, 0.46],
  hipL: [0.46, 0.48], hipR: [0.54, 0.48],
  kneeL: [0.46, 0.7], kneeR: [0.54, 0.7],
  ankleL: [0.46, 0.92], ankleR: [0.54, 0.92],
};

// Seated: hips drop to roughly knee height (front-facing projection).
const SITTING = {
  nose: [0.5, 0.12],
  shoulderL: [0.45, 0.25], shoulderR: [0.55, 0.25],
  elbowL: [0.4, 0.37], elbowR: [0.6, 0.37],
  wristL: [0.4, 0.49], wristR: [0.6, 0.49],
  hipL: [0.44, 0.55], hipR: [0.56, 0.55],
  kneeL: [0.43, 0.6], kneeR: [0.57, 0.6],
  ankleL: [0.43, 0.85], ankleR: [0.57, 0.85],
};

// Bending forward: shoulders move down toward the hips.
const BENDING = {
  nose: [0.5, 0.3],
  shoulderL: [0.46, 0.36], shoulderR: [0.54, 0.36],
  elbowL: [0.44, 0.44], elbowR: [0.56, 0.44],
  wristL: [0.43, 0.52], wristR: [0.57, 0.52],
  hipL: [0.46, 0.5], hipR: [0.54, 0.5],
  kneeL: [0.46, 0.72], kneeR: [0.54, 0.72],
  ankleL: [0.46, 0.93], ankleR: [0.54, 0.93],
};

const RAISED_HAND = {
  ...STANDING,
  wristL: [0.34, 0.05],
  elbowL: [0.38, 0.15],
};

function windowOf(spec, n = 14, speed = 0, drift = 0) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const lm = pose(spec);
    if (drift) for (const p of lm) p.x += drift * i;
    out.push({
      t: i * 80,
      landmarks: lm,
      bbox: { x: 0.4, y: 0.08, w: 0.2, h: 0.86 },
      speed,
    });
  }
  return out;
}

test('extractFeatures requires both shoulders and both hips', () => {
  const lm = pose(STANDING);
  lm[23] = { ...lm[23], visibility: 0.1 };
  assert.equal(extractFeatures({ landmarks: lm, bbox: { x: 0, y: 0, w: 1, h: 1 } }), null);
});

test('a still upright person is classified as Stationary', () => {
  const features = windowOf(STANDING).map((s) => extractFeatures(s));
  const r = classifyWindow(features);
  assert.equal(r.activity, 'Stationary');
  assert.ok(r.confidence >= 0.55, `confidence too low: ${r.confidence}`);
});

test('a person whose hips sit at knee height is classified as Sitting', () => {
  const features = windowOf(SITTING).map((s) => extractFeatures(s));
  const r = classifyWindow(features);
  assert.equal(r.activity, 'Sitting');
  assert.ok(r.confidence >= 0.55);
});

test('a forward-folded torso is classified as Bending', () => {
  const features = windowOf(BENDING).map((s) => extractFeatures(s));
  const r = classifyWindow(features);
  assert.equal(r.activity, 'Bending');
});

test('a wrist held above the shoulder is classified as Raising a hand', () => {
  const features = windowOf(RAISED_HAND).map((s) => extractFeatures(s));
  const r = classifyWindow(features);
  assert.equal(r.activity, 'Raising a hand');
});

test('cyclic leg motion with forward drift is classified as Walking', () => {
  const samples = windowOf(STANDING, 20, 0.6, 0.01);
  // alternate knee flexion so the legs visibly swing
  samples.forEach((s, i) => {
    const phase = i % 2 === 0 ? 0 : 1;
    s.landmarks[25] = { x: 0.46, y: phase ? 0.66 : 0.7, z: 0, visibility: 0.9 };
    s.landmarks[26] = { x: 0.54, y: phase ? 0.7 : 0.66, z: 0, visibility: 0.9 };
    s.landmarks[27] = { x: phase ? 0.42 : 0.5, y: 0.92, z: 0, visibility: 0.9 };
    s.landmarks[28] = { x: phase ? 0.5 : 0.58, y: 0.92, z: 0, visibility: 0.9 };
  });
  const features = samples.map((s) => extractFeatures(s));
  const r = classifyWindow(features);
  assert.equal(r.activity, 'Walking');
});

test('too few frames never produces a confident classification', () => {
  const features = windowOf(STANDING, 2).map((s) => extractFeatures(s));
  const r = classifyWindow(features);
  assert.equal(r.activity, 'Unknown');
  assert.equal(r.confidence, 0);
});

test('PostureAnalyzer accumulates a window across pushes', () => {
  const a = new PostureAnalyzer(24);
  assert.equal(a.classify().activity, 'Unknown');
  for (const s of windowOf(SITTING, 10)) a.push(s);
  assert.equal(a.classify().activity, 'Sitting');
  assert.equal(a.frameCount, 10);
  a.reset();
  assert.equal(a.frameCount, 0);
});
