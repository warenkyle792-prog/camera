import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Aperture, ShieldCheck, Fingerprint, Eye } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';
import { Field, Notice, Spinner } from '../components/ui.jsx';

export default function Login() {
  const { login, bootstrap, error, setError } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('login');
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get('/auth/state')
      .then((res) => {
        if (alive && res.needs_bootstrap) {
          setNeedsBootstrap(true);
          setMode('bootstrap');
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'bootstrap') await bootstrap(email, password, fullName || 'RADA Administrator');
      else await login(email, password);
      navigate('/', { replace: true });
    } catch {
      /* error surfaced through auth context */
    } finally {
      setBusy(false);
    }
  }

  const bootstrapMode = mode === 'bootstrap' || needsBootstrap;

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="grid w-full max-w-5xl gap-10 lg:grid-cols-2 lg:items-center">
        <div className="hidden lg:block">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-electric-500/15 text-electric-400 ring-1 ring-electric-500/40">
              <Aperture className="h-6 w-6" strokeWidth={1.9} />
            </div>
            <div>
              <div className="font-display text-lg font-semibold tracking-[0.18em] text-white">RADA AI VISION</div>
              <div className="text-[10px] font-medium tracking-[0.3em] text-electric-400/80">SEE. RECOGNISE. UNDERSTAND.</div>
            </div>
          </div>
          <h1 className="mt-8 font-display text-4xl font-semibold leading-tight text-white">
            Real-time identity,
            <br />
            posture and movement
            <br />
            <span className="text-electric-400">intelligence.</span>
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/50">
            Facial recognition, body-position analysis, gesture detection and short-horizon movement prediction — all
            processed locally on your machine against your own Supabase employee database.
          </p>
          <div className="mt-8 grid max-w-md grid-cols-3 gap-3">
            {[
              { icon: Eye, label: 'Face ID' },
              { icon: Fingerprint, label: 'Posture' },
              { icon: ShieldCheck, label: 'Encrypted' },
            ].map(({ icon: Icon, label }) => (
              <div key={label} className="glass flex flex-col items-center gap-2 px-3 py-4 text-center">
                <Icon className="h-4 w-4 text-electric-400" strokeWidth={1.75} />
                <span className="text-[11px] text-white/60">{label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-strong p-7">
          <div className="mb-6 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-electric-400" />
            <span className="label">{bootstrapMode ? 'First-run setup' : 'Administrator access'}</span>
          </div>

          <h2 className="font-display text-xl font-semibold text-white">
            {bootstrapMode ? 'Create the first administrator' : 'Sign in'}
          </h2>
          <p className="mt-1 text-sm text-white/45">
            {bootstrapMode
              ? 'No accounts exist yet. This account becomes the initial admin.'
              : 'Use your RADA administrator credentials.'}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            {bootstrapMode ? (
              <Field label="Full name">
                <input className="field" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Waren Kyle" required minLength={2} />
              </Field>
            ) : null}
            <Field label="Email">
              <input
                className="field"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@company.com"
                required
                autoComplete="username"
              />
            </Field>
            <Field label="Password" hint={bootstrapMode ? 'Minimum 8 characters.' : undefined}>
              <input
                className="field"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                minLength={bootstrapMode ? 8 : 1}
                autoComplete={bootstrapMode ? 'new-password' : 'current-password'}
              />
            </Field>

            {error ? (
              <Notice tone="danger">
                {error}
                {/reach|Failed to fetch|unreachable/i.test(error) ? (
                  <span className="mt-1.5 block text-xs leading-relaxed opacity-80">
                    The backend is not reachable from this environment. Run it locally with{' '}
                    <code className="font-mono">npm run dev</code> in <code className="font-mono">server/</code> and{' '}
                    <code className="font-mono">npm run dev</code> in <code className="font-mono">client/</code>, with{' '}
                    <code className="font-mono">server/.env</code> pointing at your Supabase project.
                  </span>
                ) : null}
              </Notice>
            ) : null}

            <button className="btn-primary w-full" disabled={busy}>
              {busy ? <Spinner /> : null}
              {bootstrapMode ? 'Create administrator & sign in' : 'Sign in'}
            </button>
          </form>

          {needsBootstrap ? (
            <p className="mt-4 text-center text-xs text-white/40">
              Already have an account?{' '}
              <button className="text-electric-400 hover:underline" onClick={() => setMode('login')}>
                Sign in instead
              </button>
            </p>
          ) : (
            <p className="mt-4 text-center text-xs text-white/40">
              First deployment?{' '}
              <button className="text-electric-400 hover:underline" onClick={() => setMode('bootstrap')}>
                Create the first administrator
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
