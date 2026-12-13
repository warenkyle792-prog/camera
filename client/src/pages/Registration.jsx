import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, Upload, CheckCircle2, ArrowRight } from 'lucide-react';
import { api } from '../lib/api.js';
import { readAndResize } from '../lib/image.js';
import { PageHeader, Card, Field, Notice, Spinner, Badge } from '../components/ui.jsx';

const empty = {
  full_name: '',
  department: 'Unassigned',
  job_title: '',
  email: '',
  phone: '',
  alternative_id: '',
  consent_status: 'granted',
};

export default function Registration() {
  const navigate = useNavigate();
  const [form, setForm] = useState(empty);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState(null);
  const [departments, setDepartments] = useState([]);

  useEffect(() => {
    api.get('/employees/facets').then((f) => setDepartments(f.departments ?? [])).catch(() => {});
  }, []);

  async function onPhoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      setPhoto(await readAndResize(file, 640));
    } catch (err) {
      setError(err.message);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = { ...form };
      if (!payload.email) delete payload.email;
      if (!payload.phone) delete payload.phone;
      const res = await api.post('/employees', payload);
      const employee = res.employee;

      if (photo) {
        await api.post(`/employees/${employee.id}/photo`, {
          file_name: photo.file_name,
          content_type: photo.content_type,
          data_base64: photo.data_base64,
        });
      }
      setCreated(employee);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div className="animate-fade-up">
        <PageHeader title="Employee registered" subtitle="The record now exists in Supabase and can be recognised by RADA." />
        <Card className="mx-auto max-w-xl text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" strokeWidth={1.5} />
          <h2 className="mt-4 font-display text-xl font-semibold text-white">{created.full_name}</h2>
          <div className="mt-1 font-mono text-sm text-electric-300">{created.employee_number}</div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Badge>{created.department}</Badge>
            <Badge tone={created.consent_status === 'granted' ? 'success' : 'warn'}>
              consent: {created.consent_status}
            </Badge>
            <Badge tone={created.facial_enrolment_status === 'enrolled' ? 'success' : 'neutral'}>
              {created.facial_enrolment_status.replace('_', ' ')}
            </Badge>
          </div>
          <p className="mt-5 text-sm text-white/50">
            {created.consent_status === 'granted'
              ? 'Next step: capture their facial template so RADA can recognise them.'
              : 'This employee has not consented to facial recognition — use their alternative ID instead.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {created.consent_status === 'granted' && (
              <button className="btn-primary" onClick={() => navigate('/enrolment', { state: { employeeId: created.id } })}>
                Enrol face <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <button className="btn-ghost" onClick={() => { setCreated(null); setForm(empty); setPhoto(null); }}>
              Register another
            </button>
            <button className="btn-ghost" onClick={() => navigate('/employees')}>
              View employees
            </button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Registration"
        subtitle="Add a new employee. The employee number is generated automatically."
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card>
          <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
            <Field label="Full name *">
              <input
                className="field"
                required
                minLength={2}
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="e.g. Waren Kyle"
              />
            </Field>
            <Field label="Department *">
              <input
                className="field"
                required
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                list="reg-departments"
              />
              <datalist id="reg-departments">
                {departments.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </Field>
            <Field label="Job title">
              <input className="field" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} placeholder="e.g. Operations Lead" />
            </Field>
            <Field label="Email">
              <input className="field" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" />
            </Field>
            <Field label="Phone (optional)">
              <input className="field" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+254 7…" />
            </Field>
            <Field label="Alternative ID" hint="Badge or PIN for employees who decline face recognition.">
              <input className="field" value={form.alternative_id} onChange={(e) => setForm({ ...form, alternative_id: e.target.value })} placeholder="e.g. badge 4471" />
            </Field>

            <div className="md:col-span-2">
              <Field
                label="Biometric consent *"
                hint="RADA only enrols and recognises employees who explicitly grant consent. Withdrawal deletes the template immediately."
              >
                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    { v: 'granted', l: 'Consent granted' },
                    { v: 'denied', l: 'Consent denied' },
                    { v: 'not_requested', l: 'Not requested yet' },
                  ].map(({ v, l }) => (
                    <button
                      type="button"
                      key={v}
                      onClick={() => setForm({ ...form, consent_status: v })}
                      className={`rounded-xl border px-3 py-3 text-xs transition ${
                        form.consent_status === v
                          ? 'border-electric-500/60 bg-electric-500/12 text-white'
                          : 'border-white/10 bg-white/[0.03] text-white/55 hover:bg-white/[0.06]'
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </Field>
            </div>

            {error ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{error}</Notice>
              </div>
            ) : null}

            <div className="md:col-span-2 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setForm(empty)}>
                Reset
              </button>
              <button className="btn-primary" disabled={busy}>
                {busy ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />} Register employee
              </button>
            </div>
          </form>
        </Card>

        <Card>
          <div className="mb-3 flex items-center gap-2">
            <Camera className="h-3.5 w-3.5 text-electric-400" />
            <span className="label">Profile photograph</span>
          </div>
          <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/15 bg-ink-900">
            {photo ? (
              <img src={photo.preview} alt="Preview" className="h-full w-full object-cover" />
            ) : (
              <div className="text-center">
                <Upload className="mx-auto h-6 w-6 text-white/25" />
                <p className="mt-2 px-4 text-xs text-white/35">A clear, front-facing photo improves recognition accuracy.</p>
              </div>
            )}
          </div>
          <label className="btn-ghost mt-3 w-full cursor-pointer">
            <Upload className="h-4 w-4" /> {photo ? 'Replace photo' : 'Choose photo'}
            <input type="file" accept="image/*" className="hidden" onChange={onPhoto} />
          </label>
          <p className="mt-3 text-[11px] leading-relaxed text-white/35">
            Photos are stored in a private Supabase Storage bucket and served through the authenticated API — there is
            no public URL.
          </p>
        </Card>
      </div>
    </div>
  );
}
