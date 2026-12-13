-- ============================================================================
-- RADA AI VISION — core schema
-- Apply to the target Supabase project (eventtracker / rhwxkaaozynufbyyzdco)
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- USER_ACCOUNTS — administrator / operator / viewer login
-- Passwords are stored as scrypt hashes produced by the RADA backend.
-- ---------------------------------------------------------------------------
create table if not exists public.user_accounts (
  id                   uuid primary key default gen_random_uuid(),
  email                text not null unique
                       check (email = lower(email) and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  password_hash        text not null,
  role                 text not null default 'viewer'
                       check (role in ('admin','operator','viewer')),
  full_name            text,
  status               text not null default 'active'
                       check (status in ('active','disabled')),
  failed_login_attempts integer not null default 0 check (failed_login_attempts >= 0),
  locked_until         timestamptz,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

drop trigger if exists trg_user_accounts_updated on public.user_accounts;
create trigger trg_user_accounts_updated before update on public.user_accounts
  for each row execute function public.set_updated_at();

create index if not exists idx_user_accounts_role on public.user_accounts (role);

comment on table public.user_accounts is
  'RADA administrators. Credentials never leave the backend; hashes are scrypt.';

-- ---------------------------------------------------------------------------
-- EMPLOYEES — the single source of truth for every name RADA displays
-- ---------------------------------------------------------------------------
create sequence if not exists public.employee_number_seq start 1 increment 1;

create or replace function public.assign_employee_number()
returns trigger
language plpgsql
as $$
begin
  if new.employee_number is null or btrim(new.employee_number) = '' then
    new.employee_number := 'EMP-' || lpad(nextval('public.employee_number_seq')::text, 3, '0');
  end if;
  return new;
end;
$$;

create table if not exists public.employees (
  id                      uuid primary key default gen_random_uuid(),
  employee_number         text not null unique
                          check (employee_number ~* '^EMP-[0-9]{3,}$'),
  full_name               text not null check (char_length(btrim(full_name)) between 2 and 120),
  department              text not null default 'Unassigned'
                          check (char_length(department) <= 80),
  job_title               text check (job_title is null or char_length(job_title) <= 120),
  email                   text check (email is null or email = lower(email)),
  phone                   text check (phone is null or phone ~* '^[0-9+()\- .]{5,25}$'),
  profile_image           text,
  facial_enrolment_status text not null default 'not_enrolled'
                          check (facial_enrolment_status in ('not_enrolled','pending','enrolled','failed')),
  status                  text not null default 'active'
                          check (status in ('active','deactivated')),
  consent_status          text not null default 'not_requested'
                          check (consent_status in ('not_requested','granted','denied','withdrawn')),
  consent_granted_at      timestamptz,
  consent_withdrawn_at    timestamptz,
  alternative_id          text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

drop trigger if exists trg_employees_number on public.employees;
create trigger trg_employees_number before insert on public.employees
  for each row execute function public.assign_employee_number();

drop trigger if exists trg_employees_updated on public.employees;
create trigger trg_employees_updated before update on public.employees
  for each row execute function public.set_updated_at();

create index if not exists idx_employees_full_name on public.employees (lower(full_name));
create index if not exists idx_employees_department on public.employees (department);
create index if not exists idx_employees_status on public.employees (status);
create index if not exists idx_employees_enrolment on public.employees (facial_enrolment_status);

comment on table public.employees is
  'Registered employees. RADA must never display a name that is not in this table.';

-- ---------------------------------------------------------------------------
-- FACE_TEMPLATES — biometric templates. Encrypted at rest by the backend.
-- Never readable through the public API; RLS denies anon/authenticated.
-- ---------------------------------------------------------------------------
create table if not exists public.face_templates (
  id                 uuid primary key default gen_random_uuid(),
  employee_id        uuid not null references public.employees(id) on delete cascade,
  encrypted_template text not null,
  model_version      text not null default 'faceapi-128d-v1',
  embedding_dim      integer not null default 128 check (embedding_dim > 0),
  quality_score      real check (quality_score is null or (quality_score >= 0 and quality_score <= 1)),
  sample_count       integer not null default 1 check (sample_count > 0),
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

drop trigger if exists trg_face_templates_updated on public.face_templates;
create trigger trg_face_templates_updated before update on public.face_templates
  for each row execute function public.set_updated_at();

create index if not exists idx_face_templates_employee on public.face_templates (employee_id)
  where is_active;

comment on table public.face_templates is
  'Encrypted facial embeddings. Accessible only to the RADA backend service role.';

-- ---------------------------------------------------------------------------
-- CAMERAS
-- ---------------------------------------------------------------------------
create table if not exists public.cameras (
  id           uuid primary key default gen_random_uuid(),
  camera_name  text not null unique check (char_length(btrim(camera_name)) between 2 and 80),
  location     text check (location is null or char_length(location) <= 120),
  device_id    text,
  camera_kind  text not null default 'webcam'
               check (camera_kind in ('webcam','usb','ip','virtual')),
  status       text not null default 'inactive'
               check (status in ('active','inactive','error')),
  width        integer not null default 640 check (width between 160 and 3840),
  height       integer not null default 480 check (height between 120 and 2160),
  fps          integer not null default 15 check (fps between 1 and 60),
  last_seen_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists trg_cameras_updated on public.cameras;
create trigger trg_cameras_updated before update on public.cameras
  for each row execute function public.set_updated_at();

create index if not exists idx_cameras_status on public.cameras (status);

-- ---------------------------------------------------------------------------
-- RECOGNITION_EVENTS
-- ---------------------------------------------------------------------------
create table if not exists public.recognition_events (
  id                 uuid primary key default gen_random_uuid(),
  employee_id        uuid references public.employees(id) on delete set null,
  camera_id          uuid references public.cameras(id) on delete set null,
  verification_status text not null
                      check (verification_status in ('verified','unknown','rejected','duplicate')),
  confidence_score   real check (confidence_score is null or (confidence_score >= 0 and confidence_score <= 1)),
  face_quality       real check (face_quality is null or (face_quality >= 0 and face_quality <= 1)),
  tracking_id        integer,
  session_id         text,
  created_at         timestamptz not null default now()
);

create index if not exists idx_recognition_events_created on public.recognition_events (created_at desc);
create index if not exists idx_recognition_events_employee on public.recognition_events (employee_id, created_at desc);
create index if not exists idx_recognition_events_camera on public.recognition_events (camera_id, created_at desc);
create index if not exists idx_recognition_events_status on public.recognition_events (verification_status, created_at desc);

-- ---------------------------------------------------------------------------
-- ACTIVITY_EVENTS
-- ---------------------------------------------------------------------------
create table if not exists public.activity_events (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid references public.employees(id) on delete set null,
  camera_id       uuid references public.cameras(id) on delete set null,
  activity_type   text not null check (char_length(activity_type) between 1 and 60),
  movement_type   text check (movement_type is null or char_length(movement_type) <= 60),
  gesture         text check (gesture is null or char_length(gesture) <= 60),
  recognition_status text not null default 'unknown'
                     check (recognition_status in ('verified','unknown')),
  confidence_score real check (confidence_score is null or (confidence_score >= 0 and confidence_score <= 1)),
  duration_ms     integer check (duration_ms is null or duration_ms >= 0),
  tracking_id     integer,
  session_id      text,
  created_at      timestamptz not null default now()
);

create index if not exists idx_activity_events_created on public.activity_events (created_at desc);
create index if not exists idx_activity_events_employee on public.activity_events (employee_id, created_at desc);
create index if not exists idx_activity_events_camera on public.activity_events (camera_id, created_at desc);
create index if not exists idx_activity_events_type on public.activity_events (activity_type, created_at desc);
create index if not exists idx_activity_events_dept
  on public.activity_events (employee_id, created_at desc);

-- ---------------------------------------------------------------------------
-- PREDICTIONS
-- ---------------------------------------------------------------------------
create table if not exists public.predictions (
  id                 uuid primary key default gen_random_uuid(),
  employee_id        uuid references public.employees(id) on delete set null,
  camera_id          uuid references public.cameras(id) on delete set null,
  predicted_activity text not null check (char_length(predicted_activity) between 1 and 60),
  confidence_score   real check (confidence_score is null or (confidence_score >= 0 and confidence_score <= 1)),
  actual_activity    text check (actual_activity is null or char_length(actual_activity) <= 60),
  resolved_at        timestamptz,
  tracking_id        integer,
  session_id         text,
  created_at         timestamptz not null default now()
);

create index if not exists idx_predictions_created on public.predictions (created_at desc);
create index if not exists idx_predictions_employee on public.predictions (employee_id, created_at desc);
create index if not exists idx_predictions_unresolved on public.predictions (created_at desc)
  where resolved_at is null;

-- ---------------------------------------------------------------------------
-- AUDIT_LOGS — who did what, when
-- ---------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id           bigserial primary key,
  actor_email  text,
  actor_role   text,
  action       text not null check (char_length(action) between 1 and 80),
  target_type  text,
  target_id    text,
  detail       jsonb not null default '{}'::jsonb,
  ip_address   text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_audit_logs_created on public.audit_logs (created_at desc);
create index if not exists idx_audit_logs_actor on public.audit_logs (actor_email, created_at desc);

-- ---------------------------------------------------------------------------
-- SYSTEM_SETTINGS — thresholds, retention, processing defaults
-- ---------------------------------------------------------------------------
create table if not exists public.system_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now()
);

insert into public.system_settings (key, value, description) values
  ('recognition.threshold',      to_jsonb(0.62), 'Minimum cosine similarity to accept a face match'),
  ('recognition.cooldown_ms',    to_jsonb(1500), 'Minimum ms between two recognition events for one person'),
  ('recognition.min_face_px',    to_jsonb(80),   'Minimum face bounding-box size in pixels'),
  ('recognition.max_faces',      to_jsonb(6),    'Maximum faces processed per frame'),
  ('processing.target_fps',      to_jsonb(12),   'Target AI processing frame rate'),
  ('processing.width',           to_jsonb(640),  'AI processing width'),
  ('processing.height',          to_jsonb(480), 'AI processing height'),
  ('retention.recognition_days', to_jsonb(90),   'Days to keep recognition_events'),
  ('retention.activity_days',    to_jsonb(180),  'Days to keep activity_events'),
  ('retention.prediction_days',  to_jsonb(90),   'Days to keep predictions')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- DATA RETENTION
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
  v_rec_days int;
  v_act_days int;
  v_pred_days int;
begin
  select (value #>> '{}')::int into v_rec_days from system_settings where key = 'retention.recognition_days';
  select (value #>> '{}')::int into v_act_days from system_settings where key = 'retention.activity_days';
  select (value #>> '{}')::int into v_pred_days from system_settings where key = 'retention.prediction_days';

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
  return v_rec + v_act + v_pred;
end;
$$;

-- schedule nightly when pg_cron is available
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rada_purge_old_events', '17 3 * * *', 'select public.rada_purge_old_events()');
  end if;
exception when others then
  null;
end $$;

-- ---------------------------------------------------------------------------
-- ROW LEVEL SECURITY — deny by default. Only the backend service role
-- (which bypasses RLS) may read or write these tables.
-- ---------------------------------------------------------------------------
alter table public.user_accounts       enable row level security;
alter table public.employees           enable row level security;
alter table public.face_templates      enable row level security;
alter table public.cameras             enable row level security;
alter table public.recognition_events  enable row level security;
alter table public.activity_events     enable row level security;
alter table public.predictions         enable row level security;
alter table public.audit_logs          enable row level security;
alter table public.system_settings     enable row level security;

revoke all on public.user_accounts      from anon, authenticated;
revoke all on public.employees          from anon, authenticated;
revoke all on public.face_templates     from anon, authenticated;
revoke all on public.cameras            from anon, authenticated;
revoke all on public.recognition_events from anon, authenticated;
revoke all on public.activity_events    from anon, authenticated;
revoke all on public.predictions        from anon, authenticated;
revoke all on public.audit_logs         from anon, authenticated;
revoke all on public.system_settings    from anon, authenticated;

-- explicit deny policies so the intent is visible in the schema
do $$
declare
  t text;
begin
  foreach t in array array['user_accounts','employees','face_templates','cameras',
                           'recognition_events','activity_events','predictions',
                           'audit_logs','system_settings']
  loop
    execute format(
      'drop policy if exists %I_deny_all on public.%I',
      t, t
    );
    execute format(
      'create policy %I_deny_all on public.%I to anon, authenticated using (false) with check (false)',
      t, t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- STORAGE — private bucket for profile photographs
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-images', 'profile-images', false, 5242880,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do nothing;

drop policy if exists "profile-images read" on storage.objects;
create policy "profile-images read" on storage.objects
  for select to authenticated using (false);

drop policy if exists "profile-images write" on storage.objects;
create policy "profile-images write" on storage.objects
  for insert to authenticated with check (false);
