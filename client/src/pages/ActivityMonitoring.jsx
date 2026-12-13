import { useCallback, useEffect, useState } from 'react';
import { Download, Filter, RefreshCw } from 'lucide-react';
import { api, triggerCsvDownload } from '../lib/api.js';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Notice } from '../components/ui.jsx';

const ACTIVITIES = [
  'Standing', 'Sitting', 'Walking', 'Running', 'Bending', 'Leaning', 'Turning',
  'Raising a hand', 'Waving', 'Crouching', 'Stationary',
];

const initial = { from: '', to: '', employee_id: '', department: '', activity: '', camera_id: '' };

export default function ActivityMonitoring() {
  const [filters, setFilters] = useState(initial);
  const [rows, setRows] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(() => {
    const params = new URLSearchParams({ limit: '300' });
    if (filters.from) params.set('from', new Date(filters.from).toISOString());
    if (filters.to) params.set('to', new Date(new Date(filters.to).setHours(23, 59, 59, 999)).toISOString());
    if (filters.employee_id) params.set('employee_id', filters.employee_id);
    if (filters.department) params.set('department', filters.department);
    if (filters.activity) params.set('activity', filters.activity);
    if (filters.camera_id) params.set('camera_id', filters.camera_id);
    api
      .get(`/reports/activity?${params}`)
      .then((res) => {
        setRows(res.rows);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, [filters]);

  useEffect(() => {
    const t = setTimeout(load, 220);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api.get('/employees?page_size=100').then((r) => setEmployees(r.employees)).catch(() => {});
    api.get('/cameras').then((r) => setCameras(r.cameras)).catch(() => {});
  }, []);

  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams({ kind: 'activity', limit: '1000' });
      if (filters.from) params.set('from', new Date(filters.from).toISOString());
      if (filters.to) params.set('to', new Date(new Date(filters.to).setHours(23, 59, 59, 999)).toISOString());
      if (filters.employee_id) params.set('employee_id', filters.employee_id);
      if (filters.department) params.set('department', filters.department);
      if (filters.activity) params.set('activity', filters.activity);
      if (filters.camera_id) params.set('camera_id', filters.camera_id);
      const res = await api.raw(`/reports/export?${params}`);
      triggerCsvDownload(res.data, `rada-activity-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  const summary = (rows ?? []).reduce((acc, r) => {
    acc[r.activity_type] = (acc[r.activity_type] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Activity Monitoring"
        subtitle="Permanent activity history with employee, department, date, activity and camera filters."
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
        <div className="mb-3 flex items-center gap-2">
          <Filter className="h-3.5 w-3.5 text-electric-400" />
          <span className="label">Filters</span>
        </div>
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label="From">
            <input className="field" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
          </Field>
          <Field label="To">
            <input className="field" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
          </Field>
          <Field label="Employee">
            <select className="field" value={filters.employee_id} onChange={(e) => setFilters({ ...filters, employee_id: e.target.value })}>
              <option value="">All</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.full_name} · {e.employee_number}</option>
              ))}
            </select>
          </Field>
          <Field label="Department">
            <input className="field" value={filters.department} onChange={(e) => setFilters({ ...filters, department: e.target.value })} placeholder="e.g. Management" />
          </Field>
          <Field label="Activity">
            <select className="field" value={filters.activity} onChange={(e) => setFilters({ ...filters, activity: e.target.value })}>
              <option value="">All</option>
              {ACTIVITIES.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </Field>
          <Field label="Camera">
            <select className="field" value={filters.camera_id} onChange={(e) => setFilters({ ...filters, camera_id: e.target.value })}>
              <option value="">All</option>
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>{c.camera_name}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {Object.entries(summary)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([k, v]) => (
            <Card key={k} className="p-3">
              <div className="label truncate">{k}</div>
              <div className="mt-1 font-display text-xl font-semibold text-white tabular-nums">{v}</div>
            </Card>
          ))}
      </div>

      <Card className="overflow-hidden p-0">
        {!rows ? (
          <Loading label="Loading activity…" />
        ) : rows.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No activity recorded for these filters"
              description="Activity events appear once the Live Vision camera has been running."
            />
          </div>
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full min-w-[900px]">
              <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                <tr className="border-b border-white/[0.07]">
                  <th className="th">Timestamp</th>
                  <th className="th">Employee</th>
                  <th className="th">Department</th>
                  <th className="th">Activity</th>
                  <th className="th">Movement</th>
                  <th className="th">Gesture</th>
                  <th className="th">Identity</th>
                  <th className="th">Confidence</th>
                  <th className="th">Camera</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                    <td className="td font-mono text-xs text-white/50">{new Date(r.created_at).toLocaleString()}</td>
                    <td className="td">
                      {r.employees ? (
                        <span className="text-white">{r.employees.full_name} <span className="font-mono text-xs text-white/40">{r.employees.employee_number}</span></span>
                      ) : (
                        <span className="text-amber-300">Unknown</span>
                      )}
                    </td>
                    <td className="td text-white/55">{r.employees?.department ?? '—'}</td>
                    <td className="td"><Badge tone="info">{r.activity_type}</Badge></td>
                    <td className="td text-white/65">{r.movement_type ?? '—'}</td>
                    <td className="td text-violet-300">{r.gesture ?? '—'}</td>
                    <td className="td">
                      <Badge tone={r.recognition_status === 'verified' ? 'success' : 'warn'}>{r.recognition_status}</Badge>
                    </td>
                    <td className="td font-mono text-xs text-white/60">{r.confidence_score?.toFixed(3) ?? '—'}</td>
                    <td className="td text-white/55">{r.cameras?.camera_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="mt-4 text-[11px] text-white/30">
        Activity records describe what the camera observed. They are not proof of productivity, attendance or
        misconduct.
      </p>
    </div>
  );
}
