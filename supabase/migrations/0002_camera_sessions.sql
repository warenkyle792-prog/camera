-- ---------------------------------------------------------------------------
-- PHONE CAMERA (Camera 02) — pairing sessions and WebRTC signalling
--
-- The laptop and the phone never talk to each other directly over HTTP;
-- they exchange WebRTC signalling messages through these tables and poll.
-- This keeps the Express app deployable on serverless (no WebSockets) and
-- means no extra infrastructure is required.
--
-- Security model:
--   * `pairing_token` is a single-use, short-lived secret rendered as a QR
--     code. The phone trades it for `session_token` once and never sees it
--     again.
--   * `session_token` authenticates every phone-side call.
--   * laptop-side calls go through the normal JWT middleware.
--   * RLS is enabled with explicit deny policies, matching the rest of the
--     schema: the service-role key is the only writer.
-- ---------------------------------------------------------------------------

create table if not exists public.camera_sessions (
  id                 uuid primary key default gen_random_uuid(),
  pairing_token      text not null unique,
  pairing_expires_at timestamptz not null,
  status             text not null default 'pending'
                     check (status in ('pending', 'active', 'ended')),
  session_token      text,
  claimed_at         timestamptz,
  ended_at           timestamptz,
  last_seen_at       timestamptz,

  -- phone-reported device state (all optional, best effort)
  phone_device       text check (phone_device is null or char_length(phone_device) <= 160),
  phone_facing       text check (phone_facing is null or phone_facing in ('user', 'environment')),
  phone_resolution   text check (phone_resolution is null or char_length(phone_resolution) <= 40),
  phone_battery      numeric(5, 2) check (phone_battery is null or (phone_battery >= 0 and phone_battery <= 100)),
  phone_network      text check (phone_network is null or char_length(phone_network) <= 60),

  -- optional link to a named camera record so events carry a camera id
  camera_id          uuid references public.cameras (id) on delete set null,

  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists camera_sessions_status_idx
  on public.camera_sessions (status, created_at desc);
create index if not exists camera_sessions_pairing_idx
  on public.camera_sessions (pairing_expires_at)
  where status = 'pending';

create trigger trg_camera_sessions_updated before update on public.camera_sessions
  for each row execute function public.set_updated_at();

-- WebRTC signalling messages. Rows are appended by one peer and read by the
-- other using an increasing `id` cursor, which is what makes long-polling work.
create table if not exists public.camera_signals (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.camera_sessions (id) on delete cascade,
  sender      text not null check (sender in ('laptop', 'phone')),
  recipient   text not null check (recipient in ('laptop', 'phone')),
  kind        text not null check (kind in ('offer', 'answer', 'ice', 'control', 'bye')),
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists camera_signals_poll_idx
  on public.camera_signals (session_id, recipient, id);

alter table public.camera_sessions enable row level security;
alter table public.camera_signals   enable row level security;

-- explicit deny policies so the intent is visible in the schema
do $$
declare
  t text;
begin
  foreach t in array array['camera_sessions', 'camera_signals'] loop
    execute format('drop policy if exists %I_deny_all on public.%I', t, t);
    execute format(
      'create policy %I_deny_all on public.%I to anon, authenticated using (false) with check (false)',
      t, t
    );
  end loop;
end $$;

-- Drop abandoned sessions and their signalling traffic. Runs alongside the
-- existing nightly purge so nothing accumulates.
create or replace function public.rada_purge_camera_sessions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v int := 0;
begin
  delete from camera_sessions
   where created_at < now() - interval '24 hours'
      or status = 'ended' and ended_at < now() - interval '1 hour';
  get diagnostics v = row_count;
  delete from camera_signals
   where session_id not in (select id from camera_sessions);
  return v;
end;
$$;
