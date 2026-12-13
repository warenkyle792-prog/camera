/**
 * MediaPipe Pose Landmarker wrapper (multi-person, video mode).
 * Models and wasm binaries are served from this origin — no cloud calls.
 */
import { PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

let poseLandmarker = null;
let initPromise = null;

async function create(delegate) {
  const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  return PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task', delegate },
    runningMode: 'VIDEO',
    numPoses: 6,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

/** Load (once) the pose model. Tries GPU first, falls back to CPU. */
export function initPose() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      poseLandmarker = await create('GPU');
    } catch {
      poseLandmarker = await create('CPU');
    }
    return poseLandmarker;
  })();
  return initPromise;
}

/**
 * @param {HTMLVideoElement|HTMLCanvasElement} source
 * @param {number} timestampMs monotonic timestamp required by VIDEO mode
 * @returns {Array<{landmarks:Array, worldLandmarks:Array, bbox:{x,y,w,h}}>}
 */
export function detectPoses(source, timestampMs) {
  if (!poseLandmarker) return [];
  const result = poseLandmarker.detectForVideo(source, timestampMs);
  const poses = [];
  const list = result?.landmarks ?? [];
  for (let i = 0; i < list.length; i += 1) {
    const lm = list[i];
    if (!lm || lm.length === 0) continue;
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
    const w = Math.max(0.01, maxX - minX);
    const h = Math.max(0.01, maxY - minY);
    poses.push({
      landmarks: lm,
      bbox: { x: minX, y: minY, w, h },
    });
  }
  return poses;
}

export function poseModelReady() {
  return Boolean(poseLandmarker);
}
