import { Activity, Archive, Cpu, KeyRound, Lock, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Wordmark } from '../Wordmark';

const TECH = ['PostgreSQL', 'Docker', 'FastAPI', 'scikit-learn', 'React', 'Prisma', 'TypeScript'];

const STEPS = [
  { n: '01', title: 'Authenticate', desc: 'Verify per-sensor API key (SHA-256) and HMAC-SHA256 request signature.', icon: KeyRound },
  { n: '02', title: 'Defend', desc: 'Enforce timestamp window and atomic PostgreSQL sequence replay guard.', icon: Lock },
  { n: '03', title: 'Score', desc: 'Run Isolation Forest, calibrated Random Forest, CUSUM drift, and neighbour context.', icon: Cpu },
  { n: '04', title: 'Decide', desc: 'Route to ACCEPT, FLAG, QUARANTINE, or REJECT. Only trusted data reaches forecasting.', icon: ShieldCheck },
];

const FEATURES = [
  { title: 'Signed ingestion', desc: 'Every reading is signed with HMAC-SHA256 over canonical headers and body digest.', icon: KeyRound },
  { title: 'Replay protection', desc: 'Atomic UNIQUE(sensorId, sequenceNumber) claims block duplicate and stale payloads.', icon: Lock },
  { title: 'Hybrid ML detection', desc: 'Combines unsupervised Isolation Forest, supervised Random Forest, and CUSUM drift.', icon: Cpu },
  { title: 'Quarantine review workflow', desc: 'Analysts inspect flagged readings and explicitly approve or reject before release.', icon: Archive },
  { title: 'RBAC + audit log', desc: 'Server-enforced Admin, Analyst, and Viewer roles with immutable audit trails.', icon: Users },
  { title: 'Live analyst dashboard', desc: 'Real-time Server-Sent Events stream, simulator controls, and model analytics.', icon: Activity },
];

export function LandingSections({ ctaTo }: { ctaTo: string }) {
  return (
    <>
      {/* Built with strip */}
      <section className="mx-auto max-w-5xl px-4 py-10">
        <div className="glass-card flex flex-wrap items-center justify-center gap-x-8 gap-y-3 px-6 py-4 text-xs font-semibold uppercase tracking-widest text-slate-400">
          <span className="text-slate-500">Built with</span>
          {TECH.map((t) => (
            <span key={t} className="text-slate-300">{t}</span>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto max-w-6xl px-4 py-16">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-bold text-white">How it works</h2>
          <p className="mt-2 text-sm text-slate-400">Four fail-safe stages between edge weather stations and your forecasting pipeline.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-4">
          {STEPS.map((s) => (
            <div key={s.n} className="glass-card relative p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-electric/15 text-electric">
                  <s.icon className="h-5 w-5" />
                </span>
                <span className="font-mono text-xs text-slate-500">{s.n}</span>
              </div>
              <h3 className="text-base font-semibold text-white">{s.title}</h3>
              <p className="mt-1.5 text-sm text-slate-400">{s.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-16">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-bold text-white">Built for telemetry integrity</h2>
          <p className="mt-2 text-sm text-slate-400">Cryptographic verification paired with explainable ML and human-in-the-loop review.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="glass-card p-5 transition-colors hover:border-electric/40">
              <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-electric/15 text-electric">
                <f.icon className="h-5 w-5" />
              </div>
              <h3 className="text-base font-semibold text-white">{f.title}</h3>
              <p className="mt-1.5 text-sm text-slate-400">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Security */}
      <section id="security" className="mx-auto max-w-6xl px-4 py-16">
        <div className="glass-card grid items-center gap-8 p-6 md:grid-cols-2 md:p-10">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-electric/30 bg-electric/10 px-3 py-1 text-xs font-medium text-electric">
              <ShieldAlert className="h-3.5 w-3.5" /> Defence in depth
            </span>
            <h2 className="mt-3 text-2xl font-bold text-white">Zero pass-through on failure</h2>
            <ul className="mt-4 space-y-2 text-sm text-slate-300">
              <li>• httpOnly, SameSite=Strict session cookies with tokenVersion revocation</li>
              <li>• bcrypt password hashing + per-account lockout after 5 failed attempts</li>
              <li>• AES-256-GCM encrypted sensor HMAC secrets (never returned after registration)</li>
              <li>• Rate-limited auth &amp; ingest endpoints; strict Zod schema validation</li>
              <li>• ML outage fails safe (quarantine or reject — never auto-accept)</li>
            </ul>
          </div>
          <div className="rounded-xl border border-edge bg-navy-950/70 p-4">
            <svg viewBox="0 0 360 150" className="w-full" role="img" aria-label="Decision flow diagram">
              <rect x="10" y="50" width="84" height="44" rx="8" fill="#15233d" stroke="#2e8bff" />
              <text x="52" y="76" fill="#f8fafc" fontSize="11" textAnchor="middle">Ingest API</text>
              <line x1="94" y1="72" x2="128" y2="72" stroke="#64748b" strokeWidth="1.5" />
              <rect x="128" y="50" width="94" height="44" rx="8" fill="#15233d" stroke="#22d3ee" />
              <text x="175" y="76" fill="#f8fafc" fontSize="11" textAnchor="middle">ML + Rules</text>
              <line x1="222" y1="72" x2="252" y2="30" stroke="#10b981" strokeWidth="1.5" />
              <line x1="222" y1="72" x2="252" y2="72" stroke="#f59e0b" strokeWidth="1.5" />
              <line x1="222" y1="72" x2="252" y2="114" stroke="#f43f5e" strokeWidth="1.5" />
              <rect x="252" y="12" width="96" height="32" rx="6" fill="#10b981" fillOpacity="0.2" stroke="#10b981" />
              <text x="300" y="32" fill="#10b981" fontSize="11" textAnchor="middle">ACCEPT</text>
              <rect x="252" y="56" width="96" height="32" rx="6" fill="#f59e0b" fillOpacity="0.2" stroke="#f59e0b" />
              <text x="300" y="76" fill="#f59e0b" fontSize="11" textAnchor="middle">FLAG</text>
              <rect x="252" y="100" width="96" height="32" rx="6" fill="#f43f5e" fillOpacity="0.2" stroke="#f43f5e" />
              <text x="300" y="120" fill="#f43f5e" fontSize="11" textAnchor="middle">QUARANTINE</text>
            </svg>
          </div>
        </div>
      </section>

      {/* Results */}
      <section id="results" className="mx-auto max-w-6xl px-4 py-16">
        <div className="mb-6 text-center">
          <h2 className="text-3xl font-bold text-white">Synthetic benchmark results</h2>
          <p className="mt-2 inline-block rounded-full border border-warn/40 bg-warn/10 px-3 py-1 text-xs text-warn">
            Measured on a synthetic benchmark; not real-world accuracy.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="glass-card p-6 text-center">
            <div className="blue-gradient text-3xl font-bold">133 → 14 of 180</div>
            <p className="mt-2 text-sm text-slate-400">Regional-weather false positives after cross-sensor context</p>
          </div>
          <div className="glass-card p-6 text-center">
            <div className="heat-gradient text-3xl font-bold">F1 0.81</div>
            <p className="mt-2 text-sm text-slate-400">Combined detector (regional RF or unexplained Isolation Forest)</p>
          </div>
          <div className="glass-card p-6 text-center">
            <div className="text-3xl font-bold text-ok">100% (8 / 8)</div>
            <p className="mt-2 text-sm text-slate-400">Injected anomaly types detected at event level</p>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="mx-auto max-w-4xl px-4 py-14">
        <div className="glass-card border-electric/40 p-8 text-center">
          <h2 className="text-2xl font-bold text-white">Inspect the live gateway</h2>
          <p className="mt-2 text-sm text-slate-400">Explore the analyst dashboard, inject synthetic attacks with the simulator, and review quarantined readings.</p>
          <Link to={ctaTo} className="btn-primary mt-5 px-6 py-2.5 text-sm font-semibold">
            Open dashboard
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-edge/70 py-8 text-center text-xs text-slate-500">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 sm:flex-row">
          <Wordmark className="text-sm" />
          <span>Synthetic demo data · Not real meteorological observations</span>
          <div className="flex items-center gap-4">
            <a href="#" className="hover:text-slate-300">GitHub</a>
            <span>Built by &lt;your name&gt;</span>
          </div>
        </div>
      </footer>
    </>
  );
}
