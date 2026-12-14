import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Smartphone,
  Laptop,
  Monitor,
  RefreshCw,
  Maximize2,
  Minimize2,
  SwitchCamera,
  Power,
  Pencil,
  Link2Off,
  QrCode as QrIcon,
  CheckCircle2,
} from 'lucide-react';
import { Badge, Notice, Loading } from '../components/ui.jsx';
import QrCode from '../components/QrCode.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { phoneLink } from '../lib/phoneLink.js';
import { toggleFullscreen, useIsFullscreen } from '../lib/fullscreen.js';

const LAPTOP_DEVICE = 'rada.laptop';
const PHONE_DEVICE = 'rada.phone';
const PHONE_CAMERA_NAME = 'PHONE — MOBILE';
const LAPTOP_CAMERA_NAME = 'LAPTOP — WEBCAM';

/** Laptop webcam (Camera 01). Independent from the phone feed (Camera 02). */
function useLaptopCamera() {
  const [stream, setStream] = useState(null);
  const [state, setState] = useState('idle'); // idle | requesting | live | denied | unsupported | error
  const [error, setError] = useState(null);

  const start = useCallback(async () => {
    if (state === 'requesting' || state === 'live') return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('unsupported');
      setError('This browser does not expose camera APIs to web pages. Camera 01 is unavailable here.');
      return;
    }
    setState('requesting');
    setError(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      setStream(s);
      setState('live');
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
        setState('denied');
        setError('Camera permission was denied. Allow camera access for this site, then start the camera again.');
      } else {
        setState('error');
        setError(`Camera 01 could not start: ${err.message}`);
      }
    }
  }, [state]);

  const stop = useCallback(() => {
    setStream((current) => {
      current?.getTracks().forEach((t) => t.stop());
      return null;
    });
    setState('idle');
  }, []);

  // Release the hardware whenever the stream is replaced or the page unloads.
  useEffect(() => {
    if (!stream) return undefined;
    return () => stream.getTracks().forEach((t) => t.stop());
  }, [stream]);

  return { stream, state, error, start, stop };
}

/** Live feed tile: renders whichever source is active and reports its status. */
function FeedTile({ stream, fallbackText, statusText, tone, actions, className = '', mirrored = true }) {
  const boxRef = useRef(null);
  const videoRef = useRef(null);
  const fullscreen = useIsFullscreen(boxRef);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== stream) video.srcObject = stream;
    if (stream) video.play?.().catch(() => {});
  }, [stream]);

  return (
    <div
      ref={boxRef}
      className={`group relative aspect-[4/3] overflow-hidden rounded-xl border border-white/[0.07] bg-ink-900/40 ${className}`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`}
      />
      {!stream ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
          <Camera className="h-6 w-6 text-white/20" />
          <p className="text-xs leading-relaxed text-white/40">{fallbackText}</p>
        </div>
      ) : null}
      <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-lg bg-black/55 px-2 py-1 text-[10px] backdrop-blur">
        <span className={`h-1.5 w-1.5 rounded-full ${tone === 'success' ? 'bg-emerald-400' : tone === 'warn' ? 'bg-amber-400' : 'bg-white/40'} ${stream && tone === 'success' ? 'animate-pulse-dot' : ''}`} />
        <span className="text-white/80">{statusText}</span>
      </div>
      <div className="absolute right-2 top-2 flex items-center gap-1">
        <button
          type="button"
          className="rounded-lg border border-white/10 bg-black/50 p-1.5 text-white/70 backdrop-blur hover:bg-black/70 hover:text-white"
          title={fullscreen ? 'Exit fullscreen (Esc)' : 'Enter fullscreen'}
          onClick={() => toggleFullscreen(boxRef.current)}
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>
      {actions ? <div className="absolute bottom-2 right-2 flex items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}

export default function Cameras() {
  const { user } = useAuth();
  const canOperate = user?.role !== 'viewer';

  const [cameras, setCameras] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [loading, setLoading] = useState(true);

  const [mainId, setMainId] = useState(null); // database id of the camera shown large
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);

  const [pairing, setPairing] = useState(null);
  const [countdown, setCountdown] = useState(0);
  const [phoneError, setPhoneError] = useState(null);
  const [phone, setPhone] = useState(() => phoneLink.getState());

  const laptop = useLaptopCamera();
  const dashRef = useRef(null);
  const dashFullscreen = useIsFullscreen(dashRef);
  const ensuredRef = useRef(false);

  /* ---------------- data ---------------- */

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.get('/cameras');
      setCameras(res.cameras ?? []);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Camera 01 and Camera 02 need persistent records so recognition events and
  // phone sessions can reference them. Create them once, only if missing.
  useEffect(() => {
    if (!canOperate || ensuredRef.current || loading) return;
    if (cameras.some((c) => c.device_id === LAPTOP_DEVICE)) {
      ensuredRef.current = true;
      return;
    }
    ensuredRef.current = true;
    api
      .post('/cameras', {
        camera_name: LAPTOP_CAMERA_NAME,
        location: 'This device',
        device_id: LAPTOP_DEVICE,
        camera_kind: 'webcam',
        status: 'inactive',
      })
      .then(() => api.get('/cameras'))
      .then((res) => setCameras(res.cameras ?? []))
      .catch(() => {});
  }, [canOperate, loading, cameras]);

  useEffect(() => {
    if (loading) return;
    if (!mainId && cameras.length) {
      const preferred = cameras.find((c) => c.device_id === LAPTOP_DEVICE) || cameras[0];
      setMainId(preferred.id);
    }
  }, [cameras, mainId, loading]);

  /* ---------------- phone pairing ---------------- */

  useEffect(() => phoneLink.subscribe(setPhone), []);

  // A paired session must survive a page reload: rehydrate it (and its
  // long-poll) as soon as the page opens.
  useEffect(() => {
    phoneLink.refresh();
  }, []);

  const beginPairing = useCallback(async () => {
    setPhoneError(null);
    setNotice(null);
    try {
      const res = await phoneLink.createPairing();
      setPairing(res);
    } catch (err) {
      setPhoneError(err.message);
      setPairing(null);
    }
  }, []);

  useEffect(() => {
    // `phone.pairingExpiresAt` covers a reload during a live pairing window,
    // where the local `pairing` row from POST /phone/pair is gone but the code
    // is still valid.
    const expiresAt = pairing?.expires_at || phone.pairingExpiresAt;
    if (!expiresAt) return undefined;
    const update = () => {
      const left = Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
      setCountdown(left);
      if (left <= 0) setPairing(null);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [pairing, phone.pairingExpiresAt]);

  useEffect(() => {
    // POST /api/phone/pair CREATES the session row with status 'pending', so
    // `phone.session` is already truthy the instant the code is minted. The
    // old guard cleared on any session, which deleted the QR the moment it
    // appeared and fell through to "This pairing code is no longer on screen."
    // Only a claimed (active) or ended session supersedes the code on screen.
    if (phone.session && phone.session.status !== 'pending') setPairing(null);
  }, [phone.session]);

  // phoneLink owns the token too — it survives a reload, the local row does not.
  const qrToken = phone.pairingToken || pairing?.pairing_token || null;
  const qrValue = qrToken ? `${window.location.origin}/pair?t=${qrToken}` : null;

  /* ---------------- actions ---------------- */

  async function patchCamera(id, body, successMessage) {
    setBusyId(id);
    setNotice(null);
    try {
      await api.patch(`/cameras/${id}`, body);
      setNotice({ tone: 'success', text: successMessage });
      await load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusyId(null);
      setRenaming(null);
    }
  }

  async function disconnectPhone() {
    setNotice(null);
    try {
      await phoneLink.end();
      setNotice({ tone: 'success', text: 'Phone camera disconnected and the session ended.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    }
  }

  const main = cameras.find((c) => c.id === mainId) || null;
  const mainIsPhone = main?.device_id === PHONE_DEVICE;
  const mainIsLaptop = !main || main.device_id === LAPTOP_DEVICE;
  const side = cameras.find((c) => c.id !== mainId && (c.device_id === LAPTOP_DEVICE || c.device_id === PHONE_DEVICE)) || null;

  const laptopStream = laptop.stream;
  const phoneStream = phone.status === 'connected' ? phone.stream : null;

  const mainStream = mainIsPhone ? phoneStream : mainIsLaptop ? laptopStream : null;
  const sideStream = side?.device_id === PHONE_DEVICE ? phoneStream : side?.device_id === LAPTOP_DEVICE ? laptopStream : null;

  const statusFor = (cam) => {
    if (cam?.device_id === PHONE_DEVICE) {
      if (phone.status === 'connected') return { text: 'LIVE — CONNECTED', tone: 'success' };
      if (phone.status === 'pairing') return { text: 'WAITING TO PAIR', tone: 'warn' };
      if (phone.status === 'connecting') return { text: 'CONNECTING', tone: 'info' };
      return { text: 'NOT PAIRED', tone: 'neutral' };
    }
    if (cam?.device_id === LAPTOP_DEVICE) {
      if (laptop.state === 'live') return { text: 'LIVE — CONNECTED', tone: 'success' };
      if (laptop.state === 'requesting') return { text: 'STARTING…', tone: 'warn' };
      return { text: cam.status === 'active' ? 'STANDBY' : 'INACTIVE', tone: cam.status === 'active' ? 'info' : 'neutral' };
    }
    return cam?.status === 'active' ? { text: 'ACTIVE', tone: 'info' } : { text: 'INACTIVE', tone: 'neutral' };
  };

  function switchMainView() {
    if (!side) return;
    setMainId(side.id);
  }

  if (loading && !cameras.length) return <Loading />;

  return (
    <div className="space-y-5" ref={dashRef}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="font-display text-xl font-semibold tracking-tight">Camera Monitoring</div>
          <p className="mt-1 text-sm text-white/45">
            Two independent sources: the laptop webcam and a phone paired over WebRTC.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={phone.status === 'connected' ? 'success' : phone.status === 'pairing' ? 'warn' : 'neutral'}>
            {phone.status === 'connected' ? 'PHONE 02 LIVE' : phone.status === 'pairing' ? 'PAIRING' : 'PHONE 02 OFFLINE'}
          </Badge>
          <button
            className="btn-ghost"
            title={dashFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen dashboard'}
            onClick={() => toggleFullscreen(dashRef.current)}
          >
            {dashFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            {dashFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </button>
          <button className="btn-ghost" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {notice ? <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice> : null}
      {loadError ? <Notice tone="danger" onDismiss={() => setLoadError(null)}>Could not load cameras: {loadError}</Notice> : null}

      {/* ---------------- PHONE CAMERA ---------------- */}
      <section className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4.5 w-4.5 text-electric-300" />
            <div>
              <h2 className="text-sm font-semibold tracking-wide">PHONE CAMERA</h2>
              <p className="text-xs text-white/40">Camera 02 — paired over WebRTC on the same network.</p>
            </div>
          </div>
          {phone.session && phone.status !== 'ended' ? (
            <button className="btn-danger" onClick={disconnectPhone}>
              <Link2Off className="h-4 w-4" /> Disconnect device
            </button>
          ) : null}
        </div>

        {phoneError ? <Notice tone="danger" onDismiss={() => setPhoneError(null)}>{phoneError}</Notice> : null}

        {phone.session && phone.status !== 'ended' ? (
          <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
            <div className="space-y-3">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-white/35">Session</dt>
                  <dd className="truncate font-mono text-xs text-white/70">{phone.session.id.slice(0, 8)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-white/35">Status</dt>
                  <dd className="text-white/70">
                    {phone.status === 'connected' ? 'Streaming' : phone.status === 'pairing' ? 'Waiting for scan' : phone.status}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-white/35">Last seen</dt>
                  <dd className="text-white/70">
                    {phone.session.last_seen_at
                      ? `${Math.max(0, Math.round((Date.now() - Date.parse(phone.session.last_seen_at)) / 1000))}s ago`
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-white/35">Battery</dt>
                  <dd className="text-white/70">{phone.session.battery != null ? `${phone.session.battery}%` : '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-white/35">Network</dt>
                  <dd className="text-white/70">{phone.session.network || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-white/35">Resolution</dt>
                  <dd className="text-white/70">{phone.session.resolution || '—'}</dd>
                </div>
              </dl>

              {phone.status === 'pairing' ? (
                <div className="rounded-xl border border-electric-400/25 bg-electric-500/10 px-4 py-3 text-xs text-electric-200">
                  Waiting for the phone to scan — {countdown}s left before this pairing code expires.
                </div>
              ) : null}
              {phone.status === 'error' ? (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                  {phone.error}
                </div>
              ) : null}
            </div>

            {phone.status === 'pairing' && !qrValue ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center">
                <p className="text-xs text-white/55">This pairing code is no longer on screen.</p>
                {canOperate ? (
                  <button className="btn-ghost !py-1.5 !text-xs" onClick={beginPairing}>
                    Generate a new code
                  </button>
                ) : null}
              </div>
            ) : phone.status === 'pairing' ? (
              <div className="flex flex-col items-center gap-2">
                <QrCode value={qrValue} size={220} />
                <p className="text-center text-[11px] leading-relaxed text-white/45">
                  Scan with the phone camera to open the Camera 02 page.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center">
                <CheckCircle2 className="h-6 w-6 text-emerald-400" />
                <p className="text-xs text-white/55">
                  {phone.status === 'connected' ? 'Phone camera is streaming.' : 'Device paired.'}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-xl border border-dashed border-white/12">
              <QrIcon className="h-8 w-8 text-white/20" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-white/55">
                Generate a short-lived pairing code, scan it with the phone, and Camera 02 connects over WebRTC.
                The video stays on your network — only the handshake travels through the API.
              </p>
              {canOperate ? (
                <button className="btn-primary mt-3" onClick={beginPairing}>
                  <QrIcon className="h-4 w-4" /> Generate QR code
                </button>
              ) : (
                <p className="mt-3 text-xs text-white/35">An operator or admin can generate pairing codes.</p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ---------------- MONITORING ---------------- */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] uppercase tracking-wider text-white/40" htmlFor="main-cam">
              Main view
            </label>
            <select
              id="main-cam"
              className="field !w-auto !py-1.5 text-sm"
              value={mainId ?? ''}
              onChange={(e) => setMainId(e.target.value || null)}
            >
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.camera_name}
                </option>
              ))}
            </select>
            <button className="btn-ghost !py-1.5 !text-xs" onClick={switchMainView} disabled={!side}>
              <SwitchCamera className="h-3.5 w-3.5" /> Switch main view
            </button>
          </div>

          <FeedTile
            stream={mainStream}
            fallbackText={
              mainIsLaptop
                ? laptop.state === 'denied' || laptop.state === 'unsupported'
                  ? laptop.error
                  : 'Camera 01 is off. Press Start camera below.'
                : mainIsPhone
                  ? phone.status === 'connected'
                    ? 'Camera 02 is paired but not streaming yet.'
                    : 'No phone is paired. Generate a QR code above.'
                  : 'This device is registered but has no live stream connected.'
            }
            statusText={
              mainStream
                ? `${main?.camera_name ?? 'CAMERA'} — LIVE`
                : `${main?.camera_name ?? 'CAMERA'} — ${statusFor(main).text}`
            }
            tone={mainStream ? 'success' : statusFor(main).tone === 'warn' ? 'warn' : 'neutral'}
            mirrored={!mainIsPhone}
            actions={
              mainIsLaptop ? (
                laptop.state === 'live' ? (
                  <button className="btn-danger !px-2.5 !py-1 !text-[11px]" onClick={laptop.stop}>
                    Stop
                  </button>
                ) : (
                  <button className="btn-primary !px-2.5 !py-1 !text-[11px]" onClick={laptop.start} disabled={laptop.state === 'requesting'}>
                    {laptop.state === 'requesting' ? 'Starting…' : 'Start camera'}
                  </button>
                )
              ) : null
            }
          />

          {laptop.error && mainIsLaptop ? <Notice tone="danger">{laptop.error}</Notice> : null}

          {side ? (
            <div>
              <div className="mb-2 flex items-center gap-2">
                <span className="text-[11px] uppercase tracking-wider text-white/40">Second feed</span>
                <Badge tone={sideStream ? 'success' : 'neutral'}>{sideStream ? 'LIVE' : 'OFFLINE'}</Badge>
              </div>
              <FeedTile
                stream={sideStream}
                mirrored={side.device_id !== PHONE_DEVICE}
                fallbackText={
                  side.device_id === PHONE_DEVICE
                    ? 'Pair a phone to see Camera 02 here.'
                    : 'Camera 01 is off.'
                }
                statusText={`${side.camera_name} — ${sideStream ? 'LIVE' : statusFor(side).text}`}
                tone={sideStream ? 'success' : 'neutral'}
              />
            </div>
          ) : null}
        </div>

        {/* inventory */}
        <div className="space-y-3">
          <h2 className="text-sm font-semibold tracking-wide">Devices</h2>
          <div className="space-y-2">
            {cameras.map((cam) => {
              const st = statusFor(cam);
              const isRenaming = renaming === cam.id;
              return (
                <div key={cam.id} className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {isRenaming ? (
                        <form
                          className="flex items-center gap-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const name = renameValue.trim();
                            if (name.length < 2) return;
                            patchCamera(cam.id, { camera_name: name }, 'Camera renamed.');
                          }}
                        >
                          <input
                            className="field !w-36 !py-1 text-xs"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            maxLength={80}
                            autoFocus
                          />
                          <button className="btn-primary !px-2 !py-1 !text-[11px]" type="submit" disabled={busyId === cam.id}>
                            Save
                          </button>
                          <button className="btn-ghost !px-2 !py-1 !text-[11px]" type="button" onClick={() => setRenaming(null)}>
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {cam.device_id === PHONE_DEVICE ? (
                            <Smartphone className="h-3.5 w-3.5 shrink-0 text-electric-300" />
                          ) : cam.device_id === LAPTOP_DEVICE ? (
                            <Laptop className="h-3.5 w-3.5 shrink-0 text-white/50" />
                          ) : (
                            <Monitor className="h-3.5 w-3.5 shrink-0 text-white/35" />
                          )}
                          <span className="truncate text-sm font-medium text-white/85">{cam.camera_name}</span>
                        </div>
                      )}
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-white/40">
                        <Badge tone={st.tone}>{st.text}</Badge>
                        <span className="truncate">{cam.location || cam.camera_kind}</span>
                      </div>
                      <label className="mt-2 flex items-center gap-2 text-[11px] text-white/45">
                        Attendance role
                        <select
                          className="rounded-lg border border-white/10 bg-ink-900 px-2 py-1 text-[11px] text-white/80 outline-none"
                          value={cam.camera_role ?? 'general'}
                          disabled={!canOperate || busyId === cam.id}
                          onChange={(e) =>
                            patchCamera(
                              cam.id,
                              { camera_role: e.target.value },
                              `Camera set as ${e.target.value}.`
                            )
                          }
                          title="Entrance clocks employees in, exit clocks them out."
                        >
                          <option value="entrance">Entrance (clock-in)</option>
                          <option value="exit">Exit (clock-out)</option>
                          <option value="general">General (no attendance)</option>
                        </select>
                      </label>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {canOperate && !isRenaming ? (
                        <>
                          <button
                            className="rounded-lg border border-white/10 p-1.5 text-white/55 hover:bg-white/[0.07] hover:text-white"
                            title="Rename device"
                            onClick={() => {
                              setRenaming(cam.id);
                              setRenameValue(cam.camera_name);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            className="rounded-lg border border-white/10 p-1.5 text-white/55 hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
                            title={cam.status === 'active' ? 'Deactivate camera' : 'Activate camera'}
                            disabled={busyId === cam.id}
                            onClick={() =>
                              patchCamera(
                                cam.id,
                                { status: cam.status === 'active' ? 'inactive' : 'active' },
                                cam.status === 'active' ? 'Camera deactivated.' : 'Camera activated.'
                              )
                            }
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : null}
                      <button
                        className="rounded-lg border border-white/10 p-1.5 text-white/55 hover:bg-white/[0.07] hover:text-white"
                        title="Show this camera in the main view"
                        onClick={() => setMainId(cam.id)}
                        disabled={mainId === cam.id}
                      >
                        <Camera className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {!cameras.length && !loadError ? (
              <div className="rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-white/40">
                No cameras registered yet.
              </div>
            ) : null}
          </div>
          {canOperate ? (
            <p className="text-[11px] leading-relaxed text-white/35">
              Activating or deactivating a camera changes its record for everyone. It does not by itself start or stop
              a stream — use the controls on the feed.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
