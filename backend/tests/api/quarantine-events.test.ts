import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { as, createSensor, db, FLAG_SCORE, ingest, ml, resetDb, seedUsers, type TestSensor } from './helpers.js';

let s: TestSensor; let users: Awaited<ReturnType<typeof seedUsers>>;
beforeEach(async () => { await resetDb(); users = await seedUsers(); s = await createSensor('WS-001'); });
after(async () => { await db.$disconnect(); });
const flagged = async (over: Record<string, unknown> = {}) => { ml.next = { anomalyScore: FLAG_SCORE, prediction: 'ANOMALY', explanation: 'unusual' }; const r = await ingest(s, over); ml.reset(); return r.body.telemetryId as string; };

test('quarantine list: analysts see pending records with a reason; viewers cannot', async () => {
  const id = await flagged(); const analyst = await as('SECURITY_ANALYST');
  const r = await analyst.get('/api/quarantine?state=pending'); assert.equal(r.status, 200); assert.equal(r.body.total, 1); assert.equal(r.body.items[0].id, id); assert.match(r.body.items[0].quarantineReason, /anomaly/i);
  assert.equal((await (await as('VIEWER')).get('/api/quarantine')).status, 403);
});

test('approve requires a reason, releases the record to forecasting, and writes an audit entry; a second approval is refused', async () => {
  const id = await flagged(); const analyst = await as('SECURITY_ANALYST'); const viewer = await as('VIEWER');
  assert.equal((await analyst.post(`/api/quarantine/${id}/approve`, {})).status, 400);
  assert.equal((await analyst.post(`/api/quarantine/${id}/approve`, { notes: 'ok' })).status, 400);               // too short to be a reason
  const ok = await analyst.post(`/api/quarantine/${id}/approve`, { notes: 'Checked against WS-002 and WS-003: consistent' }); assert.equal(ok.status, 200); assert.equal(ok.body.processingStatus, 'FORWARDED');
  const row = await db.telemetry.findUniqueOrThrow({ where: { id } }); assert.equal(row.reviewedById, users.SECURITY_ANALYST.id); assert.ok(row.reviewedAt);
  const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'QUARANTINE_APPROVED' } }); assert.equal(audit.targetId, id);
  const trusted = await viewer.get('/api/trusted-telemetry'); assert.equal(trusted.body.count, 1); assert.equal(trusted.body.items[0].approvedByReview, true);
  const again = await analyst.post(`/api/quarantine/${id}/approve`, { notes: 'second attempt' }); assert.equal(again.status, 409); assert.equal(again.body.error, 'NOT_PENDING');
  assert.equal((await analyst.post(`/api/quarantine/${id}/reject`, { notes: 'too late now' })).status, 409);
});

test('reject permanently excludes the record from forecasting', async () => {
  const id = await flagged(); const analyst = await as('SECURITY_ANALYST'); const viewer = await as('VIEWER');
  assert.equal((await analyst.post(`/api/quarantine/${id}/reject`, { notes: 'Spoofed temperature' })).status, 200);
  assert.equal((await db.telemetry.findUniqueOrThrow({ where: { id } })).processingStatus, 'REJECTED'); assert.equal((await viewer.get('/api/trusted-telemetry')).body.count, 0);
  assert.equal((await analyst.get('/api/quarantine?state=rejected')).body.total, 1);
});

test('physically impossible readings can be rejected but NEVER approved', async () => {
  const r = await ingest(s, { humidity: 150 }); const id = r.body.telemetryId as string; const analyst = await as('SECURITY_ANALYST');
  const ap = await analyst.post(`/api/quarantine/${id}/approve`, { notes: 'I really want this one' }); assert.equal(ap.status, 409); assert.equal(ap.body.error, 'IMPOSSIBLE_VALUE');
  assert.equal((await db.telemetry.findUniqueOrThrow({ where: { id } })).processingStatus, 'QUARANTINED');
  assert.equal((await analyst.post(`/api/quarantine/${id}/reject`, { notes: 'Impossible humidity' })).status, 200);
});

test('readings from a blocked sensor cannot be approved', async () => {
  const id = await flagged(); await db.sensor.update({ where: { sensorId: 'WS-001' }, data: { status: 'BLOCKED' } });
  const r = await (await as('SECURITY_ANALYST')).post(`/api/quarantine/${id}/approve`, { notes: 'sensor looked fine' }); assert.equal(r.status, 409); assert.equal(r.body.error, 'SENSOR_BLOCKED');
});

test('two reviewers approving at the same moment: exactly one wins', async () => {
  const id = await flagged(); const a = await as('SECURITY_ANALYST'); const b = await as('ADMIN');
  const [x, y] = await Promise.all([a.post(`/api/quarantine/${id}/approve`, { notes: 'looks fine to me' }), b.post(`/api/quarantine/${id}/approve`, { notes: 'agreed, approving' })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]); assert.equal(await db.auditLog.count({ where: { action: 'QUARANTINE_APPROVED' } }), 1);
});

const mkEvent = (o: Record<string, unknown> = {}) => db.securityEvent.create({ data: { eventType: 'ANOMALOUS_TELEMETRY', severity: 'HIGH', description: 'test incident', ...o } as never });

test('incident lifecycle: investigate -> note -> resolve, with a complete audit trail', async () => {
  const ev = await mkEvent(); const analyst = await as('SECURITY_ANALYST'); const admin = await as('ADMIN'); const viewer = await as('VIEWER');
  const inv = await analyst.post(`/api/events/${ev.id}/investigate`); assert.equal(inv.status, 200); assert.equal(inv.body.event.status, 'INVESTIGATING'); assert.equal(inv.body.event.investigatedById, users.SECURITY_ANALYST.id);
  assert.equal((await analyst.post(`/api/events/${ev.id}/investigate`)).status, 409);
  assert.equal((await analyst.post(`/api/events/${ev.id}/notes`, { note: 'Neighbouring sensors disagree' })).status, 201);
  assert.equal((await admin.post(`/api/events/${ev.id}/resolve`, { resolutionNotes: 'Sensor recalibrated by operations' })).status, 200);
  assert.equal((await admin.post(`/api/events/${ev.id}/resolve`, { resolutionNotes: 'again' })).status, 409);
  const detail = await viewer.get(`/api/events/${ev.id}`); assert.equal(detail.status, 200); assert.equal(detail.body.event.status, 'RESOLVED'); assert.equal(detail.body.event.resolutionNotes, 'Sensor recalibrated by operations');
  const actions = detail.body.auditTrail.map((a: { action: string }) => a.action); assert.deepEqual(actions, ['EVENT_INVESTIGATING', 'EVENT_NOTE', 'EVENT_RESOLVED']);
});

test('event filters work and invalid / unknown query parameters are rejected', async () => {
  await mkEvent({ severity: 'LOW' }); await mkEvent({ severity: 'HIGH' }); await mkEvent({ severity: 'HIGH', eventType: 'REPLAY_ATTACK' }); const v = await as('VIEWER');
  assert.equal((await v.get('/api/events')).body.total, 3); assert.equal((await v.get('/api/events?severity=HIGH')).body.total, 2);
  assert.equal((await v.get('/api/events?severity=HIGH&eventType=REPLAY_ATTACK')).body.total, 1); assert.equal((await v.get('/api/events?pageSize=2')).body.items.length, 2);
  assert.equal((await v.get('/api/events?severity=EXTREME')).status, 400); assert.equal((await v.get('/api/events?sortBy=passwordHash')).status, 400); assert.equal((await v.get('/api/events?where=1=1')).status, 400);
  assert.equal((await v.get('/api/events/does-not-exist')).status, 404);
});

test('telemetry listing: filters, sorting and detail pipeline view', async () => {
  const a = await ingest(s, { temperature: 20 }); await ingest(s, { humidity: 150 }); const v = await as('VIEWER');
  assert.equal((await v.get('/api/telemetry')).body.total, 2); assert.equal((await v.get('/api/telemetry?decision=QUARANTINE')).body.total, 1);
  const sorted = await v.get('/api/telemetry?sortBy=temperature&order=asc'); assert.ok(sorted.body.items[0].temperature <= sorted.body.items[1].temperature);
  const d = await v.get(`/api/telemetry/${a.body.telemetryId}`); assert.equal(d.status, 200); assert.equal(d.body.pipeline.authentication.signatureValid, true); assert.equal(d.body.pipeline.decision, 'ACCEPT');
  assert.equal((await v.get('/api/telemetry?sortBy=apiKeyHash')).status, 400);
});
