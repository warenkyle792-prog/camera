-- ===========================================================================
-- RADA — ATTENDANCE
-- Shifts, clock-in/clock-out sessions, and the per-camera event trail.
--
-- Design notes
--   * Duplicate clock-ins are prevented structurally: a partial unique index
--     allows only ONE row per employee with clock_out IS NULL.
--   * Employees are never clocked out because they stopped being visible.
--     Only an explicit event on a camera whose role is 'exit' closes a
--     session, or a manual correction by an administrator.
--   * Times are stored as timestamptz; the calendar day an employee is
--     working is stored separately in work_date, computed in the
--     organisation's timezone (Africa/Nairobi by default).
--   * Overnight shifts are expressed as end_time < start_time.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- SHIFTS
-- ---------------------------------------------------------------------------
create table if not exists public.shifts (
  id            uuid primary key default gen_random_uuid(),
  shift_name    text not null unique check (char_length(btrim(shift_name)) between 2 and 60),
  start_time    time not null,
  end_time      time not null,
  grace_period  integer not null default 0 check (grace_period between 0 and 180),
  working_days  text not null default 'mon,tue,wed,thu,fri'
                check (working_days ~* '^(mon|tue|wed|thu|fri|sat|sun)(,(mon|tue|wed|thu|fri|sat|sun))*$'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists trg_shifts_updated on public.shifts;
create trigger trg_shifts_updated before update on public.shifts
  for each row execute function public.set_updated_at();

create index if not exists idx_shifts_name on public.shifts (shift_name);

comment on table public.shifts is
  'Work schedules. end_time < start_time means the shift crosses midnight.';

-- ---------------------------------------------------------------------------
-- ATTENDANCE — one row per clock-in session
-- ---------------------------------------------------------------------------
create table if not exists public.attendance (
  id                     uuid primary key default gen_random_uuid(),
  employee_id            uuid not null references public.employees(id) on delete cascade,
  shift_id               uuid references public.shifts(id) on delete set null,
  work_date              date not null,
  clock_in               timestamptz,
  clock_out              timestamptz,
  total_working_minutes  integer check (total_working_minutes is null or total_working_minutes >= 0),
  attendance_status      text not null default 'open'
                         check (attendance_status in ('open','completed','incomplete','absent','on_leave')),
  late_minutes           integer not null default 0 check (late_minutes >= 0),
  early_leave_minutes    integer not null default 0 check (early_leave_minutes >= 0),
  overtime_minutes       integer not null default 0 check (overtime_minutes >= 0),
  clock_in_camera_id     uuid references public.cameras(id) on delete set null,
  clock_out_camera_id    uuid references public.cameras(id) on delete set null,
  is_corrected           boolean not null default false,
  correction_reason      text check (correction_reason is null or char_length(correction_reason) <= 300),
  corrected_by_email     text,
  corrected_at           timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

drop trigger if exists trg_attendance_updated on public.attendance;
create trigger trg_attendance_updated before update on public.attendance
  for each row execute function public.set_updated_at();

-- Duplicate clock-in prevention: an employee may hold only one OPEN session.
-- A second clock-in attempt hits 23505 and is treated as "already clocked in".
create unique index if not exists uq_attendance_one_open
  on public.attendance (employee_id) where clock_out is null;

create index if not exists idx_attendance_employee on public.attendance (employee_id, work_date desc);
create index if not exists idx_attendance_date on public.attendance (work_date desc);
create index if not exists idx_attendance_status on public.attendance (attendance_status, work_date desc);
create index if not exists idx_attendance_shift on public.attendance (shift_id, work_date desc);
create index if not exists idx_attendance_clockin on public.attendance (clock_in desc);

comment on table public.attendance is
  'Clock-in/clock-out sessions. Never written because a person stopped being visible.';

-- ---------------------------------------------------------------------------
-- ATTENDANCE_EVENTS — what the cameras and the administrators actually did
-- ---------------------------------------------------------------------------
create table if not exists public.attendance_events (
  id                  uuid primary key default gen_random_uuid(),
  employee_id         uuid references public.employees(id) on delete cascade,
  camera_id           uuid references public.cameras(id) on delete set null,
  attendance_id       uuid references public.attendance(id) on delete set null,
  event_type          text not null
                      check (event_type in ('clock_in','clock_out','detection','unknown',
                                            'manual_clock_in','manual_clock_out','correction')),
  verification_status text not null default 'verified'
                      check (verification_status in ('verified','unknown','rejected')),
  confidence_score    real check (confidence_score is null or (confidence_score >= 0 and confidence_score <= 1)),
  note                text check (note is null or char_length(note) <= 300),
  timestamp           timestamptz not null default now(),
  created_at          timestamptz not null default now()
);

create index if not exists idx_attendance_events_time on public.attendance_events (timestamp desc);
create index if not exists idx_attendance_events_emp on public.attendance_events (employee_id, timestamp desc);
create index if not exists idx_attendance_events_cam on public.attendance_events (camera_id, timestamp desc);
create index if not exists idx_attendance_events_type on public.attendance_events (event_type, timestamp desc);

-- ---------------------------------------------------------------------------
-- COLUMNS on existing tables (nothing is dropped, nothing is overwritten)
-- ---------------------------------------------------------------------------
alter table public.employees
  add column if not exists shift_id uuid references public.shifts(id) on delete set null;

create index if not exists idx_employees_shift on public.employees (shift_id);

alter table public.cameras
  add column if not exists camera_role text not null default 'general'
    check (camera_role in ('entrance','exit','general'));

create index if not exists idx_cameras_role on public.cameras (camera_role);

-- ---------------------------------------------------------------------------
-- SEED SHIFTS — the four defaults from the specification, plus custom shifts
-- ---------------------------------------------------------------------------
insert into public.shifts (shift_name, start_time, end_time, grace_period, working_days) values
  ('MORNING SHIFT', '06:00', '14:00', 0, 'mon,tue,wed,thu,fri,sat,sun'),
  ('DAY SHIFT',     '08:00', '17:00', 0, 'mon,tue,wed,thu,fri'),
  ('EVENING SHIFT', '14:00', '22:00', 0, 'mon,tue,wed,thu,fri,sat,sun'),
  ('NIGHT SHIFT',   '22:00', '06:00', 0, 'mon,tue,wed,thu,fri,sat,sun')
on conflict (shift_name) do nothing;

-- ---------------------------------------------------------------------------
-- SETTINGS
-- ---------------------------------------------------------------------------
insert into public.system_settings (key, value, description) values
  ('attendance.timezone',             to_jsonb('Africa/Nairobi'::text), 'IANA timezone used to derive the working day'),
  ('attendance.confirm_ms',           to_jsonb(3000),  'How long a face must be continuously recognised before an attendance action fires'),
  ('attendance.cooldown_ms',          to_jsonb(120000),'Minimum gap between two attendance actions for the same employee'),
  ('attendance.auto_clockout',        to_jsonb(false), 'Never clock out on disappearance — only an exit-camera event or a manual correction may close a session'),
  ('attendance.overtime_after_minutes', to_jsonb(0),   'Minutes past shift end before overtime accrues (0 = none)'),
  ('retention.attendance_days',       to_jsonb(730),   'Days to keep attendance_events')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- DATA RETENTION — extend the existing purge to cover attendance events
-- ---------------------------------------------------------------------------
create or replace function public.rada_purge_old_events()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec int := 0;
  v_act int := 0;
  v_pred int := 0;
  v_att int := 0;
  v_rec_days int;
  v_act_days int;
  v_pred_days int;
  v_att_days int;
begin
  select (value #>> '{}')::int into v_rec_days from system_settings where key = 'retention.recognition_days';
  select (value #>> '{}')::int into v_act_days from system_settings where key = 'retention.activity_days';
  select (value #>> '{}')::int into v_pred_days from system_settings where key = 'retention.prediction_days';
  select (value #>> '{}')::int into v_att_days from system_settings where key = 'retention.attendance_days';

  if v_rec_days is not null then
    delete from recognition_events where created_at < now() - make_interval(days => v_rec_days);
    get diagnostics v_rec = row_count;
  end if;
  if v_act_days is not null then
    delete from activity_events where created_at < now() - make_interval(days => v_act_days);
    get diagnostics v_act = row_count;
  end if;
  if v_pred_days is not null then
    delete from predictions where created_at < now() - make_interval(days => v_pred_days);
    get diagnostics v_pred = row_count;
  end if;
  if v_att_days is not null then
    delete from attendance_events where created_at < now() - make_interval(days => v_att_days);
    get diagnostics v_att = row_count;
  end if;
  return v_rec + v_act + v_pred + v_att;
end;
$$;

-- ---------------------------------------------------------------------------
-- ROW LEVEL SECURITY — deny by default, same policy as every other table.
-- activity_events and predictions keep their (now unused) tables so no
-- historical record is destroyed.
-- ---------------------------------------------------------------------------
alter table public.shifts            enable row level security;
alter table public.attendance        enable row level security;
alter table public.attendance_events enable row level security;

revoke all on public.shifts            from anon, authenticated;
revoke all on public.attendance        from anon, authenticated;
revoke all on public.attendance_events from anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['shifts','attendance','attendance_events'] loop
    execute format('drop policy if exists %I_deny_all on public.%I', t, t);
    execute format('create policy %I_deny_all on public.%I to anon, authenticated using (false) with check (false)', t, t);
  end loop;
end $$;
