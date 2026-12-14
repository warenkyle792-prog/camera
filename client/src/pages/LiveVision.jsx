import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Video,
  VideoOff,
  ScanFace,
  Users,
  Maximize2,
  Minimize2,
  Laptop,
  Smartphone,
  AlertTriangle,
  ClipboardCheck,
  DoorOpen,
  DoorClosed,
  Settings2,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { VisionEngine } from '../ai/engine.js';
import { phoneLink } from '../lib/phoneLink.js';
import { toggleFullscreen, useIsFullscreen } from '../lib/fullscreen.js';
import { PageHeader, Card, Badge, Notice, Spinner } from '../components/ui.jsx';

const LAPTOP_DEVICE = 'rada.laptop';
const PHONE_DEVICE = 'rada.phone';
const CAMERA_01_NAME = 'CAMERA 01 — MAIN ENTRANCE';
const CAMERA_02_NAME = 'CAMERA 02 — MAIN EXIT';

function hhmm12(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const h = d.getHours();
  return `${p(h % 12 === 0 ? 12 : h % 12)}:${p(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}

function firstName(name = '') {
  return String(name).split(/\s+/)[0] || 'there';
}

function notVerified(identity) {
  return identity?.status === 'unknown' || identity?.status === 'rejected';
}

/* -------------------------------------------------------------------------- */
/* One live feed with its own engine, overlay, role and fullscreen             */
/* -------------------------------------------------------------------------- */

function FeedTile({ slot, title, camera, stream, deviceId, settings, onAttendance, onLog, running, onToggle }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const boxRef = useRef(null);
  const fullscreen = useIsFullscreen(boxRef);

  const [status, setStatus] = useState({ camera: 'inactive', ai: 'idle', fps: 0 });
  const [people, setPeople] = useState([]);
  const [error, setError] = useState(null);
  const [fatal, setFatal] = useState(null);
  const [starting, setStarting] = useState(false);
  const [savingRole, setSavingRole] = useState(false);

  const ensureEngine = useCallback(() => {
    if (engineRef.current) return engineRef.current;
    const engine = new VisionEngine({
      video: videoRef.current,
      canvas: canvasRef.current,
      onStatus: (s) => setStatus((prev) => ({ ...prev, ...s })),
      onPeople: (p, meta) => {
        setPeople(p);
        setError(meta?.error ?? null);
      },
      onAttendance: (ev) => {
        onAttendance(ev, slot);
        onLog(ev, slot);
      },
    });
    engineRef.current = engine;
    return engine;
  }, [onAttendance, onLog, slot]);

  const stop = useCallback(() => {
    engineRef.current?.stopCamera();
    setPeople([]);
    setStatus({ camera: 'inactive', ai: 'idle', fps: 0 });
    onToggle(false, slot);
  }, [onToggle, slot]);

  const start = useCallback(async () => {
    setStarting(true);
    setFatal(null);
    try {
      const engine = ensureEngine();
      if (settings) {
        engine.setSettings({
          'processing.target_fps': settings['processing.target_fps'],
          'processing.width': settings['processing.width'],
          'processing.height': settings['processing.height'],
        });
      }
      engine.setCameraId(camera?.id ?? null);
      if (engine.modelProgress.face !== 'ready') await engine.prepare();
      // Slot 02 is the phone feed — unless the exit station has been bound to
      // a USB webcam or capture card, in which case it opens that device like
      // any other local camera.
      if (slot === '02' && !deviceId) {
        if (!stream) throw new Error('Camera 02 is not connected. Pair the phone on the Cameras page first.');
        await engine.attachStream(stream);
      } else {
        await engine.startCamera(deviceId || undefined);
      }
      engine.start();
      onToggle(true, slot);
    } catch (err) {
      setFatal(
        err?.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access in your browser and try again.'
          : (err?.message ?? String(err))
      );
      onToggle(false, slot);
    } finally {
      setStarting(false);
    }
  }, [camera, deviceId, ensureEngine, onToggle, settings, slot, stream]);

  // React to the page-level start/stop and to the phone stream arriving.
  const runningRef = useRef(running);
  useEffect(() => {
    const wasRunning = runningRef.current;
    runningRef.current = running;
    if (running && !wasRunning) {
      start();
    } else if (!running && wasRunning) {
      stop();
    }
  }, [running, start, stop]);

  // Cameras can finish loading after the feed has already started — keep the
  // attribution (and therefore the attendance role) in step with the record.
  useEffect(() => {
    engineRef.current?.setCameraId(camera?.id ?? null);
  }, [camera]);

  useEffect(() => () => engineRef.current?.dispose?.(), []);

  const active = status.camera === 'active';
  const role = camera?.camera_role ?? 'general';
  const RoleIcon = role === 'entrance' ? DoorOpen : role === 'exit' ? DoorClosed : Settings2;

  async function changeRole(next) {
    if (!camera || savingRole) return;
    setSavingRole(true);
    try {
      await api.patch(`/cameras/${camera.id}`, { camera_role: next });
      await api.get('/cameras');
      onLog({ action: 'role', camera_role: next, at: Date.now() }, slot, camera.camera_name);
      window.dispatchEvent(new CustomEvent('rada:cameras-changed'));
    } catch (err) {
      setFatal(err.message);
    } finally {
      setSavingRole(false);
    }
  }

  return (
    <Card className="relative overflow-hidden p-0" ref={boxRef}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3">
        <div className="flex items-center gap-2">
          {slot === '01' ? (
            <Laptop className="h-4 w-4 text-electric-300" />
          ) : (
            <Smartphone className="h-4 w-4 text-violet-300" />
          )}
          <div>
            <div className="font-display text-sm font-semibold tracking-tight text-white">{title}</div>
            <div className="text-[11px] text-white/40">{camera?.location ?? 'Not registered'}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={role === 'entrance' ? 'info' : role === 'exit' ? 'violet' : 'neutral'}>
            <RoleIcon className="h-3 w-3" /> {role}
          </Badge>
          <Badge tone={active ? 'success' : 'neutral'}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${active ? 'animate-pulse-dot bg-emerald-400' : 'bg-white/40'}`}
            />
            {active ? 'LIVE' : 'OFF'}
          </Badge>
          <button
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-white/60 transition hover:bg-white/10 hover:text-white"
            title={fullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen this feed'}
            onClick={() => toggleFullscreen(boxRef.current)}
          >
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="relative aspect-video w-full bg-black">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="absolute inset-0 h-full w-full object-cover"
        />
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

        {!active && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink-950/85 px-6 text-center">
            <ScanFace className="h-9 w-9 text-electric-500/70" strokeWidth={1.4} />
            <p className="text-sm text-white/60">{fatal ?? `${title} is off`}</p>
            <button className="btn-primary mt-1" onClick={start} disabled={starting}>
              {starting ? <Spinner /> : <Video className="h-4 w-4" />}
              {starting ? 'Starting…' : 'Start feed'}
            </button>
          </div>
        )}

        {active && status.fps > 0 ? (
          <div className="absolute left-3 top-3 flex items-center gap-2 rounded-lg bg-black/60 px-2.5 py-1.5 font-mono text-[11px] text-white/70 backdrop-blur">
            <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-red-500" /> REC
            <span className="text-white/40">|</span> {status.fps} fps
            <span className="text-white/40">|</span> {people.length} face{people.length === 1 ? '' : 's'}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.07] px-4 py-3">
        <label className="flex items-center gap-2 text-[11px] text-white/45">
          Role
          <select
            className="rounded-lg border border-white/10 bg-ink-900 px-2 py-1.5 text-[11px] text-white/80 outline-none"
            value={role}
            disabled={!camera || savingRole}
            onChange={(e) => changeRole(e.target.value)}
            title="Entrance cameras clock employees in, exit cameras clock them out."
          >
            <option value="entrance">Entrance (clock-in)</option>
            <option value="exit">Exit (clock-out)</option>
            <option value="general">General (no attendance)</option>
          </select>
        </label>
        <span className="text-[11px] text-white/35">
          {camera ? camera.camera_name : 'unregistered — recognition will not be attributed'}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {active ? (
            <button className="btn-danger !px-3 !py-1.5 !text-xs" onClick={stop}>
              <VideoOff className="h-3.5 w-3.5" /> Stop
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="border-t border-white/[0.07] px-4 py-2">
          <Notice tone="warn">
            <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
            {error}
          </Notice>
        </div>
      ) : null}
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

export default function LiveCamera() {
  const [cameras, setCameras] = useState([]);
  const [settings, setSettings] = useState(null);
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [phone, setPhone] = useState(() => phoneLink.getState());
  const [running, setRunning] = useState({ '01': false, '02': false });
  const [card, setCard] = useState(null);
  const [log, setLog] = useState([]);
  const [pageError, setPageError] = useState(null);
  const cardTimer = useRef(null);

  const loadCameras = useCallback(() => {
    api
      .get('/cameras')
      .then((r) => setCameras(r.cameras ?? []))
      .catch((err) => setPageError(err.message));
  }, []);

  // The Cameras page owns the persisted hardware binding. Both stations read
  // the same record, so this picker must follow it rather than keep its own
  // copy — otherwise a USB camera bound on Cameras would be ignored here.
  const entranceRec = cameras.find((c) => c.device_id === LAPTOP_DEVICE) || null;
  const exitRec = cameras.find((c) => c.device_id === PHONE_DEVICE) || null;
  const exitDeviceId = exitRec?.capture_device_id || '';
  const exitIsWired = Boolean(exitDeviceId);

  useEffect(() => {
    setDeviceId(entranceRec?.capture_device_id || '');
  }, [entranceRec?.capture_device_id]);

  const changeCapture = async (value) => {
    const previous = entranceRec?.capture_device_id || '';
    setDeviceId(value);
    if (!entranceRec) return;
    try {
      const device = devices.find((d) => d.deviceId === value) || null;
      await api.patch(`/cameras/${entranceRec.id}`, {
        capture_device_id: value || null,
        capture_label: value ? device?.label || entranceRec.capture_label || null : null,
        ...(value ? {} : { camera_kind: 'webcam' }),
      });
      loadCameras();
    } catch (err) {
      setDeviceId(previous);
      setPageError(err.message);
    }
  };

  useEffect(() => {
    let alive = true;
    Promise.all([api.get('/cameras'), api.get('/settings')])
      .then(([c, s]) => {
        if (!alive) return;
        setSettings(s.settings ?? {});
        const list = c.cameras ?? [];
        const missing = [
          { device_id: LAPTOP_DEVICE, camera_name: CAMERA_01_NAME, location: 'Main entrance · this device', camera_kind: 'webcam', camera_role: 'entrance' },
          { device_id: PHONE_DEVICE, camera_name: CAMERA_02_NAME, location: 'Main exit · paired phone', camera_kind: 'virtual', camera_role: 'exit' },
        ].filter((m) => !list.some((x) => x.device_id === m.device_id));
        if (!missing.length) {
          setCameras(list);
          return;
        }
        Promise.all(missing.map((m) => api.post('/cameras', { ...m, status: 'inactive' }).catch(() => null)))
          .then(() => api.get('/cameras'))
          .then((r) => alive && setCameras(r.cameras ?? list))
          .catch(() => alive && setCameras(list));
      })
      .catch((err) => alive && setPageError(err.message));

    const refreshDevices = () => {
      navigator.mediaDevices
        ?.enumerateDevices()
        .then((list) => alive && setDevices(list.filter((d) => d.kind === 'videoinput')))
        .catch(() => {});
    };
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);

    phoneLink.refresh();
    const unsub = phoneLink.subscribe(setPhone);
    const onChanged = () => loadCameras();
    window.addEventListener('rada:cameras-changed', onChanged);

    return () => {
      alive = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
      unsub();
      window.removeEventListener('rada:cameras-changed', onChanged);
    };
  }, [loadCameras]);

  const cameraFor = useCallback(
    (slot) => cameras.find((c) => c.device_id === (slot === '01' ? LAPTOP_DEVICE : PHONE_DEVICE)) ?? null,
    [cameras]
  );

  const handleAttendance = useCallback((ev, slot) => {
    if (ev.action !== 'clock_in' && ev.action !== 'clock_out') return;
    setCard({ ...ev, slot });
    if (cardTimer.current) clearTimeout(cardTimer.current);
    cardTimer.current = setTimeout(() => setCard(null), 9000);
  }, []);

  const handleLog = useCallback((ev, slot, cameraName) => {
    setLog((prev) => [{ ...ev, slot, cameraName, id: `${Date.now()}-${Math.random()}` }, ...prev].slice(0, 20));
  }, []);

  useEffect(() => () => cardTimer.current && clearTimeout(cardTimer.current), []);

  const setRunningFor = useCallback((value, slot) => {
    setRunning((prev) => ({ ...prev, [slot]: value }));
  }, []);

  const anyRunning = running['01'] || running['02'];
  const phoneReady = phone.status === 'connected' && Boolean(phone.stream);
  const unknownInFrame = [running['01'], running['02']].some(Boolean);

  function startAll() {
    setRunning({ '01': true, '02': Boolean(phoneReady) });
  }
  function stopAll() {
    setRunning({ '01': false, '02': false });
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Live Camera"
        subtitle="CAMERA 01 watches the main entrance and records clock-ins. CAMERA 02 watches the main exit and records clock-outs."
        actions={
          <>
            <Badge tone={anyRunning ? 'success' : 'neutral'}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${anyRunning ? 'animate-pulse-dot bg-emerald-400' : 'bg-white/40'}`}
              />
              {anyRunning ? 'RECOGNISING' : 'IDLE'}
            </Badge>
            {anyRunning ? (
              <button className="btn-danger" onClick={stopAll}>
                <VideoOff className="h-4 w-4" /> Stop all
              </button>
            ) : (
              <button className="btn-primary" onClick={startAll}>
                <Video className="h-4 w-4" /> Start cameras
              </button>
            )}
            <Link to="/cameras" className="btn-ghost">
              <Settings2 className="h-4 w-4" /> Pair phone
            </Link>
          </>
        }
      />

      {pageError ? <div className="mb-4"><Notice tone="danger">{pageError}</Notice></div> : null}

      {/* ---------- attendance confirmation ---------- */}
      {card ? (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-6">
          <div className="glass-strong w-full max-w-md rounded-2xl border border-white/10 p-6 text-center shadow-2xl">
            <div
              className={`text-[11px] font-semibold tracking-[0.2em] ${
                card.action === 'clock_in' ? 'text-emerald-300' : 'text-electric-300'
              }`}
            >
              {card.action === 'clock_in' ? 'CLOCK-IN SUCCESSFUL' : 'CLOCK-OUT SUCCESSFUL'}
            </div>
            <div className="mt-2 font-display text-2xl font-semibold text-white">
              {card.action === 'clock_in'
                ? `WELCOME BACK, ${firstName(card.employee?.full_name).toUpperCase()}`
                : `GOODBYE, ${firstName(card.employee?.full_name).toUpperCase()}`}
            </div>
            <div className="mt-4 flex items-center justify-center gap-3">
              {card.employee?.profile_image ? (
                <img
                  src={`/api/employees/${card.employee.id}/photo?t=${Date.now()}`}
                  alt=""
                  className="h-14 w-14 rounded-full object-cover ring-2 ring-white/20"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
              <div className="text-left">
                <div className="text-sm font-medium text-white">{card.employee?.full_name}</div>
                <div className="font-mono text-xs text-white/50">{card.employee?.employee_number}</div>
              </div>
            </div>
            <div className="mt-4 border-t border-white/10 pt-4">
              <div className="text-[10px] font-semibold tracking-[0.2em] text-white/50">ATTENDANCE RECORDED</div>
              <div className="mt-1 font-display text-xl font-semibold tabular-nums text-white">
                Time: {hhmm12(card.at)}
              </div>
              <div className="mt-1 text-xs text-white/45">
                {card.action === 'clock_in'
                  ? card.lateMinutes > 0
                    ? `${card.lateMinutes} min late`
                    : 'On time'
                  : `Worked ${Math.floor((card.totalMinutes ?? 0) / 60)}h ${(card.totalMinutes ?? 0) % 60}m`}
                {' · '}
                {card.slot === '01' ? 'Camera 01 — Main entrance' : 'Camera 02 — Main exit'}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 2xl:grid-cols-2">
        <FeedTile
          slot="01"
          title={CAMERA_01_NAME}
          camera={cameraFor('01')}
          stream={null}
          deviceId={deviceId}
          settings={settings}
          running={running['01']}
          onToggle={setRunningFor}
          onAttendance={handleAttendance}
          onLog={handleLog}
        />
        <FeedTile
          slot="02"
          title={CAMERA_02_NAME}
          camera={cameraFor('02')}
          stream={exitIsWired ? null : phone.stream ?? null}
          deviceId={exitDeviceId}
          settings={settings}
          running={running['02']}
          onToggle={setRunningFor}
          onAttendance={handleAttendance}
          onLog={handleLog}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_360px]">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-3.5 w-3.5 text-electric-400" />
              <span className="label">Capture device — Camera 01</span>
            </div>
            <Badge tone="info">{settings ? `${settings['processing.target_fps'] ?? 12} fps` : '—'}</Badge>
          </div>
          <select
            className="field"
            value={deviceId}
            onChange={(e) => changeCapture(e.target.value)}
            disabled={running['01']}
          >
            <option value="">Default camera</option>
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
          <p className="mt-3 text-[11px] leading-relaxed text-white/40">
            {exitIsWired
              ? 'Camera 02 is bound to a wired capture device on this machine, so the phone feed is not used.'
              : 'Camera 02 streams from the paired phone over WebRTC on the same network.'}{' '}
            {exitIsWired ? null : phoneReady ? (
              <span className="text-emerald-300">
                Connected — {phone.session?.camera?.camera_name || 'PHONE — MOBILE'}.
              </span>
            ) : (
              <span>Not connected yet.</span>
            )}{' '}
            <Link to="/cameras" className="text-electric-300 hover:text-electric-200">
              Open Cameras →
            </Link>
          </p>
        </Card>

        <Card className="overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-3.5 w-3.5 text-electric-400" />
              <h2 className="font-display text-sm font-semibold text-white">Attendance log</h2>
            </div>
            <Link to="/attendance" className="text-xs text-electric-300 transition hover:text-electric-200">
              View all →
            </Link>
          </div>
          <div className="max-h-[34vh] overflow-auto px-5 py-2">
            {log.length === 0 ? (
              <p className="py-6 text-center text-xs text-white/35">
                {unknownInFrame
                  ? 'No attendance events yet. Clock-ins appear when an entrance camera recognises an employee.'
                  : 'Start the cameras to begin recording attendance.'}
              </p>
            ) : (
              log.map((e) => (
                <div
                  key={e.id}
                  className="flex items-center justify-between gap-3 border-b border-white/[0.05] py-2.5 last:border-0"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm text-white/85">
                      {e.employee?.full_name ?? e.cameraName ?? '—'}
                    </div>
                    <div className="text-[11px] text-white/40">
                      {e.action === 'clock_in'
                        ? `Clock-in${e.lateMinutes > 0 ? ` · ${e.lateMinutes} min late` : ''}`
                        : e.action === 'clock_out'
                          ? `Clock-out · ${e.totalMinutes ?? 0} min`
                          : `Role set to ${e.camera_role}`}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-white/50">{hhmm12(e.at)}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <p className="mt-4 max-w-3xl text-[11px] leading-relaxed text-white/35">
        Attendance is only written by an entrance or exit camera that recognises an enrolled employee who has granted
        consent. A person leaving the frame never closes a session.
      </p>
    </div>
  );
}
