import { Navigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { HeroGlobe } from '../components/landing/HeroGlobe';
import { LandingSections } from '../components/landing/LandingSections';
import { Wordmark } from '../components/Wordmark';

export default function Landing() {
  const { user, loading } = useAuth();
  if (!loading && user) return <Navigate to="/dashboard" replace />;

  const ctaTo = user ? '/dashboard' : '/login';

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-navy-950 text-slate-200">
      {/* Sticky pill nav */}
      <header className="sticky top-4 z-40 mx-auto max-w-5xl px-4">
        <nav aria-label="Primary" className="glass-card flex items-center justify-between rounded-full px-4 py-2.5">
          <Link to="/" className="shrink-0"><Wordmark /></Link>
          <div className="hidden items-center gap-6 text-xs font-medium text-slate-300 md:flex">
            <a href="#features" className="hover:text-white">Features</a>
            <a href="#how" className="hover:text-white">How it works</a>
            <a href="#security" className="hover:text-white">Security</a>
            <a href="#results" className="hover:text-white">Results</a>
          </div>
          <div className="flex items-center gap-2">
            <Link to={ctaTo} className="btn-ghost rounded-full px-3.5 py-1.5 text-xs">Sign in</Link>
            <Link to={ctaTo} className="btn-primary rounded-full px-3.5 py-1.5 text-xs">Open dashboard</Link>
          </div>
        </nav>
      </header>

      {/* Hero */}
      <main className="mx-auto max-w-6xl px-4 pt-12 text-center md:pt-16">
        <span className="inline-block rounded-full border border-electric/30 bg-electric/10 px-3.5 py-1 text-xs font-medium text-cyan-soft">
          AI-assisted IoT data integrity
        </span>
        <h1 className="mx-auto mt-5 max-w-4xl text-4xl font-extrabold tracking-tight text-white sm:text-5xl md:text-6xl">
          Trust every <span className="blue-gradient">reading</span> before it reaches the{' '}
          <span className="heat-gradient">forecast</span>
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm text-slate-400 sm:text-base">
          Authenticates weather stations, verifies HMAC-SHA256 signatures, blocks replay attacks, scores telemetry with hybrid ML, and quarantines anything suspicious.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link to={ctaTo} className="btn-primary rounded-full px-6 py-2.5 text-sm font-semibold">
            Open dashboard
          </Link>
          <a href="#how" className="btn-ghost rounded-full px-6 py-2.5 text-sm font-semibold">
            See how it works
          </a>
        </div>

        <HeroGlobe />
      </main>

      <LandingSections ctaTo={ctaTo} />
    </div>
  );
}
