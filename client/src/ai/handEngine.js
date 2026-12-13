/**
 * MediaPipe Hand Landmarker wrapper (video mode).
 */
import { HandLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

let handLandmarker = null;
let initPromise = null;

async function create(delegate) {
  const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

export function initHands() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      handLandmarker = await create('GPU');
    } catch {
      handLandmarker = await create('CPU');
    }
    return handLandmarker;
  })();
  return initPromise;
}

/**
 * Same strictly-increasing timestamp rule as poseEngine: VIDEO mode aborts
 * with "Packet timestamp mismatch" if a timestamp is ever repeated.
 */
let lastTimestamp = 0;

function nextTimestamp(timestampMs) {
  const base = Number.isFinite(timestampMs) ? timestampMs : 0;
  const ts = Math.max(base, lastTimestamp + 1);
  lastTimestamp = ts;
  return ts;
}

/** @returns {Array<{landmarks:Array, bbox:{x,y,w,h}, handedness:string}>} */
export function detectHands(source, timestampMs) {
  if (!handLandmarker) return [];
  // Bumped before the call so a throw still advances the sequence.
  const result = handLandmarker.detectForVideo(source, nextTimestamp(timestampMs));
  const hands = [];
  const list = result?.landmarks ?? [];
  const categories = result?.handedness ?? [];
  for (let i = 0; i < list.length; i += 1) {
    const lm = list[i];
    if (!lm || lm.length < 21) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of lm) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    hands.push({
      landmarks: lm,
      bbox: { x: minX, y: minY, w: Math.max(0.01, maxX - minX), h: Math.max(0.01, maxY - minY) },
      handedness: categories[i]?.[0]?.categoryName ?? 'Unknown',
    });
  }
  return hands;
}

export function handModelReady() {
  return Boolean(handLandmarker);
}
