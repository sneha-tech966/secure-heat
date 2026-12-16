export function HeroGlobe({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`relative mx-auto w-full ${compact ? 'max-w-sm' : 'max-w-4xl py-6'}`}>
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -left-10 -top-6 h-56 w-56 rounded-full bg-electric/15 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-6 -right-10 h-56 w-56 rounded-full bg-heat/15 blur-3xl" aria-hidden="true" />

      {/* Central SVG Globe + Orbit Rings + 5 Station Nodes */}
      <div className="relative mx-auto flex items-center justify-center">
        <svg viewBox="0 0 420 320" className={compact ? 'h-56 w-full' : 'h-72 w-full sm:h-80'} role="img" aria-label="Illustrative weather station network globe">
          <defs>
            <radialGradient id="globeGrad" cx="50%" cy="42%" r="55%">
              <stop offset="0%" stopColor="#15233d" />
              <stop offset="70%" stopColor="#0b1220" />
              <stop offset="100%" stopColor="#070d19" />
            </radialGradient>
            <linearGradient id="rimBlue" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#2e8bff" stopOpacity="0.85" />
              <stop offset="60%" stopColor="#22d3ee" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#ff7a1a" stopOpacity="0.75" />
            </linearGradient>
          </defs>

          {/* Orbit rings */}
          <ellipse cx="210" cy="160" rx="175" ry="62" fill="none" stroke="#22324f" strokeWidth="1" strokeDasharray="4 4" transform="rotate(-12 210 160)" />
          <ellipse cx="210" cy="160" rx="158" ry="52" fill="none" stroke="#2e8bff" strokeOpacity="0.25" strokeWidth="1" transform="rotate(14 210 160)" />

          {/* Globe sphere */}
          <circle cx="210" cy="160" r="108" fill="url(#globeGrad)" stroke="url(#rimBlue)" strokeWidth="2" />
          {/* Latitude/longitude grid */}
          <ellipse cx="210" cy="160" rx="108" ry="34" fill="none" stroke="#22324f" strokeWidth="1" />
          <ellipse cx="210" cy="160" rx="108" ry="72" fill="none" stroke="#22324f" strokeWidth="1" />
          <ellipse cx="210" cy="160" rx="44" ry="108" fill="none" stroke="#22324f" strokeWidth="1" />
          <ellipse cx="210" cy="160" rx="84" ry="108" fill="none" stroke="#22324f" strokeWidth="1" />

          {/* Dashed arcs to central gateway */}
          <g stroke="#2e8bff" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="4 4" fill="none">
            <path d="M 118 112 Q 160 128 210 160" />
            <path d="M 134 214 Q 170 190 210 160" />
            <path d="M 294 212 Q 252 190 210 160" />
            <path d="M 210 74 L 210 160" />
          </g>
          <path d="M 304 114 Q 258 130 210 160" stroke="#ff7a1a" strokeOpacity="0.85" strokeWidth="1.75" strokeDasharray="4 4" fill="none" />

          {/* Central gateway node */}
          <circle cx="210" cy="160" r="9" fill="#2e8bff" />
          <circle cx="210" cy="160" r="16" fill="none" stroke="#22d3ee" strokeOpacity="0.5" strokeWidth="1.5" className="animate-sh-pulse" />

          {/* 4 trusted station nodes */}
          <circle cx="118" cy="112" r="5" fill="#10b981" />
          <circle cx="134" cy="214" r="5" fill="#10b981" />
          <circle cx="294" cy="212" r="5" fill="#10b981" />
          <circle cx="210" cy="74" r="5" fill="#22d3ee" />

          {/* 1 anomalous orange node with ripple */}
          <circle cx="304" cy="114" r="6" fill="#ff7a1a" />
          <circle cx="304" cy="114" r="13" fill="none" stroke="#ff7a1a" strokeOpacity="0.65" strokeWidth="1.5" className="animate-sh-pulse" />
        </svg>

        {!compact && (
          <>
            {/* Left-top floating card */}
            <div className="glass-card animate-sh-float absolute left-0 top-2 hidden w-60 p-3 text-left md:block">
              <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                <span>Ingest stream</span>
                <span>illustrative</span>
              </div>
              <ul className="space-y-1 text-xs">
                <li className="flex items-center gap-2 text-ok"><span className="h-1.5 w-1.5 rounded-full bg-ok" />Sensor WS-002 authenticated</li>
                <li className="flex items-center gap-2 text-slate-200"><span className="h-1.5 w-1.5 rounded-full bg-electric" />Signature verified (HMAC-SHA256)</li>
                <li className="flex items-center gap-2 text-crit"><span className="h-1.5 w-1.5 rounded-full bg-crit" />Replay blocked: duplicate sequence</li>
              </ul>
            </div>

            {/* Left-lower stat card */}
            <div className="glass-card animate-sh-float-delayed absolute bottom-6 left-4 hidden w-44 p-3 text-left md:block">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Active network · illustrative</div>
              <div className="mt-0.5 text-lg font-bold text-white">5 stations</div>
              <svg viewBox="0 0 120 24" className="mt-1 h-5 w-full" aria-hidden="true">
                <polyline fill="none" stroke="#22d3ee" strokeWidth="2" points="0,18 20,14 40,16 60,9 80,11 100,5 120,7" />
              </svg>
            </div>

            {/* Right-top held-for-review card */}
            <div className="glass-card animate-sh-float-delayed absolute right-0 top-4 hidden w-60 p-3 text-left md:block">
              <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                <span>Held for review</span>
                <span>illustrative</span>
              </div>
              <span className="inline-block rounded-full bg-gradient-to-r from-heat to-crit px-2.5 py-0.5 text-[11px] font-semibold text-white">
                Temperature +18 °C, quarantined
              </span>
              <p className="mt-1.5 text-xs text-slate-300">Disagrees with 4 neighbouring stations; held out of forecasting.</p>
            </div>

            {/* Right-lower decision pills card */}
            <div className="glass-card animate-sh-float absolute bottom-8 right-4 hidden w-56 p-3 text-left md:block">
              <div className="mb-1.5 text-[10px] uppercase tracking-wider text-slate-400">Decision · illustrative</div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                <span className="rounded-full bg-ok/20 px-2 py-0.5 text-ok">ACCEPT</span>
                <span className="rounded-full bg-warn/20 px-2 py-0.5 text-warn">FLAG</span>
                <span className="rounded-full bg-crit/20 px-2 py-0.5 text-crit">QUARANTINE</span>
              </div>
            </div>

            {/* Centre-bottom trusted readings card (visible on all screens) */}
            <div className="glass-card mx-auto mt-2 w-64 p-3 text-left md:absolute md:-bottom-3 md:left-1/2 md:mt-0 md:-translate-x-1/2">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                <span>Trusted readings</span>
                <span>illustrative</span>
              </div>
              <svg viewBox="0 0 180 34" className="mt-1 h-7 w-full" aria-hidden="true">
                <defs>
                  <linearGradient id="trustedArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2e8bff" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d="M0,26 L30,20 L60,22 L90,12 L120,15 L150,8 L180,10 L180,34 L0,34 Z" fill="url(#trustedArea)" />
                <polyline fill="none" stroke="#22d3ee" strokeWidth="2" points="0,26 30,20 60,22 90,12 120,15 150,8 180,10" />
              </svg>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
