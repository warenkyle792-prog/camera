/**
 * Shift arithmetic in the organisation's timezone.
 *
 * Everything here works on instants (Date) plus an IANA zone. Nairobi has no
 * daylight saving, but the maths is written to survive a zone that does.
 *
 * A shift whose end_time <= start_time crosses midnight: a NIGHT SHIFT of
 * 22:00 -> 06:00 that starts on Friday belongs to Friday's working day and
 * ends on Saturday morning.
 */

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Wall-clock fields of `instant` as seen in `timeZone`. */
export function zonedParts(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  }).formatToParts(instant);
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  const weekday = (o.weekday || '').slice(0, 3).toLowerCase();
  return {
    year: Number(o.year),
    month: Number(o.month),
    day: Number(o.day),
    hour: Number(o.hour),
    minute: Number(o.minute),
    second: Number(o.second),
    weekday: DAY_KEYS.includes(weekday) ? weekday : 'mon',
    date: `${o.year}-${o.month}-${o.day}`,
    minutesOfDay: Number(o.hour) * 60 + Number(o.minute),
  };
}

/** The working day (`YYYY-MM-DD`) that `instant` falls on in `timeZone`. */
export function workDateOf(instant, timeZone) {
  return zonedParts(instant, timeZone).date;
}

/** `'08:00'` or `'08:00:00'` -> 480. */
export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(text ?? ''));
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d + days);
  const dt = new Date(t);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

/**
 * The UTC instant at which the local wall time `minutesOfDay` occurs on
 * `dateStr` in `timeZone`. Iterates because the offset depends on the answer.
 */
export function zonedTimeToInstant(dateStr, minutesOfDay, timeZone) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const want = Date.UTC(y, mo - 1, d, 0, minutesOfDay, 0);
  let guess = want;
  for (let i = 0; i < 4; i += 1) {
    const got = zonedParts(new Date(guess), timeZone);
    const gotAsUtc = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, got.second);
    const delta = want - gotAsUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return new Date(guess);
}

/** True when `shift` runs on the weekday of `instant`. */
export function worksOn(shift, instant, timeZone) {
  const list = String(shift.working_days || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return true;
  return list.includes(zonedParts(instant, timeZone).weekday);
}

/**
 * The instant this shift is scheduled to START for `workDate`.
 * `shiftStart(workDate, shift, tz)`
 */
export function shiftStartInstant(workDate, shift, timeZone) {
  return zonedTimeToInstant(workDate, parseClock(shift.start_time), timeZone);
}

/**
 * The instant this shift is scheduled to END for `workDate`.
 * Handles overnight shifts (end <= start) by rolling to the next calendar day.
 */
export function shiftEndInstant(workDate, shift, timeZone) {
  const start = parseClock(shift.start_time);
  const end = parseClock(shift.end_time);
  const overnight = end <= start;
  return zonedTimeToInstant(overnight ? addDays(workDate, 1) : workDate, end, timeZone);
}

/**
 * Evaluate a clock-in against the employee's shift.
 * @returns {{workDate:string, lateMinutes:number, expectedStart:Date, scheduled:boolean}}
 *   `lateMinutes` is 0 when the shift does not run that weekday — working an
 *   unscheduled day is not lateness.
 */
export function evaluateClockIn(shift, instant, timeZone) {
  const workDate = workDateOf(instant, timeZone);
  const expectedStart = shiftStartInstant(workDate, shift, timeZone);
  const grace = Number(shift.grace_period ?? 0);
  const scheduled = worksOn(shift, instant, timeZone);
  const rawLate = Math.round((instant.getTime() - expectedStart.getTime()) / 60000) - grace;
  return {
    workDate,
    expectedStart,
    scheduled,
    lateMinutes: scheduled && rawLate > 0 ? rawLate : 0,
  };
}

/**
 * Evaluate a clock-out against the session's clock-in.
 * @returns {{totalMinutes:number, earlyLeaveMinutes:number, overtimeMinutes:number}}
 */
export function evaluateClockOut(shift, clockIn, clockOut, timeZone, { overtimeAfterMinutes = 0 } = {}) {
  const workDate = workDateOf(clockIn, timeZone);
  const expectedEnd = shiftEndInstant(workDate, shift, timeZone);
  const totalMinutes = Math.max(0, Math.round((clockOut.getTime() - clockIn.getTime()) / 60000));
  const untilEnd = Math.round((expectedEnd.getTime() - clockOut.getTime()) / 60000);
  const pastEnd = Math.max(0, -untilEnd);
  return {
    totalMinutes,
    expectedEnd,
    earlyLeaveMinutes: untilEnd > 0 ? untilEnd : 0,
    overtimeMinutes: Math.max(0, pastEnd - Number(overtimeAfterMinutes ?? 0)),
  };
}

/** Minutes from midnight in `timeZone` — used to compare against a shift. */
export function minutesOfDay(instant, timeZone) {
  return zonedParts(instant, timeZone).minutesOfDay;
}

/** Render `2026-12-13` plus minutes as `HH:MM` in the zone (for CSV exports). */
export function formatInZone(instant, timeZone) {
  if (!instant) return '';
  const p = zonedParts(new Date(instant), timeZone);
  return `${p.date} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** `08:04 AM` style clock used by the on-screen attendance messages. */
export function formatClock12(instant, timeZone) {
  if (!instant) return '';
  const p = zonedParts(new Date(instant), timeZone);
  const h24 = p.hour;
  const suffix = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} ${suffix}`;
}
