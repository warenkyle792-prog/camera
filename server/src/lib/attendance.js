import { supabase, must } from './supabase.js';
import { evaluateClockIn, evaluateClockOut, workDateOf } from './shifts.js';

/**
 * Attendance engine.
 *
 * Rules that this module exists to enforce:
 *   1. An ENTRANCE event opens a session — never a second one.
 *   2. An EXIT event closes an open session — never a session that is not open.
 *   3. Nothing here runs because a person stopped being visible. Disappearance
 *      is not a departure; only an exit-camera event or an administrator's
 *      correction closes a shift.
 *   4. Repeated detections cannot create duplicate records: the database holds
 *      a partial unique index (one open session per employee) and this module
 *      holds a configurable per-employee cooldown.
 */

const DEFAULTS = {
  timezone: 'Africa/Nairobi',
  confirmMs: 3000,
  cooldownMs: 120000,
  overtimeAfterMinutes: 0,
};

/** employeeId -> epoch ms of the last attendance action taken for them. */
const lastActionAt = new Map();

let settingsCache = null;
let settingsCacheAt = 0;
const SETTINGS_TTL_MS = 10_000;

export async function loadAttendanceSettings() {
  if (settingsCache && Date.now() - settingsCacheAt < SETTINGS_TTL_MS) return settingsCache;
  const rows = await must(
    supabase
      .from('system_settings')
      .select('key,value')
      .in('key', [
        'attendance.timezone',
        'attendance.confirm_ms',
        'attendance.cooldown_ms',
        'attendance.overtime_after_minutes',
      ])
  );
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  settingsCache = {
    timezone: String(map['attendance.timezone'] ?? DEFAULTS.timezone),
    confirmMs: Number(map['attendance.confirm_ms'] ?? DEFAULTS.confirmMs),
    cooldownMs: Number(map['attendance.cooldown_ms'] ?? DEFAULTS.cooldownMs),
    overtimeAfterMinutes: Number(map['attendance.overtime_after_minutes'] ?? DEFAULTS.overtimeAfterMinutes),
  };
  settingsCacheAt = Date.now();
  return settingsCache;
}

/** Reset the in-memory cooldowns (used by tests and by POST /recognition/reset). */
export function resetAttendanceCooldowns() {
  lastActionAt.clear();
}

/** Drop the cached settings so the next read sees an admin's changes. */
export function invalidateAttendanceSettings() {
  settingsCache = null;
  settingsCacheAt = 0;
}

function none(reason, extra = {}) {
  return { action: 'none', reason, attendance: null, ...extra };
}

async function writeEvent(row) {
  const { error } = await supabase.from('attendance_events').insert(row);
  if (error) console.warn('[rada] attendance event write failed:', error.message);
}

/**
 * Apply one verified sighting to the attendance record.
 *
 * @param {object} args
 * @param {string} args.employeeId
 * @param {'entrance'|'exit'|'general'} args.cameraRole
 * @param {string|null} args.cameraId
 * @param {number|null} args.confidence
 * @param {'camera'|'manual'} [args.source]
 * @param {string|null} [args.actorEmail] administrator performing a manual action
 * @param {Date} [args.now]
 * @returns {Promise<{action:'clock_in'|'clock_out'|'none', reason:string, attendance:object|null, lateMinutes?:number}>}
 */
export async function applyAttendanceEvent({
  employeeId,
  cameraRole,
  cameraId = null,
  confidence = null,
  source = 'camera',
  actorEmail = null,
  now = new Date(),
}) {
  if (cameraRole !== 'entrance' && cameraRole !== 'exit') {
    return none('camera_not_assigned');
  }

  const settings = await loadAttendanceSettings();
  const tz = settings.timezone;

  // --- per-employee cooldown -------------------------------------------
  const last = lastActionAt.get(employeeId) ?? 0;
  if (source === 'camera' && now.getTime() - last < settings.cooldownMs) {
    return none('cooldown');
  }

  // --- the employee and their shift -------------------------------------
  const rows = await must(
    supabase
      .from('employees')
      .select(
        'id,employee_number,full_name,status,shift_id,' +
          'shifts(id,shift_name,start_time,end_time,grace_period,working_days)'
      )
      .eq('id', employeeId)
      .limit(1)
  );
  const employee = rows[0];
  if (!employee) return none('employee_not_found');
  if (employee.status === 'deactivated') return none('employee_inactive');

  const shift = employee.shifts ?? null;

  if (cameraRole === 'entrance') {
    // --- CLOCK IN -------------------------------------------------------
    const openRows = await must(
      supabase.from('attendance').select('*').eq('employee_id', employeeId).is('clock_out', null).limit(1)
    );
    if (openRows[0]) {
      return none('already_clocked_in', { attendance: openRows[0] });
    }

    const evaluation = shift
      ? evaluateClockIn(shift, now, tz)
      : { workDate: workDateOf(now, tz), lateMinutes: 0, scheduled: true };

    const { data, error } = await supabase
      .from('attendance')
      .insert({
        employee_id: employeeId,
        shift_id: shift?.id ?? null,
        work_date: evaluation.workDate,
        clock_in: now.toISOString(),
        attendance_status: 'open',
        late_minutes: evaluation.lateMinutes,
        clock_in_camera_id: cameraId,
      })
      .select('*')
      .single();

    if (error) {
      // 23505 = the partial unique index: another clock-in won the race.
      if (error.code === '23505') {
        const current = await must(
          supabase.from('attendance').select('*').eq('employee_id', employeeId).is('clock_out', null).limit(1)
        );
        return none('already_clocked_in', { attendance: current[0] ?? null });
      }
      throw error;
    }

    lastActionAt.set(employeeId, now.getTime());
    await writeEvent({
      employee_id: employeeId,
      camera_id: cameraId,
      attendance_id: data.id,
      event_type: source === 'manual' ? 'manual_clock_in' : 'clock_in',
      verification_status: 'verified',
      confidence_score: confidence,
      note: evaluation.lateMinutes > 0 ? `Late by ${evaluation.lateMinutes} min` : null,
    });

    return {
      action: 'clock_in',
      reason: 'clocked_in',
      attendance: data,
      lateMinutes: evaluation.lateMinutes,
      shiftName: shift?.shift_name ?? null,
    };
  }

  // --- CLOCK OUT --------------------------------------------------------
  const openRows = await must(
    supabase.from('attendance').select('*').eq('employee_id', employeeId).is('clock_out', null).limit(1)
  );
  const session = openRows[0];
  if (!session) return none('no_open_session');

  const clockIn = new Date(session.clock_in);
  const evaluation = shift
    ? evaluateClockOut(shift, clockIn, now, tz, { overtimeAfterMinutes: settings.overtimeAfterMinutes })
    : { totalMinutes: Math.max(0, Math.round((now - clockIn) / 60000)), earlyLeaveMinutes: 0, overtimeMinutes: 0 };

  const { data, error } = await supabase
    .from('attendance')
    .update({
      clock_out: now.toISOString(),
      total_working_minutes: evaluation.totalMinutes,
      attendance_status: 'completed',
      early_leave_minutes: evaluation.earlyLeaveMinutes,
      overtime_minutes: evaluation.overtimeMinutes,
      clock_out_camera_id: cameraId,
    })
    .eq('id', session.id)
    .is('clock_out', null)
    .select('*')
    .single();

  if (error || !data) {
    // Someone else closed it between our read and our write.
    const current = await must(supabase.from('attendance').select('*').eq('id', session.id).limit(1));
    return none('already_clocked_out', { attendance: current[0] ?? null });
  }

  lastActionAt.set(employeeId, now.getTime());
  await writeEvent({
    employee_id: employeeId,
    camera_id: cameraId,
    attendance_id: data.id,
    event_type: source === 'manual' ? 'manual_clock_out' : 'clock_out',
    verification_status: 'verified',
    confidence_score: confidence,
    note: `Worked ${evaluation.totalMinutes} min`,
  });

  return {
    action: 'clock_out',
    reason: 'clocked_out',
    attendance: data,
    totalMinutes: evaluation.totalMinutes,
    shiftName: shift?.shift_name ?? null,
  };
}

/** The employee's currently open session, if any. */
export async function getOpenSession(employeeId) {
  const rows = await must(
    supabase.from('attendance').select('*').eq('employee_id', employeeId).is('clock_out', null).limit(1)
  );
  return rows[0] ?? null;
}

const ATTENDANCE_COLUMNS =
  'id,employee_id,shift_id,work_date,clock_in,clock_out,total_working_minutes,attendance_status,' +
  'late_minutes,early_leave_minutes,overtime_minutes,clock_in_camera_id,clock_out_camera_id,' +
  'is_corrected,correction_reason,corrected_by_email,corrected_at,created_at';

const EMPLOYEE_JOIN =
  'employees(id,employee_number,full_name,department,job_title,profile_image,status,shift_id)';
const SHIFT_JOIN = 'shifts(id,shift_name,start_time,end_time,grace_period,working_days)';

/**
 * Everything the attendance dashboard needs for the current working day.
 * Absence is derived: an active employee whose shift runs today and who has
 * no attendance row for today. Employees without a shift are reported
 * separately rather than silently counted as absent.
 */
export async function getTodayOverview() {
  const cfg = await loadAttendanceSettings();
  const tz = cfg.timezone;
  const today = workDateOf(new Date(), tz);

  const [employeesRes, recordsRes, eventsRes, camerasRes] = await Promise.all([
    supabase
      .from('employees')
      .select(`id,employee_number,full_name,department,job_title,profile_image,status,shift_id,${SHIFT_JOIN}`)
      .eq('status', 'active'),
    supabase
      .from('attendance')
      .select(`${ATTENDANCE_COLUMNS}, ${EMPLOYEE_JOIN}, ${SHIFT_JOIN}`)
      .eq('work_date', today)
      .order('clock_in', { ascending: false }),
    supabase
      .from('attendance_events')
      .select(
        'id,employee_id,camera_id,event_type,verification_status,confidence_score,note,timestamp,' + EMPLOYEE_JOIN
      )
      .order('timestamp', { ascending: false })
      .limit(12),
    supabase.from('cameras').select('id,camera_name,camera_role,camera_kind,connection_type,status,last_seen_at'),
  ]);

  for (const r of [employeesRes, recordsRes, eventsRes, camerasRes]) {
    if (r.error) throw r.error;
  }

  const employees = employeesRes.data ?? [];
  const records = recordsRes.data ?? [];
  const present = new Set(records.map((r) => r.employee_id));

  let absent = 0;
  let notScheduled = 0;
  let noShift = 0;
  for (const emp of employees) {
    if (present.has(emp.id)) continue;
    if (!emp.shifts) {
      noShift += 1;
      continue;
    }
    if (worksOn(emp.shifts, new Date(), tz)) absent += 1;
    else notScheduled += 1;
  }

  return {
    date: today,
    timezone: tz,
    stats: {
      total_employees: employees.length,
      present: records.length,
      late: records.filter((r) => r.late_minutes > 0).length,
      absent,
      clocked_in: records.filter((r) => r.attendance_status === 'open').length,
      clocked_out: records.filter((r) => r.clock_out != null).length,
      on_leave: records.filter((r) => r.attendance_status === 'on_leave').length,
      no_shift: noShift,
      not_scheduled_today: notScheduled,
    },
    records,
    recent_events: eventsRes.data ?? [],
    cameras: camerasRes.data ?? [],
    employees,
  };
}

export { ATTENDANCE_COLUMNS, EMPLOYEE_JOIN, SHIFT_JOIN };
