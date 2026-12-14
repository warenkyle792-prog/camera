import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  UserCheck,
  AlertTriangle,
  UserX,
  LogIn,
  LogOut,
  Video,
  RefreshCw,
  ScanFace,
  Clock,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { PageHeader, Card, Badge, Loading, EmptyState, Stat, Notice } from '../components/ui.jsx';

function hhmm(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  const h24 = d.getHours();
  return `${p(h24 % 12 === 0 ? 12 : h24 % 12)}:${p(d.getMinutes())} ${h24 < 12 ? 'AM' : 'PM'}`;
}

function duration(min) {
  if (min == null) return '—';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function initials(name = '') {
  return name.slice(0, 1).toUpperCase();
}

function CameraRow({ camera }) {
  const roleTone = camera.camera_role === 'entrance' ? 'info' : camera.camera_role === 'exit' ? 'violet' : 'neutral';
  const connected = camera.status === 'active';
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/[0.05] py-2.5 last:border-0">
      <div className="min-w-0">
        <div className="truncate text-sm text-white/85">{camera.camera_name}</div>
        <div className="text-[11px] text-white/35">{camera.location ?? camera.camera_kind}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Badge tone={roleTone}>{camera.camera_role}</Badge>
        <Badge tone={connected ? 'success' : camera.status === 'error' ? 'danger' : 'neutral'}>
          {connected ? 'connected' : camera.status}
        </Badge>
      </div>
    </div>
  );
}

export default function Overview() {
  const [dash, setDash] = useState(null);
  const [trends, setTrends] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([api.get('/dashboard'), api.get('/dashboard/trends')])
      .then(([d, t]) => {
        setDash(d);
        setTrends(t.trends ?? []);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !dash) {
    return (
      <div className="animate-fade-up">
        <PageHeader title="Dashboard" subtitle="Loading today's attendance…" />
        <Loading label="Reading attendance records…" />
      </div>
    );
  }

  const t = dash?.totals ?? {};
  const maxTrend = Math.max(1, ...(trends ?? []).map((x) => Math.max(x.present, x.scheduled)));

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Dashboard"
        subtitle={
          dash
            ? `Working day ${dash.date} · ${dash.timezone} · every figure below is read from the attendance table.`
            : 'Attendance for the current working day.'
        }
        actions={
          <button className="btn-ghost" onClick={load}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        }
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <Stat label="Total employees" value={t.total_employees ?? '—'} icon={Users} tone="info" hint={`${t.no_shift ?? 0} without a shift`} />
        <Stat label="Present today" value={t.present_today ?? '—'} icon={UserCheck} tone="success" />
        <Stat label="Late today" value={t.late_today ?? '—'} icon={AlertTriangle} tone="warn" />
        <Stat label="Absent today" value={t.absent_today ?? '—'} icon={UserX} tone="danger" hint={`${t.not_scheduled_today ?? 0} not scheduled`} />
        <Stat label="Currently clocked in" value={t.currently_clocked_in ?? '—'} icon={LogIn} tone="info" />
        <Stat label="Clocked out" value={t.clocked_out ?? '—'} icon={LogOut} tone="neutral" />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        {/* ---- today's attendance ---- */}
        <Card className="overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
            <div className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-electric-400" />
              <h2 className="font-display text-sm font-semibold text-white">Today's attendance</h2>
            </div>
            <Link to="/attendance" className="text-xs text-electric-300 transition hover:text-electric-200">
              View all →
            </Link>
          </div>
          {!dash ? (
            <Loading />
          ) : dash.today.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="Nobody has clocked in yet"
                description="Start the Live Camera and the entrance camera will record arrivals as employees are recognised."
                action={
                  <Link to="/live" className="btn-primary mt-2">
                    <ScanFace className="h-4 w-4" /> Open Live Camera
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="max-h-[42vh] overflow-auto">
              <table className="w-full min-w-[640px]">
                <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                  <tr className="border-b border-white/[0.07]">
                    <th className="th">Employee</th>
                    <th className="th">Shift</th>
                    <th className="th">In</th>
                    <th className="th">Out</th>
                    <th className="th">Duration</th>
                    <th className="th">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {dash.today.map((r) => (
                    <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                      <td className="td">
                        <div className="font-medium text-white">{r.employees?.full_name}</div>
                        <div className="font-mono text-[10px] text-white/40">{r.employees?.employee_number}</div>
                      </td>
                      <td className="td text-white/55">{r.shifts?.shift_name ?? '—'}</td>
                      <td className="td tabular-nums text-white/85">
                        {hhmm(r.clock_in)}
                        {r.late_minutes > 0 ? (
                          <span className="ml-1 text-[10px] text-amber-300">+{r.late_minutes}m</span>
                        ) : null}
                      </td>
                      <td className="td tabular-nums text-white/85">{hhmm(r.clock_out)}</td>
                      <td className="td tabular-nums text-white/65">{duration(r.total_working_minutes)}</td>
                      <td className="td">
                        <Badge tone={r.attendance_status === 'open' ? 'info' : 'success'}>
                          {r.attendance_status === 'open' ? 'clocked in' : r.attendance_status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* ---- right column ---- */}
        <div className="space-y-4">
          <Card className="overflow-hidden p-0">
            <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
              <div className="flex items-center gap-2">
                <Video className="h-3.5 w-3.5 text-electric-400" />
                <h2 className="font-display text-sm font-semibold text-white">Camera status</h2>
              </div>
              <Link to="/cameras" className="text-xs text-electric-300 transition hover:text-electric-200">
                Manage →
              </Link>
            </div>
            <div className="px-5 py-2">
              {!dash ? (
                <Loading />
              ) : dash.cameras.length === 0 ? (
                <p className="py-6 text-center text-xs text-white/40">No cameras registered yet.</p>
              ) : (
                dash.cameras.map((c) => <CameraRow key={c.id} camera={c} />)
              )}
            </div>
          </Card>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-white/[0.07] px-5 py-4">
              <h2 className="font-display text-sm font-semibold text-white">Employees currently present</h2>
            </div>
            <div className="max-h-[26vh] overflow-auto px-5 py-2">
              {!dash ? (
                <Loading />
              ) : dash.currently_present.length === 0 ? (
                <p className="py-6 text-center text-xs text-white/40">Nobody is clocked in right now.</p>
              ) : (
                dash.currently_present.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 border-b border-white/[0.05] py-2.5 last:border-0">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white/70">
                      {initials(r.employees?.full_name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-white/90">{r.employees?.full_name}</div>
                      <div className="text-[11px] text-white/35">{r.employees?.employee_number}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-xs tabular-nums text-emerald-300">{hhmm(r.clock_in)}</div>
                      <div className="text-[10px] text-white/35">{r.shifts?.shift_name ?? 'no shift'}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        {/* ---- 14 day chart ---- */}
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white">Attendance — last 14 days</h2>
            <div className="flex items-center gap-3 text-[11px] text-white/45">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-electric-400" /> Present
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-amber-400" /> Late
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-white/20" /> Scheduled
              </span>
            </div>
          </div>
          {!trends ? (
            <Loading />
          ) : (
            <div className="flex h-44 items-end gap-1.5">
              {trends.map((d) => (
                <div key={d.day} className="group relative flex flex-1 flex-col items-center gap-1">
                  <div className="flex h-full w-full items-end justify-center gap-[2px]">
                    <div
                      className="w-1/3 rounded-t bg-white/20"
                      style={{ height: `${Math.max(2, (d.scheduled / maxTrend) * 100)}%` }}
                      title={`${d.scheduled} scheduled`}
                    />
                    <div
                      className="w-1/3 rounded-t bg-electric-400"
                      style={{ height: `${Math.max(2, (d.present / maxTrend) * 100)}%` }}
                      title={`${d.present} present`}
                    />
                    <div
                      className="w-1/3 rounded-t bg-amber-400"
                      style={{ height: `${Math.max(d.late ? 2 : 0, (d.late / maxTrend) * 100)}%` }}
                      title={`${d.late} late`}
                    />
                  </div>
                  <span className="text-[9px] text-white/30">{d.day.slice(5)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* ---- recent activity ---- */}
        <div className="space-y-4">
          <Card className="overflow-hidden p-0">
            <div className="border-b border-white/[0.07] px-5 py-4">
              <h2 className="font-display text-sm font-semibold text-white">Recent clock-ins</h2>
            </div>
            <div className="px-5 py-2">
              {!dash ? (
                <Loading />
              ) : dash.recent_clock_ins.length === 0 ? (
                <p className="py-5 text-center text-xs text-white/40">No clock-ins yet today.</p>
              ) : (
                dash.recent_clock_ins.slice(0, 6).map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 border-b border-white/[0.05] py-2.5 last:border-0">
                    <span className="truncate text-sm text-white/80">{r.employees?.full_name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-emerald-300">{hhmm(r.clock_in)}</span>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-white/[0.07] px-5 py-4">
              <h2 className="font-display text-sm font-semibold text-white">Recent clock-outs</h2>
            </div>
            <div className="px-5 py-2">
              {!dash ? (
                <Loading />
              ) : dash.recent_clock_outs.length === 0 ? (
                <p className="py-5 text-center text-xs text-white/40">No clock-outs yet today.</p>
              ) : (
                dash.recent_clock_outs.slice(0, 6).map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 border-b border-white/[0.05] py-2.5 last:border-0">
                    <span className="truncate text-sm text-white/80">{r.employees?.full_name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-white/50">
                      {hhmm(r.clock_out)} · {duration(r.total_working_minutes)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
