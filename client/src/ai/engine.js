/**
 * RADA vision engine — orchestrates detection, tracking, recognition,
 * posture, gesture, movement analysis and prediction for every visible person.
 *
 * Everything runs locally in the browser. The only network calls are the
 * authenticated RADA API requests that match a face against server-held
 * encrypted templates and that append events to the activity history.
 */
import { loadFaceModels, detectFaces } from './faceEngine.js';
import { initPose, detectPoses } from './poseEngine.js';
import { initHands, detectHands } from './handEngine.js';
import { MultiPersonTracker } from './tracker.js';
import { PostureAnalyzer } from './posture.js';
import { GestureTracker } from './gestures.js';
import { MovementAnalyzer } from './movement.js';
import { MovementPredictor } from './predictor.js';
import { bboxCenter, dist2d } from './math.js';
import { drawOverlay } from './draw.js';
import { api } from '../lib/api.js';

const VERIFY_INTERVAL_MS = 1200;
const IDENTITY_TTL_MS = 25_000;
/** Tracked this long with no match at all → report NOT VERIFIED on screen. */
const UNKNOWN_GRACE_MS = 4000;
/** Keep the last good result briefly when a single frame's inference throws. */
const STALE_RESULT_MS = 600;
const ACTIVITY_LOG_GAP_MS = 6000;
const PREDICTION_LOG_GAP_MS = 9000;
const ACTIVITY_FLUSH_MS = 1500;

const DEFAULT_SETTINGS = {
  'processing.target_fps': 12,
  'processing.width': 640,
  'processing.height': 480,
  'recognition.min_face_px': 80,
};

function newPersonState(id) {
  return {
    id,
    firstSeenAt: 0,
    bbox: { x: 0, y: 0, w: 0, h: 0 },
    landmarks: null,
    headAnchor: null,
    hands: [],
    faceBox: null,
    identity: { status: 'pending', employee: null, score: null, at: 0 },
    activity: 'Unknown',
    activityConfidence: 0,
    activityStartedAt: 0,
    movement: 'Stationary',
    movementConfidence: 0,
    gesture: 'None',
    gestureConfidence: 0,
    prediction: null,
    posture: new PostureAnalyzer(),
    gestureTracker: new GestureTracker(),
    movementAnalyzer: new MovementAnalyzer(),
    predictor: new MovementPredictor(),
    lastVerifyAt: 0,
    lastActivityLogAt: 0,
    lastLoggedActivity: null,
    lastPredictionLogAt: 0,
    lastLoggedPrediction: null,
    liveness: { frames: 0, blinks: 0, lastEar: 0.3, staticFrames: 0, suspect: false },
  };
}

export class VisionEngine {
  constructor({ video, canvas, onStatus, onPeople }) {
    this.video = video;
    this.streamOwned = true;
    this.canvas = canvas;
    this.onStatus = onStatus ?? (() => {});
    this.onPeople = onPeople ?? (() => {});
    this.settings = { ...DEFAULT_SETTINGS };
    this.sessionId = `s-${Math.random().toString(36).slice(2, 10)}`;
    this.cameraId = null;

    this.stream = null;
    this.running = false;
    this.busy = false;
    this.raf = 0;
    this.frameCount = 0;
    this.lastTick = 0;
    this.lastFlush = 0;
    this.fps = 0;
    this.fpsWindow = [];

    this.people = new Map();
    this.tracker = new MultiPersonTracker({ maxAge: 25 });
    this.pendingActivities = [];
    this.pendingPredictions = [];
    this.modelProgress = { face: 'idle', pose: 'idle', hands: 'idle' };
    this.aiState = 'idle';
    this.lastError = null;
    this.workCanvas = null;
    this.workCtx = null;
    this.lastFaces = [];
    this.lastHands = [];
    this.lastPoses = [];
    this.lastPoseAt = 0;
    this.lastHandsAt = 0;
    this.faceFrameDivider = 2;
    this.handFrameDivider = 2;
  }

  /* ------------------------------------------------------------------ */
  /* models                                                              */
  /* ------------------------------------------------------------------ */

  async prepare(onProgress) {
    const steps = [
      ['face', async () => {
        await loadFaceModels();
      }],
      ['pose', async () => {
        await initPose();
      }],
      ['hands', async () => {
        await initHands();
      }],
    ];
    for (const [key, run] of steps) {
      this.modelProgress[key] = 'loading';
      onProgress?.({ ...this.modelProgress });
      try {
        await run();
        this.modelProgress[key] = 'ready';
      } catch (err) {
        this.modelProgress[key] = 'error';
        this.lastError = `${key} model failed to load: ${err.message}`;
        throw err;
      } finally {
        onProgress?.({ ...this.modelProgress });
      }
    }
    this.aiState = 'ready';
    onProgress?.({ ...this.modelProgress });
  }

  /* ------------------------------------------------------------------ */
  /* camera                                                              */
  /* ------------------------------------------------------------------ */

  async startCamera(deviceId) {
    this.stopCamera();
    this.streamOwned = true;
    const constraints = {
      audio: false,
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }
        : { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      // Fall back to any camera if the exact device is unavailable.
      if (deviceId) {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        });
      } else {
        throw err;
      }
    }
    this.video.srcObject = this.stream;
    await new Promise((resolve) => {
      const onMeta = () => {
        this.video.removeEventListener('loadedmetadata', onMeta);
        resolve();
      };
      this.video.addEventListener('loadedmetadata', onMeta);
      if (this.video.readyState >= 1) resolve();
    });
    await this.video.play().catch(() => {});
    this.onStatus({ camera: 'active', ai: this.aiState, fps: 0 });
    return true;
  }

  /**
   * Feed the pipeline from a stream this app does not own — the phone's
   * WebRTC track. Unlike `startCamera`, stopping the engine must NOT stop
   * these tracks: they belong to the peer connection.
   */
  async attachStream(stream) {
    this.stopCamera();
    this.stream = stream;
    this.streamOwned = false;
    this.video.srcObject = stream;
    await new Promise((resolve) => {
      const onMeta = () => {
        this.video.removeEventListener('loadedmetadata', onMeta);
        resolve();
      };
      this.video.addEventListener('loadedmetadata', onMeta);
      if (this.video.readyState >= 1) resolve();
    });
    await this.video.play().catch(() => {});
    this.onStatus({ camera: 'active', ai: this.aiState, fps: 0 });
    return true;
  }

  stopCamera() {
    if (this.stream && this.streamOwned !== false) {
      for (const track of this.stream.getTracks()) track.stop();
    }
    this.stream = null;
    this.streamOwned = true;
    if (this.video) this.video.srcObject = null;
    this.onStatus({ camera: 'inactive', ai: this.aiState, fps: 0 });
  }

  /* ------------------------------------------------------------------ */
  /* main loop                                                           */
  /* ------------------------------------------------------------------ */

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTick = performance.now();
    const loop = (ts) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.tick(ts);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.stopCamera();
    this.onStatus({ camera: 'inactive', ai: 'idle', fps: 0 });
  }

  setSettings(partial) {
    this.settings = { ...this.settings, ...partial };
  }

  setCameraId(id) {
    this.cameraId = id ?? null;
  }

  tick(ts) {
    const ctx = this.canvas?.getContext('2d');
    if (!ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const hasVideo = Boolean(this.stream) && this.video.readyState >= 2;
    if (!hasVideo) {
      drawOverlay(ctx, null, { width: w, height: h });
      return;
    }

    const targetFps = Math.max(1, Math.min(30, Number(this.settings['processing.target_fps']) || 12));
    const interval = 1000 / targetFps;

    if (!this.busy && ts - this.lastTick >= interval) {
      this.lastTick = ts;
      this.busy = true;
      this.aiState = 'processing';
      this.processFrame(ts)
        .catch((err) => {
          this.lastError = err?.message ?? String(err);
          this.aiState = 'error';
        })
        .finally(() => {
          this.busy = false;
          if (this.aiState === 'processing') this.aiState = 'ready';
        });
    }

    const people = this.emitPeople();
    drawOverlay(ctx, { people }, { width: w, height: h });
    this._uiFrames = (this._uiFrames ?? 0) + 1;
    if (this._uiFrames % 3 === 0) {
      this.onPeople(people, { fps: this.fps, ai: this.aiState, error: this.lastError });
    }
  }

  /** Downscaled frame the models actually run on. */
  work() {
    const tw = Math.max(160, Number(this.settings['processing.width']) || 640);
    const th = Math.max(120, Number(this.settings['processing.height']) || 480);
    if (!this.workCanvas) {
      this.workCanvas = document.createElement('canvas');
      this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (this.workCanvas.width !== tw || this.workCanvas.height !== th) {
      this.workCanvas.width = tw;
      this.workCanvas.height = th;
    }
    this.workCtx.drawImage(this.video, 0, 0, tw, th);
    return this.workCanvas;
  }

  async processFrame(ts) {
    const source = this.work();
    const now = performance.now();

    // --- pose (every processed frame) -----------------------------------
    // A single failing frame must not abort the whole pipeline: keep the last
    // good result briefly so tracking, faces, hands and identity all continue.
    let poses;
    try {
      poses = detectPoses(source, ts);
      this.lastPoses = poses;
      this.lastPoseAt = now;
    } catch (err) {
      this.lastError = `Pose detection failed: ${err.message}`;
      poses = now - this.lastPoseAt < STALE_RESULT_MS ? this.lastPoses : [];
    }

    // --- faces (staggered) ----------------------------------------------
    if (this.frameCount % this.faceFrameDivider === 0) {
      try {
        this.lastFaces = await detectFaces(source);
      } catch (err) {
        this.lastError = `Face detection failed: ${err.message}`;
        this.lastFaces = [];
      }
    }
    const faces = this.lastFaces;

    // --- hands (staggered) ----------------------------------------------
    if (this.frameCount % this.handFrameDivider === 0) {
      try {
        this.lastHands = detectHands(source, ts);
        this.lastHandsAt = now;
      } catch (err) {
        this.lastError = `Hand detection failed: ${err.message}`;
        if (now - this.lastHandsAt > STALE_RESULT_MS) this.lastHands = [];
      }
    }
    const hands = this.lastHands;
    this.frameCount += 1;

    // --- tracking --------------------------------------------------------
    const mapping = this.tracker.update(poses, { width: 1, height: 1 });
    const trackByIndex = new Map();
    for (const [index, id] of mapping) trackByIndex.set(index, id);

    const seen = new Set();

    poses.forEach((pose, index) => {
      const id = trackByIndex.get(index);
      if (id == null) return;
      seen.add(id);
      if (!this.people.has(id)) {
        const fresh = newPersonState(id);
        fresh.firstSeenAt = now;
        this.people.set(id, fresh);
      }
      const person = this.people.get(id);
      const track = this.tracker.get(id);
      person.bbox = pose.bbox;
      person.landmarks = pose.landmarks;

      const nose = pose.landmarks[0];
      person.headAnchor =
        nose && (nose.visibility ?? 1) > 0.35
          ? { x: nose.x, y: nose.y }
          : { x: pose.bbox.x + pose.bbox.w / 2, y: pose.bbox.y };

      const speed = track ? Math.hypot(track.velocity.x, track.velocity.y) : 0;

      // posture over a temporal window
      const posture = person.posture.push({ t: now, landmarks: pose.landmarks, bbox: pose.bbox, speed });
      if (posture && posture.activity !== 'Unknown') {
        if (posture.activity !== person.activity) person.activityStartedAt = now;
        person.activity = posture.activity;
        person.activityConfidence = posture.confidence;
      }

      const mv = person.movementAnalyzer.push({ bbox: pose.bbox, t: now, speed });
      person.movement = mv.movement;
      person.movementConfidence = mv.confidence;

      const L = pose.landmarks;
      const hipL = L[23];
      const hipR = L[24];
      const kneeAngle =
        estimateKneeAngle(hipL, L[25], L[27]) ?? estimateKneeAngle(hipR, L[26], L[28]) ?? 170;
      const wristLeft = L[15] && (L[15].visibility ?? 1) > 0.35 ? L[15] : null;
      const wristRight = L[16] && (L[16].visibility ?? 1) > 0.35 ? L[16] : null;
      const wrist = wristLeft ?? wristRight;

      const pred = person.predictor.push({
        t: now,
        hipY: hipL && hipR ? (hipL.y + hipR.y) / 2 : null,
        kneeAngle,
        wristY: wrist ? wrist.y : null,
        area: pose.bbox.w * pose.bbox.h,
        speed,
        activity: person.activity,
      });
      if (pred) {
        person.prediction = { label: pred.predicted_activity, confidence: pred.confidence, at: now };
        if (now - person.lastPredictionLogAt > PREDICTION_LOG_GAP_MS &&
            person.lastLoggedPrediction !== pred.predicted_activity) {
          person.lastPredictionLogAt = now;
          person.lastLoggedPrediction = pred.predicted_activity;
          this.pendingPredictions.push({
            track_id: id,
            employee_id: person.identity?.employee?.id ?? null,
            predicted_activity: pred.predicted_activity,
            confidence_score: Number(pred.confidence.toFixed(3)),
          });
        }
      } else if (person.prediction && now - person.prediction.at > 4000) {
        person.prediction = null;
      }

      // gesture from any hand inside this person's box
      const ownHands = hands.filter((h) => {
        const c = bboxCenter(h.bbox);
        return (
          c.x >= pose.bbox.x - 0.04 &&
          c.x <= pose.bbox.x + pose.bbox.w + 0.04 &&
          c.y >= pose.bbox.y - 0.06 &&
          c.y <= pose.bbox.y + pose.bbox.h + 0.06
        );
      });
      person.hands = ownHands;
      if (ownHands.length) {
        const g = person.gestureTracker.push(ownHands[0].landmarks, now);
        person.gesture = g.gesture;
        person.gestureConfidence = g.confidence;
      } else {
        person.gestureTracker.reset();
        person.gesture = 'None';
        person.gestureConfidence = 0;
      }
    });

    // remove people that vanished
    for (const id of [...this.people.keys()]) {
      const person = this.people.get(id);
      if (seen.has(id)) {
        person.lastSeenAt = now;
        continue;
      }
      const track = this.tracker.get(id);
      if (!track || track.lost || now - (person.lastSeenAt ?? 0) > 1200) {
        this.people.delete(id);
      }
    }

    // --- associate faces and verify identity -----------------------------
    this.assignFaces(faces);
    await this.verifyIdentities(now);

    // --- activity logging ------------------------------------------------
    this.queueActivities(now);
    if (now - this.lastFlush > ACTIVITY_FLUSH_MS) {
      this.lastFlush = now;
      await this.flushEvents();
    }

    const nowTs = performance.now();
    this.fpsWindow.push(nowTs);
    while (this.fpsWindow.length && nowTs - this.fpsWindow[0] > 1000) this.fpsWindow.shift();
    this.fps = this.fpsWindow.length;
    this.onStatus({ camera: 'active', ai: this.aiState, fps: this.fps });
  }

  assignFaces(faces) {
    for (const person of this.people.values()) person.faceBox = null;
    if (!faces.length) return;

    const used = new Set();
    for (const face of faces) {
      const c = bboxCenter(face.box);
      let best = null;
      let bestDist = Infinity;
      for (const person of this.people.values()) {
        if (used.has(person.id)) continue;
        const b = person.bbox;
        const inside =
          c.x >= b.x - 0.05 && c.x <= b.x + b.w + 0.05 && c.y >= b.y - 0.08 && c.y <= b.y + b.h * 0.75;
        const d = person.headAnchor ? dist2d(c, person.headAnchor) : Infinity;
        if (inside && d < bestDist) {
          bestDist = d;
          best = person;
        }
      }
      if (best) {
        used.add(best.id);
        best.faceBox = face.box;
        best._face = face;
      }
    }
  }

  async verifyIdentities(now) {
    const due = [];
    for (const person of this.people.values()) {
      const face = person._face;
      if (!face) continue;
      const identityFresh = person.identity.at && now - person.identity.at < IDENTITY_TTL_MS;
      if (identityFresh && person.identity.status === 'verified') continue;
      if (now - person.lastVerifyAt < VERIFY_INTERVAL_MS) continue;
      person.lastVerifyAt = now;
      due.push({ person, face });
    }
    if (!due.length) return;

    try {
      const res = await api.post('/recognition/match', {
        camera_id: this.cameraId,
        session_id: this.sessionId,
        faces: due.map(({ person, face }) => ({
          track_id: person.id,
          embedding: face.descriptor,
          quality: Number(face.quality.toFixed(3)),
          face_px: Math.round(Math.max(face.pixelBox.w, face.pixelBox.h)),
        })),
      });
      const byTrack = new Map((res.results ?? []).map((r) => [r.track_id, r]));
      for (const { person } of due) {
        const r = byTrack.get(person.id);
        if (!r) continue;
        if (r.status === 'verified' && r.employee) {
          person.identity = { status: 'verified', employee: r.employee, score: r.score, at: now };
        } else if (r.status === 'rejected') {
          person.identity = { status: 'rejected', employee: null, score: r.score, at: now, reason: r.reason };
        } else {
          person.identity = { status: 'unknown', employee: null, score: r.score, at: now };
        }
      }
      this.lastError = null;
    } catch (err) {
      this.lastError = `Recognition service unreachable: ${err.message}`;
    }
  }

  queueActivities(now) {
    for (const person of this.people.values()) {
      if (person.activity === 'Unknown') continue;
      const changed = person.lastLoggedActivity !== person.activity;
      const due = now - person.lastActivityLogAt > ACTIVITY_LOG_GAP_MS;
      if (!changed && !due) continue;
      person.lastActivityLogAt = now;
      person.lastLoggedActivity = person.activity;
      this.pendingActivities.push({
        track_id: person.id,
        employee_id: person.identity?.employee?.id ?? null,
        activity_type: person.activity,
        movement_type: person.movement,
        gesture: person.gesture && person.gesture !== 'None' ? person.gesture : null,
        recognition_status: person.identity?.status === 'verified' ? 'verified' : 'unknown',
        confidence_score: Number((person.activityConfidence ?? 0).toFixed(3)),
        duration_ms: person.activityStartedAt ? Math.max(0, Math.round(now - person.activityStartedAt)) : null,
      });
    }
    if (this.pendingActivities.length > 60) this.pendingActivities.splice(0, this.pendingActivities.length - 60);
  }

  async flushEvents() {
    if (this.pendingActivities.length) {
      const batch = this.pendingActivities.splice(0, this.pendingActivities.length);
      try {
        await api.post('/events/activity', {
          camera_id: this.cameraId,
          session_id: this.sessionId,
          events: batch,
        });
      } catch (err) {
        this.lastError = `Activity logging failed: ${err.message}`;
      }
    }
    if (this.pendingPredictions.length) {
      const batch = this.pendingPredictions.splice(0, this.pendingPredictions.length);
      try {
        await api.post('/events/prediction', {
          camera_id: this.cameraId,
          session_id: this.sessionId,
          events: batch,
        });
      } catch (err) {
        this.lastError = `Prediction logging failed: ${err.message}`;
      }
    }
  }

  /**
   * Identity shown on screen. An unrecognised person must stay pointed out as
   * UNKNOWN PERSON / NOT VERIFIED instead of dropping back to "analysing…"
   * once the identity TTL lapses, and anyone tracked for a few seconds with
   * no match at all is reported the same way. `rejected` (no template above
   * threshold) is normalised to `unknown` so every surface agrees.
   */
  displayIdentity(person, now) {
    const fresh = person.identity.at && now - person.identity.at < IDENTITY_TTL_MS;
    const status = person.identity.status;

    // Not recognised: keep pointing it out whether the result is fresh or has
    // aged past the TTL. Only a real match may ever replace it.
    if (status === 'unknown' || status === 'rejected') {
      return { ...person.identity, status: 'unknown', employee: null };
    }

    if (fresh) return person.identity;

    // No face has ever been associated with this track. After a short grace
    // period report it as not verified rather than "analysing…" forever.
    if (!person.identity.at && now - (person.firstSeenAt ?? now) > UNKNOWN_GRACE_MS) {
      return { status: 'unknown', employee: null, score: null, at: 0 };
    }

    // Verified result has aged out and is being re-checked — say so honestly.
    return { status: 'pending', employee: null, score: null, at: 0 };
  }

  emitPeople() {
    const now = performance.now();
    const out = [];
    for (const person of this.people.values()) {
      out.push({
        id: person.id,
        bbox: person.bbox,
        landmarks: person.landmarks,
        headAnchor: person.headAnchor,
        hands: person.hands,
        faceBox: person.faceBox,
        identity: this.displayIdentity(person, now),
        activity: person.activity,
        activityConfidence: person.activityConfidence,
        movement: person.movement,
        movementConfidence: person.movementConfidence,
        gesture: person.gesture,
        gestureConfidence: person.gestureConfidence,
        prediction: person.prediction && performance.now() - person.prediction.at < 4000 ? person.prediction : null,
      });
    }
    return out.sort((a, b) => a.id - b.id);
  }

  async dispose() {
    this.stop();
    await this.flushEvents();
    this.people.clear();
    this.tracker.reset();
  }
}

function estimateKneeAngle(hip, knee, ankle) {
  if (!hip || !knee || !ankle) return null;
  if ((ankle.visibility ?? 1) < 0.3) return null;
  const v1 = { x: hip.x - knee.x, y: hip.y - knee.y };
  const v2 = { x: ankle.x - knee.x, y: ankle.y - knee.y };
  const dot = v1.x * v2.x + v1.y * v2.y;
  const m = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
  if (!m) return null;
  return (Math.acos(Math.max(-1, Math.min(1, dot / m))) * 180) / Math.PI;
}
