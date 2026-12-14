# RADA — AI Employee Attendance System

**RECOGNISE. RECORD. MANAGE.**

RADA is a production-oriented, local-first **employee attendance system**. It recognises
enrolled employees from a camera, records clock-ins at the entrance and clock-outs at the
exit, manages shifts, and reports on who was present, who was late and who worked overtime.

It is **not** a general human monitoring platform. There is no body-skeleton tracking, no
hand-gesture recognition, no posture or activity classification and no movement prediction
anywhere in the product.

```
Browser (React + Vite)  ──►  Express API (Node.js)  ──►  Supabase PostgreSQL
 face-api.js embeddings       JWT + RBAC + audit           employees / shifts
 two WebRTC camera feeds      AES-256-GCM templates        attendance
 local face tracker           rate limiting                attendance_events
                               attendance engine           cameras / audit_logs
```

---

## Table of contents

1. [Requirements](#requirements)
2. [Quick start](#quick-start)
3. [Project layout](#project-layout)
4. [Database](#database)
5. [The attendance engine](#the-attendance-engine)
6. [Features → where they live](#features--where-they-live)
7. [The vision pipeline](#the-vision-pipeline)
8. [Security](#security)
9. [Testing](#testing)
10. [Performance tuning](#performance-tuning)
11. [What has and has not been verified](#what-has-and-has-not-been-verified)
12. [Errors found and fixed](#errors-found-and-fixed)
13. [Third-party assets](#third-party-assets)

---

## Requirements

| Tool | Version |
| --- | --- |
| Node.js | 18.17+ (tested on 22) |
| npm | 9+ |
| Browser | Chrome / Edge 91+, Firefox 89+, Safari 16.4+ |
| Camera | two stations — Camera 01 (entrance) and Camera 02 (exit). Each binds a built-in webcam, a **USB webcam** or a **capture card**, or the phone on the same Wi-Fi |
| Supabase | a project you control (free tier is fine) |

No GPU, no paid AI APIs, no cloud inference. Face detection and embedding extraction run
on the CPU of the machine running the camera.

---

## Quick start

### 1. Database

Apply **all three** migrations in order (Supabase Dashboard → SQL Editor → Run, or
`supabase db push`):

1. [`supabase/migrations/0001_rada_core.sql`](supabase/migrations/0001_rada_core.sql)
2. [`supabase/migrations/0002_camera_sessions.sql`](supabase/migrations/0002_camera_sessions.sql)
3. [`supabase/migrations/0003_attendance.sql`](supabase/migrations/0003_attendance.sql)
4. [`supabase/migrations/0004_capture_devices.sql`](supabase/migrations/0004_capture_devices.sql) — `cameras.capture_device_id` / `capture_label`, the physical binding for each station

* `0001` — `user_accounts`, `employees`, `face_templates`, `cameras`,
  `recognition_events`, `activity_events`, `predictions`, `audit_logs`,
  `system_settings`, RLS deny policies, the private `profile-images` bucket, the
  `EMP-001` numbering sequence and the nightly retention job.
* `0002` — `camera_sessions` (phone pairing, WebRTC session state, telemetry) and
  `camera_signals` (offer/answer/ICE long-poll queue).
* `0003` — **`shifts`, `attendance`, `attendance_events`**, `employees.shift_id`,
  `cameras.camera_role`, the four default shifts, the `attendance.*` settings and
  attendance retention.

`activity_events` and `predictions` are kept so no historical row is destroyed, but
nothing writes to them and no screen reads them any more.

### 2. Backend

```bash
cd server
cp .env.example .env       # then fill in the values
npm install
npm run seed:admin -- admin@yourcompany.com "Your Name"   # optional first admin
npm run dev                # http://localhost:4000
```

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | server-only; **never** sent to the browser |
| `JWT_SECRET` | sign admin sessions |
| `RADA_TEMPLATE_ENCRYPTION_KEY` | optional dedicated key for facial templates |
| `PORT` | default `4000` |
| `CORS_ORIGIN` | default `http://localhost:5173` |

### 3. Frontend

```bash
cd client
npm install
npm run dev                # http://localhost:5173
```

The Vite dev server proxies `/api` to `http://127.0.0.1:4000`.

**Camera 02 (the exit camera)** needs HTTPS on the laptop because the phone scans a QR
code pointing at the deployment. In local development `http://<laptop-ip>:5173` on the
same Wi-Fi is treated as a secure context; in production the Vercel HTTPS URL is used.
Only signalling travels through the API — video is peer-to-peer.

### 4. First run

1. Open `http://localhost:5173` — the login screen offers **Create the first
   administrator** when no account exists.
2. **Employees → New employee** — name, department, job title, email, phone, **assigned
   shift** and a profile photo (browse or capture). A profile photo is **not** a face
   template.
3. **Employees → Enrol faces** — capture ≥ 5 quality samples and save. The employee must
   have granted consent first.
4. **Cameras** — Camera 01 is the entrance, Camera 02 is the exit. Assign each its
   attendance role, then choose its **capture device**: the built-in webcam, any USB
   webcam, or a capture card plugged into this machine. Grant camera access once —
   browsers hide device names until the site is allowed to see them. Camera 02 can
   stay on the paired phone instead (scan the QR code to pair). A binding is saved
   to the camera record, so it survives a reload; unplug the device and the station
   reports `DEVICE UNPLUGGED`, plug it back in and it reconnects on its own.
5. **Live Camera → Start cameras**. When an enrolled employee stands at the entrance:

   ```
   EMPLOYEE RECOGNISED
   JAMES MWANGI
   Employee ID: EMP-001
   Department: Operations
   Status: VERIFIED
   ```

   and the confirmation card reads:

   ```
   CLOCK-IN SUCCESSFUL
   WELCOME BACK, JAMES
   ATTENDANCE RECORDED
   Time: 08:04 AM
   ```

   Anyone without an enrolled template is shown as `UNKNOWN PERSON / Employee not
   registered.` — RADA never invents an identity.

6. Walk to the exit camera: `CLOCK-OUT SUCCESSFUL / GOODBYE, JAMES`.
7. **Dashboard** updates; **Attendance** shows both timestamps and the total duration.

---

## Project layout

```
camera/
├── supabase/migrations/
│   ├── 0001_rada_core.sql
│   ├── 0002_camera_sessions.sql
│   ├── 0003_attendance.sql           # shifts, attendance, attendance_events
│   └── 0004_capture_devices.sql      # physical capture device bound per station
├── server/                           # Express API
│   └── src/
│       ├── lib/
│       │   ├── shifts.js             # timezone-correct shift arithmetic
│       │   ├── attendance.js         # clock-in / clock-out engine
│       │   └── {supabase,crypto,audit}.js
│       ├── middleware/{auth,rateLimit,validate,error}.js
│       └── routes/{auth,employees,enrolment,recognition,shifts,
│                   attendance,cameras,dashboard,reports,settings,phone}.js
│   └── test/{crypto,shifts}.test.js
└── client/                           # React + Vite + Tailwind
    ├── public/models/                # face-api weights only
    ├── public/tfjs/                  # tf.js wasm backend
    └── src/
        ├── ai/
        │   ├── engine.js             # detect → track → verify → report
        │   ├── faceEngine.js         # detection + 128-d embeddings + quality
        │   ├── tracker.js            # multi-face ID assignment
        │   ├── draw.js               # face boxes + identity chips
        │   └── math.js
        ├── pages/                    # 7 nav destinations + sub-pages + /pair
        ├── components/               # ui, Layout, PhotoUploader, QrCode
        └── lib/                      # api, auth, image, phoneLink, fullscreen
```

---

## Database

| Table | Purpose |
| --- | --- |
| `user_accounts` | admin/operator/viewer logins, scrypt hashes, lockout counters |
| `employees` | names, `EMP-001` numbers, department, job title, contact, photo, consent, **`shift_id`** |
| `face_templates` | AES-256-GCM encrypted 128-d embeddings, quality score, sample count |
| `shifts` | `shift_name`, `start_time`, `end_time`, `grace_period`, `working_days`, timestamps |
| `attendance` | one row per clock-in session: `clock_in`, `clock_out`, `total_working_minutes`, `attendance_status`, `late_minutes`, `early_leave_minutes`, `overtime_minutes`, `work_date` |
| `attendance_events` | `event_type` (`clock_in`, `clock_out`, `manual_*`, `correction`, `unknown`), `verification_status`, `confidence_score`, camera, timestamp |
| `cameras` | named cameras, kind, resolution, fps, status, **`camera_role` ∈ {entrance, exit, general}** |
| `recognition_events` | every verification attempt (verified / unknown / rejected) |
| `audit_logs` | who did what, when, from which IP — including every attendance correction |
| `system_settings` | thresholds, cooldowns, processing resolution/fps, retention, **`attendance.*`** |
| `camera_sessions` / `camera_signals` | phone pairing tokens and the WebRTC signalling queue |
| `activity_events`, `predictions` | **retained for history only — no longer written or displayed** |

Constraints enforced in the database: employee-number format, consent/enrolment/status
enums, confidence bounds `0..1`, shift working-day pattern, attendance status enum,
foreign keys with `ON DELETE CASCADE` for biometric data, and a **partial unique index
`uq_attendance_one_open` that allows only one open session per employee** — duplicate
clock-ins are impossible even under concurrent requests.

**Row Level Security is enabled on every table with explicit deny policies for `anon`
and `authenticated`.** Only the backend's service-role client reads or writes them, and
it does so over authenticated JWT endpoints. Biometric templates are never exposed by any
public query — the API only ever returns `enrolled / not enrolled`.

---

## The attendance engine

`server/src/lib/attendance.js` is the single place where attendance is written. Its rules:

1. **An ENTRANCE event opens a session — never a second one.** If an open session exists
   the event returns `already_clocked_in` and writes nothing. The partial unique index
   makes this race-proof.
2. **An EXIT event closes an open session — never a session that is not open.** With no
   open session it returns `no_open_session` and writes nothing.
3. **Disappearance is not departure.** Nothing in the system clocks an employee out
   because they stopped being visible, left the frame, or dropped off the network. Only
   an exit-camera event or an administrator's correction closes a session.
4. **Confirmation and cooldown.** A face must be held continuously for
   `attendance.confirm_ms` (default 3000 ms) before an entrance or exit camera acts, and
   two attendance actions for the same employee are at least
   `attendance.cooldown_ms` (default 120000 ms) apart. Repeated detections therefore
   cannot create duplicate records.
5. **Camera role decides the action.** Only cameras whose `camera_role` is `entrance` or
   `exit` can write attendance; a `general` camera records recognitions only.
6. **Lateness, early departure and overtime** are computed against the employee's shift
   in the organisation's timezone (`attendance.timezone`, default `Africa/Nairobi`), with
   the shift's grace period applied. Overnight shifts (`end_time <= start_time`) are
   attributed to the day they start.
7. **Temporary exits do not close a shift.** A session is closed exactly once; a second
   visit on the same day opens a new session with its own `work_date`.

Manual clock-ins, manual clock-outs and timestamp corrections run through the same
engine with `source: 'manual'`, and every correction stores the administrator, the
original values, the new values, the reason and the timestamp in `audit_logs` and
`attendance_events`.

---

## Features → where they live

| Spec area | Implementation |
| --- | --- |
| Employee registration | `pages/Registration.jsx` — name, auto `EMP-001`, department, job title, email, phone, photo, shift, status |
| Profile photo | `components/PhotoUploader.jsx` + `lib/image.js` — browse/drag-drop/capture, JPG/JPEG/PNG/WEBP, progress, validation, change/remove. **Never a face template.** |
| Facial enrolment | `pages/FaceEnrolment.jsx` → `routes/enrolment.js` (separate step, consent-gated, duplicate detection at 0.78) |
| Recognition | `ai/faceEngine.js` → `POST /api/recognition/match` — server-side compare against encrypted templates |
| Attendance recording | `lib/attendance.js` wired into `routes/recognition.js`, driven by `cameras.camera_role` |
| Shift management | `pages/Shifts.jsx` + `routes/shifts.js` — CRUD, four defaults, grace period, working days, overnight |
| Dashboard | `pages/Overview.jsx` + `routes/dashboard.js` — totals, today's attendance, recent clock-ins/outs, present now, camera status, 14-day chart |
| Employees | `pages/Employees.jsx` — search, filter, profile, edit, change shift, deactivate, delete, attendance history |
| Attendance records | `pages/Attendance.jsx` — filters, manual clock-in/out, timestamp corrections |
| Reports | `pages/Reports.jsx` + `routes/reports.js` — employee/department/date/week/month/shift/status, arrival, departure, duration, late, early, overtime, **CSV and Excel** |
| Live Camera | `pages/LiveVision.jsx` — Camera 01 (entrance) and Camera 02 (exit), both live at once, role selector, fullscreen |
| Hardware connectors | `lib/videoDevices.js` — `useVideoDevices()` enumerates every `videoinput` (built-in webcam, USB webcam, capture card), listens for `devicechange`, and unlocks device labels on demand; `isDeviceMissing()` flags an unplugged binding. Bound per station in `pages/Cameras.jsx`, read back by `pages/LiveVision.jsx` through `cameras.capture_device_id` |
| Phone camera (Camera 02) | `pages/Cameras.jsx` QR → `pages/Pair.jsx` → `lib/phoneLink.js` WebRTC → `routes/phone.js` |
| Fullscreen | `lib/fullscreen.js` — per-feed and whole-dashboard, ESC to exit |
| Consent & biometrics | per-employee consent control, withdrawal deletes the template immediately, alternative ID for non-consenting employees |
| Settings | `pages/Settings.jsx` — thresholds, processing, attendance confirmation/cooldown/overtime, timezone, retention, accounts, consent summary, audit log |
| Auth & RBAC | JWT sessions, `admin`/`operator`/`viewer`, lockout after 8 failed attempts |

Navigation is exactly seven destinations: **Dashboard, Employees, Live Camera, Shifts,
Attendance, Reports, Settings.** Registration, Face Enrolment, Recognition History and
Cameras remain as linked sub-pages.

---

## The vision pipeline

Each processing tick (default 12 fps, 640×480 working canvas), per feed:

1. **Faces** — `face-api.js` (TinyFaceDetector + 68-point landmarks) returns boxes,
   a 128-d descriptor and a composite quality score.
2. **Track** — face boxes are associated to existing tracks by IoU and a tight
   centre-distance gate; new faces get fresh IDs and lost tracks expire after ~1.2 s.
3. **Quality gate** — faces below `recognition.min_face_px` or with quality below 0.35
   are not sent for matching.
4. **Identify** — at most once per 1.2 s per track, embeddings go to
   `POST /api/recognition/match`. The server decrypts templates, computes cosine
   similarity, applies the configured threshold, enforces a per-employee cooldown and
   writes a `recognition_events` row.
5. **Attend** — the matched face must be held for `attendance.confirm_ms`; the server
   then applies the camera role and returns the attendance result, which the Live Camera
   page renders as the clock-in / clock-out confirmation.

If the evidence is weak, RADA returns `unknown` rather than guessing an identity.

---

## Security

* Service-role key exists only in `server/.env` (git-ignored). The browser talks to the
  Express API with relative `/api` URLs.
* Admin passwords are **scrypt** hashes (`N=16384`) verified with `timingSafeEqual`.
* Sessions are JWTs (12 h) signed with `JWT_SECRET`, issuer-locked.
* Facial templates are encrypted at rest with **AES-256-GCM**; the API never returns
  template contents.
* Profile photos live in a **private** bucket streamed through an authenticated endpoint.
* Rate limits: 300 req/min general, 10/15 min sign-in, 600/min vision ingestion,
  150/min camera signalling, 20/min pairing claim.
* Input validation via `zod` on every mutating endpoint; parameterised queries only.
* Every privileged action writes an `audit_logs` row — including every attendance
  correction with the original and updated values.
* Withdrawal or denial of consent immediately deletes the biometric template; the
  employee keeps an `alternative_id` and can still be recorded manually.
* **Phone pairing**: single-use token valid 5 minutes, claimed exactly once, exchanged
  for a 12-hour session token held only by the phone. Signalling is RLS-protected;
  video is peer-to-peer.
* **RADA never deletes, trashes, shares or changes permissions on your files.** The only
  destructive operations are deleting an employee (admin, explicitly confirmed) and
  deleting a shift.

---

## Testing

```bash
cd server && npm test          # crypto + shift arithmetic
cd client && npm test          # tracker + geometry
cd client && npm run build     # production bundle
```

**Current results: server 26/26, client 14/14, production build clean.**

`server/test/shifts.test.js` covers the arithmetic that attendance correctness depends
on: Nairobi is UTC+3 with no daylight saving, the working day rolls at local midnight
not UTC midnight, grace periods absorb lateness, early arrivals are not negative
lateness, unscheduled weekdays are not lateness, early departure and overtime thresholds,
overnight shifts ending the next morning, and all four default shifts.

API smoke test against the running Express server:

```
GET  /api/health                    -> 200
POST /api/phone/pair                -> 401  Authentication required.
POST /api/phone/claim  {bad body}   -> 422  pairing_token: Required
POST /api/phone/claim  (20 in 60 s) -> 429  Too many pairing attempts.
GET  /api/nope                      -> 404
GET  /api/employees                 -> 401  (no token)
```

---

## Performance tuning

Settings:

| Setting | Default | Effect |
| --- | --- | --- |
| `processing.target_fps` | 12 | AI ticks per second per feed |
| `processing.width` × `height` | 640 × 480 | resolution the models actually see |
| `recognition.threshold` | 0.62 | cosine similarity needed to accept an identity |
| `recognition.cooldown_ms` | 1500 | minimum gap between recognition events for one person |
| `recognition.min_face_px` | 80 | faces smaller than this are rejected |
| `attendance.timezone` | `Africa/Nairobi` | zone every working day and lateness figure is derived in |
| `attendance.confirm_ms` | 3000 | how long a face must be held before an attendance action fires |
| `attendance.cooldown_ms` | 120000 | minimum gap between two attendance actions for one employee |
| `attendance.overtime_after_minutes` | 0 | minutes past shift end before overtime accrues |
| `retention.recognition_days` | 90 | recognition event retention |
| `retention.attendance_days` | 730 | attendance event retention |

Both feeds run their own detection loop and share one loaded face model.

---

## What has and has not been verified

**Verified in this environment**

* All three migrations applied to a live Supabase project. `0003` confirmed by querying
  the catalogue: `shifts`, `attendance` and `attendance_events` exist, `employees.shift_id`
  and `cameras.camera_role` exist, `uq_attendance_one_open` exists, RLS is enabled on all
  three new tables, four default shifts are seeded and the `attendance.*` settings are
  present.
* Backend unit tests (crypto + shift arithmetic) — 26/26.
* Frontend unit tests (tracker + geometry) — 14/14.
* `vite build` production bundle compiles cleanly.
* Phone-camera routes behave correctly without a database: auth guards (401), zod
  validation (422), pairing rate limiting (429), unknown routes (404).

**Not verifiable here — needs a real machine with cameras**

* Live webcam capture, real face enrolment and a real identification: this sandbox has
  no camera and its outbound allow-list blocks `*.supabase.co`, so the API cannot reach
  the database from here.
* The end-to-end acceptance flow (register → photo → enrol → shift → entrance clock-in →
  exit clock-out → dashboard → history) and the behaviour of overnight shifts, temporary
  exits and camera disconnections against real hardware.

---

## Errors found and fixed

| # | Symptom | Cause | Fix |
| --- | --- | --- | --- |
| 1 | `api.put(...)` was not a function — Employees "Save" threw at runtime | `lib/api.js` never exposed `put` | added `put:` alongside `get/post/patch/del` |
| 2 | No way to remove an uploaded photo | route did not exist | `DELETE /api/employees/:id/photo` clears the column, removes the object, audits |
| 3 | Photo upload had no size/type validation client-side | validation lived only on the server | `lib/image.js` — JPG/JPEG/PNG/WEBP, 8 MB cap, clear per-cause messages |
| 4 | Live Vision "Camera source" select did nothing | a database UUID was passed to `getUserMedia` as a browser `deviceId` | real `enumerateDevices()` picker; the DB id is used only to attribute recognition events |
| 5 | Phone routes collided with laptop routes | device endpoints mounted under a doubled prefix | renamed to `/phone/device/*` |
| 6 | Stale QR codes stayed scannable | pending sessions were never retired | `POST /pair` ends any still-pending session |
| 7 | `Card` could not be a fullscreen target | function component, `ref` not forwarded | `forwardRef` on `Card` |
| 8 | Login screen carried filler copy | decorative marketing content | reduced to the product name and one factual sentence |
| 9 | **Camera 02 never rendered anywhere** | `phoneLink.getState()` exposed the track as `remoteStream`, consumers read `phone.stream` | the state exposes `stream`, which every consumer reads |
| 10 | Reloading lost the paired phone | `phoneLink.refresh()` never called on mount | Cameras and Live Camera rehydrate on mount |
| 11 | Enrolling could save employee A's face onto employee B | changing employee cleared the photo but not pending samples | employee change drops samples, quality records and any running capture window |
| 12 | At 5/5 samples "Recapture" was disabled and capture hung | target reached did not close the session; timer never cancelled | reaching the target ends the session at once; the timer is cleared everywhere |
| 13 | The quality reticle landed nowhere near the face | overlay drew full-frame coordinates over an `object-cover` centre-cropped video | the exact cover transform is reproduced when drawing |
| 14 | Face Enrolment felt sluggish with the camera on | `setLive` fired on every animation frame | telemetry published at detection cadence |
| 15 | Normal traffic could rate-limit the camera link to death | signalling polls shared the 300/min general bucket | dedicated 150/min signalling limiter, exempt from the general one |
| 16 | Slow, chatty handshake | fixed 1 s / 0.8 s poll forever | adaptive cadence — 700 ms during the handshake, 4 s once established |

Every `<button>` in `client/src/pages` and `client/src/components` has an `onClick`, is
`type="submit"`, or is associated with a `<form>` by id.

---

## Third-party assets

| Asset | Source | Licence |
| --- | --- | --- |
| `client/public/models/tiny_face_detector*`, `face_landmark_68_tiny*`, `face_recognition_model*` | [vladmandic/face-api](https://github.com/vladmandic/face-api) | MIT |
| `client/public/tfjs/*` | `@tensorflow/tfjs-backend-wasm` 4.22.0 | Apache-2.0 |
| `qrcode-generator` (npm, 0 dependencies) | `qrcode-generator` | MIT |
| `xlsx` (npm) | SheetJS Community Edition | Apache-2.0 |
| Application code in this repository | — | see repository licence |

---

## Data-retention & ethics note

`recognition_events` and `attendance_events` are purged after the configured window
(90 / 730 days) by `rada_purge_old_events()`, scheduled nightly when `pg_cron` is
present.

**Attendance records must not be used on their own for disciplinary or employment
decisions.** RADA records what the cameras observed; people forget to badge out, cameras
lose connection, and entrances get busy. Every screen that shows attendance data says so.

Employees who do not consent to facial recognition keep an alternative ID and can be
recorded through manual attendance by an administrator.
