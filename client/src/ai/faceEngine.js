/**
 * Facial detection, quality assessment and embedding extraction.
 *
 * Uses face-api.js (TinyFaceDetector + 68-point landmarks + 128-d
 * FaceRecognitionNet). Everything runs locally in the browser; embeddings are
 * only ever sent to the RADA backend over the authenticated API, never stored
 * in the browser and never exposed through a public endpoint.
 */
import * as faceapi from '@vladmandic/face-api';

const MODEL_BASE = '/models';

let modelsLoaded = false;
let loadPromise = null;
let scratch = null;

export function faceModelsReady() {
  return modelsLoaded;
}

export function loadFaceModels() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE);
    await faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_BASE);
    await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE);
    modelsLoaded = true;
    return true;
  })().catch((err) => {
    loadPromise = null;
    throw err;
  });
  return loadPromise;
}

function getScratch() {
  if (!scratch) scratch = document.createElement('canvas');
  return scratch;
}

/** Variance of the Laplacian — a standard sharpness measure. */
function sharpnessScore(ctx, w, h) {
  const { data } = ctx.getImageData(0, 0, w, h);
  const grey = new Float32Array(w * h);
  for (let i = 0, p = 0; i < grey.length; i += 1, p += 4) {
    grey[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const lap = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w];
      sum += lap;
      sumSq += lap * lap;
      n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  const variance = sumSq / n - mean * mean;
  // Empirically: blurred crops sit under ~40, sharp crops well over 150.
  return Math.max(0, Math.min(1, Math.sqrt(Math.max(0, variance)) / 60));
}

/** Eye aspect ratio from the 68-point scheme (used for blink/liveness cues). */
function eyeAspectRatio(lm) {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const left = (d(lm[37], lm[39]) + d(lm[38], lm[40])) / (2 * d(lm[36], lm[41]));
  const right = (d(lm[43], lm[45]) + d(lm[44], lm[46])) / (2 * d(lm[42], lm[47]));
  return (left + right) / 2;
}

function faceSizeScore(box, video) {
  const px = Math.max(box.width, box.height);
  const min = Math.min(video.videoWidth || 640, video.videoHeight || 480);
  return Math.max(0, Math.min(1, (px / (min * 0.28)) - 0.35));
}

/**
 * Detect every face in the current frame with descriptor + quality metrics.
 * @returns {Promise<Array>} detections in video-pixel coordinates
 */
export async function detectFaces(source) {
  if (!modelsLoaded) await loadFaceModels();
  const results = await faceapi
    .detectAllFaces(source, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.35 }))
    .withFaceLandmarks(true)
    .withFaceDescriptor();

  const vw = source.videoWidth || source.width || 640;
  const vh = source.videoHeight || source.height || 480;

  const canvas = getScratch();
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  return results.map((r) => {
    const box = r.detection.box;
    const videoLike = { videoWidth: vw, videoHeight: vh };

    // Sharpness on a small grayscale crop keeps this cheap on CPU.
    const cropW = Math.max(32, Math.min(96, Math.round(box.width)));
    const cropH = Math.max(32, Math.min(96, Math.round(box.height)));
    canvas.width = cropW;
    canvas.height = cropH;
    let sharp = 0;
    try {
      ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, cropW, cropH);
      sharp = sharpnessScore(ctx, cropW, cropH);
    } catch {
      sharp = 0;
    }

    const ear = r.landmarks ? eyeAspectRatio(r.landmarks.positions) : 0.3;
    const detector = r.detection.score;
    const size = faceSizeScore(box, videoLike);
    const quality = Math.max(
      0,
      Math.min(1, detector * 0.4 + size * 0.25 + sharp * 0.25 + Math.min(1, ear / 0.32) * 0.1)
    );

    return {
      box: { x: box.x / vw, y: box.y / vh, w: box.width / vw, h: box.height / vh },
      pixelBox: { x: box.x, y: box.y, w: box.width, h: box.height },
      score: detector,
      quality,
      ear,
      sharpness: sharp,
      descriptor: Array.from(r.descriptor),
      landmarks: r.landmarks.positions.map((p) => ({ x: p.x / vw, y: p.y / vh })),
    };
  });
}
