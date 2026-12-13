import { Router } from 'express';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

function daysAgo(n) {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

/** GET /api/dashboard — headline numbers for the administrator dashboard */
router.get('/', async (req, res, next) => {
  try {
    const since = daysAgo(1);

    const [employees, recognitions, activities, predictions, cameras, recent] = await Promise.all([
      supabase
        .from('employees')
        .select('id,status,consent_status,facial_enrolment_status,department', { count: 'exact' })
        .eq('status', 'active'),
      supabase
        .from('recognition_events')
        .select('id,employee_id,verification_status,confidence_score,created_at')
        .gte('created_at', since),
      supabase
        .from('activity_events')
        .select('id,employee_id,activity_type,movement_type,gesture,recognition_status,confidence_score,created_at')
        .gte('created_at', since),
      supabase.from('predictions').select('id,predicted_activity,confidence_score,actual_activity,created_at').gte('created_at', since),
      supabase.from('cameras').select('id,camera_name,status,camera_kind'),
      supabase
        .from('recognition_events')
        .select('id,employee_id,verification_status,confidence_score,created_at,camera_id,employees(employee_number,full_name,department)')
        .order('created_at', { ascending: false })
        .limit(25),
    ]);

    for (const r of [employees, recognitions, activities, predictions, cameras, recent]) {
      if (r.error) throw r.error;
    }

    const recRows = recognitions.data ?? [];
    const actRows = activities.data ?? [];

    const activityDistribution = actRows.reduce((acc, r) => {
      acc[r.activity_type] = (acc[r.activity_type] || 0) + 1;
      return acc;
    }, {});

    const movementDistribution = actRows.reduce((acc, r) => {
      const k = r.movement_type || 'unknown';
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});

    const hourly = Array.from({ length: 24 }, () => 0);
    for (const r of recRows) hourly[new Date(r.created_at).getUTCHours()] += 1;

    const verifiedIds = new Set(recRows.filter((r) => r.verification_status === 'verified' && r.employee_id).map((r) => r.employee_id));

    res.json({
      totals: {
        registered_employees: employees.count ?? 0,
        visible_people_today: new Set([
          ...recRows.filter((r) => r.employee_id).map((r) => r.employee_id),
          ...actRows.map((r) => r.employee_id ?? `anon:${r.id}`),
        ]).size,
        recognised_employees_today: verifiedIds.size,
        unknown_today: recRows.filter((r) => r.verification_status === 'unknown').length,
        active_cameras: (cameras.data ?? []).filter((c) => c.status === 'active').length,
        total_cameras: (cameras.data ?? []).length,
        recognition_events_today: recRows.length,
        activity_events_today: actRows.length,
        predictions_today: (predictions.data ?? []).length,
        enrolled_employees: (employees.data ?? []).filter((e) => e.facial_enrolment_status === 'enrolled').length,
        consented_employees: (employees.data ?? []).filter((e) => e.consent_status === 'granted').length,
      },
      activity_distribution: activityDistribution,
      movement_distribution: movementDistribution,
      hourly_recognition: hourly,
      recent_recognitions: recent.data ?? [],
      cameras: cameras.data ?? [],
      prediction_accuracy: (() => {
        const resolved = (predictions.data ?? []).filter((p) => p.actual_activity);
        if (!resolved.length) return { resolved: 0, correct: 0, rate: null };
        const correct = resolved.filter((p) => p.predicted_activity === p.actual_activity).length;
        return { resolved: resolved.length, correct, rate: Number((correct / resolved.length).toFixed(3)) };
      })(),
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/dashboard/trends — 14-day series for charts */
router.get('/trends', async (req, res, next) => {
  try {
    const since = daysAgo(14);
    const [rec, act] = await Promise.all([
      supabase.from('recognition_events').select('created_at,verification_status').gte('created_at', since),
      supabase.from('activity_events').select('created_at,activity_type').gte('created_at', since),
    ]);
    if (rec.error) throw rec.error;
    if (act.error) throw act.error;

    const buckets = {};
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86_400_000);
      buckets[d.toISOString().slice(0, 10)] = { day: d.toISOString().slice(0, 10), verified: 0, unknown: 0, activities: 0 };
    }
    for (const r of rec.data ?? []) {
      const k = r.created_at.slice(0, 10);
      if (!buckets[k]) continue;
      buckets[k][r.verification_status === 'verified' ? 'verified' : 'unknown'] += 1;
    }
    for (const r of act.data ?? []) {
      const k = r.created_at.slice(0, 10);
      if (buckets[k]) buckets[k].activities += 1;
    }
    res.json({ trends: Object.values(buckets) });
  } catch (err) {
    next(err);
  }
});

export default router;
