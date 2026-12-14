import { Router } from 'express';
import { z } from 'zod';
import * as XLSX from 'xlsx';
import { supabase, must } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { loadAttendanceSettings } from '../lib/attendance.js';
import { workDateOf, zonedParts, formatInZone } from '../lib/shifts.js';

const router = Router();
router.use(requireAuth);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const querySchema = z.object({
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
  period: z.enum(['week', 'month', '30d']).optional(),
  employee_id: z.string().uuid().optional(),
  department: z.string().max(80).optional(),
  shift_id: z.string().uuid().optional(),
  status: z.enum(['open', 'completed', 'incomplete', 'absent', 'on_leave']).optional(),
  flag: z.enum(['late', 'early', 'overtime', 'ontime']).optional(),
  q: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(2000),
  format: z.enum(['csv', 'xlsx']).optional(),
  kind: z.string().max(30).optional(),
});

/** Resolve the requested window in the organisation's timezone. */
async function resolveRange(q) {
  const { timezone } = await loadAttendanceSettings();
  const today = workDateOf(new Date(), timezone);
  if (q.from || q.to) return { from: q.from ?? null, to: q.to ?? null, timezone };
  if (q.period === 'week') {
    const p = zonedParts(new Date(), timezone);
    const idx = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(p.weekday);
    const sinceMonday = new Date(Date.now() - ((idx + 6) % 7) * 86_400_000);
    return { from: workDateOf(sinceMonday, timezone), to: p.date, timezone };
  }
  if (q.period === 'month') {
    const p = zonedParts(new Date(), timezone);
    return { from: `${p.year}-${String(p.month).padStart(2, '0')}-01`, to: p.date, timezone };
  }
  const back = new Date(Date.now() - 29 * 86_400_000);
  return { from: workDateOf(back, timezone), to: today, timezone };
}

const ROW_COLUMNS =
  'id,employee_id,shift_id,work_date,clock_in,clock_out,total_working_minutes,attendance_status,' +
  'late_minutes,early_leave_minutes,overtime_minutes,is_corrected,correction_reason,corrected_by_email,created_at';

const JOIN =
  'employees(id,employee_number,full_name,department,job_title,profile_image,status),' +
  'shifts(id,shift_name,start_time,end_time,grace_period,working_days)';

async function fetchRows(q) {
  const range = await resolveRange(q);
  let query = supabase
    .from('attendance')
    .select(`${ROW_COLUMNS}, ${JOIN}`)
    .order('work_date', { ascending: false })
    .order('clock_in', { ascending: true });

  if (range.from) query = query.gte('work_date', range.from);
  if (range.to) query = query.lte('work_date', range.to);
  if (q.employee_id) query = query.eq('employee_id', q.employee_id);
  if (q.shift_id) query = query.eq('shift_id', q.shift_id);
  if (q.status) query = query.eq('attendance_status', q.status);
  if (q.department) query = query.eq('employees.department', q.department);
  if (q.flag === 'late') query = query.gt('late_minutes', 0);
  if (q.flag === 'early') query = query.gt('early_leave_minutes', 0);
  if (q.flag === 'overtime') query = query.gt('overtime_minutes', 0);
  if (q.flag === 'ontime') query = query.eq('late_minutes', 0);
  query = query.limit(q.limit);

  const { data, error } = await query;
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
  return { rows, range };
}

function rollUp(rows) {
  const byEmployee = new Map();
  const byDepartment = new Map();

  for (const r of rows) {
    const emp = r.employees;
    const key = emp?.employee_id ?? r.employee_id ?? 'none';
    if (!byEmployee.has(key)) {
      byEmployee.set(key, {
        employee_id: r.employee_id,
        employee_number: emp?.employee_number ?? '',
        full_name: emp?.full_name ?? 'Unknown',
        department: emp?.department ?? 'Unassigned',
        sessions: 0,
        days_present: new Set(),
        total_minutes: 0,
        late_count: 0,
        early_count: 0,
        overtime_minutes: 0,
        first_arrival: null,
        last_departure: null,
      });
    }
    const e = byEmployee.get(key);
    e.sessions += 1;
    e.days_present.add(r.work_date);
    e.total_minutes += r.total_working_minutes ?? 0;
    if (r.late_minutes > 0) e.late_count += 1;
    if (r.early_leave_minutes > 0) e.early_count += 1;
    e.overtime_minutes += r.overtime_minutes ?? 0;
    if (r.clock_in && (!e.first_arrival || r.clock_in < e.first_arrival)) e.first_arrival = r.clock_in;
    if (r.clock_out && (!e.last_departure || r.clock_out > e.last_departure)) e.last_departure = r.clock_out;

    const dept = emp?.department ?? 'Unassigned';
    if (!byDepartment.has(dept)) {
      byDepartment.set(dept, { department: dept, sessions: 0, total_minutes: 0, late_count: 0, overtime_minutes: 0 });
    }
    const d = byDepartment.get(dept);
    d.sessions += 1;
    d.total_minutes += r.total_working_minutes ?? 0;
    if (r.late_minutes > 0) d.late_count += 1;
    d.overtime_minutes += r.overtime_minutes ?? 0;
  }

  const employees = [...byEmployee.values()]
    .map((e) => ({ ...e, days_present: e.days_present.size }))
    .sort((a, b) => b.sessions - a.sessions);
  const departments = [...byDepartment.values()].sort((a, b) => b.sessions - a.sessions);

  const totalMinutes = rows.reduce((a, r) => a + (r.total_working_minutes ?? 0), 0);
  return {
    employees,
    departments,
    totals: {
      sessions: rows.length,
      total_minutes: totalMinutes,
      late: rows.filter((r) => r.late_minutes > 0).length,
      early: rows.filter((r) => r.early_leave_minutes > 0).length,
      overtime_minutes: rows.reduce((a, r) => a + (r.overtime_minutes ?? 0), 0),
      corrected: rows.filter((r) => r.is_corrected).length,
    },
  };
}

/** GET /api/reports/attendance — filterable attendance report */
router.get('/attendance', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const { rows, range } = await fetchRows(req.query);
    res.json({ rows, range, ...rollUp(rows) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/reports/summary — per-employee and per-department roll-up */
router.get('/summary', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const { rows, range } = await fetchRows(req.query);
    res.json({ range, ...rollUp(rows) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/reports/recognition — history of recognitions (sub-page) */
router.get('/recognition', async (req, res, next) => {
  try {
    const limit = Math.min(1000, Number(req.query.limit) || 300);
    const { data, error } = await supabase
      .from('recognition_events')
      .select(
        'id,created_at,verification_status,confidence_score,face_quality,camera_id,employee_id,' +
          'employees(employee_number,full_name,department),cameras(camera_name)'
      )
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    res.json({ rows: data ?? [] });
  } catch (err) {
    next(err);
  }
});

const CSV_COLUMNS = [
  'work_date',
  'employee_number',
  'full_name',
  'department',
  'job_title',
  'shift_name',
  'shift_start',
  'shift_end',
  'clock_in',
  'clock_out',
  'total_working_minutes',
  'late_minutes',
  'early_leave_minutes',
  'overtime_minutes',
  'attendance_status',
  'corrected',
  'correction_reason',
  'corrected_by',
];

function flatten(r, timezone) {
  return {
    work_date: r.work_date,
    employee_number: r.employees?.employee_number ?? '',
    full_name: r.employees?.full_name ?? '',
    department: r.employees?.department ?? '',
    job_title: r.employees?.job_title ?? '',
    shift_name: r.shifts?.shift_name ?? '',
    shift_start: r.shifts?.start_time ?? '',
    shift_end: r.shifts?.end_time ?? '',
    clock_in: r.clock_in ? formatInZone(r.clock_in, timezone) : '',
    clock_out: r.clock_out ? formatInZone(r.clock_out, timezone) : '',
    total_working_minutes: r.total_working_minutes ?? '',
    late_minutes: r.late_minutes ?? 0,
    early_leave_minutes: r.early_leave_minutes ?? 0,
    overtime_minutes: r.overtime_minutes ?? 0,
    attendance_status: r.attendance_status,
    corrected: r.is_corrected ? 'yes' : 'no',
    correction_reason: r.correction_reason ?? '',
    corrected_by: r.corrected_by_email ?? '',
  };
}

/** GET /api/reports/export?kind=attendance&format=csv|xlsx */
router.get('/export', validate(querySchema, 'query'), async (req, res, next) => {
  try {
    const { rows, range } = await fetchRows(req.query);
    const { timezone } = await loadAttendanceSettings();
    const flat = rows.map((r) => flatten(r, timezone));
    const stamp = new Date().toISOString().slice(0, 10);
    const format = req.query.format ?? 'csv';

    if (format === 'xlsx') {
      const sheet = XLSX.utils.json_to_sheet(flat, { header: CSV_COLUMNS });
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, 'Attendance');
      const buf = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
      res
        .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .set('Content-Disposition', `attachment; filename="rada-attendance-${stamp}.xlsx"`)
        .send(Buffer.from(buf));
      return;
    }

    const cell = (v) => {
      if (v == null) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [CSV_COLUMNS.join(','), ...flat.map((r) => CSV_COLUMNS.map((c) => cell(r[c])).join(','))].join('\n');
    res
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="rada-attendance-${stamp}.csv"`)
      .send(csv);
  } catch (err) {
    next(err);
  }
});

export default router;
