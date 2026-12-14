import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { getTodayOverview, loadAttendanceSettings } from '../lib/attendance.js';
import { workDateOf, zonedParts, zonedTimeToInstant } from '../lib/shifts.js';

const router = Router();
router.use(requireAuth);

/**
 * GET /api/dashboard — the attendance dashboard.
 * Every number is derived from attendance rows and active employees; there is
 * no synthetic or demo data anywhere in this response.
 */
router.get('/', async (req, res, next) => {
  try {
    const overview = await getTodayOverview();
    const records = overview.records;

    res.json({
      date: overview.date,
      timezone: overview.timezone,
      totals: {
        total_employees: overview.stats.total_employees,
        present_today: overview.stats.present,
        late_today: overview.stats.late,
        absent_today: overview.stats.absent,
        currently_clocked_in: overview.stats.clocked_in,
        clocked_out: overview.stats.clocked_out,
        on_leave: overview.stats.on_leave,
        no_shift: overview.stats.no_shift,
        not_scheduled_today: overview.stats.not_scheduled_today,
      },
      today: records,
      recent_clock_ins: [...records]
        .filter((r) => r.clock_in)
        .sort((a, b) => String(b.clock_in).localeCompare(String(a.clock_in)))
        .slice(0, 8),
      recent_clock_outs: [...records]
        .filter((r) => r.clock_out)
        .sort((a, b) => String(b.clock_out).localeCompare(String(a.clock_out)))
        .slice(0, 8),
      currently_present: records.filter((r) => r.attendance_status === 'open'),
      recent_events: overview.recent_events,
      cameras: overview.cameras,
      employees: overview.employees,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/dashboard/trends — 14-day attendance series for the overview chart */
router.get('/trends', async (req, res, next) => {
  try {
    const cfg = await loadAttendanceSettings();
    const tz = cfg.timezone;
    const today = workDateOf(new Date(), tz);

    const sinceDate = new Date();
    sinceDate.setUTCDate(sinceDate.getUTCDate() - 13);
    const since = `${sinceDate.getUTCFullYear()}-${String(sinceDate.getUTCMonth() + 1).padStart(2, '0')}-${String(
      sinceDate.getUTCDate()
    ).padStart(2, '0')}`;

    const [attendance, employeesRes] = await Promise.all([
      supabase
        .from('attendance')
        .select('work_date,late_minutes,clock_out,total_working_minutes,attendance_status')
        .gte('work_date', since)
        .lte('work_date', today),
      supabase.from('employees').select('id,shift_id,shifts(working_days)').eq('status', 'active'),
    ]);
    if (attendance.error) throw attendance.error;
    if (employeesRes.error) throw employeesRes.error;

    // Scheduled headcount per weekday, so "absent" is comparable day to day.
    const weekdayDemand = {};
    for (const emp of employeesRes.data ?? []) {
      // Employees with no shift are not "scheduled" on any weekday, so they can
      // never be counted as absent by this chart.
      if (!emp.shifts) continue;
      const days = String(emp.shifts.working_days ?? 'mon,tue,wed,thu,fri').split(',');
      for (const d of days) {
        const k = d.trim();
        weekdayDemand[k] = (weekdayDemand[k] ?? 0) + 1;
      }
    }

    const buckets = {};
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      buckets[key] = { day: key, present: 0, late: 0, absent: 0, completed: 0 };
    }

    const perDay = {};
    for (const r of attendance.data ?? []) {
      const k = r.work_date;
      if (!buckets[k]) continue;
      perDay[k] ??= { present: 0, late: 0, completed: 0 };
      perDay[k].present += 1;
      if (r.late_minutes > 0) perDay[k].late += 1;
      if (r.clock_out) perDay[k].completed += 1;
    }

    const trends = Object.values(buckets).map((b) => {
      const p = perDay[b.day] ?? { present: 0, late: 0, completed: 0 };
      const weekday = zonedParts(zonedTimeToInstant(b.day, 720, tz), tz).weekday;
      const scheduled = weekdayDemand[weekday] ?? 0;
      return {
        day: b.day,
        present: p.present,
        late: p.late,
        completed: p.completed,
        scheduled,
        absent: Math.max(0, scheduled - p.present),
      };
    });

    res.json({ trends });
  } catch (err) {
    next(err);
  }
});

export default router;
