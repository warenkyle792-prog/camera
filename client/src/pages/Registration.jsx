import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Contact, ShieldCheck, Camera, CheckCircle2, ArrowRight, X } from 'lucide-react';
import { api, uploadJson } from '../lib/api.js';
import PhotoUploader from '../components/PhotoUploader.jsx';
import { PageHeader, Card, Field, Notice, Spinner, Badge } from '../components/ui.jsx';

const empty = {
  full_name: '',
  department: 'Unassigned',
  job_title: '',
  email: '',
  phone: '',
  alternative_id: '',
  consent_status: 'granted',
  shift_id: '',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+()\- .]{5,25}$/;

function validate(form) {
  const problems = [];
  if (form.full_name.trim().length < 2) problems.push('Full name is required (at least 2 characters).');
  if (!form.department.trim()) problems.push('Department is required.');
  const email = form.email.trim();
  if (email && !EMAIL_RE.test(email)) problems.push('Email address is not valid.');
  const phone = form.phone.trim();
  if (phone && !PHONE_RE.test(phone)) {
    problems.push('Phone may only contain digits, +, (, ), - or spaces (5–25 characters).');
  }
  return problems;
}

export default function Registration() {
  const navigate = useNavigate();
  const [form, setForm] = useState(empty);
  const [stagedPhoto, setStagedPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [shifts, setShifts] = useState([]);

  useEffect(() => {
    api.get('/employees/facets').then((f) => setDepartments(f.departments ?? [])).catch(() => {});
    api.get('/shifts').then((r) => setShifts(r.shifts ?? [])).catch(() => {});
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function cancel() {
    setForm(empty);
    setStagedPhoto(null);
    setProblems([]);
    setError(null);
    navigate('/employees');
  }

  async function submit(e) {
    e.preventDefault();
    const found = validate(form);
    setProblems(found);
    setError(null);
    if (found.length) return;

    setBusy(true);
    try {
      const payload = { ...form, shift_id: form.shift_id || null };
      if (!payload.email) delete payload.email;
      if (!payload.phone) delete payload.phone;
      const res = await api.post('/employees', payload);
      const employee = res.employee;

      if (stagedPhoto) {
        try {
          await uploadJson(`/employees/${employee.id}/photo`, stagedPhoto);
        } catch (err) {
          setError(`Employee created, but the photo could not be saved: ${err.message}`);
        }
      }
      setCreated(employee);
      setStagedPhoto(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    const consented = created.consent_status === 'granted';
    return (
      <div className="animate-fade-up">
        <PageHeader title="Employee registered" subtitle={created.employee_number} />
        <Card className="mx-auto max-w-xl text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" strokeWidth={1.5} />
          <h2 className="mt-4 font-display text-xl font-semibold text-white">{created.full_name}</h2>
          <div className="mt-1 font-mono text-sm text-electric-300">{created.employee_number}</div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Badge>{created.department}</Badge>
            <Badge tone={consented ? 'success' : 'warn'}>consent: {created.consent_status}</Badge>
            <Badge tone="neutral">{created.facial_enrolment_status.replace('_', ' ')}</Badge>
          </div>
          {error ? <div className="mt-4"><Notice tone="danger">{error}</Notice></div> : null}
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {consented ? (
              <button className="btn-primary" onClick={() => navigate('/enrolment', { state: { employeeId: created.id } })}>
                Enrol face <ArrowRight className="h-4 w-4" />
              </button>
            ) : null}
            <button
              className="btn-ghost"
              onClick={() => {
                setCreated(null);
                setForm(empty);
                setError(null);
              }}
            >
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
      <PageHeader title="Registration" subtitle="Employee number is assigned automatically." />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card>
          <form onSubmit={submit} noValidate className="space-y-6">
            <Section icon={Users} title="Identity">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Full name *">
                  <input
                    className="field"
                    value={form.full_name}
                    onChange={set('full_name')}
                    autoComplete="off"
                    placeholder="Waren Kyle"
                  />
                </Field>
                <Field label="Department *">
                  <input
                    className="field"
                    value={form.department}
                    onChange={set('department')}
                    list="reg-departments"
                  />
                  <datalist id="reg-departments">
                    {departments.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Job title">
                  <input className="field" value={form.job_title} onChange={set('job_title')} placeholder="Operations Lead" />
                </Field>
                <Field label="Assigned shift" hint="Lateness, early departure and overtime are calculated against this shift.">
            <select className="field" value={form.shift_id} onChange={set('shift_id')}>
              <option value="">Assign later</option>
              {shifts.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.shift_name} · {String(sh.start_time).slice(0, 5)}–{String(sh.end_time).slice(0, 5)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Employee number">
                  <input className="field" value="Assigned automatically" disabled />
                </Field>
              </div>
            </Section>

            <Section icon={Contact} title="Contact">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Email">
                  <input className="field" type="email" value={form.email} onChange={set('email')} placeholder="name@company.com" />
                </Field>
                <Field label="Phone">
                  <input className="field" value={form.phone} onChange={set('phone')} placeholder="+254 700 000000" />
                </Field>
              </div>
            </Section>

            <Section icon={ShieldCheck} title="Consent">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Alternative ID" hint="Badge or PIN for employees who decline face recognition.">
                  <input
                    className="field"
                    value={form.alternative_id}
                    onChange={set('alternative_id')}
                    placeholder="badge 4471"
                  />
                </Field>
                <Field label="Biometric consent *" hint="Only granted consent allows enrolment and recognition.">
                  <select className="field" value={form.consent_status} onChange={set('consent_status')}>
                    <option value="granted">Consent granted</option>
                    <option value="denied">Consent denied</option>
                    <option value="not_requested">Not requested yet</option>
                  </select>
                </Field>
              </div>
            </Section>

            {problems.length ? (
              <Notice tone="danger">
                <ul className="list-inside list-disc space-y-0.5">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </Notice>
            ) : null}
            {error ? <Notice tone="danger">{error}</Notice> : null}

            <div className="flex justify-end gap-2 border-t border-white/[0.07] pt-4">
              <button type="button" className="btn-ghost" onClick={cancel} disabled={busy}>
                <X className="h-4 w-4" /> Cancel
              </button>
              <button className="btn-primary" disabled={busy}>
                {busy ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />} Save employee
              </button>
            </div>
          </form>
        </Card>

        <Card>
          <div className="mb-3 flex items-center gap-2">
            <Camera className="h-3.5 w-3.5 text-electric-400" />
            <span className="label">Profile photograph</span>
          </div>
          <PhotoUploader mode="stage" onStaged={setStagedPhoto} />
          <p className="mt-3 text-[11px] leading-relaxed text-white/35">
            A photograph and a facial template are different things. Uploading a photo does not enrol the face — that is
            a separate step on the Face Enrolment page.
          </p>
        </Card>
      </div>
    </div>
  );
}

function Section({ icon: Icon, title, children }) {
  return (
    <section>
      <div className="mb-3 flex items-center gap-2 border-b border-white/[0.07] pb-2">
        <Icon className="h-3.5 w-3.5 text-electric-400" />
        <h2 className="label">{title}</h2>
      </div>
      {children}
    </section>
  );
}
