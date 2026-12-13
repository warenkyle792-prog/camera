import { useCallback, useEffect, useState } from 'react';
import { Video, Plus, Pencil, Trash2, CheckCircle2, XCircle, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Modal, Notice, Spinner } from '../components/ui.jsx';

const empty = { camera_name: '', location: '', camera_kind: 'webcam', width: 640, height: 480, fps: 15, status: 'inactive', device_id: '' };

export default function Cameras() {
  const { user } = useAuth();
  const [rows, setRows] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [devices, setDevices] = useState([]);
  const [testing, setTesting] = useState(null);
  const [testResult, setTestResult] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const load = useCallback(() => {
    api
      .get('/cameras')
      .then((res) => {
        setRows(res.cameras);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => load(), [load]);

  async function enumerate() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === 'videoinput');
      setDevices(cams);
      return cams;
    } catch (err) {
      setError(`Could not list devices: ${err.message}`);
      return [];
    }
  }

  async function testCamera() {
    setTesting(true);
    setTestResult(null);
    try {
      const cams = await enumerate();
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      const settings = track.getSettings();
      const info = {
        ok: true,
        label: track.label || 'Camera',
        width: settings.width,
        height: settings.height,
        fps: settings.frameRate,
        devices: cams.length,
      };
      stream.getTracks().forEach((t) => t.stop());
      setTestResult(info);
    } catch (err) {
      setTestResult({ ok: false, message: err.name === 'NotAllowedError' ? 'Permission denied.' : err.message });
    } finally {
      setTesting(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = { ...form };
      if (!payload.device_id) delete payload.device_id;
      if (editing === 'new') await api.post('/cameras', payload);
      else await api.patch(`/cameras/${editing.id}`, payload);
      setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(row) {
    setBusy(true);
    try {
      await api.del(`/cameras/${row.id}`);
      setConfirmDelete(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(row) {
    try {
      await api.patch(`/cameras/${row.id}`, { status: row.status === 'active' ? 'inactive' : 'active' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Cameras"
        subtitle="Laptop webcam, USB cameras and multi-camera configurations — each with a unique ID and status."
        actions={
          <>
            <button className="btn-ghost" onClick={testCamera} disabled={testing}>
              {testing ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />} Test camera
            </button>
            <button className="btn-primary" onClick={() => { setEditing('new'); setForm(empty); setError(null); }}>
              <Plus className="h-4 w-4" /> Add camera
            </button>
          </>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}
      {testResult ? (
        <div className="mb-4">
          <Notice tone={testResult.ok ? 'success' : 'danger'}>
            {testResult.ok ? (
              <>
                Camera works — <span className="font-medium">{testResult.label}</span> at {testResult.width}×
                {testResult.height} @ {Math.round(testResult.fps ?? 0)} fps, {testResult.devices} device(s) detected.
              </>
            ) : (
              <>Camera test failed: {testResult.message}</>
            )}
          </Notice>
        </div>
      ) : null}

      {!rows ? (
        <Loading label="Loading cameras…" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No cameras configured"
          description="Add your laptop webcam so Live Vision can attribute events to a named camera."
          action={
            <button className="btn-primary mt-2" onClick={() => { setEditing('new'); setForm(empty); }}>
              Add laptop webcam
            </button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((c) => (
            <Card key={c.id} className="flex flex-col">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-electric-500/12 text-electric-400 ring-1 ring-electric-500/30">
                    <Video className="h-5 w-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <div className="font-display text-sm font-semibold text-white">{c.camera_name}</div>
                    <div className="font-mono text-[10px] text-white/35">{c.id.slice(0, 8)}…</div>
                  </div>
                </div>
                <Badge tone={c.status === 'active' ? 'success' : c.status === 'error' ? 'danger' : 'neutral'}>{c.status}</Badge>
              </div>

              <dl className="mt-4 space-y-1.5 text-xs">
                <div className="flex justify-between"><dt className="text-white/40">Kind</dt><dd className="text-white/75">{c.camera_kind}</dd></div>
                <div className="flex justify-between"><dt className="text-white/40">Location</dt><dd className="text-white/75">{c.location || '—'}</dd></div>
                <div className="flex justify-between"><dt className="text-white/40">Resolution</dt><dd className="font-mono text-white/75">{c.width}×{c.height}</dd></div>
                <div className="flex justify-between"><dt className="text-white/40">Frame rate</dt><dd className="font-mono text-white/75">{c.fps} fps</dd></div>
                <div className="flex justify-between"><dt className="text-white/40">Created</dt><dd className="text-white/75">{new Date(c.created_at).toLocaleDateString()}</dd></div>
              </dl>

              <div className="mt-4 flex gap-2 border-t border-white/[0.07] pt-4">
                <button className="btn-ghost flex-1 !py-2 !text-xs" onClick={() => toggle(c)}>
                  {c.status === 'active' ? <XCircle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {c.status === 'active' ? 'Deactivate' : 'Activate'}
                </button>
                <button className="btn-ghost !px-3 !py-2" onClick={() => { setEditing(c); setForm({ ...c }); }} title="Edit">
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {user?.role === 'admin' && (
                  <button className="btn-danger !px-3 !py-2" onClick={() => setConfirmDelete(c)} title="Delete">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="mt-4">
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="label">Detected browser devices</span>
            <button className="btn-ghost !py-1.5 !text-xs" onClick={enumerate}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
          {devices.length === 0 ? (
            <p className="text-xs text-white/35">No devices listed yet — click Refresh (browsers only reveal labels after permission is granted).</p>
          ) : (
            <ul className="space-y-2">
              {devices.map((d, i) => (
                <li key={d.deviceId || i} className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-xs">
                  <span className="truncate text-white/75">{d.label || `Camera ${i + 1}`}</span>
                  <span className="font-mono text-white/35">{(d.deviceId || 'default').slice(0, 14)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(editing)}
        title={editing === 'new' ? 'Add camera' : 'Edit camera'}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(null)} type="button">Cancel</button>
            <button className="btn-primary" form="camera-form" disabled={busy}>{busy ? <Spinner /> : null} Save</button>
          </>
        }
      >
        <form id="camera-form" onSubmit={save} className="grid gap-4 md:grid-cols-2">
          <Field label="Camera name *">
            <input className="field" required minLength={2} value={form.camera_name} onChange={(e) => setForm({ ...form, camera_name: e.target.value })} placeholder="Laptop Webcam" />
          </Field>
          <Field label="Kind">
            <select className="field" value={form.camera_kind} onChange={(e) => setForm({ ...form, camera_kind: e.target.value })}>
              <option value="webcam">webcam</option>
              <option value="usb">usb</option>
              <option value="ip">ip</option>
              <option value="virtual">virtual</option>
            </select>
          </Field>
          <Field label="Location">
            <input className="field" value={form.location ?? ''} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Reception" />
          </Field>
          <Field label="Browser device ID" hint="Leave blank to use the default camera.">
            <input className="field font-mono !text-[11px]" value={form.device_id ?? ''} onChange={(e) => setForm({ ...form, device_id: e.target.value })} placeholder="auto" />
          </Field>
          <Field label="Width">
            <input className="field" type="number" min={160} max={3840} value={form.width} onChange={(e) => setForm({ ...form, width: Number(e.target.value) })} />
          </Field>
          <Field label="Height">
            <input className="field" type="number" min={120} max={2160} value={form.height} onChange={(e) => setForm({ ...form, height: Number(e.target.value) })} />
          </Field>
          <Field label="Frame rate">
            <input className="field" type="number" min={1} max={60} value={form.fps} onChange={(e) => setForm({ ...form, fps: Number(e.target.value) })} />
          </Field>
          <Field label="Status">
            <select className="field" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="inactive">inactive</option>
              <option value="active">active</option>
              <option value="error">error</option>
            </select>
          </Field>
        </form>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        title="Delete camera"
        onClose={() => setConfirmDelete(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="btn-danger" onClick={() => remove(confirmDelete)} disabled={busy}>
              {busy ? <Spinner /> : null} Delete
            </button>
          </>
        }
      >
        <p className="text-sm text-white/70">
          Remove <span className="font-medium text-white">{confirmDelete?.camera_name}</span>? Historical events keep a
          null camera reference so existing reports stay intact.
        </p>
      </Modal>
    </div>
  );
}
