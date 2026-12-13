import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  ScanFace,
  HelpCircle,
  Video,
  Activity,
  TrendingUp,
  Fingerprint,
  UserCheck,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { PageHeader, Stat, Card, Badge, Loading, EmptyState, Bar } from '../components/ui.jsx';

export default function Overview() {
  const [data, setData] = useState(null);
  const [trends, setTrends] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      Promise.all([api.get('/dashboard'), api.get('/dashboard/trends')])
        .then(([d, t]) => {
          if (!alive) return;
          setData(d);
          setTrends(t.trends);
          setError(null);
        })
        .catch((err) => alive && setError(err.message));
    };
    load();
    const id = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  if (error) return <Card className="text-sm text-red-300">{error}</Card>;
  if (!data) return <Loading label="Loading dashboard…" />;

  const t = data.totals;
  const acts = Object.entries(data.activity_distribution).sort((a, b) => b[1] - a[1]);
  const maxAct = acts.length ? acts[0][1] : 1;
  const maxHour = Math.max(1, ...data.hourly_recognition);

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Overview"
        subtitle="Live operational picture across every configured camera."
        actions={
          <Link to="/live" className="btn-primary">
            Open Live Vision
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Registered" value={t.registered_employees} hint="active employees" icon={Users} />
        <Stat label="Enrolled" value={t.enrolled_employees} hint="with facial templates" icon={Fingerprint} tone="success" />
        <Stat label="Consented" value={t.consented_employees} hint="opted into recognition" icon={UserCheck} tone="success" />
        <Stat label="Visible today" value={t.visible_people_today} hint="distinct people seen" icon={ScanFace} />
        <Stat label="Unknown today" value={t.unknown_today} hint="unverified faces" icon={HelpCircle} tone="warn" />
        <Stat label="Cameras" value={`${t.active_cameras}/${t.total_cameras}`} hint="active / configured" icon={Video} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">Recognition events · last 14 days</h2>
              <p className="text-xs text-white/40">Verified vs unknown faces per day</p>
            </div>
            <Badge tone="info">
              <Activity className="h-3 w-3" /> {t.recognition_events_today} today
            </Badge>
          </div>
          {trends ? <TrendChart trends={trends} /> : <Loading />}
        </Card>

        <Card>
          <h2 className="mb-4 font-display text-sm font-semibold text-white">Activity distribution · 24 h</h2>
          {acts.length === 0 ? (
            <p className="py-8 text-center text-xs text-white/35">No activity recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {acts.slice(0, 7).map(([name, count]) => (
                <div key={name}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="text-white/70">{name}</span>
                    <span className="tabular-nums text-white/45">{count}</span>
                  </div>
                  <Bar value={count / maxAct} />
                </div>
              ))}
            </div>
          )}
          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-white/45">Prediction accuracy</span>
              <span className="tabular-nums text-white/80">
                {data.prediction_accuracy.rate == null
                  ? '—'
                  : `${(data.prediction_accuracy.rate * 100).toFixed(0)}% (${data.prediction_accuracy.correct}/${data.prediction_accuracy.resolved})`}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between text-xs">
              <span className="text-white/45">Activity events · 24 h</span>
              <span className="tabular-nums text-white/80">{t.activity_events_today}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-xs">
              <span className="text-white/45">Predictions · 24 h</span>
              <span className="tabular-nums text-white/80">{t.predictions_today}</span>
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white">Recent recognition events</h2>
            <Link to="/history" className="text-xs text-electric-400 hover:underline">
              View all →
            </Link>
          </div>
          {data.recent_recognitions.length === 0 ? (
            <EmptyState title="No recognitions yet" description="Start the camera on the Live Vision page to begin recording events." />
          ) : (
            <div className="-mx-5 overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead>
                  <tr className="border-b border-white/[0.07]">
                    <th className="th">Time</th>
                    <th className="th">Person</th>
                    <th className="th">Department</th>
                    <th className="th">Status</th>
                    <th className="th">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent_recognitions.map((r) => (
                    <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                      <td className="td font-mono text-xs text-white/50">
                        {new Date(r.created_at).toLocaleTimeString()}
                      </td>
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
                        <Badge tone={r.verification_status === 'verified' ? 'success' : 'warn'}>
                          {r.verification_status}
                        </Badge>
                      </td>
                      <td className="td font-mono text-xs text-white/60">
                        {r.confidence_score != null ? r.confidence_score.toFixed(3) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="mb-4 font-display text-sm font-semibold text-white">Hourly recognitions · 24 h</h2>
          <div className="flex h-40 items-end gap-1">
            {data.hourly_recognition.map((v, i) => (
              <div key={i} className="group relative flex-1">
                <div
                  className="w-full rounded-t bg-gradient-to-t from-electric-600/60 to-electric-400 transition group-hover:from-electric-500"
                  style={{ height: `${Math.max(3, (v / maxHour) * 140)}px` }}
                  title={`${i}:00 — ${v} events`}
                />
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-white/35">
            <span>00:00</span>
            <span>12:00</span>
            <span>23:00</span>
          </div>

          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <div className="mb-3 flex items-center gap-2">
              <TrendingUp className="h-3.5 w-3.5 text-electric-400" />
              <span className="label">Cameras</span>
            </div>
            <div className="space-y-2">
              {data.cameras.length === 0 ? (
                <p className="text-xs text-white/35">No cameras configured.</p>
              ) : (
                data.cameras.map((c) => (
                  <div key={c.id} className="flex items-center justify-between text-xs">
                    <span className="truncate text-white/70">{c.camera_name}</span>
                    <Badge tone={c.status === 'active' ? 'success' : 'neutral'}>{c.status}</Badge>
                  </div>
                ))
              )}
            </div>
          </div>
        </Card>
      </div>

      <p className="mt-6 text-[11px] leading-relaxed text-white/30">
        Camera observations are recorded for operational visibility. They are not evidence of productivity, attendance
        or misconduct.
      </p>
    </div>
  );
}

function TrendChart({ trends }) {
  const width = 640;
  const height = 150;
  const max = Math.max(1, ...trends.map((d) => d.verified + d.unknown));
  const step = width / Math.max(1, trends.length - 1);
  const y = (v) => height - (v / max) * (height - 16) - 8;

  const verifiedPts = trends.map((d, i) => `${i * step},${y(d.verified)}`).join(' ');
  const totalPts = trends.map((d, i) => `${i * step},${y(d.verified + d.unknown)}`).join(' ');

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-40 w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={width} y1={height * f} y2={height * f} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
        ))}
        <polygon points={`0,${height} ${totalPts} ${width},${height}`} fill="url(#g1)" />
        <polyline points={totalPts} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" strokeDasharray="4 4" />
        <polyline points={verifiedPts} fill="none" stroke="#38bdf8" strokeWidth="2.5" strokeLinejoin="round" />
        {trends.map((d, i) => (
          <circle key={i} cx={i * step} cy={y(d.verified)} r="2.5" fill="#05070b" stroke="#38bdf8" strokeWidth="1.5" />
        ))}
      </svg>
      <div className="mt-2 flex items-center gap-5 text-[11px] text-white/45">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-electric-400" /> verified
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-t border-dashed border-white/40" /> all events
        </span>
        <span className="ml-auto">
          {trends[0]?.day} → {trends[trends.length - 1]?.day}
        </span>
      </div>
    </div>
  );
}
