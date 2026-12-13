import { Router } from 'express';
import { z } from 'zod';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate, notFound } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';
import { pairLimiter, signalLimiter } from '../middleware/rateLimit.js';

/**
 * PHONE CAMERA (Camera 02) — pairing and WebRTC signalling.
 *
 * Signalling is stored in `camera_signals` and delivered by long-poll, which
 * keeps the Express app deployable on serverless (no WebSocket support) and
 * needs no extra infrastructure. Video itself never touches this API: once
 * the offer/answer/ICE exchange completes, the phone and laptop stream
 * peer-to-peer over WebRTC.
 *
 * Two credentials:
 *   `pairing_token` — single use, 5 minutes, rendered as a QR code.
 *   `session_token` — issued once on claim, valid for 12 hours, held only by
 *                     the phone.
 */
const router = Router();

const PAIRING_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SIGNAL_BATCH = 50;

function fail(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function makeToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

/** Constant-time comparison that does not leak length. */
function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a ?? '')).digest();
  const hb = createHash('sha256').update(String(b ?? '')).digest();
  return timingSafeEqual(ha, hb);
}

const PHONE_DEVICE_ID = 'rada.phone';
const PHONE_CAMERA_NAME = 'PHONE — MOBILE';

/**
 * The phone is a first-class camera record so recognition events and sessions
 * can reference it. Created on demand, never duplicated.
 */
async function ensurePhoneCamera() {
  const existing = await must(
    supabase.from('cameras').select('id').eq('device_id', PHONE_DEVICE_ID).limit(1)
  );
  if (existing[0]) return existing[0];
  const created = await must(
    supabase
      .from('cameras')
      .insert({
        camera_name: PHONE_CAMERA_NAME,
        location: 'Paired phone',
        device_id: PHONE_DEVICE_ID,
        camera_kind: 'virtual',
        status: 'inactive',
      })
      .select('id')
      .single()
  );
  return created;
}

const SESSION_COLUMNS =
  'id,status,claimed_at,ended_at,last_seen_at,phone_device,phone_facing,phone_resolution,phone_battery,phone_network,camera_id,created_at';

/** Phone-side authentication: session id + session token, header or body. */
async function requirePhone(req, res, next) {
  try {
    const sessionId = req.get('x-session-id') || req.query.session_id || req.body?.session_id;
    const sessionToken = req.get('x-session-token') || req.query.session_token || req.body?.session_token;
    if (!sessionId || !sessionToken) throw fail(401, 'unauthorized', 'This device is not paired.');

    const rows = await must(
      supabase.from('camera_sessions').select('*').eq('id', sessionId).limit(1)
    );
    const session = rows[0];
    if (!session || !session.session_token || !safeEqual(session.session_token, sessionToken)) {
      throw fail(401, 'unauthorized', 'This device is not paired.');
    }
    if (session.status === 'ended') throw fail(410, 'session_ended', 'This camera session has ended.');
    if (!session.claimed_at || Date.now() - Date.parse(session.claimed_at) > SESSION_TTL_MS) {
      throw fail(401, 'session_expired', 'This camera session expired. Scan the QR code again.');
    }
    req.phoneSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

/** Mark a session ended and tell the other peer. */
async function endSession(session, actor) {
  const now = new Date().toISOString();
  await supabase
    .from('camera_sessions')
    .update({ status: 'ended', ended_at: now, last_seen_at: now })
    .eq('id', session.id)
    .neq('status', 'ended');
  await supabase.from('camera_signals').insert({
    session_id: session.id,
    sender: actor,
    recipient: actor === 'laptop' ? 'phone' : 'laptop',
    kind: 'bye',
    payload: { reason: 'ended' },
  });
}

/* ------------------------------------------------------------------ */
/* laptop side (JWT)                                                   */
/* ------------------------------------------------------------------ */

/** POST /api/phone/pair — mint a fresh single-use pairing code. */
router.post('/pair', requireAuth, requireRole('operator'), async (req, res, next) => {
  try {
    // Opportunistic cleanup: abandoned sessions and their signalling rows.
    await supabase
      .from('camera_sessions')
      .delete()
      .lt('created_at', new Date(Date.now() - 24 * 3600 * 1000).toISOString());

    // Only one live pairing code at a time: retire any session still waiting
    // to be claimed so a stale QR code can no longer be scanned.
    const camera = await ensurePhoneCamera();
    const { error: staleErr } = await supabase
      .from('camera_sessions')
      .update({ status: 'ended', ended_at: new Date().toISOString() })
      .eq('camera_id', camera.id)
      .eq('status', 'pending');
    if (staleErr) throw staleErr;

    const pairingToken = makeToken(24);
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    const row = await must(
      supabase
        .from('camera_sessions')
        .insert({
          pairing_token: pairingToken,
          pairing_expires_at: expiresAt,
          status: 'pending',
          camera_id: camera.id,
        })
        .select('id,pairing_expires_at,status')
        .single()
    );
    await audit({
      actor: req.user,
      action: 'camera.pair_create',
      targetType: 'camera_session',
      targetId: row.id,
      ip: req.ip,
    });
    res.status(201).json({
      session_id: row.id,
      pairing_token: pairingToken,
      expires_at: row.pairing_expires_at,
      ttl_s: Math.round(PAIRING_TTL_MS / 1000),
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/phone/session — latest session, for the laptop dashboard. */
router.get('/session', requireAuth, async (req, res, next) => {
  try {
    const rows = await must(
      supabase
        .from('camera_sessions')
        .select(`${SESSION_COLUMNS}, camera:cameras(camera_name)`)
        .order('created_at', { ascending: false })
        .limit(1)
    );
    const session = rows[0] ?? null;
    const fresh =
      session &&
      session.status === 'active' &&
      session.claimed_at &&
      Date.now() - Date.parse(session.claimed_at) <= SESSION_TTL_MS;
    res.json({
      session,
      active: Boolean(fresh),
      pairing_valid:
        Boolean(session) &&
        session.status === 'pending' &&
        Date.parse(session.pairing_expires_at ?? 0) > Date.now(),
    });
  } catch (err) {
    next(err);
  }
});

/** POST /api/phone/end — administrator ends the session. */
router.post('/end', requireAuth, requireRole('operator'), async (req, res, next) => {
  try {
    const rows = await must(
      supabase
        .from('camera_sessions')
        .select('*')
        .neq('status', 'ended')
        .order('created_at', { ascending: false })
        .limit(1)
    );
    const session = rows[0];
    if (!session) throw notFound('No active phone camera session.');
    await endSession(session, 'laptop');
    await audit({
      actor: req.user,
      action: 'camera.session_end',
      targetType: 'camera_session',
      targetId: session.id,
      ip: req.ip,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const laptopSignalSchema = z.object({
  session_id: z.string().uuid(),
  kind: z.enum(['offer', 'answer', 'ice', 'control', 'bye']),
  payload: z.record(z.any()).default({}),
});

/** POST /api/phone/signal — laptop → phone. */
router.post('/signal', requireAuth, validate(laptopSignalSchema), async (req, res, next) => {
  try {
    const rows = await must(
      supabase.from('camera_sessions').select('id,status').eq('id', req.body.session_id).limit(1)
    );
    if (!rows[0]) throw notFound('Camera session not found.');
    if (rows[0].status === 'ended') throw fail(410, 'session_ended', 'This camera session has ended.');
    await must(
      supabase.from('camera_signals').insert({
        session_id: req.body.session_id,
        sender: 'laptop',
        recipient: 'phone',
        kind: req.body.kind,
        payload: req.body.payload,
      })
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** GET /api/phone/signal?session_id=&after= — phone → laptop. */
router.get('/signal', signalLimiter, requireAuth, async (req, res, next) => {
  try {
    const sessionId = String(req.query.session_id || '');
    if (!sessionId) throw fail(400, 'bad_request', 'session_id is required.');
    const after = Number(req.query.after) || 0;
    const rows = await must(
      supabase
        .from('camera_signals')
        .select('id,kind,payload,created_at')
        .eq('session_id', sessionId)
        .eq('recipient', 'laptop')
        .gt('id', after)
        .order('id', { ascending: true })
        .limit(SIGNAL_BATCH)
    );
    res.json({ messages: rows, cursor: rows.length ? rows[rows.length - 1].id : after });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ */
/* phone side (session token — no JWT, the phone never signs in)        */
/* ------------------------------------------------------------------ */

/** POST /api/phone/claim — trade the QR pairing code for a session token. */
const claimSchema = z.object({ pairing_token: z.string().min(10).max(200) });
router.post('/claim', pairLimiter, validate(claimSchema), async (req, res, next) => {
  try {
    const rows = await must(
      supabase
        .from('camera_sessions')
        .select('id,status,pairing_expires_at')
        .eq('pairing_token', req.body.pairing_token)
        .eq('status', 'pending')
        .limit(1)
    );
    const pending = rows[0];
    if (!pending) {
      throw fail(400, 'invalid_pairing', 'This QR code is no longer valid. Generate a new one on the laptop.');
    }
    if (Date.parse(pending.pairing_expires_at) < Date.now()) {
      throw fail(400, 'pairing_expired', 'This QR code has expired. Generate a new one on the laptop.');
    }

    const sessionToken = makeToken(32);
    const now = new Date().toISOString();
    // Guarded by `status = 'pending'` so exactly one claim can win.
    const claimed = await must(
      supabase
        .from('camera_sessions')
        .update({ status: 'active', session_token: sessionToken, claimed_at: now, last_seen_at: now })
        .eq('id', pending.id)
        .eq('status', 'pending')
        .select('id,session_token,claimed_at')
        .limit(1)
    );
    if (!claimed[0]) {
      throw fail(400, 'invalid_pairing', 'This QR code has already been used. Generate a new one.');
    }
    res.json({
      session_id: claimed[0].id,
      session_token: claimed[0].session_token,
      expires_at: new Date(Date.parse(claimed[0].claimed_at) + SESSION_TTL_MS).toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

const heartbeatSchema = z.object({
  battery: z.number().min(0).max(100).nullable().optional(),
  network: z.string().max(60).nullable().optional(),
  facing: z.enum(['user', 'environment']).nullable().optional(),
  resolution: z.string().max(40).nullable().optional(),
  device: z.string().max(160).nullable().optional(),
});

/** POST /api/phone/heartbeat — keeps the session alive and reports status. */
router.post('/device/heartbeat', requirePhone, validate(heartbeatSchema), async (req, res, next) => {
  try {
    const patch = { last_seen_at: new Date().toISOString() };
    if (req.body.battery !== undefined) patch.phone_battery = req.body.battery;
    if (req.body.network !== undefined) patch.phone_network = req.body.network;
    if (req.body.facing !== undefined) patch.phone_facing = req.body.facing;
    if (req.body.resolution !== undefined) patch.phone_resolution = req.body.resolution;
    if (req.body.device !== undefined) patch.phone_device = req.body.device;
    await supabase.from('camera_sessions').update(patch).eq('id', req.phoneSession.id);
    res.json({ ok: true, status: req.phoneSession.status });
  } catch (err) {
    next(err);
  }
});

/** GET /api/phone/device/session — the phone's own session state. */
router.get('/device/session', requirePhone, async (req, res, next) => {
  try {
    res.json({
      session: {
        id: req.phoneSession.id,
        status: req.phoneSession.status,
        claimed_at: req.phoneSession.claimed_at,
        camera_id: req.phoneSession.camera_id,
      },
    });
  } catch (err) {
    next(err);
  }
});

const phoneSignalSchema = z.object({
  kind: z.enum(['offer', 'answer', 'ice', 'control', 'bye']),
  payload: z.record(z.any()).default({}),
});

/** POST /api/phone/device/signal — phone → laptop. */
router.post('/device/signal', requirePhone, validate(phoneSignalSchema), async (req, res, next) => {
  try {
    await must(
      supabase.from('camera_signals').insert({
        session_id: req.phoneSession.id,
        sender: 'phone',
        recipient: 'laptop',
        kind: req.body.kind,
        payload: req.body.payload,
      })
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** GET /api/phone/device/signal?after= — laptop → phone. */
router.get('/device/signal', signalLimiter, requirePhone, async (req, res, next) => {
  try {
    const after = Number(req.query.after) || 0;
    const rows = await must(
      supabase
        .from('camera_signals')
        .select('id,kind,payload,created_at')
        .eq('session_id', req.phoneSession.id)
        .eq('recipient', 'phone')
        .gt('id', after)
        .order('id', { ascending: true })
        .limit(SIGNAL_BATCH)
    );
    res.json({ messages: rows, cursor: rows.length ? rows[rows.length - 1].id : after });
  } catch (err) {
    next(err);
  }
});

/** POST /api/phone/device/end — the phone leaves the session. */
router.post('/device/end', requirePhone, async (req, res, next) => {
  try {
    await endSession(req.phoneSession, 'phone');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
