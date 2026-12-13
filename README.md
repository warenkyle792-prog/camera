# RADA AI VISION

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
11. [Errors found and fixed in the repair pass](#errors-found-and-fixed-in-the-repair-pass)
12. [New features in this release](#new-features-in-this-release)
13. [Third-party assets](#third-party-assets)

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

Create (or reuse) a Supabase project, then apply **both** migrations in order:

1. [`supabase/migrations/0001_rada_core.sql`](supabase/migrations/0001_rada_core.sql)
2. [`supabase/migrations/0002_camera_sessions.sql`](supabase/migrations/0002_camera_sessions.sql)

* **Supabase Dashboard → SQL Editor → paste the file → Run** (once per file), or
* `supabase db push` if you use the Supabase CLI.

`0001` creates `user_accounts`, `employees`, `face_templates`, `cameras`,
`recognition_events`, `activity_events`, `predictions`, `audit_logs`, `system_settings`,
enables Row Level Security with explicit deny policies, creates the private
`profile-images` storage bucket, and registers a nightly retention job (`pg_cron` when
available).

`0002` adds `camera_sessions` (phone pairing, WebRTC session state, device telemetry)
and `camera_signals` (the offer/answer/ICE long-poll queue), both RLS-enabled with deny
policies, plus `rada_purge_camera_sessions()` for abandoned and ended sessions.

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
npm install                # installs react, lucide-react, face-api, mediapipe, qrcode-generator
npm run dev                # http://localhost:5173
```

The Vite dev server proxies `/api` to `http://127.0.0.1:4000`, so the browser only ever
issues relative requests.

**Phone camera (Camera 02)** additionally needs to be reachable over **HTTPS** on the
laptop, because the phone scans a QR code pointing at the deployment. In local
development `http://<laptop-ip>:5173` works on the same Wi-Fi (Chrome treats it as a
secure context); in production the Vercel HTTPS URL is used automatically. No extra
server, tunnel or public port is required — only signalling travels through the API.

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
├── supabase/migrations/0002_camera_sessions.sql  # phone pairing + WebRTC signals
├── server/                                  # Express API
│   ├── .env.example
│   ├── src/
│   │   ├── index.js                         # app bootstrap
│   │   ├── config.js
│   │   ├── lib/{supabase,crypto,audit}.js
│   │   ├── middleware/{auth,rateLimit,validate,error}.js
│   │   └── routes/{auth,employees,enrolment,recognition,
│   │               events,cameras,dashboard,reports,settings,phone}.js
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
        ├── pages/                           # 12 navigation destinations + /pair (phone)
        ├── components/                      # ui, Layout, PhotoUploader, QrCode
        └── lib/                             # api, auth, image, phoneLink, fullscreen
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
| `camera_sessions` | phone pairing tokens, session tokens, device telemetry, session status |
| `camera_signals` | offer/answer/ICE/bye messages, polled by both peers as a cursor |

Constraints enforced in the database: employee-number format, consent/enrolment/status
enums, confidence bounds `0..1`, foreign keys with `ON DELETE CASCADE` for biometric data
and `SET NULL` for events, plus indexes on every time/employee/camera lookup used by the
UI.

**Row Level Security is enabled on all eleven tables with explicit deny policies for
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
| Camera management | `pages/Cameras.jsx` — select camera, both feeds, switch main view, rename, activate/deactivate, disconnect |
| Phone camera (Camera 02) | `pages/Cameras.jsx` QR section → `pages/Pair.jsx` on the phone → `lib/phoneLink.js` WebRTC → `routes/phone.js` |
| Photo upload | `components/PhotoUploader.jsx` + `lib/image.js` — drag-and-drop, JPG/JPEG/PNG/WEBP, 8 MB limit, crop/reposition |
| Registration | `pages/Registration.jsx` — sectioned form, `Save employee` / `Cancel`, duplicate numbers impossible by construction |
| Fullscreen | `lib/fullscreen.js` — per-feed and whole-dashboard, ESC to exit, on Live Vision and Cameras |
| Reports | `pages/Reports.jsx` + CSV export endpoints |
| Settings | `pages/Settings.jsx` — thresholds, processing, retention, accounts, audit log |
| Auth & RBAC | JWT sessions, `admin`/`operator`/`viewer`, lockout after 8 failed attempts |
| Consent management | grant / deny / **withdraw** → template deleted immediately |
| Alternative ID | `employees.alternative_id` for employees who decline recognition |
| Multi-camera identity | each recognition event records its own `camera_id` and timestamp; a person seen on two cameras is only merged when the face template verifies |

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
* **Phone pairing**: the QR code carries a single-use token valid for 5 minutes, claimed
  exactly once (guarded by `status = 'pending'`) and exchanged for a 12-hour session token
  held only by the phone. The public claim endpoint is rate-limited to 20/min. Signalling
  is stored in RLS-protected tables and read with the session token; video itself is
  peer-to-peer and never traverses the API.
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

API smoke test against the running Express server (no database required for these paths):

```
GET  /api/health                    -> 200  {"status":"ok",...}
POST /api/phone/pair                -> 401  Authentication required.
POST /api/phone/signal              -> 401  Authentication required.
GET  /api/phone/session             -> 401  Authentication required.
POST /api/phone/device/heartbeat    -> 401  This device is not paired.
GET  /api/phone/device/signal       -> 401  This device is not paired.
POST /api/phone/claim  {bad body}   -> 422  pairing_token: Required
POST /api/phone/claim  (20 in 60 s) -> 429  Too many pairing attempts.
POST /api/phone/claim  {valid body} -> 503  upstream_unreachable (sandbox has no route to *.supabase.co)
GET  /api/nope                      -> 404  No route for GET /nope
```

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
* Phone-camera routes are mounted and behave correctly without a database: auth guards
  (401), zod validation (422), the pairing rate limiter (429), unknown routes (404), and
  a graceful `503 upstream_unreachable` when Supabase cannot be reached.
* `qrcode-generator` encodes the pairing URL (37 modules for a 76-character link).
* Both migrations applied to the live Supabase project; `camera_sessions` and
  `camera_signals` confirmed with RLS enabled.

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

## Errors found and fixed in the repair pass

| # | Symptom | Cause | Fix |
| --- | --- | --- | --- |
| 1 | `api.put(...)` was not a function — Employees "Save" threw at runtime | `lib/api.js` never exposed `put` | added `put:` alongside `get/post/patch/del` |
| 2 | No way to remove an uploaded photo | route did not exist | `DELETE /api/employees/:id/photo` clears the column, removes the object, audits |
| 3 | Photo upload had no size/type validation client-side | validation lived only on the server | `lib/image.js` — JPG/JPEG/PNG/WEBP, 8 MB cap, clear per-cause messages |
| 4 | Live Vision "Camera source" select did nothing | a database UUID was passed to `getUserMedia` as a browser `deviceId`, so it always silently fell back | real `enumerateDevices()` picker for Camera 01, and the DB id is now used only to attribute recognition events |
| 5 | Phone routes collided with laptop routes (`/phone/signal` vs `/phone/phone/signal`) | device endpoints were mounted under a doubled prefix | renamed to `/phone/device/*` |
| 6 | Stale QR codes stayed scannable after a new one was generated | pending sessions were never retired | `POST /pair` ends any still-pending session for the phone camera |
| 7 | `Card` could not be a fullscreen target | function component, `ref` not forwarded | `forwardRef` on `Card` |
| 8 | Login screen carried a tagline, marketing headline and decorative chips | filler (spec §1) | reduced to the product name and one factual sentence about local processing |
| 9 | **Camera 02 never rendered anywhere** — Cameras said "paired but not streaming" and Live Vision refused to switch | `phoneLink.getState()` exposed the track as `remoteStream`, while both pages read `phone.stream` | the state now exposes `stream`, which is what every consumer reads |
| 10 | Reloading the page lost a paired phone (and its long-poll) | `phoneLink.refresh()` was never called on mount | Cameras and Live Vision rehydrate the session on mount |
| 11 | Enrolling could save employee A's face onto employee B's record | changing the selected employee cleared the photo but not the pending facial samples | employee change now drops samples, quality records, result and any running capture window |
| 12 | At 5/5 samples "Recapture" was disabled and "Capturing…" hung until a 20 s timer fired | target reached did not close the session, and the timer was never cancelled | reaching the target ends the session at once; the timer is tracked and cleared everywhere; Recapture stays enabled |
| 13 | The quality reticle landed nowhere near the face | the overlay drew full-frame coordinates while the video is `object-cover` centre-cropped into a 16:9 box | the exact cover transform is reproduced when drawing, and the bitmap re-measures on resize |
| 14 | Face Enrolment felt sluggish with the camera on | `setLive` fired on every animation frame, re-rendering the whole page ~60×/s | telemetry is published at detection cadence (~8×/s) |
| 15 | Normal app traffic could rate-limit the camera link to death | both signalling polls shared the 300/min general bucket with every other endpoint | signalling has its own 150/min limiter and is exempt from the general one (verified: 150×401 then 429 on `/phone/signal`, while `/health` stayed at 200 immediately after) |
| 16 | Slow, chatty handshake | polls ran at a fixed 1 s / 0.8 s forever, so a reconnect took many round-trips and burned serverless time | adaptive cadence — 700 ms during the handshake, 4 s once established |

Every `<button>` in `client/src/pages` and `client/src/components` was scanned: each one
has an `onClick`, is `type="submit"`, or is associated with a `<form>` by id.

---

## New features in this release

* **PHONE CAMERA (Camera 02)** — QR pairing on the laptop, mobile page at `/pair` with
  permission request, front/rear switch, resolution select, start/stop, reconnect,
  connection status, battery and network telemetry, preview and end-session.
* **WebRTC video** with signalling over the existing HTTPS API (long-poll, no WebSocket,
  no extra public port). Video is peer-to-peer on the local network.
* **Short-lived pairing tokens** (5 min, single use) and 12-hour session tokens.
* **Cameras page** — dedicated PHONE CAMERA section with QR, both feeds side by side,
  switch main view, rename, activate/deactivate, disconnect device.
* **Live Vision** — Camera 01 / Camera 02 switch, real capture-device picker, camera
  connection status, and fullscreen on the individual feed and the whole dashboard.
* **Fullscreen** with ESC exit on Live Vision and Cameras, preserving aspect ratio.
* **Employee photo upload** — large drag-and-drop area, Browse, preview, change image,
  remove image, upload progress, crop/reposition, saved to the employee record and shown
  across the app. Uploaded photos are explicitly *not* facial templates.
* **Registration** — sectioned form with plain-language validation, `Save employee` /
  `Cancel`, loading and success states, and employee numbers generated by a database
  sequence so duplicates are impossible.

---

## Third-party assets

| Asset | Source | Licence |
| --- | --- | --- |
| `client/public/models/tiny_face_detector*`, `face_landmark_68_tiny*`, `face_recognition_model*` | [vladmandic/face-api](https://github.com/vladmandic/face-api) | MIT |
| `client/public/models/pose_landmarker_lite.task`, `hand_landmarker.task` | MediaPipe (Google) model bundles | Apache-2.0 |
| `client/public/mediapipe/wasm/*` | `@mediapipe/tasks-vision` | Apache-2.0 |
| `qrcode-generator` (npm, 0 dependencies) | `qrcode-generator` | MIT |
| Application code in this repository | — | see repository licence |

---

## Data-retention & ethics note

`recognition_events`, `activity_events` and `predictions` are purged after the configured
window (90 / 180 / 90 days) by `rada_purge_old_events()`, scheduled nightly when
`pg_cron` is present.

Camera observations are operational telemetry. **They are not evidence of productivity,
attendance or misconduct**, and the UI says so on every history and report screen.
