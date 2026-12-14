import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Pencil, Trash2, UserPlus, Fingerprint, ChevronLeft, ChevronRight, Image as ImageIcon, ClipboardCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHeader, Card, Badge, Loading, EmptyState, Field, Modal, Notice, Spinner } from '../components/ui.jsx';
import PhotoUploader from '../components/PhotoUploader.jsx';

const emptyForm = {
  full_name: '',
  department: 'Unassigned',
  job_title: '',
  email: '',
  phone: '',
  consent_status: 'not_requested',
  alternative_id: '',
  status: 'active',
  shift_id: '',
};

export default function Employees() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [department, setDepartment] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [photoFor, setPhotoFor] = useState(null);
  const [shifts, setShifts] = useState([]);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (q.trim()) params.set('q', q.trim());
    if (department) params.set('department', department);
    if (status) params.set('status', status);
    api
      .get(`/employees?${params}`)
      .then((res) => {
        setRows(res.employees);
        setTotal(res.total);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [q, department, status, page, pageSize]);

  useEffect(() => {
    const id = setTimeout(load, q ? 280 : 0);
    return () => clearTimeout(id);
  }, [load, q]);

  useEffect(() => {
    api.get('/employees/facets').then(setFacets).catch(() => {});
    api.get('/shifts').then((r) => setShifts(r.shifts ?? [])).catch(() => {});
  }, []);

  useEffect(() => {
    setPage(1);
  }, [q, department, status]);

  function openEdit(row) {
    setEditing(row);
    setForm({
      full_name: row.full_name,
      department: row.department,
      job_title: row.job_title ?? '',
      email: row.email ?? '',
      phone: row.phone ?? '',
      consent_status: row.consent_status,
      alternative_id: row.alternative_id ?? '',
      status: row.status,
      shift_id: row.shift_id ?? '',
    });
    setNotice(null);
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const payload = { ...form, shift_id: form.shift_id || null };
      if (editing) {
        await api.patch(`/employees/${editing.id}`, payload);
        setNotice({ tone: 'success', text: 'Employee updated.' });
      } else {
        await api.post('/employees', payload);
        setNotice({ tone: 'success', text: 'Employee created.' });
      }
      setEditing(null);
      load();
      api.get('/employees/facets').then(setFacets).catch(() => {});
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(row) {
    setBusy(true);
    try {
      await api.del(`/employees/${row.id}`);
      setConfirmDelete(null);
      setNotice({ tone: 'success', text: `${row.full_name} deleted, including biometric templates.` });
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function setConsent(row, value) {
    try {
      await api.post(`/employees/${row.id}/consent`, { consent_status: value });
      setNotice({
        tone: value === 'granted' ? 'success' : 'warn',
        text:
          value === 'withdrawn'
            ? 'Consent withdrawn — biometric template removed.'
            : `Consent set to ${value}.`,
      });
      load();
    } catch (err) {
      setNotice({ tone: 'danger', text: err.message });
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Employees"
        subtitle={`${total} record${total === 1 ? '' : 's'} · every name RADA displays comes from this database.`}
        actions={
          <>
            <Link to="/enrolment" className="btn-ghost">
              <Fingerprint className="h-4 w-4" /> Enrol faces
            </Link>
            <button className="btn-primary" onClick={() => { setEditing('new'); setForm(emptyForm); setNotice(null); }}>
              <UserPlus className="h-4 w-4" /> New employee
            </button>
          </>
        }
      />

      {notice ? <div className="mb-4"><Notice tone={notice.tone}>{notice.text}</Notice></div> : null}

      <Card className="mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
            <input
              className="field pl-9"
              placeholder="Search name, employee number, email or job title…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="field" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {(facets?.departments ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select className="field" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="deactivated">Deactivated</option>
          </select>
        </div>
      </Card>

      <Card className="overflow-hidden p-0">
        {loading ? (
          <Loading label="Loading employees…" />
        ) : error ? (
          <div className="p-5 text-sm text-red-300">{error}</div>
        ) : rows.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No employees match"
              description="Adjust the filters, or register your first employee to get started."
              action={
                <Link to="/register" className="btn-primary mt-2">
                  Register employee
                </Link>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-white/[0.07]">
                <tr>
                  <th className="th">Employee</th>
                  <th className="th">Number</th>
                  <th className="th">Department</th>
                  <th className="th">Shift</th>
                  <th className="th">Contact</th>
                  <th className="th">Consent</th>
                  <th className="th">Enrolment</th>
                  <th className="th">Status</th>
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-white/[0.04] transition hover:bg-white/[0.03]">
                    <td className="td">
                      <div className="flex items-center gap-3">
                        {r.profile_image ? (
                          <img
                            src={`/api/employees/${r.id}/photo?t=${r.updated_at}`}
                            alt=""
                            className="h-9 w-9 rounded-full object-cover ring-1 ring-white/10"
                            onError={(e) => {
                              e.currentTarget.replaceWith(
                                Object.assign(document.createElement('div'), {
                                  className:
                                    'flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white/70',
                                  textContent: r.full_name.slice(0, 1).toUpperCase(),
                                })
                              );
                            }}
                          />
                        ) : (
                          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white/70">
                            {r.full_name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="font-medium text-white">{r.full_name}</div>
                          <div className="text-xs text-white/40">{r.job_title || '—'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="td font-mono text-xs text-electric-300">{r.employee_number}</td>
                    <td className="td text-white/65">{r.department}</td>
                    <td className="td">
                      {r.shifts ? (
                        <div className="text-xs text-white/75">{r.shifts.shift_name}</div>
                      ) : (
                        <span className="text-xs text-white/30">No shift</span>
                      )}
                    </td>
                    <td className="td">
                      <div className="text-xs text-white/65">{r.email || '—'}</div>
                      <div className="text-xs text-white/35">{r.phone || ''}</div>
                    </td>
                    <td className="td">
                      <ConsentSelect value={r.consent_status} onChange={(v) => setConsent(r, v)} />
                    </td>
                    <td className="td">
                      <Badge tone={r.facial_enrolment_status === 'enrolled' ? 'success' : r.facial_enrolment_status === 'pending' ? 'info' : 'neutral'}>
                        {r.facial_enrolment_status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="td">
                      <Badge tone={r.status === 'active' ? 'success' : 'danger'}>{r.status}</Badge>
                    </td>
                    <td className="td">
                      <div className="flex justify-end gap-1">
                        {user?.role !== 'viewer' && (
                          <button
                            className="rounded-lg p-2 text-white/45 transition hover:bg-white/10 hover:text-white"
                            onClick={() => setPhotoFor(r)}
                            title="Profile photo"
                          >
                            <ImageIcon className="h-4 w-4" />
                          </button>
                        )}
                        <Link
                          to={`/attendance?employee=${r.id}`}
                          className="rounded-lg p-2 text-white/45 transition hover:bg-white/10 hover:text-white"
                          title="Attendance history"
                        >
                          <ClipboardCheck className="h-4 w-4" />
                        </Link>
                        <button className="rounded-lg p-2 text-white/45 transition hover:bg-white/10 hover:text-white" onClick={() => openEdit(r)} title="Edit">
                          <Pencil className="h-4 w-4" />
                        </button>
                        {user?.role === 'admin' && (
                          <button
                            className="rounded-lg p-2 text-white/45 transition hover:bg-red-500/15 hover:text-red-300"
                            onClick={() => setConfirmDelete(r)}
                            title="Delete (including biometric data)"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-white/[0.07] px-4 py-3">
          <span className="text-xs text-white/40">
            Page {page} of {totalPages} · {total} total
          </span>
          <div className="flex gap-2">
            <button className="btn-ghost !px-3 !py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button className="btn-ghost !px-3 !py-1.5" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </Card>

      <Modal
        open={Boolean(editing)}
        title={editing === 'new' ? 'Register employee' : 'Edit employee'}
        onClose={() => setEditing(null)}
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(null)} type="button">
              Cancel
            </button>
            <button className="btn-primary" form="employee-form" disabled={busy}>
              {busy ? <Spinner /> : null}
              {editing === 'new' ? 'Create employee' : 'Save changes'}
            </button>
          </>
        }
      >
        <form id="employee-form" onSubmit={save} className="grid gap-4 md:grid-cols-2">
          <Field label="Full name *">
            <input className="field" required minLength={2} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          </Field>
          <Field label="Department *">
            <input className="field" required value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} list="departments" />
            <datalist id="departments">
              {(facets?.departments ?? []).map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </Field>
          <Field label="Job title">
            <input className="field" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} />
          </Field>
          <Field label="Assigned shift" hint="Drives lateness, early departure and overtime calculations.">
            <select
              className="field"
              value={form.shift_id}
              onChange={(e) => setForm({ ...form, shift_id: e.target.value })}
            >
              <option value="">No shift assigned</option>
              {shifts.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.shift_name} · {String(sh.start_time).slice(0, 5)}–{String(sh.end_time).slice(0, 5)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Email">
            <input className="field" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Phone">
            <input className="field" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+254 …" />
          </Field>
          <Field label="Account status">
            <select className="field" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="active">Active</option>
              <option value="deactivated">Deactivated</option>
            </select>
          </Field>
          <Field
            label="Facial-recognition consent"
            hint="Only employees who grant consent can be enrolled or recognised."
          >
            <select className="field" value={form.consent_status} onChange={(e) => setForm({ ...form, consent_status: e.target.value })}>
              <option value="not_requested">Not requested</option>
              <option value="granted">Granted</option>
              <option value="denied">Denied</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </Field>
          <Field label="Alternative ID" hint="Used for non-consenting employees instead of face recognition.">
            <input className="field" value={form.alternative_id} onChange={(e) => setForm({ ...form, alternative_id: e.target.value })} placeholder="e.g. badge 4471" />
          </Field>
        </form>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        title="Delete employee"
        onClose={() => setConfirmDelete(null)}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setConfirmDelete(null)}>
              Cancel
            </button>
            <button className="btn-danger" onClick={() => remove(confirmDelete)} disabled={busy}>
              {busy ? <Spinner /> : null} Delete permanently
            </button>
          </>
        }
      >
        <p className="text-sm text-white/70">
          This removes <span className="font-medium text-white">{confirmDelete?.full_name}</span> (
          {confirmDelete?.employee_number}), their profile photo and their facial template. Event history is kept with
          the identity removed so reporting stays auditable. This cannot be undone.
        </p>
      </Modal>
      <Modal
        open={Boolean(photoFor)}
        title="Profile photograph"
        onClose={() => setPhotoFor(null)}
        width="max-w-md"
        footer={
          <button className="btn-ghost" onClick={() => setPhotoFor(null)} type="button">
            Close
          </button>
        }
      >
        {photoFor ? (
          <div>
            <div className="mb-3 text-sm text-white/70">
              <span className="font-medium text-white">{photoFor.full_name}</span>{' '}
              <span className="font-mono text-xs text-white/40">{photoFor.employee_number}</span>
            </div>
            <PhotoUploader
              employeeId={photoFor.id}
              existingUrl={photoFor.profile_image ? `/api/employees/${photoFor.id}/photo?t=${photoFor.updated_at}` : null}
              onSaved={() => {
                load();
                api.get('/employees/facets').then(setFacets).catch(() => {});
              }}
              onRemoved={() => load()}
            />
            <p className="mt-3 text-[11px] leading-relaxed text-white/35">
              Separate from facial enrolment — saving a photograph does not create a biometric template.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function ConsentSelect({ value, onChange }) {
  const tone =
    value === 'granted' ? 'success' : value === 'denied' || value === 'withdrawn' ? 'danger' : 'neutral';
  return (
    <select
      className="rounded-lg border border-white/10 bg-ink-900 px-2 py-1.5 text-[11px] text-white/80 outline-none"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      title="Consent status"
    >
      <option value="not_requested">Not requested</option>
      <option value="granted">Granted</option>
      <option value="denied">Denied</option>
      <option value="withdrawn">Withdrawn</option>
    </select>
  );
}
