import { ShieldCheck } from 'lucide-react';

export function Wordmark({ className = 'text-base' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-bold tracking-tight ${className}`}>
      <ShieldCheck className="h-5 w-5 text-electric shrink-0" aria-hidden="true" />
      <span className="text-white">
        Secure-<span className="heat-gradient">Heat</span>
      </span>
    </span>
  );
}
