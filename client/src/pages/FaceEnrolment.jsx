import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Fingerprint, Video, VideoOff, Trash2, CheckCircle2, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';
import { loadFaceModels, detectFaces } from '../ai/faceEngine.js';
import { PageHeader, Card, Field, Notice, Spinner, Badge, Loading, Bar, EmptyState } from '../components/ui.jsx';

const TARGET_SAMPLES = 5;
const SAMPLE_GAP_MS = 380;
const MIN_QUALITY = 0.45;

export default function FaceEnrolment() {
  const location = useLocation();
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const collectingRef = useRef(false);

  const [employees, setEmployees] = useState(null);
  const [employeeId, setEmployeeId] = useState(location.state?.employeeId ?? '');
  const [status, setStatus] = useState(null);
  const [modelsReady, setModelsReady] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [error, setError] = useState(null);
  const [live, setLive] = useState({ quality: 0, faces: 0, box: null });
  const [samples, setSamples] = useState([]);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  const loadEmployees = useCallback(() => {
    api
      .get('/employees?page_size=100&status=active')
      .then((res) => setEmployees(res.employees))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    loadEmployees();
  }, [loadEmployees]);

  useEffect(() => {
    if (!employeeId) {
      setStatus(null);
      return;
    }
    api
      .get(`/enrolment/${employeeId}`)
      .then(setStatus)
      .catch(() => setStatus(null));
  }, [employeeId]);

  useEffect(() => {
    loadFaceModels()
      .then(() => setModelsReady(true))
      .catch((err) => setError(`Face model failed to load: ${err.message}`));
  }, []);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    collectingRef.current = false;
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
    setCapturing(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const startCamera = useCallback(async () => {
    setError(null);
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      videoRef.current.srcObject = streamRef.current;
      await videoRef.current.play();
      setCameraOn(true);
      loop();
    } catch (err) {
      setError(err.name === 'NotAllowedError' ? 'Camera permission denied.' : err.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loop() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    // Guard against two concurrent loops (React StrictMode / double click).
    cancelAnimationFrame(rafRef.current);

    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;

    let lastSampleAt = 0;
    let lastDetectAt = 0;
    let cachedFaces = [];
    let busy = false;

    const step = async () => {
      if (!streamRef.current) return;
      rafRef.current = requestAnimationFrame(step);
      if (video.readyState < 2) return;
      if (busy) return;

      const now = performance.now();
      // Detection is throttled to ~8 fps so the UI stays responsive on CPU.
      if (now - lastDetectAt > 125) {
        lastDetectAt = now;
        busy = true;
        try {
          cachedFaces = await detectFaces(video);
        } catch {
          cachedFaces = [];
        } finally {
          busy = false;
        }
      }
      const faces = cachedFaces;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const best = faces.length
        ? [...faces].sort((a, b) => b.quality - a.quality)[0]
        : null;
      setLive({ quality: best?.quality ?? 0, faces: faces.length, box: best?.box ?? null });

      // draw reticle
      if (best) {
        const b = best.box;
        const sx = canvas.width / (video.videoWidth || 640);
        const sy = canvas.height / (video.videoHeight || 480);
        const x = b.x * (video.videoWidth || 640) * sx;
        const y = b.y * (video.videoHeight || 480) * sy;
        const w = b.w * (video.videoWidth || 640) * sx;
        const h = b.h * (video.videoHeight || 480) * sy;
        ctx.strokeStyle = best.quality >= MIN_QUALITY ? '#34d399' : '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = 'rgba(8,11,18,0.85)';
        ctx.fillRect(x, Math.max(0, y - 22), 150, 20);
        ctx.fillStyle = best.quality >= MIN_QUALITY ? '#34d399' : '#fbbf24';
        ctx.font = '11px Inter, sans-serif';
        ctx.fillText(`quality ${(best.quality * 100).toFixed(0)}%`, x + 6, Math.max(14, y - 7));
      }

      // auto-collect samples during a capture session
      if (collectingRef.current && best && best.quality >= MIN_QUALITY && now - lastSampleAt > SAMPLE_GAP_MS) {
        lastSampleAt = now;
        setSamples((prev) => {
          if (prev.length >= TARGET_SAMPLES) return prev;
          const next = [...prev, best.descriptor];
          if (next.length >= TARGET_SAMPLES) collectingRef.current = false;
          return next;
        });
      }
    };
    step();
  }

  function beginCapture() {
    setSamples([]);
    setResult(null);
    setCapturing(true);
    collectingRef.current = true;
    setTimeout(() => {
      collectingRef.current = false;
      setCapturing(false);
    }, 20000);
  }

  async function save() {
    if (!employeeId || samples.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.post('/enrolment', {
        employee_id: employeeId,
        embeddings: samples,
        quality: Number((samples.length ? live.quality : 0).toFixed(3)),
      });
      setResult(res);
      setSamples([]);
      loadEmployees();
      setStatus(await api.get(`/enrolment/${employeeId}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
      setCapturing(false);
      collectingRef.current = false;
    }
  }

  async function removeTemplate() {
    setSaving(true);
    try {
      await api.del(`/enrolment/${employeeId}`);
      setStatus(await api.get(`/enrolment/${employeeId}`));
      loadEmployees();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const eligible = (employees ?? []).filter(
    (e) => e.consent_status === 'granted' && e.status === 'active'
  );
  const selected = (employees ?? []).find((e) => e.id === employeeId);

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Face Enrolment"
        subtitle="Capture a facial template for a consented employee. Templates are encrypted before they leave the browser."
        actions={
          <Badge tone={status?.enrolled ? 'success' : 'neutral'}>
            <Fingerprint className="h-3 w-3" /> {status?.enrolled ? 'Enrolled' : 'Not enrolled'}
          </Badge>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}
      {result ? (
        <div className="mb-4">
          <Notice tone="success">
            Template saved for {result.employee.full_name} ({result.employee.employee_number}) from{' '}
            {result.template.sample_count} sample(s).
          </Notice>
        </div>
      ) : null}

      {!employees ? (
        <Loading label="Loading employees…" />
      ) : eligible.length === 0 ? (
        <EmptyState
          title="No consented employees available"
          description="Facial enrolment requires an active employee whose consent status is 'granted'. Set consent on the Employees page first."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <Card className="relative overflow-hidden p-0">
            <div className="relative aspect-video w-full bg-black">
              <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
              {!cameraOn && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink-950/85 text-center">
                  <Video className="h-9 w-9 text-electric-500/70" strokeWidth={1.4} />
                  <p className="text-sm text-white/60">Camera is off</p>
                  <button className="btn-primary" onClick={startCamera} disabled={!modelsReady}>
                    {!modelsReady ? <Spinner /> : <Video className="h-4 w-4" />} Turn on camera
                  </button>
                </div>
              )}
              {cameraOn && (
                <div className="absolute left-3 top-3 flex items-center gap-2">
                  <button className="btn-danger !py-1.5 !text-xs" onClick={stopCamera}>
                    <VideoOff className="h-3.5 w-3.5" /> Off
                  </button>
                  <Badge tone={live.faces === 1 ? 'success' : live.faces > 1 ? 'warn' : 'neutral'}>
                    {live.faces === 0 ? 'no face' : live.faces === 1 ? '1 face' : `${live.faces} faces`}
                  </Badge>
                </div>
              )}
              {live.faces > 1 && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs text-amber-200 backdrop-blur">
                  Multiple faces detected — make sure only the employee is in frame.
                </div>
              )}
            </div>
          </Card>

          <div className="space-y-3">
            <Card>
              <Field label="Employee" hint="Only active employees who granted consent are listed.">
                <select className="field" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                  <option value="">Select an employee…</option>
                  {eligible.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.full_name} · {e.employee_number}
                      {e.facial_enrolment_status === 'enrolled' ? ' (enrolled)' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {selected ? (
                <div className="mt-3 space-y-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-xs">
                  <div className="flex justify-between"><span className="text-white/40">Department</span><span className="text-white/80">{selected.department}</span></div>
                  <div className="flex justify-between"><span className="text-white/40">Consent</span><span className="text-emerald-300">{selected.consent_status}</span></div>
                  <div className="flex justify-between"><span className="text-white/40">Enrolment</span><span className="text-white/80">{selected.facial_enrolment_status.replace('_', ' ')}</span></div>
                  <div className="flex justify-between"><span className="text-white/40">Template</span><span className="text-white/80">{status?.enrolled ? `${status.template.sample_count} sample(s)` : 'none'}</span></div>
                </div>
              ) : null}
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between">
                <span className="label">Capture session</span>
                <span className="font-mono text-xs text-white/50">
                  {samples.length}/{TARGET_SAMPLES}
                </span>
              </div>
              <Bar value={samples.length / TARGET_SAMPLES} tone={samples.length >= TARGET_SAMPLES ? 'success' : 'info'} />
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-white/40">Live quality</span>
                  <span className={live.quality >= MIN_QUALITY ? 'text-emerald-300' : 'text-amber-300'}>
                    {(live.quality * 100).toFixed(0)}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/40">Threshold</span>
                  <span className="text-white/60">{(MIN_QUALITY * 100).toFixed(0)}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/40">Models</span>
                  <span className={modelsReady ? 'text-emerald-300' : 'text-white/50'}>{modelsReady ? 'ready' : 'loading'}</span>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                <button
                  className="btn-primary w-full"
                  disabled={!cameraOn || capturing || samples.length >= TARGET_SAMPLES || !employeeId}
                  onClick={beginCapture}
                >
                  {capturing ? <Spinner /> : <Fingerprint className="h-4 w-4" />}
                  {capturing ? 'Capturing…' : samples.length ? 'Recapture' : 'Capture samples'}
                </button>
                <button
                  className="btn-ghost w-full"
                  disabled={samples.length === 0 || saving}
                  onClick={save}
                >
                  {saving ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />} Save encrypted template
                </button>
                {status?.enrolled ? (
                  <button className="btn-danger w-full" disabled={saving} onClick={removeTemplate}>
                    <Trash2 className="h-4 w-4" /> Delete biometric template
                  </button>
                ) : null}
              </div>
              {capturing ? (
                <p className="mt-3 text-[11px] text-white/40">
                  Hold still and look at the camera. Samples are only accepted above {MIN_QUALITY * 100}% quality.
                </p>
              ) : null}
            </Card>

            <p className="px-1 text-[11px] leading-relaxed text-white/35">
              Embeddings are computed in the browser, encrypted by the backend with AES-256-GCM and stored in
              <span className="font-mono"> face_templates</span>. They are never readable through the public API.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
