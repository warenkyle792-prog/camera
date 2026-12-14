import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Shield, ShieldCheck, KeyRound, Save, Users, ScrollText, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHeader, Card, Badge, Loading, Field, Notice, Spinner, EmptyState } from '../components/ui.jsx';

const EDITABLE = [
  { key: 'recognition.threshold', label: 'Match threshold', hint: 'Cosine similarity required to accept an identity (0.50 – 0.90).', min: 0.3, max: 0.95, step: 0.01 },
  { key: 'recognition.cooldown_ms', label: 'Recognition cooldown (ms)', hint: 'Minimum gap between two events for the same person.', min: 500, max: 60000, step: 100 },
  { key: 'recognition.min_face_px', label: 'Minimum face size (px)', hint: 'Faces smaller than this are rejected.', min: 32, max: 400, step: 1 },
  { key: 'processing.target_fps', label: 'Processing frame rate', hint: 'AI frames per second — lower is lighter on the CPU.', min: 1, max: 30, step: 1 },
  { key: 'processing.width', label: 'Processing width', hint: 'Resolution the models actually run on.', min: 160, max: 1280, step: 16 },
  { key: 'processing.height', label: 'Processing height', hint: 'Resolution the models actually run on.', min: 120, max: 720, step: 16 },
  { key: 'retention.recognition_days', label: 'Recognition retention (days)', hint: 'Older recognition events are purged nightly.', min: 7, max: 730, step: 1 },
  { key: 'retention.attendance_days', label: 'Attendance-event retention (days)', hint: 'Older attendance_events rows are purged nightly.', min: 30, max: 3650, step: 1 },
  { key: 'attendance.confirm_ms', label: 'Recognition confirmation (ms)', hint: 'How long a face must be held before an entrance or exit camera acts on it.', min: 0, max: 30000, step: 100 },
  { key: 'attendance.cooldown_ms', label: 'Attendance cooldown (ms)', hint: 'Minimum gap between two attendance actions for the same employee.', min: 0, max: 3600000, step: 1000 },
  { key: 'attendance.overtime_after_minutes', label: 'Overtime after (minutes)', hint: 'Minutes past the shift end before overtime starts accruing.', min: 0, max: 480, step: 5 },
];

export default function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [audit, setAudit] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pwd, setPwd] = useState({ current_password: '', new_password: '' });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [consent, setConsent] = useState({ granted: 0, denied: 0, withdrawn: 0, enrolled: 0 });

  const load = useCallback(() => {
    api.get('/settings').then((res) => {
      setSettings(res.settings);
      setDraft(res.settings);
    }).catch((err) => setError(err.message));
    if (isAdmin) {
      api.get('/auth/accounts').then((r) => setAccounts(r.accounts)).catch(() => {});
      api.get('/settings/audit?limit=60').then((r) => setAudit(r.rows)).catch(() => {});
    }
    api
      .get('/employees?page_size=100')
      .then((r) => {
        const list = r.employees ?? [];
        setConsent({
          granted: list.filter((e) => e.consent_status === 'granted').length,
          denied: list.filter((e) => e.consent_status === 'denied').length,
          withdrawn: list.filter((e) => e.consent_status === 'withdrawn').length,
          enrolled: list.filter((e) => e.facial_enrolment_status === 'enrolled').length,
        });
      })
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => load(), [load]);

  async function save() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = { 'attendance.timezone': draft['attendance.timezone'] ?? 'Africa/Nairobi' };
      for (const f of EDITABLE) payload[f.key] = draft[f.key];
      const res = await api.put('/settings', { settings: payload });
      setSettings(res.settings);
      setDraft(res.settings);
      setNotice({ tone: 'success', text: 'Settings saved.' });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setPwdBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/auth/change-password', pwd);
      setPwd({ current_password: '', new_password: '' });
      setNotice({ tone: 'success', text: 'Password updated.' });
    } catch (err) {
      setError(err.message);
    } finally {
      setPwdBusy(false);
    }
  }

  if (!settings) return <Loading label="Loading settings…" />;

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Settings"
        subtitle="Recognition thresholds, processing performance, data retention and account security."
        actions={isAdmin ? <Badge tone="info">admin</Badge> : <Badge>read-only</Badge>}
      />

      {error ? <div className="mb-4"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mb-4"><Notice tone={notice.tone}>{notice.text}</Notice></div> : null}

      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="h-3.5 w-3.5 text-electric-400" />
              <h2 className="font-display text-sm font-semibold text-white">Recognition & processing</h2>
            </div>
            {isAdmin && (
              <button className="btn-primary !py-2 !text-xs" onClick={save} disabled={saving}>
                {saving ? <Spinner /> : <Save className="h-3.5 w-3.5" />} Save
              </button>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {EDITABLE.map((f) => (
              <Field key={f.key} label={f.label} hint={f.hint}>
                <input
                  className="field"
                  type="number"
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  disabled={!isAdmin}
                  value={draft[f.key] ?? ''}
                  onChange={(e) => setDraft({ ...draft, [f.key]: Number(e.target.value) })}
                />
              </Field>
            ))}
          </div>

          <div className="mt-4 max-w-sm">
            <Field label="Organisation timezone" hint="Every working day, lateness and overtime figure is derived in this zone.">
              <input
                className="field"
                disabled={!isAdmin}
                value={draft['attendance.timezone'] ?? 'Africa/Nairobi'}
                onChange={(e) => setDraft({ ...draft, 'attendance.timezone': e.target.value })}
                placeholder="Africa/Nairobi"
              />
            </Field>
          </div>

          <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.03] p-4 text-[11px] leading-relaxed text-white/45">
            A higher threshold reduces false accepts but increases misses. RADA never treats a similarity score as a
            probability of identity. Thresholds below 0.50 are refused by the API. RADA does not clock anyone out
            because they stopped being visible — only an exit camera or an administrator closes a session.
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <div className="mb-3 flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-electric-400" />
              <h2 className="font-display text-sm font-semibold text-white">Change password</h2>
            </div>
            <form onSubmit={changePassword} className="space-y-3">
              <Field label="Current password">
                <input className="field" type="password" required value={pwd.current_password} onChange={(e) => setPwd({ ...pwd, current_password: e.target.value })} autoComplete="current-password" />
              </Field>
              <Field label="New password" hint="Minimum 8 characters.">
                <input className="field" type="password" required minLength={8} value={pwd.new_password} onChange={(e) => setPwd({ ...pwd, new_password: e.target.value })} autoComplete="new-password" />
              </Field>
              <button className="btn-ghost w-full" disabled={pwdBusy}>
                {pwdBusy ? <Spinner /> : null} Update password
              </button>
            </form>
          </Card>

          <Card>
            <div className="mb-3 flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <h2 className="font-display text-sm font-semibold text-white">Consent & biometrics</h2>
            </div>
            <ul className="space-y-2 text-xs text-white/60">
              <li className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                <span>Employees who granted consent</span>
                <span className="tabular-nums text-white/85">{consent.granted}</span>
              </li>
              <li className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                <span>Withdrawn or denied</span>
                <span className="tabular-nums text-white/85">{consent.withdrawn + consent.denied}</span>
              </li>
              <li className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                <span>Enrolled face templates</span>
                <span className="tabular-nums text-white/85">{consent.enrolled}</span>
              </li>
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed text-white/40">
              Withdrawing consent deletes the biometric template immediately. Employees who decline face recognition
              keep an alternative ID and can still be recorded through manual attendance.{' '}
              <Link to="/employees" className="text-electric-300 hover:text-electric-200">Manage on Employees →</Link>
            </p>
          </Card>

          {isAdmin && (
            <Card>
              <div className="mb-3 flex items-center gap-2">
                <Users className="h-3.5 w-3.5 text-electric-400" />
                <h2 className="font-display text-sm font-semibold text-white">Accounts</h2>
              </div>
              {accounts.length === 0 ? (
                <p className="text-xs text-white/35">No accounts.</p>
              ) : (
                <ul className="space-y-2">
                  {accounts.map((a) => (
                    <li key={a.id} className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate text-white/80">{a.email}</div>
                        <div className="text-white/35">{a.full_name || '—'}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={a.role === 'admin' ? 'info' : 'neutral'}>{a.role}</Badge>
                        <Badge tone={a.status === 'active' ? 'success' : 'danger'}>{a.status}</Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>

      {isAdmin && (
        <Card className="mt-4 overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
            <div className="flex items-center gap-2">
              <ScrollText className="h-3.5 w-3.5 text-electric-400" />
              <h2 className="font-display text-sm font-semibold text-white">Audit log</h2>
            </div>
            <button className="btn-ghost !py-1.5 !text-xs" onClick={() => api.get('/settings/audit?limit=60').then((r) => setAudit(r.rows))}>
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
          {audit.length === 0 ? (
            <div className="p-5"><EmptyState title="No audit entries yet" /></div>
          ) : (
            <div className="max-h-[40vh] overflow-auto">
              <table className="w-full min-w-[720px]">
                <thead className="sticky top-0 bg-ink-850/95 backdrop-blur">
                  <tr className="border-b border-white/[0.07]">
                    <th className="th">Time</th>
                    <th className="th">Actor</th>
                    <th className="th">Action</th>
                    <th className="th">Target</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id} className="border-b border-white/[0.04]">
                      <td className="td font-mono text-xs text-white/50">{new Date(a.created_at).toLocaleString()}</td>
                      <td className="td text-white/70">{a.actor_email ?? 'system'}</td>
                      <td className="td font-mono text-xs text-electric-300">{a.action}</td>
                      <td className="td text-xs text-white/50">
                        {a.target_type ?? '—'} {a.target_id ? <span className="font-mono text-white/35">{String(a.target_id).slice(0, 8)}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
