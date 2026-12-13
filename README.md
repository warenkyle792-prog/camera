# RADA AI VISION

### SEE. RECOGNISE. UNDERSTAND.

RADA is a production-oriented, local-first **AI computer vision and human activity intelligence** platform. It
recognises enrolled employees from a webcam, tracks their body pose, classifies posture and gesture, and predicts the
next likely movement — processing everything on the machine it runs on.

```
Browser (React + Vite)  ──►  Express API (Node.js)  ──►  Supabase PostgreSQL
 MediaPipe Pose (multi)       JWT + RBAC + audit           employees
 MediaPipe Hands              AES-256-GCM templates        face_templates
 face-api.js embeddings       rate limiting                cameras
 local tracker + predictor                              recognition_events
                                                        activity_events / predictions
```

---

## Table of contents

1. [Requirements](#requirements)
2. [Quick start](#quick-start)
3. [Project layout](#project-layout)
4. [Database](#database)
5. [Features → where they live](#features--where-they-live)
6. [The vision pipeline](#the-vision-pipeline)
7. [Security](#security)
8. [Testing](#testing)
9. [Performance tuning](#performance-tuning)
10. [What has and has not been verified](#what-has-and-has-not-been-verified)
11. [Third-party assets](#third-party-assets)

---

## Requirements

| Tool | Version |
| --- | --- |
| Node.js | 18.17+ (tested on 22) |
| npm | 9+ |
| Browser | Chrome / Edge 91+ (WebAssembly SIMD), Firefox 89+, Safari 16.4+ |
| Camera | any webcam visible to the browser (`getUserMedia`) |
| Supabase | a project you control (free tier is fine) |

No GPU, no paid AI APIs, no cloud inference. Everything heavy runs on the CPU.

---

## Quick start

### 1. Database

Create (or reuse) a Supabase project, then apply the migration in
[`supabase/migrations/0001_rada_core.sql`](supabase/migrations/0001_rada_core.sql):

* **Supabase Dashboard → SQL Editor → paste the file → Run**, or
* `supabase db push` if you use the Supabase CLI.

The migration creates `user_accounts`, `employees`, `face_templates`, `cameras`,
`recognition_events`, `activity_events`, `predictions`, `audit_logs`, `system_settings`,
enables Row Level Security with explicit deny policies, creates the private
`profile-images` storage bucket, and registers a nightly retention job (`pg_cron` when
available).

### 2. Backend

```bash
cd server
cp .env.example .env       # then fill in the values
npm install
npm run seed:admin -- admin@yourcompany.com "Your Name"   # optional first admin
npm run dev                # http://localhost:4000
```

`.env` values:

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | server-only; **never** sent to the browser |
| `JWT_SECRET` | sign admin sessions — generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `RADA_TEMPLATE_ENCRYPTION_KEY` | optional dedicated key for facial templates (falls back to a key derived from the service-role key) |
| `PORT` | default `4000` |
| `CORS_ORIGIN` | default `http://localhost:5173` |

### 3. Frontend

```bash
cd client
npm install
npm run dev                # http://localhost:5173
```

The Vite dev server proxies `/api` to `http://127.0.0.1:4000`, so the browser only ever
issues relative requests.

### 4. First run

1. Open `http://localhost:5173` — the login screen detects that no accounts exist and
   offers **Create the first administrator**.
2. **Registration** → add an employee, grant consent, optionally attach a photo.
3. **Face Enrolment** → turn on the camera, capture ≥ 5 quality samples, save.
4. **Cameras** → add "Laptop Webcam" and activate it.
5. **Live Vision** → *Start camera*. When that person appears, RADA shows:

   ```
   EMPLOYEE RECOGNISED
   WAREN KYLE
   Employee ID: EMP-001
   Department: Management
   Status: VERIFIED
   ```

   and `UNKNOWN PERSON / Identity: NOT VERIFIED` for anyone without an enrolled template.

That is the first milestone: **register → enrol → camera → real recognition with the name
read from Supabase.**

---

## Project layout

```
camera/
├── supabase/migrations/0001_rada_core.sql   # schema, RLS, indexes, retention
├── server/                                  # Express API
│   ├── .env.example
│   ├── src/
│   │   ├── index.js                         # app bootstrap
│   │   ├── config.js
│   │   ├── lib/{supabase,crypto,audit}.js
│   │   ├── middleware/{auth,rateLimit,validate,error}.js
│   │   └── routes/{auth,employees,enrolment,recognition,
│   │               events,cameras,dashboard,reports,settings}.js
│   └── test/crypto.test.js
└── client/                                  # React + Vite + Tailwind
    ├── public/models/                       # face-api weights + .task models
    ├── public/mediapipe/wasm/               # MediaPipe Tasks runtime
    └── src/
        ├── ai/
        │   ├── engine.js                    # orchestrator
        │   ├── faceEngine.js                # detection + 128-d embeddings + quality
        │   ├── poseEngine.js / handEngine.js
        │   ├── tracker.js                   # multi-person ID assignment
        │   ├── posture.js                   # body-position classification
        │   ├── gestures.js                  # hand gesture recognition
        │   ├── movement.js                  # approach / away / leaving
        │   ├── predictor.js                 # short-horizon predictions
        │   └── draw.js                      # canvas overlays
        ├── pages/                           # 11 navigation destinations
        └── components/, lib/
```

---

## Database

| Table | Purpose |
| --- | --- |
| `user_accounts` | admin/operator/viewer logins, scrypt hashes, lockout counters |
| `employees` | the single source of truth for every name RADA can display; auto `EMP-001` numbers |
| `face_templates` | AES-256-GCM encrypted 128-d embeddings, quality score, sample count |
| `cameras` | named cameras with kind, resolution, fps, status |
| `recognition_events` | every verification attempt (verified / unknown / rejected / duplicate) |
| `activity_events` | posture, movement, gesture transitions with confidence + duration |
| `predictions` | predicted activity, confidence, and the resolved actual activity |
| `audit_logs` | who did what, when, from which IP |
| `system_settings` | thresholds, cooldowns, processing resolution/fps, retention windows |

Constraints enforced in the database: employee-number format, consent/enrolment/status
enums, confidence bounds `0..1`, foreign keys with `ON DELETE CASCADE` for biometric data
and `SET NULL` for events, plus indexes on every time/employee/camera lookup used by the
UI.

**Row Level Security is enabled on all nine tables with explicit deny policies for
`anon` and `authenticated`.** Only the backend's service-role client (which bypasses RLS)
reads or writes them, and it does so over authenticated JWT endpoints.

---

## Features → where they live

| Spec area | Implementation |
| --- | --- |
| Employee management | `pages/Employees.jsx`, `pages/Registration.jsx`, `routes/employees.js` |
| Facial recognition | `ai/faceEngine.js` → `POST /api/recognition/match` (server-side compare) |
| Duplicate enrolment detection | `routes/enrolment.js` (similarity ≥ 0.78 against any other employee) |
| Face quality / PAD heuristics | detector score + face size + Laplacian sharpness + eye-aspect blink history |
| Human detection & tracking | `ai/tracker.js` (IoU + centre-distance gating, stable temporary IDs) |
| Body position | `ai/posture.js` — Standing, Sitting, Walking, Running, Bending, Leaning, Turning, Raising a hand, Waving, Crouching, Stationary |
| Movement | `ai/movement.js` — Stationary, Approaching, Moving away, Moving across frame, Entering, Leaving camera view |
| Gestures | `ai/gestures.js` — Open palm, Closed fist, Thumbs up/down, Peace sign, Pointing, Waving, Raised hand |
| Predictions | `ai/predictor.js` — sitting→standing, hand raising, approaching, moving away, each with confidence and evidence |
| Multi-person intelligence | per-track posture/gesture/movement/prediction state keyed by tracker ID |
| Live Vision UI | `pages/LiveVision.jsx` — feed + overlays + right-hand intelligence panel |
| Dashboard | `pages/Overview.jsx`, `routes/dashboard.js` |
| Activity history | `pages/ActivityMonitoring.jsx` with employee/department/date/activity/camera filters |
| Recognition history | `pages/RecognitionHistory.jsx` |
| Movement predictions page | `pages/MovementPredictions.jsx` with manual actual-outcome resolution |
| Camera management | `pages/Cameras.jsx` (create, test, activate, edit, delete) |
| Reports | `pages/Reports.jsx` + CSV export endpoints |
| Settings | `pages/Settings.jsx` — thresholds, processing, retention, accounts, audit log |
| Auth & RBAC | JWT sessions, `admin`/`operator`/`viewer`, lockout after 8 failed attempts |
| Consent management | grant / deny / **withdraw** → template deleted immediately |
| Alternative ID | `employees.alternative_id` for employees who decline recognition |

---

## The vision pipeline

Each processing tick (default 12 fps, 640×480 working canvas):

1. **Pose** — `PoseLandmarker` (`numPoses: 6`) returns every visible skeleton.
2. **Faces** — every 2nd tick, `face-api.js` returns boxes, 68-point landmarks, a 128-d
   descriptor and a composite quality score.
3. **Hands** — every 2nd tick, `HandLandmarker` returns up to 2 hands.
4. **Track** — detections are associated to existing tracks by IoU/centre distance; new
   people get fresh IDs, lost tracks expire after ~1.2 s.
5. **Analyse** — each track owns a `PostureAnalyzer`, `GestureTracker`,
   `MovementAnalyzer` and `MovementPredictor`, each fed a ring buffer of recent frames.
   Nothing is classified from a single frame: the posture window needs ≥ 4 samples and
   the predictor needs ≥ 8 before it will emit anything.
6. **Identify** — faces are attached to their track's head anchor and, at most once per
   1.2 s per track, embeddings are sent to `POST /api/recognition/match`. The server
   decrypts templates, computes cosine similarity, applies the configured threshold,
   enforces a per-employee cooldown and writes a `recognition_events` row.
7. **Log** — activity transitions and predictions are batched and flushed to
   `/api/events/*`.

If the evidence is weak, RADA returns `Unknown`, `null`, or a sub-threshold confidence
rather than inventing a result.

---

## Security

* Service-role key exists only in `server/.env` (git-ignored). The browser talks to the
  Express API with relative `/api` URLs.
* Admin passwords are stored as **scrypt** hashes (`N=16384`), verified with
  `timingSafeEqual`.
* Sessions are JWTs (12 h) signed with `JWT_SECRET`, issuer-locked.
* Facial templates are encrypted at rest with **AES-256-GCM** before insertion; the API
  never returns template contents — only `enrolled / not enrolled` state.
* Profile photos live in a **private** storage bucket and are streamed through an
  authenticated endpoint; there is no public URL.
* Rate limits: 300 req/min general, 10 req/15 min for sign-in, 600/min for vision
  ingestion.
* Input validation via `zod` on every mutating endpoint; parameterised queries only.
* Every privileged action writes an `audit_logs` row.
* Withdrawal or denial of consent immediately deactivates the employee's template.
* **RADA never deletes, trashes, shares or changes permissions on your files** — the only
  destructive operation available is *deleting an employee record*, which the admin must
  confirm explicitly in the UI.

---

## Testing

```bash
# backend unit tests (crypto, template encryption, similarity ranking)
cd server && npm test

# frontend unit tests (geometry, posture, gestures, tracker, predictor)
cd client && npm test

# production build
cd client && npm run build
```

**Current results: server 10/10 passing, client 37/37 passing, production build clean.**

The posture/gesture/tracker/predictor tests feed synthetic landmark sequences through the
real classifiers — including a TDZ bug they caught in `classifyWindow`.

---

## Performance tuning

Settings → *Recognition & processing*:

| Setting | Default | Effect |
| --- | --- | --- |
| `processing.target_fps` | 12 | AI ticks per second |
| `processing.width` × `height` | 640 × 480 | resolution the models actually see |
| `recognition.threshold` | 0.62 | cosine similarity needed to accept an identity |
| `recognition.cooldown_ms` | 1500 | minimum gap between events for one person |
| `recognition.min_face_px` | 80 | faces smaller than this are rejected |

Model load is staggered (faces → pose → hands), face/hand detection runs on alternate
ticks, and all three use `delegate: 'GPU'` with an automatic CPU fallback.

---

## What has and has not been verified

**Verified in this environment**

* SQL migration applied to a live Supabase project; triggers, sequence, check
  constraints, foreign keys, indexes, RLS deny policies, storage bucket and the retention
  function all confirmed by querying the catalogue.
* Backend unit tests (password hashing, template encryption/decryption/tamper
  detection, cosine-similarity ranking) — 10/10.
* Frontend unit tests for posture, gesture, tracking and prediction logic — 37/37.
* `vite build` production bundle compiles cleanly.
* Dev servers serve the app, the MediaPipe wasm runtime, the `.task` models and the
  face-api weights, and the API health endpoint responds.

**Not verifiable here — needs your Windows laptop**

* Live webcam capture, real face enrolment and a real identification, because this
  sandbox has no camera and its outbound network allow-list blocks `*.supabase.co`, so
  the API cannot reach your database from here.
* End-to-end recognition accuracy, frame rate on your specific CPU, and MediaPipe GPU
  delegate behaviour.

Run the Quick start locally and the first milestone should work end to end. If any model
fails to load, the Live Vision page shows the exact model state instead of silently
degrading.

---

## Third-party assets

| Asset | Source | Licence |
| --- | --- | --- |
| `client/public/models/tiny_face_detector*`, `face_landmark_68_tiny*`, `face_recognition_model*` | [vladmandic/face-api](https://github.com/vladmandic/face-api) | MIT |
| `client/public/models/pose_landmarker_lite.task`, `hand_landmarker.task` | MediaPipe (Google) model bundles | Apache-2.0 |
| `client/public/mediapipe/wasm/*` | `@mediapipe/tasks-vision` | Apache-2.0 |
| Application code in this repository | — | see repository licence |

---

## Data-retention & ethics note

`recognition_events`, `activity_events` and `predictions` are purged after the configured
window (90 / 180 / 90 days) by `rada_purge_old_events()`, scheduled nightly when
`pg_cron` is present.

Camera observations are operational telemetry. **They are not evidence of productivity,
attendance or misconduct**, and the UI says so on every history and report screen.
