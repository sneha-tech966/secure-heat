import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, Lock, Mail } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { HeroGlobe } from '../components/landing/HeroGlobe';
import { Wordmark } from '../components/Wordmark';
import { useAuth } from '../context/AuthContext';
import { api, errorMessage } from '../services/api';

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen bg-navy-950 text-slate-200">
      {/* Left brand panel (desktop only) */}
      <div className="hidden w-1/2 flex-col justify-between border-r border-edge/60 bg-navy-900/60 p-10 lg:flex">
        <Link to="/"><Wordmark className="text-xl" /></Link>
        <div className="my-auto space-y-6">
          <HeroGlobe compact />
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-white">Welcome back</h2>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-300">
              <li className="flex items-center gap-2.5"><CheckCircle2 className="h-4 w-4 text-ok shrink-0" />Signed, verified ingestion</li>
              <li className="flex items-center gap-2.5"><CheckCircle2 className="h-4 w-4 text-electric shrink-0" />Replay and spoofing defence</li>
              <li className="flex items-center gap-2.5"><CheckCircle2 className="h-4 w-4 text-heat shrink-0" />Quarantine before forecasting</li>
            </ul>
          </div>
        </div>
        <p className="text-xs text-slate-500">Synthetic demo data · Not real meteorological observations</p>
      </div>

      {/* Right form panel */}
      <div className="flex flex-1 flex-col items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex justify-center lg:hidden">
            <Link to="/"><Wordmark className="text-2xl" /></Link>
          </div>
          <div className="glass-card p-6 sm:p-7">
            <h1 className="mb-5 text-xl font-semibold text-white">{title}</h1>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Login() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const from = (loc.state as { from?: string } | null)?.from ?? '/dashboard';
  if (user) return <Navigate to={from} replace />;

  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => {
    setCapsOn(e.getModifierState('CapsLock'));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      nav(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Sign in">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" aria-hidden="true" />
            <input id="email" type="email" autoComplete="username" required className="input pl-9" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" aria-hidden="true" />
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              autoComplete="current-password"
              required
              className="input pl-9 pr-9"
              value={password}
              onKeyUp={checkCaps}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw((v) => !v)}
              className="absolute right-2.5 top-2 rounded p-0.5 text-slate-400 hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-electric"
            >
              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {capsOn && <p className="mt-1 text-xs text-warn">Caps Lock is on</p>}
        </div>
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded border border-crit/40 bg-crit/10 px-3 py-2 text-sm text-crit">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        <button
          type="submit"
          className="btn w-full bg-gradient-to-r from-electric to-cyan-soft/90 text-white shadow-md hover:shadow-heat/20 disabled:opacity-50"
          disabled={busy || !email || !password}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="space-y-1.5 pt-1 text-center text-xs text-slate-500">
          <p>
            <Link to="/forgot-password" className="hover:text-cyan-soft">Forgot password?</Link> · Accounts are created by an administrator.
          </p>
          <p>
            <Link to="/" className="text-slate-400 hover:text-white">Back to home</Link>
          </p>
        </div>
      </form>
    </Shell>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setMsg((await api.forgotPassword(email)).message);
    } catch (err) {
      setMsg(errorMessage(err));
    }
  };
  return (
    <Shell title="Reset password">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-slate-400">Self-service reset needs an outbound email service. Until it is configured, ask an administrator to reset your password.</p>
        <div>
          <label className="label" htmlFor="fp-email">Email</label>
          <input id="fp-email" type="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {msg && <p role="status" className="rounded border border-edge bg-navy-900 px-3 py-2 text-sm text-slate-300">{msg}</p>}
        <button type="submit" className="btn-primary w-full">Request reset</button>
        <p className="text-center text-xs"><Link to="/login" className="text-slate-400 hover:text-cyan-soft">Back to sign in</Link></p>
      </form>
    </Shell>
  );
}
