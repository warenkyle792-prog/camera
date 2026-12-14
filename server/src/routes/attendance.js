import { Router } from 'express';
import { z } from 'zod';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate, notFound, badRequest } from '../middleware/validate.js';
import { audit } from '../lib/audit.js';
import { applyAttendanceEvent, loadAttendanceSettings, getTodayOverview } from '../lib/attendance.js';
import { evaluateClockIn, evaluateClockOut, workDateOf } from '../lib/shifts.js';

const router = Router();
router.use(requireAuth);

const ATTENDANCE_COLUMNS =
  'id,employee_id,shift_id,work_date,clock_in,clock_out,total_working_minutes,attendance_status,' +
  'late_minutes,early_leave_minutes,overtime_minutes,clock_in_camera_id,clock_out_camera_id,' +
  'is_corrected,correction_reason,corrected_by_email,corrected_at,created_at';

const EMPLOYEE_JOIN =
  'employees(id,employee_number,full_name,department,job_title,profile_image,status,shift_id)';
const SHIFT_JOIN = 'shifts(id,shift_name,start_time,end_time,grace_period,working_days)';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const listQuery = z.object({
  employee_id: z.string().uuid().optional(),
  department: z.string().max(80).optional(),
  shift_id: z.string().uuid().optional(),
  status: z.enum(['open', 'completed', 'incomplete', 'absent', 'on_leave']).optional(),
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
  q: z.string().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

async function settings() {
  return loadAttendanceSettings();
}

/** GET /api/attendance — filtered, paginated session list */
router.get('/', validate(listQuery, 'query'), async (req, res, next) => {
  try {
    const q = req.query;
    const tz = (await settings()).timezone;
    const from = q.from ?? workDateOf(new Date(), tz);
    const to = q.to ?? from;

    let query = supabase
      .from('attendance')
      .select(`${ATTENDANCE_COLUMNS}, ${EMPLOYEE_JOIN}, ${SHIFT_JOIN}`, { count: 'exact' })
      .gte('work_date', from)
      .lte('work_date', to)
      .order('work_date', { ascending: false })
      .order('clock_in', { ascending: false });

    if (q.employee_id) query = query.eq('employee_id', q.employee_id);
    if (q.shift_id) query = query.eq('shift_id', q.shift_id);
    if (q.status) query = query.eq('attendance_status', q.status);
    if (q.department) query = query.eq('employees.department', q.department);

    const offset = (q.page - 1) * q.page_size;
    query = query.range(offset, offset + q.page_size - 1);

    const { data, count, error } = await query;
    if (error) throw error;

    let rows = data ?? [];
    if (q.q?.trim()) {
      const needle = q.q.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          (r.employees?.full_name ?? '').toLowerCase().includes(needle) ||
          (r.employees?.employee_number ?? '').toLowerCase().includes(needle)
      );
    }

    res.json({ rows, total: count ?? rows.length, page: q.page, page_size: q.page_size, timezone: tz });
  } catch (err) {
    next(err);
  }
});

/** GET /api/attendance/today — everything the dashboard shows */
router.get('/today', async (req, res, next) => {
  try {
    res.json(await getTodayOverview());
  } catch (err) {
    next(err);
  }
});

/** GET /api/attendance/employee/:employeeId — full history for one person */
router.get('/employee/:employeeId', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .select(`${ATTENDANCE_COLUMNS}, ${SHIFT_JOIN}`)
      .eq('employee_id', req.params.employeeId)
      .order('work_date', { ascending: false })
      .order('clock_in', { ascending: false })
      .limit(365);
    if (error) throw error;

    const rows = data ?? [];
    const totalMinutes = rows.reduce((a, r) => a + (r.total_working_minutes ?? 0), 0);
    const lateCount = rows.filter((r) => r.late_minutes > 0).length;
    res.json({ rows, summary: { sessions: rows.length, total_minutes: totalMinutes, late_count: lateCount } });
  } catch (err) {
    next(err);
  }
});

/** GET /api/attendance/events — the audit trail shown on the dashboard */
router.get('/events', async (req, res, next) => {
  try {
    const limit = Math.min(100, Number(req.query.limit) || 30);
    const { data, error } = await supabase
      .from('attendance_events')
      .select('id,employee_id,camera_id,attendance_id,event_type,verification_status,confidence_score,note,timestamp,' + EMPLOYEE_JOIN)
      .order('timestamp', { ascending: false })
      .limit(limit);
    if (error) throw error;
    res.json({ events: data ?? [] });
  } catch (err) {
    next(err);
  }
});

const manualSchema = z.object({
  employee_id: z.string().uuid(),
  reason: z.string().trim().max(300).optional().nullable(),
});

/** POST /api/attendance — manual clock-in (administrative correction) */
router.post('/', requireRole('operator'), validate(manualSchema), async (req, res, next) => {
  try {
    const result = await applyAttendanceEvent({
      employeeId: req.body.employee_id,
      cameraRole: 'entrance',
      cameraId: null,
      confidence: null,
      source: 'manual',
      actorEmail: req.user.email,
    });
    if (result.action !== 'clock_in') {
      const message =
        result.reason === 'already_clocked_in'
          ? 'This employee already has an open attendance session.'
          : result.reason === 'employee_inactive'
            ? 'This employee is deactivated.'
            : 'Clock-in could not be recorded.';
      throw badRequest(message, result.reason);
    }
    await audit({
      actor: req.user,
      action: 'attendance.manual_clock_in',
      targetType: 'attendance',
      targetId: result.attendance.id,
      detail: { employee_id: req.body.employee_id, reason: req.body.reason ?? null, at: result.attendance.clock_in },
      ip: req.ip,
    });
    res.status(201).json({ result });
  } catch (err) {
    next(err);
  }
});

const manualOutSchema = z.object({
  reason: z.string().trim().max(300).optional().nullable(),
});

/** POST /api/attendance/:id/clock-out — manual clock-out */
router.post('/:id/clock-out', requireRole('operator'), validate(manualOutSchema), async (req, res, next) => {
  try {
    const rows = await must(supabase.from('attendance').select('employee_id').eq('id', req.params.id).limit(1));
    if (!rows[0]) throw notFound('Attendance record not found.');

    const result = await applyAttendanceEvent({
      employeeId: rows[0].employee_id,
      cameraRole: 'exit',
      cameraId: null,
      confidence: null,
      source: 'manual',
      actorEmail: req.user.email,
    });
    if (result.action !== 'clock_out') {
      throw badRequest('This employee has no open attendance session.', result.reason);
    }
    await audit({
      actor: req.user,
      action: 'attendance.manual_clock_out',
      targetType: 'attendance',
      targetId: result.attendance.id,
      detail: { employee_id: rows[0].employee_id, reason: req.body.reason ?? null, at: result.attendance.clock_out },
      ip: req.ip,
    });
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

const patchSchema = z
  .object({
    clock_in: z.string().datetime({ offset: true }).nullable().optional(),
    clock_out: z.string().datetime({ offset: true }).nullable().optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .refine((v) => v.clock_in !== undefined || v.clock_out !== undefined, {
    message: 'Provide clock_in and/or clock_out.',
  });

/** PATCH /api/attendance/:id — correct timestamps, with a full audit trail */
router.patch('/:id', requireRole('admin'), validate(patchSchema), async (req, res, next) => {
  try {
    const rows = await must(
      supabase
        .from('attendance')
        .select(`${ATTENDANCE_COLUMNS}, ${SHIFT_JOIN}`)
        .eq('id', req.params.id)
        .limit(1)
    );
    const existing = rows[0];
    if (!existing) throw notFound('Attendance record not found.');

    const cfg = await settings();
    const clockIn = 'clock_in' in req.body ? (req.body.clock_in ? new Date(req.body.clock_in) : null) : existing.clock_in ? new Date(existing.clock_in) : null;
    const clockOut = 'clock_out' in req.body ? (req.body.clock_out ? new Date(req.body.clock_out) : null) : existing.clock_out ? new Date(existing.clock_out) : null;

    if (clockIn && clockOut && clockOut.getTime() < clockIn.getTime()) {
      throw badRequest('Clock-out must be after clock-in.', 'invalid_range');
    }

    const shift = existing.shifts ?? null;
    const late = clockIn && shift ? evaluateClockIn(shift, clockIn, cfg.timezone).lateMinutes : existing.late_minutes;
    const out = clockIn && clockOut && shift
      ? evaluateClockOut(shift, clockIn, clockOut, cfg.timezone, { overtimeAfterMinutes: cfg.overtimeAfterMinutes })
      : null;

    const patch = {
      clock_in: clockIn ? clockIn.toISOString() : null,
      clock_out: clockOut ? clockOut.toISOString() : null,
      work_date: clockIn ? workDateOf(clockIn, cfg.timezone) : existing.work_date,
      attendance_status: !clockIn ? 'incomplete' : !clockOut ? 'open' : 'completed',
      total_working_minutes: out ? out.totalMinutes : null,
      late_minutes: clockIn ? late : 0,
      early_leave_minutes: out ? out.earlyLeaveMinutes : 0,
      overtime_minutes: out ? out.overtimeMinutes : 0,
      is_corrected: true,
      correction_reason: req.body.reason,
      corrected_by_email: req.user.email,
      corrected_at: new Date().toISOString(),
    };

    const updated = await must(
      supabase.from('attendance').update(patch).eq('id', existing.id).select(ATTENDANCE_COLUMNS).single()
    );

    const { error: evErr } = await supabase.from('attendance_events').insert({
      employee_id: existing.employee_id,
      attendance_id: existing.id,
      event_type: 'correction',
      verification_status: 'verified',
      note: req.body.reason,
    });
    if (evErr) console.warn('[rada] correction event write failed:', evErr.message);

    await audit({
      actor: req.user,
      action: 'attendance.correct',
      targetType: 'attendance',
      targetId: existing.id,
      detail: {
        reason: req.body.reason,
        before: { clock_in: existing.clock_in, clock_out: existing.clock_out, status: existing.attendance_status },
        after: { clock_in: patch.clock_in, clock_out: patch.clock_out, status: patch.attendance_status },
      },
      ip: req.ip,
    });

    res.json({ attendance: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
