import { createHmac } from 'node:crypto';

export interface AlertConfig {
  webhookUrl: string | null;
  webhookSecret: string;
  smtpHost: string | null;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  emailTo: string | null;
}

export interface AlertPayload {
  id: string;
  eventType: string;
  severity: string;
  sensorId?: string | null;
  description: string;
  detectedAt: string;
}

export class AlertDispatcher {
  private readonly recent = new Map<string, number>();
  private windowStart = Date.now();
  private windowCount = 0;

  constructor(private readonly cfg: AlertConfig, private readonly dedupMs = 60_000, private readonly maxPerMin = 10) {}

  shouldSend(p: AlertPayload, now = Date.now()): boolean {
    if (p.severity !== 'HIGH' && p.severity !== 'CRITICAL') return false;
    if (now - this.windowStart >= 60_000) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    if (this.windowCount >= this.maxPerMin) return false;
    const key = `${p.eventType}:${p.sensorId ?? 'global'}:${p.severity}`;
    const prev = this.recent.get(key);
    if (prev !== undefined && now - prev < this.dedupMs) return false;
    this.recent.set(key, now);
    this.windowCount++;
    return true;
  }

  async dispatch(p: AlertPayload): Promise<void> {
    if (!this.shouldSend(p)) return;
    if (this.cfg.webhookUrl) {
      const body = JSON.stringify(p);
      const sig = this.cfg.webhookSecret
        ? createHmac('sha256', this.cfg.webhookSecret).update(body).digest('hex')
        : '';
      try {
        await fetch(this.cfg.webhookUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(sig ? { 'x-alert-signature': `sha256=${sig}` } : {}),
          },
          body,
        });
      } catch {
        // best-effort; do not crash ingestion
      }
    }
  }
}
