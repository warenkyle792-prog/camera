import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseClock,
  zonedParts,
  workDateOf,
  zonedTimeToInstant,
  shiftEndInstant,
  worksOn,
  evaluateClockIn,
  evaluateClockOut,
  formatClock12,
} from '../src/lib/shifts.js';

const TZ = 'Africa/Nairobi';

const MORNING = { start_time: '06:00', end_time: '14:00', grace_period: 0, working_days: 'mon,tue,wed,thu,fri,sat,sun' };
const DAY = { start_time: '08:00', end_time: '17:00', grace_period: 15, working_days: 'mon,tue,wed,thu,fri' };
const NIGHT = { start_time: '22:00', end_time: '06:00', grace_period: 0, working_days: 'mon,tue,wed,thu,fri,sat,sun' };

/** A date in December 2026 whose weekday (0=Sun) matches `target`. */
function findDate(target) {
  for (let i = 1; i <= 31; i += 1) {
    const d = new Date(Date.UTC(2026, 11, i));
    if (d.getUTCDay() === target) return `2026-12-${String(i).padStart(2, '0')}`;
  }
  throw new Error('no date found');
}

test('parseClock understands 24-hour times', () => {
  assert.equal(parseClock('08:00'), 480);
  assert.equal(parseClock('06:00'), 360);
  assert.equal(parseClock('14:00'), 840);
  assert.equal(parseClock('22:00'), 1320);
  assert.equal(parseClock('06:00:00'), 360);
  assert.equal(parseClock('nonsense'), 0);
  assert.equal(parseClock(null), 0);
});

test('Nairobi is UTC+3 and has no daylight saving', () => {
  const p = zonedParts(new Date('2026-12-13T00:00:00Z'), TZ);
  assert.equal(p.hour, 3);
  assert.equal(p.date, '2026-12-13');
});

test('workDateOf rolls the calendar day at local midnight, not UTC midnight', () => {
  // 22:30 UTC on the 13th is 01:30 on the 14th in Nairobi.
  assert.equal(workDateOf(new Date('2026-12-13T22:30:00Z'), TZ), '2026-12-14');
  assert.equal(workDateOf(new Date('2026-12-13T20:59:00Z'), TZ), '2026-12-13');
});

test('zonedTimeToInstant lands on the requested local wall time', () => {
  const inst = zonedTimeToInstant('2026-12-14', 8 * 60, TZ);
  const p = zonedParts(inst, TZ);
  assert.equal(p.date, '2026-12-14');
  assert.equal(p.hour, 8);
  assert.equal(p.minute, 0);
});

test('on-time clock-in is not late', () => {
  const at = zonedTimeToInstant('2026-12-14', 8 * 60, TZ);
  const r = evaluateClockIn(DAY, at, TZ);
  assert.equal(r.lateMinutes, 0);
  assert.equal(r.scheduled, true);
});

test('lateness is measured past the grace period', () => {
  const fivePast = zonedTimeToInstant('2026-12-14', 8 * 60 + 5, TZ);
  assert.equal(evaluateClockIn({ ...DAY, grace_period: 0 }, fivePast, TZ).lateMinutes, 5);
  assert.equal(evaluateClockIn(DAY, fivePast, TZ).lateMinutes, 0, '15-minute grace absorbs 5 minutes');
  const twentyPast = zonedTimeToInstant('2026-12-14', 8 * 60 + 20, TZ);
  assert.equal(evaluateClockIn(DAY, twentyPast, TZ).lateMinutes, 5);
});

test('arriving before the shift is not negative lateness', () => {
  const early = zonedTimeToInstant('2026-12-14', 7 * 60 + 30, TZ);
  assert.equal(evaluateClockIn(DAY, early, TZ).lateMinutes, 0);
});

test('working an unscheduled weekday is not lateness', () => {
  const saturday = findDate(6); // DAY SHIFT runs mon-fri only
  const at = zonedTimeToInstant(saturday, 10 * 60, TZ);
  const r = evaluateClockIn(DAY, at, TZ);
  assert.equal(r.scheduled, false);
  assert.equal(r.lateMinutes, 0);
  assert.equal(worksOn(MORNING, at, TZ), true, 'morning shift runs every day');
});

test('clock-out at the scheduled end leaves no early departure', () => {
  const inAt = zonedTimeToInstant('2026-12-14', 8 * 60, TZ);
  const outAt = zonedTimeToInstant('2026-12-14', 17 * 60, TZ);
  const r = evaluateClockOut(DAY, inAt, outAt, TZ, { overtimeAfterMinutes: 0 });
  assert.equal(r.totalMinutes, 540);
  assert.equal(r.earlyLeaveMinutes, 0);
  assert.equal(r.overtimeMinutes, 0);
});

test('leaving early is reported in minutes', () => {
  const inAt = zonedTimeToInstant('2026-12-14', 8 * 60, TZ);
  const outAt = zonedTimeToInstant('2026-12-14', 16 * 60 + 30, TZ);
  const r = evaluateClockOut(DAY, inAt, outAt, TZ, { overtimeAfterMinutes: 0 });
  assert.equal(r.earlyLeaveMinutes, 30);
  assert.equal(r.totalMinutes, 510);
  assert.equal(r.overtimeMinutes, 0);
});

test('overtime accrues past the shift end and honours its threshold', () => {
  const inAt = zonedTimeToInstant('2026-12-14', 8 * 60, TZ);
  const outAt = zonedTimeToInstant('2026-12-14', 18 * 60, TZ);
  assert.equal(evaluateClockOut(DAY, inAt, outAt, TZ, { overtimeAfterMinutes: 0 }).overtimeMinutes, 60);
  assert.equal(evaluateClockOut(DAY, inAt, outAt, TZ, { overtimeAfterMinutes: 30 }).overtimeMinutes, 30);
});

test('overnight shift ends the next morning', () => {
  const end = shiftEndInstant('2026-12-14', NIGHT, TZ);
  const p = zonedParts(end, TZ);
  assert.equal(p.date, '2026-12-15');
  assert.equal(p.hour, 6);
});

test('overnight clock-out measures the full night and reports early leaving', () => {
  const inAt = zonedTimeToInstant('2026-12-14', 22 * 60, TZ); // Friday-style night start
  const outAt = new Date(inAt.getTime() + 8 * 60 * 60 * 1000); // 06:00 next morning
  const full = evaluateClockOut(NIGHT, inAt, outAt, TZ, { overtimeAfterMinutes: 0 });
  assert.equal(full.totalMinutes, 480);
  assert.equal(full.earlyLeaveMinutes, 0);
  assert.equal(full.overtimeMinutes, 0);

  const shortOut = new Date(inAt.getTime() + 7.5 * 60 * 60 * 1000); // 05:30
  const partial = evaluateClockOut(NIGHT, inAt, shortOut, TZ, { overtimeAfterMinutes: 0 });
  assert.equal(partial.earlyLeaveMinutes, 30);
  assert.equal(partial.totalMinutes, 450);
});

test('a night shift crossing a weekend still derives one working day', () => {
  const saturday = findDate(6);
  // On time at 22:00 Saturday — the working day stays Saturday even though the
  // shift ends on Sunday morning.
  const onTime = evaluateClockIn(NIGHT, zonedTimeToInstant(saturday, 22 * 60, TZ), TZ);
  assert.equal(onTime.workDate, saturday);
  assert.equal(onTime.lateMinutes, 0);
  // Turning up an hour late on the same night is still one hour late.
  const late = evaluateClockIn(NIGHT, zonedTimeToInstant(saturday, 23 * 60, TZ), TZ);
  assert.equal(late.workDate, saturday);
  assert.equal(late.lateMinutes, 60);
});

test('clock12 formatting matches the on-screen attendance copy', () => {
  const at = zonedTimeToInstant('2026-12-14', 8 * 60 + 4, TZ);
  assert.equal(formatClock12(at, TZ), '08:04 AM');
  const pm = zonedTimeToInstant('2026-12-14', 17 * 60 + 5, TZ);
  assert.equal(formatClock12(pm, TZ), '05:05 PM');
  const noon = zonedTimeToInstant('2026-12-14', 12 * 60, TZ);
  assert.equal(formatClock12(noon, TZ), '12:00 PM');
  const midnight = zonedTimeToInstant('2026-12-14', 0, TZ);
  assert.equal(formatClock12(midnight, TZ), '12:00 AM');
});

test('the four default shifts are all representable', () => {
  const defaults = [
    ['06:00', '14:00'],
    ['08:00', '17:00'],
    ['14:00', '22:00'],
    ['22:00', '06:00'],
  ];
  for (const [start, end] of defaults) {
    const shift = { start_time: start, end_time: end, grace_period: 0, working_days: 'mon,tue,wed,thu,fri,sat,sun' };
    const startAt = zonedTimeToInstant('2026-12-14', parseClock(start), TZ);
    const r = evaluateClockIn(shift, startAt, TZ);
    assert.equal(r.lateMinutes, 0, `${start} should be on time`);
    const endAt = shiftEndInstant('2026-12-14', shift, TZ);
    const out = evaluateClockOut(shift, startAt, endAt, TZ, { overtimeAfterMinutes: 0 });
    assert.equal(out.earlyLeaveMinutes, 0, `${end} should not read as early`);
    assert.equal(out.overtimeMinutes, 0, `${end} should not read as overtime`);
    assert.ok(out.totalMinutes > 0);
  }
});
