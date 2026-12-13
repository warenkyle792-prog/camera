import test from 'node:test';
import assert from 'node:assert/strict';
import { MovementPredictor } from '../predictor.js';

test('predicts POSSIBLE STANDING UP from a rising hip trend while seated', () => {
  const p = new MovementPredictor();
  let prediction = null;
  // 14 frames: hips rise (y decreases) while seated
  for (let i = 0; i < 14; i += 1) {
    prediction = p.push({ t: i * 80, hipY: 0.55 - i * 0.01, activity: 'Sitting' });
  }
  assert.ok(prediction, 'expected a prediction');
  assert.equal(prediction.predicted_activity, 'POSSIBLE STANDING UP');
  assert.ok(prediction.confidence >= 0.55 && prediction.confidence <= 1);
  assert.ok(prediction.evidence.length > 0);
});

test('predicts hand raising from a rising wrist', () => {
  const p = new MovementPredictor();
  let prediction = null;
  for (let i = 0; i < 14; i += 1) {
    prediction = p.push({ t: i * 80, wristY: 0.7 - i * 0.02, activity: 'Standing' });
  }
  assert.ok(prediction);
  assert.equal(prediction.predicted_activity, 'GESTURE PREDICTION: HAND RAISING');
});

test('predicts APPROACHING CAMERA from a growing bounding box', () => {
  const p = new MovementPredictor();
  let prediction = null;
  for (let i = 0; i < 14; i += 1) {
    const area = 0.02 + i * 0.004;
    prediction = p.push({ t: i * 80, area, speed: 0.4, activity: 'Walking' });
  }
  assert.ok(prediction);
  assert.equal(prediction.predicted_activity, 'MOVEMENT: APPROACHING CAMERA');
});

test('no prediction is invented when there is not enough history', () => {
  const p = new MovementPredictor();
  assert.equal(p.push({ t: 0, hipY: 0.5, activity: 'Sitting' }), null);
  assert.equal(p.push({ t: 80, hipY: 0.49, activity: 'Sitting' }), null);
  assert.equal(p.lastPrediction, null);
});

test('a perfectly still seated person produces no prediction', () => {
  const p = new MovementPredictor();
  let prediction = null;
  for (let i = 0; i < 20; i += 1) {
    prediction = p.push({ t: i * 80, hipY: 0.55, activity: 'Sitting' });
  }
  assert.equal(prediction, null);
});

test('reset clears accumulated history', () => {
  const p = new MovementPredictor();
  for (let i = 0; i < 14; i += 1) p.push({ t: i * 80, hipY: 0.55 - i * 0.01, activity: 'Sitting' });
  assert.ok(p.lastPrediction);
  p.reset();
  assert.equal(p.lastPrediction, null);
  assert.equal(p.push({ t: 0, hipY: 0.5, activity: 'Sitting' }), null);
});
