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

/**
 * tf.js picks its highest-priority backend asynchronously, and any tensor
 * operation — loading a model performs many — throws
 * `The highest priority backend 'wasm' has not yet been initialized. Make sure
 * to await tf.ready() ...` until that initialisation has settled. That is the
 * exact error face enrolment used to surface.
 *
 * `ready()` is awaited first so the already-selected backend gets its chance;
 * if it still cannot come up we walk the fallbacks explicitly rather than
 * leaving the engine half-initialised.
 */
async function ensureTfReady() {
  const tf = faceapi.tf;
  const current = () => {
    try {
      return tf.getBackend();
    } catch {
      return null;
    }
  };

  try {
    await tf.ready();
    if (current()) return current();
  } catch {
    // the preferred backend failed to start — pick another one below
  }

  for (const name of ['wasm', 'webgl', 'cpu']) {
    try {
      if (await tf.setBackend(name)) {
        await tf.ready();
        if (current()) return name;
      }
    } catch {
      // unavailable in this browser — try the next backend
    }
  }

  throw new Error('TensorFlow.js could not start any backend (tried wasm, webgl and cpu)');
}

/**
 * Point the bundled tf.js at the wasm binaries we ship in `public/tfjs`.
 *
 * The face-api bundle carries no CDN URL, so without this the backend resolves
 * them relative to the built script (`/assets/tfjs-backend-wasm*.wasm`), which
 * does not exist — the wasm backend could never initialise. The binaries in
 * `public/tfjs` are the exact 4.22.0 build that `@vladmandic/face-api` bundles.
 *
 * Must run before `tf.ready()` / `tf.setBackend()`: afterwards tf.js refuses
 * to change the path.
 */
function configureWasmPaths() {
  // `setWasmPaths` is exported both directly and on the bundled `tf`
  // namespace depending on the build — accept either.
  for (const owner of [faceapi.tf, faceapi]) {
    try {
      if (owner && typeof owner.setWasmPaths === 'function') {
        owner.setWasmPaths('/tfjs/');
        return;
      }
    } catch {
      // already initialised, or a build without the export — ensureTfReady()
      // will fall back to another backend
    }
  }
}

export function loadFaceModels() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    configureWasmPaths();
    await ensureTfReady();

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
