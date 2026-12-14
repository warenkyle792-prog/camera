-- ---------------------------------------------------------------------------
-- Hardware capture binding (the "connectors")
--
-- A station's `device_id` stays the app-level SOURCE SENTINEL
-- ('rada.laptop', 'rada.phone') that the rest of the code keys off. This
-- migration adds the physical side: which MediaDevices videoinput the
-- operator actually bound to that station — a built-in webcam, a USB webcam,
-- or a capture card (HDMI/SDI sticks enumerate as `videoinput` too).
--
-- `capture_device_id` is a browser-local id: it is only meaningful on the
-- workstation that chose it, and browsers hand out a fresh one per profile.
-- It is therefore never a join key and never leaves this table.
-- ---------------------------------------------------------------------------

alter table public.cameras
  add column if not exists capture_device_id text,
  add column if not exists capture_label     text;

comment on column public.cameras.capture_device_id is
  'MediaDevices videoinput deviceId bound on the operator workstation; null = browser default camera.';
comment on column public.cameras.capture_label is
  'Device label captured at selection time. Labels are only exposed after camera permission is granted, so this preserves a readable name while the device is unplugged.';

-- Finding "is this device still plugged in" on every page load; partial so
-- unbound stations cost nothing.
create index if not exists idx_cameras_capture_device
  on public.cameras (capture_device_id)
  where capture_device_id is not null;

-- cameras keeps the deny-all RLS posture from 0001: these columns are read
-- and written only through the authenticated service-role API, never through
-- a public query, so a hardware id cannot leak the operator's device list.
