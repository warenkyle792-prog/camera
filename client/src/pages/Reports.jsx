import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, BarChart3, FileText, History } from 'lucide-react';
import { api, downloadFile } from '../lib/api.js';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Notice, Bar, Stat } from '../components/ui.jsx';

const QUICK = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
  ['30d', 'Last 30 days'],
];

function isoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function hhmm(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  const h = d.getHours();
  return `${p(h % 12 === 0 ? 12 : h % 12)}:${p(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}

function duration(min) {
  if (min == null) return '—';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function averageTimes(rows) {
  const ins = rows.filter((r) => r.clock_in).map((r) => new Date(r.clock_in));
  const outs = rows.filter((r) => r.clock_out).map((r) => new Date(r.clock_out));
  const avg = (list) => {
    if (!list.length) return null;
    // Average minute-of-day so23:50 + 00:10 does not collapse to midday.
    const mins = list.map((d) => d.getHours() * 60 + d.getMinutes());
    const mean = mins.reduce((a, b) => a + b, 0) / mins.length;
    const h = Math.floor(mean / 60) % 24;
    const m = Math.round(mean % 60);
    const p = (n) => String(n).padStart(2, '0');
    const h24 = h % 24;
    return `${p(h24 % 12 === 0 ? 12 : h24 % 12)}:${p(m)} ${h24 < 12 ? 'AM' : 'PM'}`;
  };
  return { arrival: avg(ins), departure: avg(outs) };
}

export default function Reports() {
  const [tab, setTab] = useState('attendance');
  const [quick, setQuick] = useState('month');
  const [range, setRange] = useState({ from: '', to: '' });
  const [employeeId, setEmployeeId] = useState('');
  const [department, setDepartment] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [status, setStatus] = useState('');
  const [flag, setFlag] = useState('');

  const [report, setReport] = useState(null);
  const [recognition, setRecognition] = useState(null);
  const [shifts, setShifts] = useState([]);
  const [facets, setFacets] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(null);

  const params = useCallback(() => {
    const p = new URLSearchParams();
    if (range.from) p.set('from', range.from);
    if (range.to) p.set('to', range.to);
    if (employeeId) p.set('employee_id', employeeId);
    if (department) p.set('department', department);
    if (shiftId) p.set('shift_id', shiftId);
    if (status) p.set('status', status);
    if (flag) p.set('flag', flag);
    return p;
  }, [range, employeeId, department, shiftId, status, flag]);

  const load = useCallback(() => {
    setLoading(true);
    const p = params();
    const jobs = [api.get(`/reports/attendance?${p}`)];
    if (tab === 'recognition') jobs.push(api.get(`/reports/recognition?limit=500`));
    Promise.all(jobs)
      .then((res) => {
        setReport(res[0]);
        if (res[1]) setRecognition(res[1].rows ?? []);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [params, tab]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api.get('/shifts').then((r) => setShifts(r.shifts ?? [])).catch(() => {});
    api.get('/employees/facets').then(setFacets).catch(() => {});
    api.get('/employees?page_size=100').then((r) => setEmployees(r.employees ?? [])).catch(() => {});
  }, []);

  function applyQuick(key) {
    setQuick(key);
    const now = new Date();
    if (key === 'today') setRange({ from: isoDate(now), to: isoDate(now) });
    else if (key === 'week') {
      const back = new Date(now.getTime() - ((now.getDay() + 6) % 7) * 86_400_000);
      setRange({ from: isoDate(back), to: isoDate(now) });
    } else if (key === 'month') {
      setRange({ from: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`, to: isoDate(now) });
    } else {
      const back = new Date(now.getTime() - 29 * 86_400_000);
      setRange({ from: isoDate(back), to: isoDate(now) });
    }
  }

  useEffect(() => {
    applyQuick('month');
  }, []);

  async function exportFile(format) {
    setExporting(format);
    try {
      await downloadFile(
        `/reports/export?kind=attendance&format=${format}&${params()}`,
        `rada-attendance-${isoDate(new Date())}.${format}`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(null);
    }
  }

  const byDept = report?.departments ?? [];
  const maxDept = Math.max(1, ...byDept.map((d) => d.sessions));
  const t = report?.totals;

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Reports"
        subtitle="Arrival, departure, working duration, lateness, early leaving and overtime — from the attendance table."
        actions={
          <button className="btn-ghost" onClick={load}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        }
      />

      <div className="mb-4 flex gap-2">
        <button className={`btn !text-xs ${tab === 'attendance' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('attendance')}>
          <FileText className="h-3.5 w-3.5" /> Attendance
        </button>
        <button className={`btn !text-xs ${tab === 'recognition' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('recognition')}>
          <History className="h-3.5 w-3.5" /> Recognition
        </button>
      </div>

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          {QUICK.map(([key, label]) => (
            <button key={key} className={`btn !text-xs ${quick === key ? 'btn-primary' : 'btn-ghost'}`} onClick={() => applyQuick(key)}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label="From">
            <input className="field" type="date" value={range.from} onChange={(e) => { setQuick(''); setRange({ ...range, from: e.target.value }); }} />
          </Field>
          <Field label="To">
            <input className="field" type="date" value={range.to} onChange={(e) => { setQuick(''); setRange({ ...range, to: e.target.value }); }} />
          </Field>
          <Field label="Employee">
            <select className="field" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">All employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.employee_number} · {emp.full_name}</option>
              ))}
            </select>
          </Field>
          <Field label="Department">
            <select className="field" value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All departments</option>
              {(facets?.departments ?? []).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
          <Field label="Shift">
            <select className="field" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">All shifts</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.shift_name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className="field" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              <option value="open">Clocked in</option>
              <option value="completed">Completed</option>
              <option value="incomplete">Incomplete</option>
              <option value="on_leave">On leave</option>
            </select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-3">
          <Field label="Flag">
            <select className="field" value={flag} onChange={(e) => setFlag(e.target.value)}>
              <option value="">Any</option>
              <option value="late">Late</option>
              <option value="ontime">On time</option>
              <option value="early">Left early</option>
              <option value="overtime">Overtime</option>
            </select>
          </Field>
          <div className="ml-auto flex gap-2 pb-0.5">
            <button className="btn-ghost !text-xs" disabled={exporting === 'csv'} onClick={() => exportFile('csv')}>
              <Download className="h-3.5 w-3.5" /> {exporting === 'csv' ? '…' : 'Export CSV'}
            </button>
            <button className="btn-ghost !text-xs" disabled={exporting === 'xlsx'} onClick={() => exportFile('xlsx')}>
              <Download className="h-3.5 w-3.5" /> {exporting === 'xlsx' ? '…' : 'Export Excel'}
            </button>
          </div>
        </div>
      </Card>

      {tab === 'attendance' ? (
        loading && !report ? (
          <Loading label="Building report…" />
        ) : !report ? null : (
          <>
            <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <Stat label="Sessions" value={t?.sessions ?? 0} tone="info" />
              <Stat label="Working time" value={duration(t?.total_minutes ?? 0)} tone="success" />
              <Stat label="Late arrivals" value={t?.late ?? 0} tone="warn" />
              <Stat label="Early departures" value={t?.early ?? 0} tone="warn" />
              <Stat label="Overtime" value={duration(t?.overtime_minutes ?? 0)} tone="violet" />
            </div>

            <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
              <Card className="overflow-hidden p-0">
                <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
                  <div className="flex items-center gap-2">
                    <FileText className="h-3.5 w-3.5 text-electric-400" />
                    <h2 className="font-display text-sm font-semibold text-white">Per-employee breakdown</h2>
                  </div>
                  <Badge>{report.employees.length} people</Badge>
                </div>
                {report.employees.length === 0 ? (
                  <div className="p-5">
                    <EmptyState
                      title="Nothing to report in this range"
                      description="Widen the date range, or record attendance from the Live Camera."
                    />
                  </div>
                ) : (
                  <div className="max-h-[52vh] overflow-auto">
                    <table className="w-full min-w-[760px]">
                      <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                        <tr className="border-b border-white/[0.07]">
                          <th className="th">Employee</th>
                          <th className="th">Days</th>
                          <th className="th">Avg arrival</th>
                          <th className="th">Avg departure</th>
                          <th className="th">Total</th>
                          <th className="th">Late</th>
                          <th className="th">Early</th>
                          <th className="th">Overtime</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.employees.map((e) => {
                          const mine = (report.rows ?? []).filter((r) => r.employee_id === e.employee_id);
                          const avg = averageTimes(mine);
                          return (
                            <tr key={e.employee_id} className="border-b border-white/[0.04]">
                              <td className="td">
                                <div className="font-medium text-white">{e.full_name}</div>
                                <div className="font-mono text-[10px] text-white/40">
                                  {e.employee_number} · {e.department}
                                </div>
                              </td>
                              <td className="td tabular-nums text-white/75">{e.days_present}</td>
                              <td className="td tabular-nums text-white/75">{avg.arrival}</td>
                              <td className="td tabular-nums text-white/75">{avg.departure}</td>
                              <td className="td tabular-nums text-white/85">{duration(e.total_minutes)}</td>
                              <td className="td tabular-nums">{e.late_count ? <span className="text-amber-300">{e.late_count}</span> : <span className="text-white/30">0</span>}</td>
                              <td className="td tabular-nums">{e.early_count ? <span className="text-amber-300">{e.early_count}</span> : <span className="text-white/30">0</span>}</td>
                              <td className="td tabular-nums text-violet-300">{duration(e.overtime_minutes)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card>
                <div className="mb-4 flex items-center gap-2">
                  <BarChart3 className="h-3.5 w-3.5 text-electric-400" />
                  <h2 className="font-display text-sm font-semibold text-white">Sessions by department</h2>
                </div>
                {byDept.length === 0 ? (
                  <EmptyState title="No data in range" description="Adjust the filters above." />
                ) : (
                  <div className="space-y-3">
                    {byDept.map((d) => (
                      <div key={d.department}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="text-white/70">{d.department}</span>
                          <span className="tabular-nums text-white/45">
                            {d.sessions} · {duration(d.total_minutes)}
                          </span>
                        </div>
                        <Bar value={d.sessions / maxDept} />
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </>
        )
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="border-b border-white/[0.07] px-5 py-4">
            <h2 className="font-display text-sm font-semibold text-white">Recent recognition events</h2>
          </div>
          {!recognition ? (
            <Loading />
          ) : recognition.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No recognitions yet" description="Recognition events appear once a camera has run." />
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full min-w-[720px]">
                <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                  <tr className="border-b border-white/[0.07]">
                    <th className="th">Time</th>
                    <th className="th">Employee</th>
                    <th className="th">Camera</th>
                    <th className="th">Result</th>
                    <th className="th">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {recognition.map((r) => (
                    <tr key={r.id} className="border-b border-white/[0.04]">
                      <td className="td tabular-nums text-white/70">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="td">
                        <span className={r.employee_id ? 'text-white' : 'text-amber-300'}>
                          {r.employees?.full_name ?? 'Unknown person'}
                        </span>
                        {r.employees?.employee_number ? (
                          <div className="font-mono text-[10px] text-white/35">{r.employees.employee_number}</div>
                        ) : null}
                      </td>
                      <td className="td text-white/55">{r.cameras?.camera_name ?? '—'}</td>
                      <td className="td">
                        <Badge tone={r.verification_status === 'verified' ? 'success' : 'warn'}>
                          {r.verification_status}
                        </Badge>
                      </td>
                      <td className="td font-mono tabular-nums text-white/70">
                        {r.confidence_score != null ? r.confidence_score.toFixed(3) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <p className="mt-4 max-w-3xl text-[11px] leading-relaxed text-white/35">
        A camera disconnection is not a departure: sessions are closed only by an exit-camera event or an
        administrator's correction. Attendance records must not be used on their own for disciplinary or employment
        decisions.
      </p>
    </div>
  );
}
