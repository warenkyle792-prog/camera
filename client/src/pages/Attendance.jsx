import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, LogIn, LogOut, Pencil, Search, AlertTriangle, Clock } from 'lucide-react';
import { api, downloadFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import {
  PageHeader,
  Card,
  Badge,
  Loading,
  EmptyState,
  Field,
  Modal,
  Notice,
  Spinner,
  Stat,
} from '../components/ui.jsx';

const STATUS_TONE = {
  open: 'info',
  completed: 'success',
  incomplete: 'warn',
  absent: 'neutral',
  on_leave: 'violet',
};

function localInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function hhmm(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  const h24 = d.getHours();
  const suffix = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${p(h12)}:${p(d.getMinutes())} ${suffix}`;
}

function duration(min) {
  if (min == null) return '—';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

const QUICK = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
  ['30d', 'Last 30 days'],
];

export default function Attendance() {
  const { user } = useAuth();
  const canOperate = user?.role !== 'viewer';

  const [quick, setQuick] = useState('today');
  const [range, setRange] = useState({ from: '', to: '' });
  const [employeeId, setEmployeeId] = useState('');
  const [department, setDepartment] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [status, setStatus] = useState('');
  const [flag, setFlag] = useState('');

  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState(null);
  const [rangeInfo, setRangeInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(null);

  const [shifts, setShifts] = useState([]);
  const [facets, setFacets] = useState(null);
  const [employees, setEmployees] = useState([]);

  const [clockInFor, setClockInFor] = useState(null);
  const [picker, setPicker] = useState('');
  const [manualReason, setManualReason] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ clock_in: '', clock_out: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const params = useCallback(() => {
    const p = new URLSearchParams({ page_size: '200' }); // API maximum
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
    api
      .get(`/attendance?${p}`)
      .then((res) => {
        setRows(res.rows ?? []);
        setTotals(res.totals ?? null);
        setRangeInfo(res.range ?? null);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [params]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api.get('/shifts').then((r) => setShifts(r.shifts ?? [])).catch(() => {});
    api.get('/employees/facets').then(setFacets).catch(() => {});
    api
      .get('/employees?page_size=100&status=active')
      .then((r) => setEmployees(r.employees ?? []))
      .catch(() => {});
  }, []);

  function applyQuick(key) {
    setQuick(key);
    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const iso = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    if (key === 'today') {
      setRange({ from: iso(now), to: iso(now) });
    } else if (key === 'week') {
      const back = new Date(now.getTime() - ((now.getDay() + 6) % 7) * 86_400_000);
      setRange({ from: iso(back), to: iso(now) });
    } else if (key === 'month') {
      setRange({ from: `${now.getFullYear()}-${p(now.getMonth() + 1)}-01`, to: iso(now) });
    } else {
      const back = new Date(now.getTime() - 29 * 86_400_000);
      setRange({ from: iso(back), to: iso(now) });
    }
  }

  useEffect(() => {
    applyQuick('today');
    // Deep link from the Employees page: /attendance?employee=<uuid>
    const initial = new URLSearchParams(window.location.search).get('employee');
    if (initial) setEmployeeId(initial);
  }, []);

  async function doExport(format) {
    setExporting(format);
    try {
      await downloadFile(
        `/reports/export?kind=attendance&format=${format}&${params()}`,
        `rada-attendance-${new Date().toISOString().slice(0, 10)}.${format}`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(null);
    }
  }

  async function manualClockIn(e) {
    e.preventDefault();
    if (!picker) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.post('/attendance', {
        employee_id: picker,
        reason: manualReason.trim() || null,
      });
      const emp = employees.find((x) => x.id === picker);
      setNotice({
        tone: 'success',
        text: `Manual clock-in recorded for ${emp?.full_name ?? 'employee'} at ${hhmm(res.result.attendance.clock_in)}.`,
      });
      setClockInFor(null);
      setPicker('');
      setManualReason('');
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function manualClockOut(row) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.post(`/attendance/${row.id}/clock-out`, {});
      setNotice({
        tone: 'success',
        text: `Manual clock-out recorded — ${duration(res.result.attendance.total_working_minutes)} worked.`,
      });
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      clock_in: localInput(row.clock_in),
      clock_out: localInput(row.clock_out),
      reason: '',
    });
    setNotice(null);
  }

  async function saveCorrection(e) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await api.patch(`/attendance/${editing.id}`, {
        clock_in: form.clock_in ? new Date(form.clock_in).toISOString() : null,
        clock_out: form.clock_out ? new Date(form.clock_out).toISOString() : null,
        reason: form.reason.trim(),
      });
      setNotice({ tone: 'success', text: 'Correction saved and written to the audit trail.' });
      setEditing(null);
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const presentCount = useMemo(() => new Set(rows.map((r) => r.employee_id)).size, [rows]);

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Attendance"
        subtitle="Clock-in and clock-out sessions recorded by the entrance and exit cameras."
        actions={
          <>
            <button className="btn-ghost" onClick={load}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
            {canOperate ? (
              <button className="btn-primary" onClick={() => { setClockInFor(true); setPicker(''); setManualReason(''); }}>
                <LogIn className="h-4 w-4" /> Manual clock-in
              </button>
            ) : null}
          </>
        }
      />

      {notice ? <div className="mb-4"><Notice tone={notice.tone}>{notice.text}</Notice></div> : null}
      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Sessions in range" value={totals ? totals.sessions : '—'} icon={Clock} tone="info" />
        <Stat
          label="Total working time"
          value={totals ? duration(totals.total_minutes) : '—'}
          icon={Clock}
          tone="success"
        />
        <Stat label="Late arrivals" value={totals ? totals.late : '—'} icon={AlertTriangle} tone="warn" />
        <Stat
          label="Overtime"
          value={totals ? duration(totals.overtime_minutes) : '—'}
          icon={Clock}
          tone="violet"
        />
      </div>

      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          {QUICK.map(([key, label]) => (
            <button
              key={key}
              className={`btn !text-xs ${quick === key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => applyQuick(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label="From">
            <input
              className="field"
              type="date"
              value={range.from}
              onChange={(e) => { setQuick(''); setRange({ ...range, from: e.target.value }); }}
            />
          </Field>
          <Field label="To">
            <input
              className="field"
              type="date"
              value={range.to}
              onChange={(e) => { setQuick(''); setRange({ ...range, to: e.target.value }); }}
            />
          </Field>
          <Field label="Department">
            <select className="field" value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All departments</option>
              {(facets?.departments ?? []).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </Field>
          <Field label="Shift">
            <select className="field" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">All shifts</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>{s.shift_name}</option>
              ))}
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
          <Field label="Flag">
            <select className="field" value={flag} onChange={(e) => setFlag(e.target.value)}>
              <option value="">Any</option>
              <option value="late">Late</option>
              <option value="ontime">On time</option>
              <option value="early">Left early</option>
              <option value="overtime">Overtime</option>
            </select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          <span className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
            <select
              className="field pl-9"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            >
              <option value="">All employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employee_number} · {emp.full_name}
                </option>
              ))}
            </select>
          </span>
          <div className="ml-auto flex gap-2">
            <button className="btn-ghost !text-xs" disabled={exporting === 'csv'} onClick={() => doExport('csv')}>
              <Download className="h-3.5 w-3.5" /> {exporting === 'csv' ? '…' : 'CSV'}
            </button>
            <button className="btn-ghost !text-xs" disabled={exporting === 'xlsx'} onClick={() => doExport('xlsx')}>
              <Download className="h-3.5 w-3.5" /> {exporting === 'xlsx' ? '…' : 'Excel'}
            </button>
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <h2 className="font-display text-sm font-semibold text-white">
            {rangeInfo ? `${rangeInfo.from ?? '…'} → ${rangeInfo.to ?? '…'}` : 'Attendance records'}
          </h2>
          <div className="flex items-center gap-2 text-xs text-white/45">
            <Badge tone="success">{presentCount} employee{presentCount === 1 ? '' : 's'}</Badge>
            <Badge>{rows.length} session{rows.length === 1 ? '' : 's'}</Badge>
          </div>
        </div>

        {loading ? (
          <Loading label="Loading attendance…" />
        ) : rows.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No attendance in this range"
              description="Clock-ins appear as soon as the entrance camera recognises an enrolled employee. You can also record one manually."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead className="border-b border-white/[0.07]">
                <tr>
                  <th className="th">Employee</th>
                  <th className="th">Date</th>
                  <th className="th">Shift</th>
                  <th className="th">Clock in</th>
                  <th className="th">Clock out</th>
                  <th className="th">Duration</th>
                  <th className="th">Late</th>
                  <th className="th">Overtime</th>
                  <th className="th">Status</th>
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                    <td className="td">
                      <div className="font-medium text-white">{r.employees?.full_name ?? '—'}</div>
                      <div className="font-mono text-[10px] text-white/40">{r.employees?.employee_number}</div>
                    </td>
                    <td className="td tabular-nums text-white/65">{r.work_date}</td>
                    <td className="td text-white/55">{r.shifts?.shift_name ?? <span className="text-white/30">No shift</span>}</td>
                    <td className="td tabular-nums text-white/85">{hhmm(r.clock_in)}</td>
                    <td className="td tabular-nums text-white/85">{hhmm(r.clock_out)}</td>
                    <td className="td tabular-nums text-white/70">{duration(r.total_working_minutes)}</td>
                    <td className="td tabular-nums">
                      {r.late_minutes > 0 ? (
                        <span className="text-amber-300">{r.late_minutes}m</span>
                      ) : (
                        <span className="text-white/30">—</span>
                      )}
                    </td>
                    <td className="td tabular-nums">
                      {r.overtime_minutes > 0 ? (
                        <span className="text-violet-300">{r.overtime_minutes}m</span>
                      ) : (
                        <span className="text-white/30">—</span>
                      )}
                    </td>
                    <td className="td">
                      <div className="flex flex-col gap-1">
                        <Badge tone={STATUS_TONE[r.attendance_status] ?? 'neutral'}>
                          {r.attendance_status === 'open' ? 'clocked in' : r.attendance_status}
                        </Badge>
                        {r.is_corrected ? (
                          <Badge tone="warn" title={r.correction_reason ?? ''}>
                            corrected
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="td">
                      <div className="flex justify-end gap-1">
                        {canOperate && r.attendance_status === 'open' ? (
                          <button
                            className="rounded-lg p-2 text-white/45 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
                            onClick={() => manualClockOut(r)}
                            disabled={busy}
                            title="Manual clock-out"
                          >
                            <LogOut className="h-4 w-4" />
                          </button>
                        ) : null}
                        {user?.role === 'admin' ? (
                          <button
                            className="rounded-lg p-2 text-white/45 transition hover:bg-white/10 hover:text-white"
                            onClick={() => openEdit(r)}
                            title="Correct timestamps"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="mt-4 max-w-3xl text-[11px] leading-relaxed text-white/35">
        Disconnection from a camera is not a departure — a session is only closed by an exit-camera event or an
        administrator's correction. Attendance records should not be used on their own for disciplinary or employment
        decisions.
      </p>

      {/* ---------------- manual clock-in ---------------- */}
      <Modal
        open={Boolean(clockInFor)}
        title="Manual clock-in"
        onClose={() => setClockInFor(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setClockInFor(null)} type="button">
              Cancel
            </button>
            <button className="btn-primary" form="manual-in-form" disabled={busy}>
              {busy ? <Spinner /> : null} Record clock-in
            </button>
          </>
        }
      >
        <form id="manual-in-form" onSubmit={manualClockIn} className="space-y-4">
          <Notice tone="info">
            Use this only when a camera could not record the arrival. The correction is written to the audit trail with
            your account and the reason.
          </Notice>
          <Field label="Employee *">
            <select className="field" required value={picker} onChange={(e) => setPicker(e.target.value)}>
              <option value="">Select an employee…</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employee_number} · {emp.full_name} ({emp.department})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reason *" hint="Recorded with the entry in the audit log.">
            <input
              className="field"
              required
              minLength={3}
              maxLength={300}
              placeholder="e.g. camera offline at the main entrance"
              value={manualReason}
              onChange={(e) => setManualReason(e.target.value)}
            />
          </Field>
        </form>
      </Modal>

      {/* ---------------- correction ---------------- */}
      <Modal
        open={Boolean(editing)}
        title="Correct attendance record"
        onClose={() => setEditing(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(null)} type="button">
              Cancel
            </button>
            <button className="btn-primary" form="correction-form" disabled={busy}>
              {busy ? <Spinner /> : null} Save correction
            </button>
          </>
        }
      >
        {editing ? (
          <form id="correction-form" onSubmit={saveCorrection} className="space-y-4">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-xs text-white/60">
              <div className="font-medium text-white">{editing.employees?.full_name}</div>
              <div className="mt-1">
                Original clock-in <span className="tabular-nums text-white/85">{hhmm(editing.clock_in)}</span> ·
                original clock-out <span className="tabular-nums text-white/85">{hhmm(editing.clock_out)}</span>
              </div>
            </div>
            <Field label="Clock in (leave empty to clear)">
              <input
                className="field"
                type="datetime-local"
                value={form.clock_in}
                onChange={(e) => setForm({ ...form, clock_in: e.target.value })}
              />
            </Field>
            <Field label="Clock out (leave empty to clear)">
              <input
                className="field"
                type="datetime-local"
                value={form.clock_out}
                onChange={(e) => setForm({ ...form, clock_out: e.target.value })}
              />
            </Field>
            <Field label="Reason *" hint="Minimum 3 characters. Stored with your account and both values.">
              <input
                className="field"
                required
                minLength={3}
                maxLength={300}
                placeholder="e.g. employee forgot to badge out"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </Field>
            <Notice tone="warn">
              Duration, lateness and overtime are recalculated from the corrected timestamps.
            </Notice>
          </form>
        ) : null}
      </Modal>

    </div>
  );
}
