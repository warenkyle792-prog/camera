/**
 * Gesture recognition from MediaPipe hand landmarks (21 points per hand).
 * All rules are geometric and run locally — no cloud calls.
 */
import { angleAt, RingBuffer, clamp } from './math.js';

export const HAND_LANDMARK = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
};

function d(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** A finger counts as extended when its tip is further from the wrist than its PIP joint. */
function fingerExtended(lm, tip, pip) {
  const wrist = lm[HAND_LANDMARK.WRIST];
  return d(lm[tip], wrist) > d(lm[pip], wrist) * 1.06;
}

function thumbExtended(lm) {
  const wrist = lm[HAND_LANDMARK.WRIST];
  return d(lm[HAND_LANDMARK.THUMB_TIP], wrist) > d(lm[HAND_LANDMARK.THUMB_IP], wrist) * 1.04;
}

function pinchAmount(lm, a, b) {
  // Normalised by hand size so it works at any distance from the camera.
  const span = d(lm[HAND_LANDMARK.WRIST], lm[HAND_LANDMARK.MIDDLE_MCP]) || 1;
  return d(lm[a], lm[b]) / span;
}

/** Classify a single hand from its landmarks. */
export function classifyGesture(lm) {
  if (!lm || lm.length < 21) return { gesture: 'None', confidence: 0 };

  const index = fingerExtended(lm, HAND_LANDMARK.INDEX_TIP, HAND_LANDMARK.INDEX_PIP);
  const middle = fingerExtended(lm, HAND_LANDMARK.MIDDLE_TIP, HAND_LANDMARK.MIDDLE_PIP);
  const ring = fingerExtended(lm, HAND_LANDMARK.RING_TIP, HAND_LANDMARK.RING_PIP);
  const pinky = fingerExtended(lm, HAND_LANDMARK.PINKY_TIP, HAND_LANDMARK.PINKY_PIP);
  const thumb = thumbExtended(lm);
  const extendedCount = [index, middle, ring, pinky].filter(Boolean).length;

  const wrist = lm[HAND_LANDMARK.WRIST];
  const thumbTip = lm[HAND_LANDMARK.THUMB_TIP];
  const mcp = lm[HAND_LANDMARK.MIDDLE_MCP];
  const pointingUp = thumbTip.y < wrist.y - d(wrist, mcp) * 0.35;
  const pointingDown = thumbTip.y > wrist.y + d(wrist, mcp) * 0.35;

  const handUp = wrist.y < mcp.y; // wrist above knuckles => hand upright

  if (extendedCount === 0 && !thumb) {
    return { gesture: 'Closed fist', confidence: 0.92 };
  }

  if (thumb && !index && !middle && !ring && !pinky) {
    if (pointingUp) return { gesture: 'Thumbs up', confidence: 0.93 };
    if (pointingDown) return { gesture: 'Thumbs down', confidence: 0.93 };
    // Thumb out sideways with a loose fist is still thumb-oriented.
    return { gesture: handUp ? 'Thumbs up' : 'Thumbs down', confidence: 0.7 };
  }

  if (index && middle && !ring && !pinky) {
    const spread = Math.abs(lm[HAND_LANDMARK.INDEX_TIP].x - lm[HAND_LANDMARK.MIDDLE_TIP].x);
    const span = d(wrist, mcp) || 1;
    if (spread > span * 0.35) return { gesture: 'Peace sign', confidence: clamp(0.7 + spread / span, 0.7, 0.95) };
  }

  if (index && !middle && !ring && !pinky) {
    return { gesture: 'Pointing', confidence: 0.9 };
  }

  if (index && middle && ring && pinky && thumb) {
    const openness = [index, middle, ring, pinky, thumb].filter(Boolean).length / 5;
    return { gesture: 'Open palm', confidence: clamp(0.75 + openness * 0.2, 0.75, 0.97) };
  }

  if (extendedCount >= 3) {
    return { gesture: 'Open palm', confidence: 0.72 };
  }

  if (pinchAmount(lm, HAND_LANDMARK.THUMB_TIP, HAND_LANDMARK.INDEX_TIP) < 0.35 && !middle) {
    return { gesture: 'Pointing', confidence: 0.6 };
  }

  return { gesture: 'None', confidence: 0.4 };
}

/**
 * Temporal gesture state: turns the per-frame label into a stable decision and
 * detects waving (open palm swinging side to side over a window).
 */
export class GestureTracker {
  constructor(windowFrames = 20) {
    this.buffer = new RingBuffer(windowFrames);
    this.wristBuffer = new RingBuffer(windowFrames);
    this.current = { gesture: 'None', confidence: 0 };
  }

  push(lm, t) {
    const frame = classifyGesture(lm);
    this.buffer.push(frame);
    if (lm && lm.length >= 21) this.wristBuffer.push({ t, x: lm[0].x, y: lm[0].y });

    const votes = new Map();
    for (const f of this.buffer.all) votes.set(f.gesture, (votes.get(f.gesture) ?? 0) + f.confidence);
    let best = 'None';
    let bestScore = 0;
    for (const [k, v] of votes) if (v > bestScore) [best, bestScore] = [k, v];
    const total = [...votes.values()].reduce((a, b) => a + b, 0) || 1;
    const confidence = bestScore / total;

    // Waving overrides a plain open palm when the wrist oscillates laterally.
    if (best === 'Open palm' || best === 'Raised hand') {
      const xs = this.wristBuffer.all.map((w) => w.x);
      if (xs.length >= 8) {
        const range = Math.max(...xs) - Math.min(...xs);
        let changes = 0;
        let prev = 0;
        for (let i = 1; i < xs.length; i += 1) {
          const s = Math.sign(xs[i] - xs[i - 1]);
          if (s !== 0 && prev !== 0 && s !== prev) changes += 1;
          if (s !== 0) prev = s;
        }
        if (range > 0.05 && changes >= 3) {
          this.current = { gesture: 'Waving', confidence: clamp(0.6 + range, 0.6, 0.97) };
          return this.current;
        }
      }
    }

    if (confidence < 0.5) {
      this.current = { gesture: 'None', confidence };
      return this.current;
    }
    this.current = { gesture: best, confidence };
    return this.current;
  }

  reset() {
    this.buffer.clear();
    this.wristBuffer.clear();
    this.current = { gesture: 'None', confidence: 0 };
  }
}

/** Elbow angle helper kept here so gesture + posture share one definition. */
export function elbowAngle(shoulder, elbow, wrist) {
  return angleAt(shoulder, elbow, wrist);
}
