import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();
router.use(requireAuth);

const querySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  employee_id: z.string().uuid().optional(),
  department: z.string().max(80).optional(),
  activity: z.string().max(60).optional(),
  camera_id: z.string().uuid().optional(),
  status: z.enum(['verified', 'unknown']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

function applyFilters(query, q) {
  if (q.from) query = query.gte('created_at', q.from);
  if (q.to) query = query.lte('created_at', q.to);
  if (q.employee_id) query = query.eq('employee_id', q.employee_id);
  if (q.camera_id) query = query.eq('camera_id', q.camera_id);
  return query;
}

/** GET /api/reports/activity — filterable activity history */
router.get('/activity', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const q = req.query;
    let query = supabase
      .from('activity_events')
      .select('id,created_at,activity_type,movement_type,gesture,recognition_status,confidence_score,duration_ms,camera_id,employee_id,employees(employee_number,full_name,department,job_title),cameras(camera_name)')
      .order('created_at', { ascending: false })
      .limit(q.limit);
    query = applyFilters(query, q);
    if (q.activity) query = query.eq('activity_type', q.activity);
    if (q.department) query = query.eq('employees.department', q.department);
    const { data, error } = await query;
    if (error) throw error;
    res.json({ rows: data ?? [] });
  } catch (err) {
    next(err);
  }
});

/** GET /api/reports/recognition */
router.get('/recognition', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const q = req.query;
    let query = supabase
      .from('recognition_events')
      .select('id,created_at,verification_status,confidence_score,face_quality,camera_id,employee_id,employees(employee_number,full_name,department),cameras(camera_name)')
      .order('created_at', { ascending: false })
      .limit(q.limit);
    query = applyFilters(query, q);
    if (q.status) query = query.eq('verification_status', q.status);
    if (q.department) query = query.eq('employees.department', q.department);
    const { data, error } = await query;
    if (error) throw error;
    res.json({ rows: data ?? [] });
  } catch (err) {
    next(err);
  }
});

/** GET /api/reports/predictions */
router.get('/predictions', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const q = req.query;
    let query = supabase
      .from('predictions')
      .select('id,created_at,predicted_activity,confidence_score,actual_activity,resolved_at,employee_id,employees(employee_number,full_name,department)')
      .order('created_at', { ascending: false })
      .limit(q.limit);
    query = applyFilters(query, q);
    const { data, error } = await query;
    if (error) throw error;
    const resolved = (data ?? []).filter((r) => r.actual_activity);
    res.json({
      rows: data ?? [],
      accuracy: resolved.length
        ? {
            resolved: resolved.length,
            correct: resolved.filter((r) => r.predicted_activity === r.actual_activity).length,
            rate: Number((resolved.filter((r) => r.predicted_activity === r.actual_activity).length / resolved.length).toFixed(3)),
          }
        : { resolved: 0, correct: 0, rate: null },
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/reports/summary — per-employee / per-department roll-up */
router.get('/summary', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const q = req.query;
    let query = supabase
      .from('activity_events')
      .select('employee_id,activity_type,confidence_score,created_at,employees(employee_number,full_name,department)')
      .order('created_at', { ascending: false })
      .limit(2000);
    query = applyFilters(query, q);
    if (q.activity) query = query.eq('activity_type', q.activity);
    const { data, error } = await query;
    if (error) throw error;

    const byEmployee = new Map();
    for (const r of data ?? []) {
      const key = r.employee_id ?? 'unknown';
      if (!byEmployee.has(key)) {
        byEmployee.set(key, {
          employee_id: r.employee_id,
          employee_number: r.employees?.employee_number ?? null,
          full_name: r.employees?.full_name ?? 'Unrecognised person',
          department: r.employees?.department ?? null,
          events: 0,
          activities: {},
        });
      }
      const bucket = byEmployee.get(key);
      bucket.events += 1;
      bucket.activities[r.activity_type] = (bucket.activities[r.activity_type] || 0) + 1;
    }
    const rows = [...byEmployee.values()].sort((a, b) => b.events - a.events);
    res.json({ rows });
  } catch (err) {
    next(err);
  }
});

/** GET /api/reports/export?format=csv&kind=activity|recognition|predictions */
router.get('/export', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const kind = String(req.query.kind || 'activity');
    const q = req.query;
    let query;
    if (kind === 'recognition') {
      query = supabase
        .from('recognition_events')
        .select('created_at,verification_status,confidence_score,face_quality,employees(employee_number,full_name,department),cameras(camera_name)')
        .order('created_at', { ascending: false })
        .limit(q.limit);
      query = applyFilters(query, q);
    } else if (kind === 'predictions') {
      query = supabase
        .from('predictions')
        .select('created_at,predicted_activity,confidence_score,actual_activity,resolved_at,employees(employee_number,full_name,department)')
        .order('created_at', { ascending: false })
        .limit(q.limit);
      query = applyFilters(query, q);
    } else {
      query = supabase
        .from('activity_events')
        .select('created_at,activity_type,movement_type,gesture,recognition_status,confidence_score,duration_ms,employees(employee_number,full_name,department),cameras(camera_name)')
        .order('created_at', { ascending: false })
        .limit(q.limit);
      query = applyFilters(query, q);
      if (q.activity) query = query.eq('activity_type', q.activity);
      if (q.department) query = query.eq('employees.department', q.department);
    }
    const { data, error } = await query;
    if (error) throw error;

    const rows = data ?? [];
    const columns =
      kind === 'recognition'
        ? ['created_at', 'employee_number', 'full_name', 'department', 'verification_status', 'confidence_score', 'face_quality', 'camera_name']
        : kind === 'predictions'
          ? ['created_at', 'employee_number', 'full_name', 'department', 'predicted_activity', 'confidence_score', 'actual_activity', 'resolved_at']
          : ['created_at', 'employee_number', 'full_name', 'department', 'activity_type', 'movement_type', 'gesture', 'recognition_status', 'confidence_score', 'duration_ms', 'camera_name'];

    const cell = (v) => {
      if (v == null) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const flat = (r) => ({
      ...r,
      employee_number: r.employees?.employee_number ?? '',
      full_name: r.employees?.full_name ?? '',
      department: r.employees?.department ?? '',
      camera_name: r.cameras?.camera_name ?? '',
    });

    const csv = [
      columns.join(','),
      ...rows.map((r) => {
        const f = flat(r);
        return columns.map((c) => cell(f[c])).join(',');
      }),
    ].join('\n');

    res
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="rada-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`)
      .send(csv);
  } catch (err) {
    next(err);
  }
});

export default router;
