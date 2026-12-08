import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { AlertDispatcher, type AlertPayload } from '../src/services/alertService.js';

const baseCfg = {
  webhookUrl: null,
  webhookSecret: 'test-secret',
  smtpHost: null,
  smtpPort: 587,
  smtpUser: '',
  smtpPass: '',
  smtpFrom: 'alerts@secure-heat.local',
  emailTo: null,
};

const mkPayload = (over: Partial<AlertPayload> = {}): AlertPayload => ({
  id: 'ev-1',
  eventType: 'ANOMALOUS_TELEMETRY',
  severity: 'HIGH',
  sensorId: 'WS-001',
  description: 'Test alert',
  detectedAt: new Date().toISOString(),
  ...over,
});

test('AlertDispatcher ignores LOW/MEDIUM and deduplicates within window', () => {
  const d = new AlertDispatcher(baseCfg, 60_000, 10);
  assert.equal(d.shouldSend(mkPayload({ severity: 'LOW' }), 1000), false);
  assert.equal(d.shouldSend(mkPayload({ severity: 'MEDIUM' }), 1000), false);
  assert.equal(d.shouldSend(mkPayload({ severity: 'HIGH' }), 1000), true);
  assert.equal(d.shouldSend(mkPayload({ severity: 'HIGH' }), 2000), false);
  assert.equal(d.shouldSend(mkPayload({ severity: 'HIGH' }), 62_000), true);
});

test('AlertDispatcher sends HMAC-signed JSON POST to local HTTP server', async () => {
  const received: { body: string; sig: string | undefined }[] = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      received.push({ body, sig: req.headers['x-alert-signature'] as string | undefined });
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  try {
    const d = new AlertDispatcher({ ...baseCfg, webhookUrl: `http://127.0.0.1:${addr.port}/hook` });
    await d.dispatch(mkPayload({ severity: 'CRITICAL' }));
    assert.equal(received.length, 1);
    const expectedSig = 'sha256=' + createHmac('sha256', 'test-secret').update(received[0]!.body).digest('hex');
    assert.equal(received[0]!.sig, expectedSig);
  } finally {
    srv.close();
  }
});
