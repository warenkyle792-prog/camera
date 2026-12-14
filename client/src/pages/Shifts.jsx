import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Clock, Moon, Users } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Modal, Notice, Spinner } from '../components/ui.jsx';

const DAYS = [
  ['mon', 'Mon'],
  ['tue', 'Tue'],
  ['wed', 'Wed'],
  ['thu', 'Thu'],
  ['fri', 'Fri'],
  ['sat', 'Sat'],
  ['sun', 'Sun'],
];

const emptyForm = {
  shift_name: '',
  start_time: '08:00',
  end_time: '17:00',
  grace_period: 0,
  working_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
};

const DEFAULT_SHIFTS = [
  { shift_name: 'MORNING SHIFT', start_time: '06:00', end_time: '14:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
  { shift_name: 'DAY SHIFT', start_time: '08:00', end_time: '17:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  { shift_name: 'EVENING SHIFT', start_time: '14:00', end_time: '22:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
  { shift_name: 'NIGHT SHIFT', start_time: '22:00', end_time: '06:00', working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
];

function toMinutes(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

function dayList(str) {
  return String(str ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function durationLabel(start, end) {
  const s = toMinutes(start);
  const e = toMinutes(end);
  const mins = e > s ? e - s : 24 * 60 - s + e;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h${m ? ` ${m}m` : ''}`;
}

export default function Shifts() {
  const { user } = useAuth();
  const [shifts, setShifts] = useState([]);
  const [unassigned, setUnassigned] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    api
      .get('/shifts')
      .then((res) => {
        setShifts(res.shifts ?? []);
        setUnassigned(res.unassigned_count ?? 0);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setEditing('new');
    setForm(emptyForm);
    setNotice(null);
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      shift_name: row.shift_name,
      start_time: row.start_time.slice(0, 5),
      end_time: row.end_time.slice(0, 5),
      grace_period: row.grace_period ?? 0,
      working_days: dayList(row.working_days),
    });
    setNotice(null);
  }

  async function save(e) {
    e.preventDefault();
    if (!form.working_days.length) {
      setNotice({ tone: 'danger', text: 'Choose at least one working day.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const payload = {
      shift_name: form.shift_name.trim(),
      start_time: form.start_time,
      end_time: form.end_time,
      grace_period: Number(form.grace_period) || 0,
      working_days: form.working_days.join(','),
    };
    try {
      if (editing === 'new') {
        await api.post('/shifts', payload);
        setNotice({ tone: 'success', text: `${payload.shift_name} created.` });
      } else {
        await api.patch(`/shifts/${editing.id}`, payload);
        setNotice({ tone: 'success', text: `${payload.shift_name} updated.` });
      }
      setEditing(null);
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(row) {
    setBusy(true);
    try {
      await api.del(`/shifts/${row.id}`);
      setConfirmDelete(null);
      setNotice({ tone: 'success', text: `${row.shift_name} deleted. Attendance history is kept.` });
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const overnight = (s) => toMinutes(s.end_time) <= toMinutes(s.start_time);

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Shifts"
        subtitle="Schedules, grace periods and working days. Overnight shifts end the next morning."
        actions={
          user?.role !== 'viewer' ? (
            <button className="btn-primary" onClick={openCreate}>
              <Plus className="h-4 w-4" /> New shift
            </button>
          ) : null
        }
      />

      {notice ? <div className="mb-4"><Notice tone={notice.tone}>{notice.text}</Notice></div> : null}

      {unassigned > 0 ? (
        <div className="mb-4">
          <Notice tone="info">
            {unassigned} active employee{unassigned === 1 ? ' has' : 's have'} no shift assigned. Open{' '}
            <span className="font-medium text-white">Employees → Edit</span> to assign one.
          </Notice>
        </div>
      ) : null}

      {loading ? (
        <Loading label="Loading shifts…" />
      ) : error ? (
        <Card className="text-sm text-red-300">{error}</Card>
      ) : shifts.length === 0 ? (
        <Card>
          <EmptyState
            title="No shifts defined"
            description="Create the four standard shifts, or add a custom schedule for your team."
            action={
              <button className="btn-primary mt-2" onClick={openCreate}>
                Create a shift
              </button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shifts.map((s) => {
            const isNight = overnight(s);
            return (
              <Card key={s.id} className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-electric-300" strokeWidth={1.75} />
                      <h2 className="font-display text-base font-semibold tracking-tight text-white">{s.shift_name}</h2>
                      {isNight ? (
                        <Badge tone="violet">
                          <Moon className="h-3 w-3" /> overnight
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-white/40">
                      {durationLabel(s.start_time, s.end_time)} · grace {s.grace_period} min
                    </p>
                  </div>
                  {user?.role !== 'viewer' ? (
                    <div className="flex gap-1">
                      <button
                        className="rounded-lg p-2 text-white/45 transition hover:bg-white/10 hover:text-white"
                        onClick={() => openEdit(s)}
                        title="Edit shift"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      {user?.role === 'admin' ? (
                        <button
                          className="rounded-lg p-2 text-white/45 transition hover:bg-red-500/15 hover:text-red-300"
                          onClick={() => setConfirmDelete(s)}
                          title="Delete shift"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="mt-4 font-display text-2xl font-semibold tabular-nums text-white">
                  {s.start_time.slice(0, 5)}
                  <span className="mx-2 text-white/30">→</span>
                  {s.end_time.slice(0, 5)}
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {DAYS.map(([key, label]) => {
                    const on = dayList(s.working_days).includes(key);
                    return (
                      <span
                        key={key}
                        className={`rounded-md border px-2 py-1 text-[11px] ${
                          on
                            ? 'border-electric-500/40 bg-electric-500/15 text-electric-200'
                            : 'border-white/[0.07] bg-white/[0.03] text-white/25'
                        }`}
                      >
                        {label}
                      </span>
                    );
                  })}
                </div>

                <div className="mt-4 flex items-center gap-2 border-t border-white/[0.06] pt-3 text-xs text-white/45">
                  <Users className="h-3.5 w-3.5" />
                  <span>
                    {s.employee_count ?? 0} employee{(s.employee_count ?? 0) === 1 ? '' : 's'} assigned
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-6">
        <Card>
          <h3 className="text-sm font-semibold text-white">The four standard shifts</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {DEFAULT_SHIFTS.map((d) => {
              const exists = shifts.some((s) => s.shift_name === d.shift_name);
              return (
                <div key={d.shift_name} className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-white/45">{d.shift_name}</div>
                  <div className="mt-1 font-display text-lg font-semibold text-white">
                    {d.start_time} → {d.end_time}
                  </div>
                  <div className="mt-1 text-[11px] text-white/35">{durationLabel(d.start_time, d.end_time)}</div>
                  {user?.role !== 'viewer' && !exists ? (
                    <button
                      className="btn-ghost mt-2 !px-3 !py-1.5 text-xs"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.post('/shifts', {
                            shift_name: d.shift_name,
                            start_time: d.start_time,
                            end_time: d.end_time,
                            grace_period: 0,
                            working_days: d.working_days.join(','),
                          });
                          setNotice({ tone: 'success', text: `${d.shift_name} created.` });
                          load();
                        } catch (err) {
                          setNotice({ tone: 'danger', text: err.message });
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {busy ? <Spinner /> : null} Add
                    </button>
                  ) : exists ? (
                    <div className="mt-2 text-[11px] text-emerald-300">In use</div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <Modal
        open={Boolean(editing)}
        title={editing === 'new' ? 'New shift' : 'Edit shift'}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(null)} type="button">
              Cancel
            </button>
            <button className="btn-primary" form="shift-form" disabled={busy}>
              {busy ? <Spinner /> : null}
              {editing === 'new' ? 'Create shift' : 'Save changes'}
            </button>
          </>
        }
      >
        <form id="shift-form" onSubmit={save} className="grid gap-4 md:grid-cols-2">
          <Field label="Shift name *" hint="e.g. DAY SHIFT, WAREHOUSE NIGHTS">
            <input
              className="field"
              required
              minLength={2}
              maxLength={60}
              value={form.shift_name}
              onChange={(e) => setForm({ ...form, shift_name: e.target.value })}
            />
          </Field>
          <Field label="Grace period (minutes)" hint="0–180. Arrivals within this window are not late.">
            <input
              className="field"
              type="number"
              min={0}
              max={180}
              value={form.grace_period}
              onChange={(e) => setForm({ ...form, grace_period: e.target.value })}
            />
          </Field>
          <Field label="Start time *">
            <input
              className="field"
              type="time"
              required
              value={form.start_time}
              onChange={(e) => setForm({ ...form, start_time: e.target.value })}
            />
          </Field>
          <Field label="End time *" hint="An end time earlier than the start means the shift crosses midnight.">
            <input
              className="field"
              type="time"
              required
              value={form.end_time}
              onChange={(e) => setForm({ ...form, end_time: e.target.value })}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label="Working days *" hint="Attendance is only counted as scheduled on these weekdays.">
              <div className="flex flex-wrap gap-2">
                {DAYS.map(([key, label]) => {
                  const on = form.working_days.includes(key);
                  return (
                    <button
                      type="button"
                      key={key}
                      onClick={() =>
                        setForm({
                          ...form,
                          working_days: on
                            ? form.working_days.filter((d) => d !== key)
                            : [...form.working_days, key].sort(
                                (a, b) => DAYS.findIndex((d) => d[0] === a) - DAYS.findIndex((d) => d[0] === b)
                              ),
                        })
                      }
                      className={`rounded-lg border px-3 py-2 text-xs transition ${
                        on
                          ? 'border-electric-500/50 bg-electric-500/15 text-electric-200'
                          : 'border-white/10 bg-white/[0.03] text-white/50 hover:border-white/20'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>
          {toMinutes(form.end_time) <= toMinutes(form.start_time) ? (
            <div className="md:col-span-2">
              <Notice tone="info">This shift crosses midnight — it will be recorded against the day it starts.</Notice>
            </div>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        title="Delete shift"
        onClose={() => setConfirmDelete(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setConfirmDelete(null)}>
              Cancel
            </button>
            <button className="btn-danger" onClick={() => remove(confirmDelete)} disabled={busy}>
              {busy ? <Spinner /> : null} Delete shift
            </button>
          </>
        }
      >
        <p className="text-sm text-white/70">
          <span className="font-medium text-white">{confirmDelete?.shift_name}</span> will be removed and the{' '}
          {confirmDelete?.employee_count ?? 0} employee(s) assigned to it will become unassigned. Past attendance
          records keep their history. This cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
