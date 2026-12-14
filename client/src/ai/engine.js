/**
 * RADA vision engine — face detection, multi-face tracking and identity
 * verification for the attendance cameras.
 *
 * This is deliberately narrow. RADA is an employee attendance system: it
 * detects faces, keeps a stable track id per face while that face stays in
 * view, matches the face against server-held encrypted templates, and reports
 * the resulting attendance action. There is no pose skeleton, no hand
 * tracking, no gesture classification, no activity labelling and no movement
 * prediction anywhere in this pipeline.
 *
 * Everything runs locally in the browser. The only network calls are the
 * authenticated `/api/recognition/match` requests that match a face against
 * server-held encrypted templates.
 */
import { loadFaceModels, detectFaces } from './faceEngine.js';
import { MultiPersonTracker } from './tracker.js';
import { bboxCenter, dist2d } from './math.js';
import { drawOverlay } from './draw.js';
import { api } from '../lib/api.js';

const VERIFY_INTERVAL_MS = 1200;
const IDENTITY_TTL_MS = 25_000;
/** Tracked this long with no match at all → report UNKNOWN PERSON on screen. */
const UNKNOWN_GRACE_MS = 4000;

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
    lastSeenAt: 0,
    bbox: { x: 0, y: 0, w: 0, h: 0 },
    faceBox: null,
    headAnchor: null,
    identity: { status: 'pending', employee: null, score: null, at: 0 },
    lastVerifyAt: 0,
    lastAttendance: null,
    /**
     * False until the attendance side of this track is settled. Without this
     * the engine would stop re-verifying as soon as the identity went fresh,
     * and the `attendance.confirm_ms` window would never be allowed to elapse
     * — the clock-in would simply never fire.
     */
    attendanceResolved: false,
  };
}

export class VisionEngine {
  constructor({ video, canvas, onStatus, onPeople, onAttendance }) {
    this.video = video;
    this.streamOwned = true;
    this.canvas = canvas;
    this.onStatus = onStatus ?? (() => {});
    this.onPeople = onPeople ?? (() => {});
    /** Fired whenever an entrance/exit camera actually records attendance. */
    this.onAttendance = onAttendance ?? (() => {});
    this.settings = { ...DEFAULT_SETTINGS };
    this.sessionId = `s-${Math.random().toString(36).slice(2, 10)}`;
    this.cameraId = null;

    this.stream = null;
    this.running = false;
    this.busy = false;
    this.raf = 0;
    this.frameCount = 0;
    this.lastTick = 0;
    this.fps = 0;
    this.fpsWindow = [];

    this.people = new Map();
    // Face boxes are small, so centre-gating must be much tighter than the
    // whole-body default or two people side by side swap identities.
    this.tracker = new MultiPersonTracker({ maxAge: 25, matchCenter: 0.14 });
    this.modelProgress = { face: 'idle' };
    this.aiState = 'idle';
    this.lastError = null;
    this.workCanvas = null;
    this.workCtx = null;
    this.lastFaces = [];
    this.faceFrameDivider = 1;
  }

  /* ------------------------------------------------------------------ */
  /* models                                                              */
  /* ------------------------------------------------------------------ */

  async prepare(onProgress) {
    this.modelProgress = { face: 'loading' };
    onProgress?.({ ...this.modelProgress });
    try {
      await loadFaceModels();
      this.modelProgress.face = 'ready';
    } catch (err) {
      this.modelProgress.face = 'error';
      this.lastError = `Face model failed to load: ${err.message}`;
      throw err;
    } finally {
      onProgress?.({ ...this.modelProgress });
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
    await this.awaitMetadata();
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
    await this.awaitMetadata();
    await this.video.play().catch(() => {});
    this.onStatus({ camera: 'active', ai: this.aiState, fps: 0 });
    return true;
  }

  awaitMetadata() {
    return new Promise((resolve) => {
      const onMeta = () => {
        this.video.removeEventListener('loadedmetadata', onMeta);
        resolve();
      };
      this.video.addEventListener('loadedmetadata', onMeta);
      if (this.video.readyState >= 1) resolve();
    });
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

    // --- faces ------------------------------------------------------------
    if (this.frameCount % this.faceFrameDivider === 0) {
      try {
        this.lastFaces = await detectFaces(source);
      } catch (err) {
        this.lastError = `Face detection failed: ${err.message}`;
        this.lastFaces = [];
      }
    }
    const faces = this.lastFaces;
    this.frameCount += 1;

    // --- tracking ---------------------------------------------------------
    const mapping = this.tracker.update(
      faces.map((f) => ({ bbox: f.box })),
      { width: 1, height: 1 }
    );

    const seen = new Set();
    faces.forEach((face, index) => {
      const id = mapping.get(index);
      if (id == null) return;
      seen.add(id);

      if (!this.people.has(id)) {
        const fresh = newPersonState(id);
        fresh.firstSeenAt = now;
        this.people.set(id, fresh);
      }
      const person = this.people.get(id);
      person.bbox = face.box;
      person.faceBox = face.box;
      person.headAnchor = bboxCenter(face.box);
      person._face = face;
      person.lastSeenAt = now;
    });

    // Drop tracks that have genuinely left the frame. This only removes a
    // track from the screen — it never writes to the attendance record.
    for (const id of [...this.people.keys()]) {
      const person = this.people.get(id);
      if (seen.has(id)) continue;
      const track = this.tracker.get(id);
      if (!track || track.lost || now - (person.lastSeenAt ?? 0) > 1200) {
        this.people.delete(id);
      }
    }

    // --- identity ---------------------------------------------------------
    await this.verifyIdentities(now);

    const nowTs = performance.now();
    this.fpsWindow.push(nowTs);
    while (this.fpsWindow.length && nowTs - this.fpsWindow[0] > 1000) this.fpsWindow.shift();
    this.fps = this.fpsWindow.length;
    this.onStatus({ camera: 'active', ai: this.aiState, fps: this.fps });
  }

  async verifyIdentities(now) {
    const due = [];
    for (const person of this.people.values()) {
      const face = person._face;
      if (!face) continue;
      const identityFresh = person.identity.at && now - person.identity.at < IDENTITY_TTL_MS;
      // A verified identity is normally cached, but the attendance decision for
      // this track may still be pending (confirmation window, cooldown, or an
      // exit camera with no open session) — keep asking until it is settled.
      if (identityFresh && person.identity.status === 'verified' && person.attendanceResolved) continue;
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

        const attendance = r.attendance;
        if (attendance?.action === 'clock_in' || attendance?.action === 'clock_out') {
          person.attendanceResolved = true;
          person.lastAttendance = { ...attendance, at: Date.now() };
          this.onAttendance({
            action: attendance.action,
            employee: r.employee,
            attendance: attendance.attendance,
            lateMinutes: attendance.lateMinutes ?? 0,
            totalMinutes: attendance.totalMinutes ?? 0,
            cameraRole: r.camera_role ?? null,
            at: Date.now(),
          });
        } else if (attendance?.reason === 'confirming' || attendance?.reason === 'cooldown') {
          // Not yet — keep this track in the verification loop.
          person.attendanceResolved = false;
        } else {
          // `already_clocked_in`, `no_open_session`, `camera_not_assigned`,
          // `employee_inactive`, or this camera has no attendance role at all.
          person.attendanceResolved = true;
        }
      }
      this.lastError = null;
    } catch (err) {
      this.lastError = `Recognition service unreachable: ${err.message}`;
    }
  }

  /**
   * Identity shown on screen. An unrecognised person must stay pointed out as
   * UNKNOWN PERSON instead of dropping back to "analysing…" once the identity
   * TTL lapses, and anyone tracked for a few seconds with no match at all is
   * reported the same way. `rejected` (no template above threshold) is
   * normalised to `unknown` so every surface agrees.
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
        faceBox: person.faceBox,
        headAnchor: person.headAnchor,
        identity: this.displayIdentity(person, now),
        lastAttendance: person.lastAttendance,
      });
    }
    return out.sort((a, b) => a.id - b.id);
  }

  async dispose() {
    this.stop();
    this.people.clear();
    this.tracker.reset();
  }
}
