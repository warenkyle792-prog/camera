import { useCallback, useEffect, useState } from 'react';
import { Sparkles, Target, RefreshCw, CheckCircle2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { PageHeader, Card, Badge, Loading, EmptyState, Stat, Notice, Field } from '../components/ui.jsx';

export default function MovementPredictions() {
  const [rows, setRows] = useState(null);
  const [accuracy, setAccuracy] = useState(null);
  const [error, setError] = useState(null);
  const [limit, setLimit] = useState(200);
  const [resolving, setResolving] = useState(null);
  const [actual, setActual] = useState('');

  const load = useCallback(() => {
    api
      .get(`/reports/predictions?limit=${limit}`)
      .then((res) => {
        setRows(res.rows);
        setAccuracy(res.accuracy);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, [limit]);

  useEffect(() => {
    const id = setInterval(load, 12000);
    load();
    return () => clearInterval(id);
  }, [load]);

  async function resolve(row) {
    setResolving(row.id);
    try {
      await api.post(`/events/prediction/${row.id}/resolve`, { actual_activity: actual });
      setActual('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setResolving(null);
    }
  }

  const counts = (rows ?? []).reduce((acc, r) => {
    acc[r.predicted_activity] = (acc[r.predicted_activity] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Movement Predictions"
        subtitle="Short-horizon predictions derived from temporal pose evidence — always separated from confirmed activity."
        actions={
          <button className="btn-ghost" onClick={load}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <div className="grid gap-3 md:grid-cols-3">
        <Stat
          label="Predictions logged"
          value={rows?.length ?? '—'}
          hint={`last ${limit} records`}
          icon={Sparkles}
        />
        <Stat
          label="Resolved"
          value={accuracy?.resolved ?? 0}
          hint="actual outcome recorded"
          icon={Target}
          tone="neutral"
        />
        <Stat
          label="Accuracy"
          value={accuracy?.rate == null ? '—' : `${(accuracy.rate * 100).toFixed(0)}%`}
          hint={accuracy?.resolved ? `${accuracy.correct}/${accuracy.resolved} correct` : 'no resolved predictions yet'}
          icon={CheckCircle2}
          tone="success"
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[300px_1fr]">
        <Card>
          <h2 className="mb-3 font-display text-sm font-semibold text-white">Prediction mix</h2>
          {Object.keys(counts).length === 0 ? (
            <p className="py-6 text-center text-xs text-white/35">Nothing predicted yet.</p>
          ) : (
            <div className="space-y-3">
              {Object.entries(counts)
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
                    <div className="text-xs text-white/80">{k}</div>
                    <div className="mt-0.5 font-mono text-lg font-semibold text-electric-300 tabular-nums">{v}</div>
                  </div>
                ))}
            </div>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-white/35">
            A prediction is emitted only when at least 8 frames of consistent trend exist and modelled confidence is
            55% or higher. Otherwise RADA reports no prediction rather than inventing one.
          </p>
        </Card>

        <Card className="overflow-hidden p-0">
          {!rows ? (
            <Loading label="Loading predictions…" />
          ) : rows.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No predictions yet"
                description="Start the Live Vision camera and move around — sitting-to-standing, approach/away and hand-raising transitions are predicted as they begin."
              />
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full min-w-[820px]">
                <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                  <tr className="border-b border-white/[0.07]">
                    <th className="th">Time</th>
                    <th className="th">Person</th>
                    <th className="th">Prediction</th>
                    <th className="th">Confidence</th>
                    <th className="th">Actual</th>
                    <th className="th">State</th>
                    <th className="th text-right">Resolve</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                      <td className="td font-mono text-xs text-white/50">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="td">
                        {r.employees ? (
                          <span className="text-white">{r.employees.full_name}</span>
                        ) : (
                          <span className="text-amber-300">Unknown</span>
                        )}
                      </td>
                      <td className="td text-electric-300">{r.predicted_activity}</td>
                      <td className="td font-mono text-xs text-white/60">{r.confidence_score?.toFixed(3) ?? '—'}</td>
                      <td className="td text-white/70">{r.actual_activity ?? '—'}</td>
                      <td className="td">
                        <Badge tone={r.resolved_at ? (r.predicted_activity === r.actual_activity ? 'success' : 'warn') : 'neutral'}>
                          {r.resolved_at ? (r.predicted_activity === r.actual_activity ? 'correct' : 'incorrect') : 'open'}
                        </Badge>
                      </td>
                      <td className="td">
                        <div className="flex justify-end gap-2">
                          <input
                            className="w-32 rounded-lg border border-white/10 bg-ink-900 px-2 py-1.5 text-[11px] text-white outline-none"
                            placeholder="What happened"
                            value={resolving === r.id ? actual : ''}
                            onChange={(e) => {
                              setResolving(r.id);
                              setActual(e.target.value);
                            }}
                          />
                          <button
                            className="btn-ghost !px-2.5 !py-1.5 !text-[11px]"
                            disabled={!actual || resolving !== r.id}
                            onClick={() => resolve(r)}
                          >
                            Save
                          </button>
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
    </div>
  );
}
