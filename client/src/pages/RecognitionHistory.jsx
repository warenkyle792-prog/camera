import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import { api, triggerCsvDownload } from '../lib/api.js';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Notice } from '../components/ui.jsx';

export default function RecognitionHistory() {
  const [filters, setFilters] = useState({ from: '', to: '', status: '', department: '', camera_id: '', q: '' });
  const [rows, setRows] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);

  const buildParams = useCallback((limit = 400) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (filters.from) p.set('from', new Date(filters.from).toISOString());
    if (filters.to) p.set('to', new Date(new Date(filters.to).setHours(23, 59, 59, 999)).toISOString());
    if (filters.status) p.set('status', filters.status);
    if (filters.department) p.set('department', filters.department);
    if (filters.camera_id) p.set('camera_id', filters.camera_id);
    return p;
  }, [filters]);

  const load = useCallback(() => {
    api
      .get(`/reports/recognition?${buildParams()}`)
      .then((res) => {
        setRows(res.rows);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, [buildParams]);

  useEffect(() => {
    const t = setTimeout(load, 220);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api.get('/employees?page_size=100').then((r) => setEmployees(r.employees)).catch(() => {});
    api.get('/cameras').then((r) => setCameras(r.cameras)).catch(() => {});
  }, []);

  const visible = (rows ?? []).filter((r) => {
    if (!filters.q.trim()) return true;
    const q = filters.q.toLowerCase();
    return (
      (r.employees?.full_name ?? '').toLowerCase().includes(q) ||
      (r.employees?.employee_number ?? '').toLowerCase().includes(q)
    );
  });

  async function exportCsv() {
    setExporting(true);
    try {
      const res = await api.raw(`/reports/export?kind=recognition&${buildParams(2000)}`);
      triggerCsvDownload(res.data, `rada-recognition-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  const verified = visible.filter((r) => r.verification_status === 'verified').length;

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Recognition History"
        subtitle="Every verification attempt recorded by RADA, with the face-quality and similarity scores used."
        actions={
          <>
            <button className="btn-ghost" onClick={load}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
            <button className="btn-primary" onClick={exportCsv} disabled={exporting}>
              <Download className="h-4 w-4" /> {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
          </>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <Card className="mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label="From">
            <input className="field" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
          </Field>
          <Field label="To">
            <input className="field" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
          </Field>
          <Field label="Status">
            <select className="field" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">All</option>
              <option value="verified">Verified</option>
              <option value="unknown">Unknown</option>
            </select>
          </Field>
          <Field label="Department">
            <input className="field" value={filters.department} onChange={(e) => setFilters({ ...filters, department: e.target.value })} placeholder="e.g. Management" />
          </Field>
          <Field label="Camera">
            <select className="field" value={filters.camera_id} onChange={(e) => setFilters({ ...filters, camera_id: e.target.value })}>
              <option value="">All</option>
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>{c.camera_name}</option>
              ))}
            </select>
          </Field>
          <Field label="Search">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
              <input className="field pl-9" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="Name or number" />
            </div>
          </Field>
        </div>
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4">
          <div className="label">Records shown</div>
          <div className="mt-1 font-display text-2xl font-semibold text-white tabular-nums">{visible.length}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Verified</div>
          <div className="mt-1 font-display text-2xl font-semibold text-emerald-300 tabular-nums">{verified}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Unknown</div>
          <div className="mt-1 font-display text-2xl font-semibold text-amber-300 tabular-nums">{visible.length - verified}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Avg. similarity (verified)</div>
          <div className="mt-1 font-display text-2xl font-semibold text-electric-300 tabular-nums">
            {verified
              ? (
                  visible.filter((r) => r.verification_status === 'verified').reduce((a, r) => a + (r.confidence_score ?? 0), 0) /
                  verified
                ).toFixed(3)
              : '—'}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden p-0">
        {!rows ? (
          <Loading label="Loading recognition history…" />
        ) : visible.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No recognition events" description="Run the Live Vision camera to generate recognition events." />
          </div>
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full min-w-[860px]">
              <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                <tr className="border-b border-white/[0.07]">
                  <th className="th">Timestamp</th>
                  <th className="th">Employee</th>
                  <th className="th">Department</th>
                  <th className="th">Status</th>
                  <th className="th">Similarity</th>
                  <th className="th">Face quality</th>
                  <th className="th">Camera</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                    <td className="td font-mono text-xs text-white/50">{new Date(r.created_at).toLocaleString()}</td>
                    <td className="td">
                      {r.employees ? (
                        <span className="text-white">
                          {r.employees.full_name}{' '}
                          <span className="font-mono text-xs text-white/40">{r.employees.employee_number}</span>
                        </span>
                      ) : (
                        <span className="text-amber-300">Unknown person</span>
                      )}
                    </td>
                    <td className="td text-white/55">{r.employees?.department ?? '—'}</td>
                    <td className="td">
                      <Badge tone={r.verification_status === 'verified' ? 'success' : r.verification_status === 'rejected' ? 'danger' : 'warn'}>
                        {r.verification_status}
                      </Badge>
                    </td>
                    <td className="td font-mono text-xs text-white/60">{r.confidence_score?.toFixed(4) ?? '—'}</td>
                    <td className="td font-mono text-xs text-white/60">{r.face_quality?.toFixed(3) ?? '—'}</td>
                    <td className="td text-white/55">{r.cameras?.camera_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="mt-4 text-[11px] text-white/30">
        Similarity is a distance between the observed face and the stored template. It is not a probability that the
        person is who they appear to be.
      </p>
    </div>
  );
}
