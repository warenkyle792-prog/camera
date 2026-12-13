import { useCallback, useEffect, useState } from 'react';
import { Shield, KeyRound, Save, Users, ScrollText, RefreshCw } from 'lucide-react';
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
  { key: 'retention.activity_days', label: 'Activity retention (days)', hint: 'Older activity events are purged nightly.', min: 7, max: 730, step: 1 },
  { key: 'retention.prediction_days', label: 'Prediction retention (days)', hint: 'Older predictions are purged nightly.', min: 7, max: 730, step: 1 },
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

  const load = useCallback(() => {
    api.get('/settings').then((res) => {
      setSettings(res.settings);
      setDraft(res.settings);
    }).catch((err) => setError(err.message));
    if (isAdmin) {
      api.get('/auth/accounts').then((r) => setAccounts(r.accounts)).catch(() => {});
      api.get('/settings/audit?limit=60').then((r) => setAudit(r.rows)).catch(() => {});
    }
  }, [isAdmin]);

  useEffect(() => load(), [load]);

  async function save() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {};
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

          <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.03] p-4 text-[11px] leading-relaxed text-white/45">
            A higher threshold reduces false accepts but increases misses. RADA never treats a similarity score as a
            probability of identity. Thresholds below 0.50 are refused by the API.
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
