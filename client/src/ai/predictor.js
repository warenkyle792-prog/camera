/**
 * Short-horizon movement prediction.
 *
 * Predictions are produced ONLY from observed temporal evidence — a minimum
 * number of frames, a minimum trend magnitude and a minimum confidence. When
 * there is not enough information the engine returns `null` rather than
 * inventing a prediction. A prediction is always labelled separately from a
 * confirmed activity.
 */
import { RingBuffer, slope, clamp } from './math.js';

const MIN_FRAMES = 8;
const MIN_CONFIDENCE = 0.55;

export class MovementPredictor {
  constructor(windowFrames = 20) {
    this.hipY = new RingBuffer(windowFrames);
    this.kneeAngle = new RingBuffer(windowFrames);
    this.wristY = new RingBuffer(windowFrames);
    this.area = new RingBuffer(windowFrames);
    this.speed = new RingBuffer(windowFrames);
    this.activity = 'Unknown';
    this.lastPrediction = null;
  }

  /**
   * @param {object} obs  {t, hipY, kneeAngle, wristY, area, speed, activity}
   */
  push(obs) {
    if (obs.hipY != null) this.hipY.push(obs.hipY);
    if (obs.kneeAngle != null) this.kneeAngle.push(obs.kneeAngle);
    if (obs.wristY != null) this.wristY.push(obs.wristY);
    if (obs.area != null) this.area.push(obs.area);
    if (obs.speed != null) this.speed.push(obs.speed);
    this.activity = obs.activity ?? this.activity;
    return this.evaluate();
  }

  evaluate() {
    const candidates = [];

    // (A) sitting -> standing: hips rising while knees straighten
    const hips = this.hipY.all;
    if (this.activity === 'Sitting' && hips.length >= MIN_FRAMES) {
      // y decreases as the person rises (image coordinates).
      const recent = hips.slice(-Math.min(hips.length, 12));
      const rise = slope(recent);
      const knees = this.kneeAngle.all.slice(-12);
      const kneeStraightening = knees.length >= 4 ? knees[knees.length - 1] - knees[0] : 0;
      if (rise < -0.006 || kneeStraightening > 8) {
        const magnitude = Math.min(1, Math.abs(rise) / 0.03 + kneeStraightening / 40);
        candidates.push({
          predicted_activity: 'POSSIBLE STANDING UP',
          kind: 'posture_transition',
          confidence: clamp(0.5 + magnitude * 0.45, 0, 0.95),
          evidence: `hip height trend ${(rise * 1000).toFixed(1)} units/frame, knee angle ${kneeStraightening > 0 ? '+' : ''}${kneeStraightening.toFixed(0)}°`,
        });
      }
    }

    // (B) sitting -> remaining seated is NOT predicted; instead predict
    // "WALKING" when a seated person's legs start cycling.
    if (this.activity === 'Sitting' && this.speed.length >= MIN_FRAMES) {
      const sp = this.speed.all.slice(-8);
      if (sp.length >= 6 && slope(sp) > 0.05 && sp[sp.length - 1] > 0.3) {
        candidates.push({
          predicted_activity: 'POSSIBLE STANDING UP',
          kind: 'posture_transition',
          confidence: clamp(0.5 + slope(sp), 0, 0.9),
          evidence: 'motion increasing from a seated pose',
        });
      }
    }

    // (C) arm beginning to rise
    const wrists = this.wristY.all;
    if (wrists.length >= MIN_FRAMES) {
      const recent = wrists.slice(-10);
      const rise = slope(recent);
      if (rise < -0.01) {
        candidates.push({
          predicted_activity: 'GESTURE PREDICTION: HAND RAISING',
          kind: 'gesture_transition',
          confidence: clamp(0.5 + Math.min(0.45, Math.abs(rise) * 12), 0, 0.93),
          evidence: `wrist rising ${(Math.abs(rise) * 1000).toFixed(1)} units/frame`,
        });
      }
    }

    // (D) moving toward / away from camera
    const areas = this.area.all;
    if (areas.length >= MIN_FRAMES) {
      const recent = areas.slice(-Math.min(areas.length, 14));
      const rel = slope(recent.map((a) => a / (recent[0] || 1)));
      const sp = this.speed.all.slice(-8);
      const meanSpeed = sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : 0;
      if (rel > 0.02 && meanSpeed > 0.12) {
        candidates.push({
          predicted_activity: 'MOVEMENT: APPROACHING CAMERA',
          kind: 'movement',
          confidence: clamp(0.55 + rel * 6, 0, 0.94),
          evidence: `bounding box expanding ${(rel * 100).toFixed(1)}% per frame`,
        });
      } else if (rel < -0.02 && meanSpeed > 0.1) {
        candidates.push({
          predicted_activity: 'MOVEMENT: MOVING AWAY',
          kind: 'movement',
          confidence: clamp(0.55 + Math.abs(rel) * 6, 0, 0.94),
          evidence: `bounding box shrinking ${Math.abs(rel * 100).toFixed(1)}% per frame`,
        });
      }
    }

    const viable = candidates
      .filter((c) => c.confidence >= MIN_CONFIDENCE)
      .sort((a, b) => b.confidence - a.confidence);

    if (!viable.length) {
      this.lastPrediction = null;
      return null;
    }

    const best = viable[0];
    // Suppress a prediction that simply restates the confirmed activity.
    if (this.activity !== 'Unknown' && best.predicted_activity.replace(/^POSSIBLE |^GESTURE PREDICTION: |^MOVEMENT: /, '').toLowerCase().includes(this.activity.toLowerCase())) {
      this.lastPrediction = null;
      return null;
    }

    this.lastPrediction = { ...best, at: performance.now() };
    return this.lastPrediction;
  }

  reset() {
    this.hipY.clear();
    this.kneeAngle.clear();
    this.wristY.clear();
    this.area.clear();
    this.speed.clear();
    this.activity = 'Unknown';
    this.lastPrediction = null;
  }
}
