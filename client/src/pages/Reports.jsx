import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, BarChart3, RefreshCw } from 'lucide-react';
import { api, triggerCsvDownload } from '../lib/api.js';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Notice, Bar } from '../components/ui.jsx';

export default function Reports() {
  const [range, setRange] = useState({ from: '', to: '' });
  const [summary, setSummary] = useState(null);
  const [recognition, setRecognition] = useState(null);
  const [predictions, setPredictions] = useState(null);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(null);

  const params = useCallback(() => {
    const p = new URLSearchParams({ limit: '2000' });
    if (range.from) p.set('from', new Date(range.from).toISOString());
    if (range.to) p.set('to', new Date(new Date(range.to).setHours(23, 59, 59, 999)).toISOString());
    return p;
  }, [range]);

  const load = useCallback(() => {
    const p = params();
    Promise.all([
      api.get(`/reports/summary?${p}`),
      api.get(`/reports/recognition?${p}`),
      api.get(`/reports/predictions?${p}`),
    ])
      .then(([s, r, pr]) => {
        setSummary(s.rows);
        setRecognition(r.rows);
        setPredictions(pr);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, [params]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function exportKind(kind) {
    setExporting(kind);
    try {
      const res = await api.raw(`/reports/export?kind=${kind}&${params()}`);
      triggerCsvDownload(res.data, `rada-${kind}-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(null);
    }
  }

  const byDepartment = (summary ?? []).reduce((acc, r) => {
    const key = r.department || 'Unassigned';
    acc[key] = (acc[key] || 0) + r.events;
    return acc;
  }, {});
  const maxDept = Math.max(1, ...Object.values(byDepartment));
  const totalEvents = (summary ?? []).reduce((a, r) => a + r.events, 0);
  const verified = (recognition ?? []).filter((r) => r.verification_status === 'verified').length;

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Reports"
        subtitle="Filterable, exportable roll-ups of recognition, activity and prediction history."
        actions={
          <button className="btn-ghost" onClick={load}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="From">
            <input className="field" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </Field>
          <Field label="To">
            <input className="field" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </Field>
          <div className="flex gap-2 pb-0.5">
            {['activity', 'recognition', 'predictions'].map((kind) => (
              <button key={kind} className="btn-ghost !text-xs" onClick={() => exportKind(kind)} disabled={exporting === kind}>
                <Download className="h-3.5 w-3.5" /> {exporting === kind ? '…' : kind}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid gap-3 md:grid-cols-4">
        <Card className="p-4">
          <div className="label">Activity events</div>
          <div className="mt-1 font-display text-2xl font-semibold text-white tabular-nums">{summary ? totalEvents : '—'}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Recognition records</div>
          <div className="mt-1 font-display text-2xl font-semibold text-white tabular-nums">{recognition?.length ?? '—'}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Verified rate</div>
          <div className="mt-1 font-display text-2xl font-semibold text-emerald-300 tabular-nums">
            {recognition?.length ? `${((verified / recognition.length) * 100).toFixed(0)}%` : '—'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="label">Prediction accuracy</div>
          <div className="mt-1 font-display text-2xl font-semibold text-electric-300 tabular-nums">
            {predictions?.accuracy?.rate != null ? `${(predictions.accuracy.rate * 100).toFixed(0)}%` : '—'}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Card>
          <div className="mb-4 flex items-center gap-2">
            <BarChart3 className="h-3.5 w-3.5 text-electric-400" />
            <h2 className="font-display text-sm font-semibold text-white">Events by department</h2>
          </div>
          {!summary ? (
            <Loading />
          ) : Object.keys(byDepartment).length === 0 ? (
            <EmptyState title="No data in range" description="Widen the date range or record some activity first." />
          ) : (
            <div className="space-y-3">
              {Object.entries(byDepartment)
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => (
                  <div key={k}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-white/70">{k}</span>
                      <span className="tabular-nums text-white/45">{v}</span>
                    </div>
                    <Bar value={v / maxDept} />
                  </div>
                ))}
            </div>
          )}
        </Card>

        <Card className="overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
            <div className="flex items-center gap-2">
              <FileText className="h-3.5 w-3.5 text-electric-400" />
              <h2 className="font-display text-sm font-semibold text-white">Per-person breakdown</h2>
            </div>
            <Badge>{summary?.length ?? 0} people</Badge>
          </div>
          {!summary ? (
            <Loading />
          ) : summary.length === 0 ? (
            <div className="p-5">
              <EmptyState title="Nothing to report yet" description="Events appear once the Live Vision camera has run." />
            </div>
          ) : (
            <div className="max-h-[46vh] overflow-auto">
              <table className="w-full min-w-[560px]">
                <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                  <tr className="border-b border-white/[0.07]">
                    <th className="th">Person</th>
                    <th className="th">Department</th>
                    <th className="th">Events</th>
                    <th className="th">Top activities</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((r, i) => (
                    <tr key={r.employee_id ?? `u-${i}`} className="border-b border-white/[0.04]">
                      <td className="td">
                        <span className={r.employee_id ? 'text-white' : 'text-amber-300'}>{r.full_name}</span>
                        {r.employee_number ? (
                          <div className="font-mono text-[10px] text-white/35">{r.employee_number}</div>
                        ) : null}
                      </td>
                      <td className="td text-white/55">{r.department ?? '—'}</td>
                      <td className="td font-mono tabular-nums text-white/80">{r.events}</td>
                      <td className="td">
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(r.activities)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 4)
                            .map(([a, c]) => (
                              <Badge key={a}>{a} ×{c}</Badge>
                            ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <p className="mt-4 text-[11px] text-white/30">
        Reports describe camera observations only. They must not be used as evidence of productivity, attendance or
        misconduct.
      </p>
    </div>
  );
}
