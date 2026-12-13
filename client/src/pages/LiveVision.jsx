import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Video,
  VideoOff,
  ScanFace,
  Users,
  Hand,
  Footprints,
  Sparkles,
  Camera as CameraIcon,
  AlertTriangle,
  Maximize2,
  Minimize2,
  Laptop,
  Smartphone,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { VisionEngine } from '../ai/engine.js';
import { phoneLink } from '../lib/phoneLink.js';
import { toggleFullscreen, useIsFullscreen } from '../lib/fullscreen.js';
import { PageHeader, Card, Badge, Notice, Spinner, Bar } from '../components/ui.jsx';

const MODEL_LABELS = { face: 'Face recognition', pose: 'Body pose', hands: 'Hand gestures' };
const LAPTOP_DEVICE = 'rada.laptop';
const PHONE_DEVICE = 'rada.phone';
const PHONE_CAMERA_NAME = 'PHONE — MOBILE';

/** `rejected` (no template above threshold) and `unknown` are both NOT VERIFIED. */
function notVerified(identity) {
  return identity?.status === 'unknown' || identity?.status === 'rejected';
}

export default function LiveVision() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const feedRef = useRef(null); // individual feed fullscreen target
  const dashRef = useRef(null); // whole-dashboard fullscreen target

  const [cameras, setCameras] = useState([]);
  const [source, setSource] = useState('01'); // '01' laptop webcam · '02' paired phone
  const [deviceId, setDeviceId] = useState(''); // real browser device id for Camera 01
  const [devices, setDevices] = useState([]);
  const [phone, setPhone] = useState(() => phoneLink.getState());
  const [status, setStatus] = useState({ camera: 'inactive', ai: 'idle', fps: 0 });
  const [people, setPeople] = useState([]);
  const [models, setModels] = useState({ face: 'idle', pose: 'idle', hands: 'idle' });
  const [engineError, setEngineError] = useState(null);
  const [starting, setStarting] = useState(false);
  const [fatal, setFatal] = useState(null);
  const [settings, setSettings] = useState(null);

  // Load camera registry + processing settings once.
  useEffect(() => {
    let alive = true;
    Promise.all([api.get('/cameras'), api.get('/settings')])
      .then(([c, s]) => {
        if (!alive) return;
        let list = c.cameras ?? [];
        setSettings(s.settings ?? {});
        // Recognition events must record which camera produced them, so both
        // sources need a persistent record. Create only what is missing.
        const missing = [
          { device_id: LAPTOP_DEVICE, camera_name: 'LAPTOP — WEBCAM', location: 'This device', camera_kind: 'webcam' },
          { device_id: PHONE_DEVICE, camera_name: PHONE_CAMERA_NAME, location: 'Paired phone', camera_kind: 'virtual' },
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
      .catch((err) => alive && setFatal(err.message));

    // Real capture devices — labels only appear after permission is granted.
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
    return () => {
      alive = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
      unsub();
    };
  }, []);

  const ensureEngine = useCallback(() => {
    if (engineRef.current) return engineRef.current;
    const engine = new VisionEngine({
      video: videoRef.current,
      canvas: canvasRef.current,
      onStatus: (s) => setStatus((prev) => ({ ...prev, ...s })),
      onPeople: (p, meta) => {
        setPeople(p);
        if (meta?.error) setEngineError(meta.error);
        else if (engineError) setEngineError(null);
      },
    });
    engineRef.current = engine;
    return engine;
  }, [engineError]);

  // The database id of whichever camera record owns the current source, so
  // recognition events always record which camera produced them.
  const dbIdFor = useCallback(
    (src) => cameras.find((c) => c.device_id === (src === '01' ? LAPTOP_DEVICE : PHONE_DEVICE))?.id ?? null,
    [cameras]
  );

  const startWith = useCallback(
    async (src) => {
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
        engine.setCameraId(dbIdFor(src));
        if (engine.modelProgress.face !== 'ready') {
          await engine.prepare(setModels);
        }
        if (src === '02') {
          const st = phoneLink.getState();
          if (st.status !== 'connected' || !st.stream) {
            throw new Error('Camera 02 is not connected. Pair the phone on the Cameras page, then start it there.');
          }
          await engine.attachStream(st.stream);
        } else {
          await engine.startCamera(deviceId || undefined);
          navigator.mediaDevices
            ?.enumerateDevices()
            .then((list) => setDevices(list.filter((d) => d.kind === 'videoinput')))
            .catch(() => {});
        }
        engine.start();
      } catch (err) {
        setFatal(
          err?.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in your browser and try again.'
            : err?.message ?? String(err)
        );
      } finally {
        setStarting(false);
      }
    },
    [deviceId, dbIdFor, ensureEngine, settings]
  );

  const start = useCallback(() => startWith(source), [startWith, source]);

  /** Swap between Camera 01 and Camera 02 without reloading the models. */
  const switchSource = useCallback(
    async (next) => {
      if (next === source) return;
      setSource(next);
      setFatal(null);
      setEngineError(null);
      // Releases only locally-owned tracks; the phone's stream is untouched.
      engineRef.current?.stopCamera();
      setPeople([]);
      setStatus({ camera: 'inactive', ai: 'idle', fps: 0 });
      await startWith(next);
    },
    [source, startWith]
  );

  const stop = useCallback(() => {
    engineRef.current?.stop();
    setPeople([]);
    setStatus({ camera: 'inactive', ai: 'idle', fps: 0 });
  }, []);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose?.();
      engineRef.current = null;
    };
  }, []);

  const active = status.camera === 'active';
  const primary = people[0] ?? null;
  const feedFullscreen = useIsFullscreen(feedRef);
  const dashFullscreen = useIsFullscreen(dashRef);
  const phoneReady = phone.status === 'connected' && Boolean(phone.stream);
  // The panel follows the first tracked person, but a gesture from anyone in
  // frame should still be visible — otherwise waves from person 02+ read as
  // "nothing" on screen.
  const gesturer = people.find((p) => p.gesture && p.gesture !== 'None') ?? primary;

  return (
    <div className="animate-fade-up" ref={dashRef}>
      <PageHeader
        title="Live Vision"
        subtitle="Real-time facial recognition, skeleton tracking, gesture and movement analysis."
        actions={
          <>
            <Badge tone={active ? 'success' : 'neutral'}>
              <span className={`h-1.5 w-1.5 rounded-full ${active ? 'animate-pulse-dot bg-emerald-400' : 'bg-white/40'}`} />
              {active ? 'CAMERA ACTIVE' : 'CAMERA INACTIVE'}
            </Badge>
            <Badge tone={source === '02' ? 'violet' : 'info'}>
              {source === '02' ? 'CAMERA 02 — MOBILE' : 'CAMERA 01 — LAPTOP'}
            </Badge>
            {active ? (
              <button className="btn-danger" onClick={stop}>
                <VideoOff className="h-4 w-4" /> Stop
              </button>
            ) : (
              <button className="btn-primary" onClick={start} disabled={starting}>
                {starting ? <Spinner /> : <Video className="h-4 w-4" />} {starting ? 'Starting…' : 'Start camera'}
              </button>
            )}
            <button
              className="btn-ghost"
              title={dashFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen dashboard'}
              onClick={() => toggleFullscreen(dashRef.current)}
            >
              {dashFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              {dashFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            </button>
          </>
        }
      />

      {fatal ? <Notice tone="danger">{fatal}</Notice> : null}
      {engineError ? <div className="mt-3"><Notice tone="warn">{engineError}</Notice></div> : null}

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Card className="relative overflow-hidden p-0" ref={feedRef}>
            <div className="relative aspect-video w-full bg-black">
              <button
                type="button"
                className="absolute right-3 top-3 z-10 rounded-lg border border-white/10 bg-black/55 p-2 text-white/75 backdrop-blur hover:bg-black/75 hover:text-white"
                title={feedFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen this feed'}
                onClick={() => toggleFullscreen(feedRef.current)}
              >
                {feedFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              {/* Not mirrored: overlay geometry is drawn in the same
                  un-flipped coordinate space as the video, so labels stay
                  readable and stay pinned to the right person. */}
              <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
              {!active && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink-950/85 text-center">
                  <ScanFace className="h-10 w-10 text-electric-500/70" strokeWidth={1.4} />
                  <p className="text-sm text-white/60">
                    {source === '02' ? 'Camera 02 is off' : 'Camera 01 is off'}
                  </p>
                  <p className="max-w-sm px-6 text-xs text-white/35">
                    {source === '02'
                      ? phoneReady
                        ? 'The paired phone is connected. Start the feed to begin recognising people from Camera 02.'
                        : 'Pair a phone on the Cameras page to use Camera 02 as a recognition source.'
                      : 'Start the laptop webcam to begin detecting people, recognising enrolled employees and classifying their posture and movement.'}
                  </p>
                  <button
                    className="btn-primary mt-1"
                    onClick={start}
                    disabled={starting || (source === '02' && !phoneReady)}
                  >
                    {starting ? <Spinner /> : <Video className="h-4 w-4" />}{' '}
                    {source === '02' ? 'Activate Camera 02' : 'Activate webcam'}
                  </button>
                </div>
              )}
              {active && status.fps > 0 && (
                <div className="absolute left-3 top-3 flex items-center gap-2 rounded-lg bg-black/60 px-2.5 py-1.5 font-mono text-[11px] text-white/70 backdrop-blur">
                  <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-red-500" /> REC
                  <span className="text-white/40">|</span> {status.fps} fps
                  <span className="text-white/40">|</span> {people.length} person{people.length === 1 ? '' : 's'}
                </div>
              )}
            </div>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-white">Model status</h2>
                <Badge tone={Object.values(models).every((m) => m === 'ready') ? 'success' : 'info'}>
                  {Object.values(models).every((m) => m === 'ready') ? 'all loaded' : 'loading'}
                </Badge>
              </div>
              <div className="space-y-3">
                {Object.entries(MODEL_LABELS).map(([key, label]) => (
                  <div key={key}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-white/65">{label}</span>
                      <ModelBadge state={models[key]} />
                    </div>
                    <Bar
                      value={models[key] === 'ready' ? 1 : models[key] === 'loading' ? 0.55 : models[key] === 'error' ? 1 : 0}
                      tone={models[key] === 'ready' ? 'success' : models[key] === 'error' ? 'danger' : 'info'}
                    />
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-white">Tracked people</h2>
                <Badge tone="info">
                  <Users className="h-3 w-3" /> {people.length}
                </Badge>
              </div>
              {people.length === 0 ? (
                <p className="py-6 text-center text-xs text-white/35">
                  {active ? 'No one in frame.' : 'Camera inactive.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {people.map((p) => (
                    <div key={p.id} className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-white">
                          {p.identity.status === 'verified' && p.identity.employee
                            ? p.identity.employee.full_name
                            : notVerified(p.identity)
                              ? 'Unknown person'
                              : `Person ${String(p.id).padStart(2, '0')}`}
                        </div>
                        <div className="text-[11px] text-white/45">
                          {p.activity} · {p.movement}
                        </div>
                      </div>
                      <Badge tone={p.identity.status === 'verified' ? 'success' : notVerified(p.identity) ? 'warn' : 'neutral'}>
                        {p.identity.status === 'verified' ? `ID ${(p.identity.score ?? 0).toFixed(2)}` : p.identity.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>

        {/* ---------------- intelligence panel ---------------- */}
        <div className="space-y-3">
          <Card>
            <div className="mb-3 flex items-center gap-2">
              <CameraIcon className="h-3.5 w-3.5 text-electric-400" />
              <span className="label">Camera source</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                className={`btn ${source === '01' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => switchSource('01')}
                disabled={starting}
              >
                <Laptop className="h-4 w-4" /> Camera 01
              </button>
              <button
                className={`btn ${source === '02' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => switchSource('02')}
                disabled={starting}
                title={phoneReady ? 'Switch to the paired phone' : 'No phone is connected yet'}
              >
                <Smartphone className="h-4 w-4" /> Camera 02
              </button>
            </div>

            {source === '01' ? (
              <>
                <label className="mt-3 block text-[11px] text-white/40" htmlFor="lv-device">
                  Capture device
                </label>
                <select
                  id="lv-device"
                  className="field"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  disabled={active}
                >
                  <option value="">Default camera</option>
                  {devices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <div className="mt-3 rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-xs text-white/50">
                {phoneReady
                  ? `Streaming from ${phone.session?.camera?.camera_name || 'PHONE — MOBILE'} · ${phone.session?.phone_resolution || 'live'}`
                  : 'No phone connected — pair one on the Cameras page.'}
              </div>
            )}

            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="text-white/45">Source ID</span>
              <span className="font-mono text-white/70">{dbIdFor(source) ? dbIdFor(source).slice(0, 8) : 'unregistered'}</span>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="text-white/45">Processing</span>
              <span className="font-mono text-white/70">
                {settings?.['processing.width'] ?? 640}×{settings?.['processing.height'] ?? 480} ·{' '}
                {settings?.['processing.target_fps'] ?? 12} fps
              </span>
            </div>
          </Card>

          <PanelSection label="Identity" icon={ScanFace} tone="info">
            {!primary ? (
              <p className="text-xs text-white/35">No person in frame.</p>
            ) : primary.identity.status === 'verified' ? (
              <div className="space-y-2">
                <div className="text-[10px] font-semibold tracking-[0.16em] text-emerald-300">EMPLOYEE RECOGNISED</div>
                <div className="font-display text-lg font-semibold text-white">
                  {primary.identity.employee.full_name.toUpperCase()}
                </div>
                <div className="space-y-1 text-xs text-white/60">
                  <Row k="Employee ID" v={primary.identity.employee.employee_number} />
                  <Row k="Department" v={primary.identity.employee.department} />
                  <Row k="Role" v={primary.identity.employee.job_title || '—'} />
                  <Row k="Status" v="VERIFIED" tone="text-emerald-300" />
                  <Row k="Similarity" v={primary.identity.score?.toFixed(3)} mono />
                </div>
                <p className="text-[10px] leading-relaxed text-white/35">
                  Similarity score is a distance measure against the stored template — not a probability of identity.
                </p>
              </div>
            ) : notVerified(primary.identity) ? (
              <div>
                <div className="text-[10px] font-semibold tracking-[0.16em] text-amber-300">UNKNOWN PERSON</div>
                <div className="mt-1 font-display text-lg font-semibold text-white/80">NOT VERIFIED</div>
                <p className="mt-1 text-xs text-white/45">
                  No enrolled template matched above the threshold. RADA will not guess an identity.
                </p>
                <div className="mt-2 text-[11px] text-white/40">
                  Best similarity: {primary.identity.score != null ? primary.identity.score.toFixed(3) : '—'}
                </div>
              </div>
            ) : (
              <p className="text-xs text-white/35">Analysing…</p>
            )}
          </PanelSection>

          <PanelSection label="Body position" icon={Footprints} tone="info">
            {primary ? (
              <>
                <div className="font-display text-lg font-semibold text-white">{primary.activity}</div>
                <div className="mt-1 text-xs text-white/45">confidence {(primary.activityConfidence * 100).toFixed(0)}%</div>
                <div className="mt-2">
                  <Bar value={primary.activityConfidence} />
                </div>
              </>
            ) : (
              <p className="text-xs text-white/35">No data.</p>
            )}
          </PanelSection>

          <PanelSection label="Movement" icon={Users} tone="info">
            {primary ? (
              <>
                <div className="font-display text-lg font-semibold text-white">{primary.movement}</div>
                <div className="mt-1 text-xs text-white/45">confidence {(primary.movementConfidence * 100).toFixed(0)}%</div>
              </>
            ) : (
              <p className="text-xs text-white/35">No data.</p>
            )}
          </PanelSection>

          <PanelSection label="Gesture" icon={Hand} tone="violet">
            {!primary ? (
              <p className="text-xs text-white/35">No data.</p>
            ) : gesturer.gesture && gesturer.gesture !== 'None' ? (
              <div>
                <div className="font-display text-lg font-semibold text-white">{gesturer.gesture}</div>
                <div className="mt-1 text-xs text-white/45">
                  confidence {(gesturer.gestureConfidence * 100).toFixed(0)}%
                  {gesturer.id !== primary.id
                    ? ` · person ${String(gesturer.id).padStart(2, '0')}`
                    : ''}
                </div>
              </div>
            ) : (
              <div>
                <div className="font-display text-lg font-semibold text-white/50">None</div>
                <p className="mt-1 text-xs text-white/35">
                  Raise an open palm, a fist, a thumbs up or a peace sign.
                </p>
              </div>
            )}
          </PanelSection>

          <PanelSection label="Prediction" icon={Sparkles} tone="info">
            {primary?.prediction ? (
              <div>
                <div className="font-display text-base font-semibold text-electric-300">
                  {primary.prediction.label}
                </div>
                <div className="mt-1 text-xs text-white/45">
                  confidence {(primary.prediction.confidence * 100).toFixed(0)}% · prediction, not a confirmed activity
                </div>
                <div className="mt-2">
                  <Bar value={primary.prediction.confidence} />
                </div>
              </div>
            ) : (
              <p className="text-xs text-white/35">Insufficient motion history for a prediction.</p>
            )}
          </PanelSection>

          <div className="grid grid-cols-2 gap-3">
            <Card className="p-4">
              <span className="label">Camera status</span>
              <div className={`mt-2 font-display text-base font-semibold ${active ? 'text-emerald-300' : 'text-white/50'}`}>
                {active ? 'Active' : 'Inactive'}
              </div>
            </Card>
            <Card className="p-4">
              <span className="label">AI status</span>
              <div
                className={`mt-2 font-display text-base font-semibold ${
                  status.ai === 'processing'
                    ? 'text-electric-300'
                    : status.ai === 'error'
                      ? 'text-red-300'
                      : 'text-white/50'
                }`}
              >
                {status.ai === 'processing' ? 'Processing' : status.ai === 'error' ? 'Error' : status.ai === 'ready' ? 'Ready' : 'Idle'}
              </div>
            </Card>
          </div>

          {status.ai === 'error' || engineError ? (
            <Notice tone="danger">
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
              {engineError || 'The vision pipeline reported an error.'}
            </Notice>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, tone = 'text-white/80', mono }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-white/40">{k}</span>
      <span className={`${tone} ${mono ? 'font-mono' : ''}`}>{v ?? '—'}</span>
    </div>
  );
}

function ModelBadge({ state }) {
  if (state === 'ready') return <Badge tone="success">ready</Badge>;
  if (state === 'loading') return <Badge tone="info">loading</Badge>;
  if (state === 'error') return <Badge tone="danger">error</Badge>;
  return <Badge>idle</Badge>;
}

function PanelSection({ label, icon: Icon, tone = 'info', children }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center gap-2">
        <Icon className={`h-3.5 w-3.5 ${tone === 'violet' ? 'text-violet-400' : 'text-electric-400'}`} />
        <span className="label">{label}</span>
      </div>
      {children}
    </Card>
  );
}
