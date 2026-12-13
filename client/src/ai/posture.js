/**
 * Body-position recognition.
 *
 * Classification is ALWAYS performed over a sliding window of recent frames
 * (default ~1.4 s), never on a single frame. Each sample carries the pose
 * landmarks for one tracked person plus the frame timestamp.
 */
import {
  angleAt,
  torsoAngle,
  midpoint,
  slope,
  RingBuffer,
  clamp,
} from './math.js';

export const POSE_LANDMARK = {
  NOSE: 0,
  LEFT_EYE: 2,
  RIGHT_EYE: 5,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
};

const MIN_VISIBILITY = 0.35;

function pick(landmarks, index) {
  const p = landmarks[index];
  if (!p) return null;
  if (p.visibility != null && p.visibility < MIN_VISIBILITY) return null;
  return p;
}

function avgVisible(landmarks, indices) {
  const pts = indices.map((i) => pick(landmarks, i)).filter(Boolean);
  if (pts.length === 0) return null;
  return {
    x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
    y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
    n: pts.length,
  };
}

/** Extract the geometric features used by every rule below. */
export function extractFeatures(sample) {
  const lm = sample.landmarks;
  if (!lm || lm.length < 33) return null;

  const shoulderL = pick(lm, POSE_LANDMARK.LEFT_SHOULDER);
  const shoulderR = pick(lm, POSE_LANDMARK.RIGHT_SHOULDER);
  const hipL = pick(lm, POSE_LANDMARK.LEFT_HIP);
  const hipR = pick(lm, POSE_LANDMARK.RIGHT_HIP);
  const shoulderMid = shoulderL && shoulderR ? midpoint(shoulderL, shoulderR) : null;
  const hipMid = hipL && hipR ? midpoint(hipL, hipR) : null;
  if (!shoulderMid || !hipMid) return null;

  const kneeL = pick(lm, POSE_LANDMARK.LEFT_KNEE);
  const kneeR = pick(lm, POSE_LANDMARK.RIGHT_KNEE);
  const ankleL = pick(lm, POSE_LANDMARK.LEFT_ANKLE);
  const ankleR = pick(lm, POSE_LANDMARK.RIGHT_ANKLE);
  const kneeMid = kneeL && kneeR ? midpoint(kneeL, kneeR) : null;
  const ankleMid = ankleL && ankleR ? midpoint(ankleL, ankleR) : null;

  const wristL = pick(lm, POSE_LANDMARK.LEFT_WRIST);
  const wristR = pick(lm, POSE_LANDMARK.RIGHT_WRIST);
  const elbowL = pick(lm, POSE_LANDMARK.LEFT_ELBOW);
  const elbowR = pick(lm, POSE_LANDMARK.RIGHT_ELBOW);

  const torsoLen = Math.hypot(shoulderMid.x - hipMid.x, shoulderMid.y - hipMid.y) || 1e-6;
  const lowerBodyLen = ankleMid ? Math.hypot(hipMid.x - ankleMid.x, hipMid.y - ankleMid.y) || 1e-6 : null;
  const kneeAngleL = kneeL && ankleL && hipL ? angleAt(hipL, kneeL, ankleL) : null;
  const kneeAngleR = kneeR && ankleR && hipR ? angleAt(hipR, kneeR, ankleR) : null;
  const kneeAngles = [kneeAngleL, kneeAngleR].filter((v) => v != null);
  const kneeAngle = kneeAngles.length ? kneeAngles.reduce((a, b) => a + b) / kneeAngles.length : null;

  const hipDrop = kneeMid ? (kneeMid.y - hipMid.y) / torsoLen : null;
  const lean = torsoAngle(shoulderMid, hipMid);

  // +1 when the person faces one way, -1 when their shoulder line flips.
  const shoulderLine = Math.atan2(shoulderR.y - shoulderL.y, shoulderR.x - shoulderL.x);

  const raisedLeft = Boolean(wristL && shoulderL && wristL.y < shoulderL.y - torsoLen * 0.08);
  const raisedRight = Boolean(wristR && shoulderR && wristR.y < shoulderR.y - torsoLen * 0.08);

  const elbowAngles = [];
  if (elbowL && shoulderL && wristL) elbowAngles.push(angleAt(shoulderL, elbowL, wristL));
  if (elbowR && shoulderR && wristR) elbowAngles.push(angleAt(shoulderR, elbowR, wristR));
  const elbowAngle = elbowAngles.length ? elbowAngles.reduce((a, b) => a + b) / elbowAngles.length : null;

  const bbox = sample.bbox;
  const headTop = bbox ? bbox.y : Math.min(shoulderL?.y ?? 1, shoulderR?.y ?? 1) - torsoLen * 0.35;

  return {
    t: sample.t,
    shoulderMid,
    hipMid,
    kneeMid,
    ankleMid,
    wristL,
    wristR,
    torsoLen,
    // Torso length relative to the hips-to-ankles distance. A front-facing
    // forward bend compresses the projected torso without changing its angle.
    torsoRatio: lowerBodyLen ? torsoLen / lowerBodyLen : null,
    kneeAngle,
    hipDrop,
    lean,
    shoulderLine,
    raisedLeft,
    raisedRight,
    elbowAngle,
    bbox,
    area: bbox ? bbox.w * bbox.h : null,
    headTop,
    speed: sample.speed ?? 0,
  };
}

/**
 * Classify a window of feature samples.
 * @returns {{activity:string, confidence:number, evidence:string}}
 */
export function classifyWindow(features) {
  const n = features.length;
  if (n === 0) return { activity: 'Unknown', confidence: 0, evidence: 'no data' };
  if (n < 4) return { activity: 'Unknown', confidence: 0, evidence: 'insufficient frames' };

  const recent = features.slice(Math.max(0, n - Math.min(n, 12)));
  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const mean = (sel) => {
    const vals = recent.map(sel).filter((v) => v != null && Number.isFinite(v));
    return vals.length ? avg(vals) : null;
  };

  const kneeAngle = mean((f) => f.kneeAngle);
  const hipDrop = mean((f) => f.hipDrop);
  const lean = mean((f) => f.lean);
  const speed = mean((f) => f.speed);
  const raisedL = recent.filter((f) => f.raisedLeft).length / recent.length;
  const raisedR = recent.filter((f) => f.raisedRight).length / recent.length;
  const raised = Math.max(raisedL, raisedR);

  const wristXs = recent.map((f) => (f.raisedLeft ? f.wristL?.x : f.wristR?.x)).filter((v) => v != null);
  const wristSwing = swingAmplitude(wristXs);
  const wristDirChanges = directionChanges(wristXs);

  const kneeSeries = recent.map((f) => f.kneeAngle).filter((v) => v != null);
  const kneeVariability = stdDev(kneeSeries);

  const ankleXs = recent.map((f) => f.ankleMid?.x).filter((v) => v != null);
  const ankleYs = recent.map((f) => f.ankleMid?.y).filter((v) => v != null);
  const footSwing = ankleXs.length > 4 ? Math.max(...ankleXs) - Math.min(...ankleXs) : 0;
  const footBounce = ankleYs.length > 4 ? stdDev(ankleYs) : 0;
  const hipSpeed = mean((f) => f.speed);
  const locomotion =
    hipSpeed > 0.32 || footSwing > 0.11 || (footBounce > 0.028 && kneeVariability > 5);

  const shoulderSeries = recent.map((f) => f.shoulderLine);
  const turnDelta = Math.abs(wrappedDelta(shoulderSeries[0], shoulderSeries[shoulderSeries.length - 1]));
  const areaSeries = recent.map((f) => f.area).filter((v) => v != null);
  const areaTrend = areaSeries.length > 4 ? slope(normalise(areaSeries)) : 0;

  // ---- hand-raising / waving (checked first: they are transient) ----
  if (raised >= 0.6 && wristSwing > 0.035 && wristDirChanges >= 3) {
    return { activity: 'Waving', confidence: clamp(raised, 0.5, 0.98), evidence: 'raised hand with lateral swing' };
  }
  if (raised >= 0.6) {
    return { activity: 'Raising a hand', confidence: clamp(raised, 0.5, 0.97), evidence: 'wrist above shoulder' };
  }

  // ---- locomotion ----
  // Primary signal is the hip-to-knee relationship: when seated or crouched the
  // hip drops toward the knee line, which is far more reliable in a front-facing
  // 2D view than the projected knee angle (the thigh points at the camera).
  const clearlySeated = hipDrop != null && hipDrop < 0.5;
  if (!clearlySeated && locomotion) {
    if (hipSpeed > 1.9 && kneeVariability > 14) {
      return {
        activity: 'Running',
        confidence: clamp(0.55 + hipSpeed / 8, 0.55, 0.96),
        evidence: 'high hip velocity with large knee flexion swing',
      };
    }
    return {
      activity: 'Walking',
      confidence: clamp(
        0.55 + Math.min(hipSpeed, 2) / 6 + Math.min(footSwing, 0.3) / 3,
        0.55,
        0.95
      ),
      evidence: `cyclic leg motion (foot swing ${(footSwing * 100).toFixed(0)}%, knee variation ${kneeVariability.toFixed(0)}°)`,
    };
  }

  // ---- deep flexion (hips at or below the knee line) ----
  if (hipDrop != null && hipDrop < 0.28 && kneeAngle != null && kneeAngle < 120) {
    return {
      activity: 'Crouching',
      confidence: clamp(0.6 + (0.28 - hipDrop) + (120 - kneeAngle) / 200, 0.55, 0.95),
      evidence: `hip line ${(hipDrop * 100).toFixed(0)}% of torso below shoulders with ${kneeAngle.toFixed(0)}° knees`,
    };
  }

  // ---- seated ----
  if (hipDrop != null && hipDrop < 0.55) {
    const bonus = kneeAngle != null && kneeAngle < 150 ? 0.12 : 0;
    return {
      activity: 'Sitting',
      confidence: clamp(0.62 + (0.55 - hipDrop) * 0.7 + bonus, 0.55, 0.97),
      evidence: `hip line only ${hipDrop.toFixed(2)}× torso length above the knees`,
    };
  }

  // ---- turning ----
  if (turnDelta > (35 * Math.PI) / 180 && hipSpeed < 0.6) {
    return { activity: 'Turning', confidence: clamp(0.55 + turnDelta / Math.PI, 0.55, 0.92), evidence: 'shoulder line rotated across the window' };
  }

  // ---- torso inclination / compression ----
  const torsoRatio = mean((f) => f.torsoRatio);
  if ((torsoRatio != null && torsoRatio < 0.42 && (hipDrop == null || hipDrop > 0.5)) || lean > 45) {
    return {
      activity: 'Bending',
      confidence: clamp(
        0.6 + (lean > 45 ? (lean - 45) / 90 : (0.42 - torsoRatio) * 1.4),
        0.55,
        0.95
      ),
      evidence:
        lean > 45
          ? `torso inclined ${lean.toFixed(0)}° from vertical`
          : `projected torso compressed to ${(torsoRatio * 100).toFixed(0)}% of the leg length`,
    };
  }
  if (lean > 16 && hipSpeed < 0.35) {
    return { activity: 'Leaning', confidence: clamp(0.55 + (lean - 16) / 70, 0.55, 0.9), evidence: `torso inclined ${lean.toFixed(0)}° from vertical` };
  }

  // ---- quiet standing ----
  if (kneeAngle != null && hipDrop != null && kneeAngle > 152 && hipDrop > 0.75) {
    if (hipSpeed < 0.14) {
      return { activity: 'Stationary', confidence: clamp(0.6 + (0.14 - hipSpeed) * 2.5, 0.55, 0.95), evidence: 'upright, locked knees, negligible motion' };
    }
    return { activity: 'Standing', confidence: clamp(0.6 + areaTrend * 0, 0.55, 0.95), evidence: 'upright posture with extended legs' };
  }

  if (hipSpeed < 0.14 && kneeAngle != null && kneeAngle > 145) {
    return { activity: 'Stationary', confidence: clamp(0.55 + (0.14 - hipSpeed) * 2, 0.5, 0.9), evidence: 'negligible motion' };
  }

  return {
    activity: speed > 0.3 ? 'Walking' : 'Standing',
    confidence: 0.5,
    evidence: 'partial evidence; posture not decisive',
  };
}

function normalise(arr) {
  const min = Math.min(...arr);
  const max = Math.max(...arr);
  const span = max - min || 1;
  return arr.map((v) => (v - min) / span);
}

function stdDev(arr) {
  if (arr.length < 2) return 0;
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length);
}

function swingAmplitude(xs) {
  if (xs.length < 4) return 0;
  return Math.max(...xs) - Math.min(...xs);
}

function directionChanges(xs) {
  let changes = 0;
  let prevSign = 0;
  for (let i = 1; i < xs.length; i += 1) {
    const d = xs[i] - xs[i - 1];
    if (Math.abs(d) < 1e-4) continue;
    const sign = Math.sign(d);
    if (prevSign !== 0 && sign !== prevSign) changes += 1;
    prevSign = sign;
  }
  return changes;
}

function wrappedDelta(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Per-track temporal posture state. */
export class PostureAnalyzer {
  constructor(windowFrames = 24) {
    this.buffer = new RingBuffer(windowFrames);
  }

  /** @param sample {{t:number, landmarks:Array, bbox:object, speed:number}} */
  push(sample) {
    const features = extractFeatures(sample);
    if (!features) return null;
    this.buffer.push(features);
    return this.classify();
  }

  classify() {
    return classifyWindow(this.buffer.all);
  }

  get frameCount() {
    return this.buffer.length;
  }

  reset() {
    this.buffer.clear();
  }
}
