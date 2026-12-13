import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();
router.use(requireAuth);

/** Last activity written per (session, track) so we only log transitions. */
const lastActivity = new Map();
const lastPrediction = new Map();
const ACTIVITY_MIN_GAP_MS = 4000;
const PREDICTION_MIN_GAP_MS = 8000;

const activitySchema = z.object({
  camera_id: z.string().uuid().optional().nullable(),
  session_id: z.string().min(4).max(64),
  events: z
    .array(
      z.object({
        track_id: z.number().int().nonnegative(),
        employee_id: z.string().uuid().optional().nullable(),
        activity_type: z.string().trim().min(1).max(60),
        movement_type: z.string().trim().max(60).optional().nullable(),
        gesture: z.string().trim().max(60).optional().nullable(),
        recognition_status: z.enum(['verified', 'unknown']).default('unknown'),
        confidence_score: z.number().min(0).max(1).optional().nullable(),
        duration_ms: z.number().int().min(0).max(3_600_000).optional().nullable(),
      })
    )
    .min(1)
    .max(12),
});

/**
 * POST /api/events/activity
 * Records activity transitions. Repeats of the same activity for the same
 * track within the gap window are swallowed.
 */
router.post('/activity', validate(activitySchema), async (req, res, next) => {
  try {
    const { camera_id, session_id, events } = req.body;
    const now = Date.now();
    const rows = [];

    for (const ev of events) {
      const key = `${session_id}:${ev.track_id}`;
      const prev = lastActivity.get(key);
      const changed = prev?.activity !== ev.activity_type || prev?.gesture !== (ev.gesture ?? null);
      const stale = !prev || now - prev.at >= ACTIVITY_MIN_GAP_MS;
      if (!changed && !stale) continue;
      lastActivity.set(key, { activity: ev.activity_type, gesture: ev.gesture ?? null, at: now });
      rows.push({
        camera_id: camera_id ?? null,
        employee_id: ev.employee_id ?? null,
        activity_type: ev.activity_type,
        movement_type: ev.movement_type ?? null,
        gesture: ev.gesture ?? null,
        recognition_status: ev.recognition_status,
        confidence_score: ev.confidence_score ?? null,
        duration_ms: ev.duration_ms ?? null,
        tracking_id: ev.track_id,
        session_id,
      });
    }

    let written = 0;
    if (rows.length) {
      const { error } = await supabase.from('activity_events').insert(rows);
      if (error) throw error;
      written = rows.length;
    }
    if (lastActivity.size > 5000) {
      for (const [k, v] of lastActivity) if (now - v.at > 600_000) lastActivity.delete(k);
    }
    res.status(201).json({ written });
  } catch (err) {
    next(err);
  }
});

const predictionSchema = z.object({
  camera_id: z.string().uuid().optional().nullable(),
  session_id: z.string().min(4).max(64),
  events: z
    .array(
      z.object({
        track_id: z.number().int().nonnegative(),
        employee_id: z.string().uuid().optional().nullable(),
        predicted_activity: z.string().trim().min(1).max(60),
        confidence_score: z.number().min(0).max(1).optional().nullable(),
        actual_activity: z.string().trim().max(60).optional().nullable(),
      })
    )
    .min(1)
    .max(12),
});

/** POST /api/events/prediction */
router.post('/prediction', validate(predictionSchema), async (req, res, next) => {
  try {
    const { camera_id, session_id, events } = req.body;
    const now = Date.now();
    const rows = [];

    for (const ev of events) {
      const key = `${session_id}:${ev.track_id}`;
      const prev = lastPrediction.get(key);
      if (prev && prev.predicted === ev.predicted_activity && now - prev.at < PREDICTION_MIN_GAP_MS) continue;
      lastPrediction.set(key, { predicted: ev.predicted_activity, at: now });
      rows.push({
        camera_id: camera_id ?? null,
        employee_id: ev.employee_id ?? null,
        predicted_activity: ev.predicted_activity,
        confidence_score: ev.confidence_score ?? null,
        actual_activity: ev.actual_activity ?? null,
        tracking_id: ev.track_id,
        session_id,
      });
    }

    let written = 0;
    if (rows.length) {
      const { error } = await supabase.from('predictions').insert(rows);
      if (error) throw error;
      written = rows.length;
    }
    if (lastPrediction.size > 5000) {
      for (const [k, v] of lastPrediction) if (now - v.at > 900_000) lastPrediction.delete(k);
    }
    res.status(201).json({ written });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/events/prediction/:id/resolve
 * Records what actually happened so predictions can be scored later.
 */
router.post('/prediction/:id/resolve', async (req, res, next) => {
  try {
    const actual = String(req.body?.actual_activity || '').trim().slice(0, 60);
    if (!actual) return res.status(422).json({ error: { code: 'validation_error', message: 'actual_activity is required.' } });
    const rows = await must(
      supabase
        .from('predictions')
        .update({ actual_activity: actual, resolved_at: new Date().toISOString() })
        .eq('id', req.params.id)
        .is('resolved_at', null)
        .select('id')
        .limit(1)
    );
    return res.json({ ok: rows.length === 1 });
  } catch (err) {
    return next(err);
  }
});

export default router;
