import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import request from 'supertest';
import { canonicalString, signCanonical } from '../../src/utils/crypto.js';
import { app, as, createSensor, db, FLAG_SCORE, ingest, ml, nextSeq, QUARANTINE_SCORE, resetDb, seedUsers, type TestSensor } from './helpers.js';

let s: TestSensor;
beforeEach(async () => { await resetDb(); await seedUsers(); s = await createSensor('WS-001'); });
after(async () => { await db.$disconnect(); });
const eventTypes = async () => (await db.securityEvent.findMany({ select: { eventType: true } })).map((e) => e.eventType);

test('S1: legitimate signed reading -> 201 ACCEPT, stored as FORWARDED, visible to forecasting', async () => {
  const r = await ingest(s); assert.equal(r.status, 201); assert.equal(r.body.decision, 'ACCEPT'); assert.equal(r.body.status, 'FORWARDED');
  const row = await db.telemetry.findUniqueOrThrow({ where: { id: r.body.telemetryId } }); assert.equal(row.processingStatus, 'FORWARDED'); assert.equal(row.signatureValid, true);
  assert.ok((await db.sensor.findUniqueOrThrow({ where: { sensorId: 'WS-001' } })).lastSeen);
  const viewer = await as('VIEWER'); const trusted = await viewer.get('/api/trusted-telemetry');
  assert.equal(trusted.body.count, 1); assert.equal(trusted.body.items[0].approvedByReview, false); assert.ok(!('anomalyScore' in trusted.body.items[0]));
  assert.equal((await db.securityEvent.count()), 0);
});

test('S2: strong anomaly -> QUARANTINE; moderate -> FLAG; neither reaches the trusted view', async () => {
  ml.next = { anomalyScore: QUARANTINE_SCORE, prediction: 'ANOMALY', explanation: 'temperature deviates +9σ' };
  const a = await ingest(s, { temperature: 44 }); assert.equal(a.status, 202); assert.equal(a.body.decision, 'QUARANTINE');
  ml.next = { anomalyScore: FLAG_SCORE, prediction: 'ANOMALY', explanation: 'unusual pressure' };
  const b = await ingest(s, { pressure: 985 }); assert.equal(b.status, 202); assert.equal(b.body.decision, 'FLAG');
  const rows = await db.telemetry.findMany({ orderBy: { sequenceNumber: 'asc' } }); assert.deepEqual(rows.map((x) => x.processingStatus), ['QUARANTINED', 'QUARANTINED']);
  const viewer = await as('VIEWER'); assert.equal((await viewer.get('/api/trusted-telemetry')).body.count, 0);
  const ev = await db.securityEvent.findMany({ orderBy: { detectedAt: 'asc' } }); assert.deepEqual(ev.map((e) => e.severity), ['HIGH', 'LOW']); assert.ok(ev.every((e) => e.telemetryId));
});

test('S3: duplicate sequence number -> 409 REPLAY_ATTACK, stored once', async () => {
  const seq = 424242; assert.equal((await ingest(s, {}, { seq })).status, 201);
  const again = await ingest(s, {}, { seq }); assert.equal(again.status, 409); assert.equal(again.body.code, 'REPLAY_DETECTED');
  assert.deepEqual(await eventTypes(), ['REPLAY_ATTACK']); assert.equal(await db.telemetry.count(), 1);
});

test('S3b: 12 simultaneous requests with the same sequence number -> the database UNIQUE constraint lets exactly one through', async () => {
  const seq = nextSeq(); const results = await Promise.all(Array.from({ length: 12 }, () => ingest(s, {}, { seq })));
  const codes = results.map((r) => r.status).sort();
  assert.equal(codes.filter((c) => c === 201).length, 1, `statuses: ${codes}`); assert.equal(codes.filter((c) => c === 409).length, 11, `statuses: ${codes}`);
  assert.equal(await db.replayRecord.count({ where: { sequenceNumber: seq } }), 1); assert.equal(await db.telemetry.count({ where: { sequenceNumber: seq } }), 1);
  assert.equal(await db.securityEvent.count({ where: { eventType: 'REPLAY_ATTACK' } }), 11);
});

test('S4: invalid HMAC -> 401, INVALID_SIGNATURE event, nothing stored, ML never consulted', async () => {
  const r = await ingest(s, {}, { badSignature: true }); assert.equal(r.status, 401); assert.equal(r.body.code, 'AUTHENTICATION_FAILED');
  assert.deepEqual(await eventTypes(), ['INVALID_SIGNATURE']); assert.equal(await db.telemetry.count(), 0); assert.equal(ml.calls, 0);
  assert.equal((await ingest(s, {}, { secret: 'ab'.repeat(32) })).status, 401);                                // valid key, wrong secret
});

test('tampering: changing the body after signing invalidates the signature', async () => {
  const seq = nextSeq(); const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const good = JSON.stringify({ sensorId: 'WS-001', timestamp: ts, sequenceNumber: seq, temperature: 22, humidity: 60, pressure: 1012, windSpeed: 4, windDirection: 180, rainfall: 0, solarRadiation: 300 });
  const sig = signCanonical(s.secret, canonicalString('WS-001', ts, seq, good));
  const r = await request(app).post('/api/telemetry/ingest').set('Content-Type', 'application/json').set('X-API-Key', s.apiKey).set('X-Signature', sig).send(good.replace('"temperature":22', '"temperature":23'));
  assert.equal(r.status, 401); assert.deepEqual(await eventTypes(), ['INVALID_SIGNATURE']);
});

test('unknown sensor, wrong API key and missing API key return identical 401 bodies (no enumeration)', async () => {
  const a = await ingest(s, {}, { apiKey: 'sh_wrong' }); const b = await ingest(s, {}, { apiKey: null });
  const ghost: TestSensor = { sensorId: 'WS-999', apiKey: 'sh_x', secret: 'ab'.repeat(32) }; const c = await ingest(ghost);
  assert.equal(a.status, 401); assert.deepEqual(a.body, b.body); assert.deepEqual(a.body, c.body);
  const ev = await db.securityEvent.findMany({ orderBy: { detectedAt: 'asc' } }); assert.ok(ev.every((e) => e.eventType === 'AUTHENTICATION_FAILURE')); assert.equal(ev[2]!.claimedSensorId, 'WS-999'); assert.equal(ev[2]!.sensorId, null);
});

test('S5: humidity=150 -> quarantined as a rule violation, ML skipped, never trusted, can never be approved', async () => {
  const r = await ingest(s, { humidity: 150 }); assert.equal(r.status, 202); assert.equal(r.body.decision, 'QUARANTINE'); assert.equal(ml.calls, 0);
  assert.deepEqual(await eventTypes(), ['RULE_VIOLATION']); const row = await db.telemetry.findUniqueOrThrow({ where: { id: r.body.telemetryId } });
  assert.equal(row.processingStatus, 'QUARANTINED'); assert.equal(row.anomalyStatus, 'UNKNOWN'); assert.equal(row.anomalyScore, null);
});

test('S6: unusual but physically possible weather -> FLAG for review with LOW severity; not described as an attack', async () => {
  ml.next = { anomalyScore: FLAG_SCORE, prediction: 'ANOMALY', explanation: 'pressure deviates -4.1σ from this sensor\'s typical value for this hour' };
  const r = await ingest(s, { pressure: 975, windSpeed: 18, rainfall: 9 }); assert.equal(r.body.decision, 'FLAG');
  const ev = await db.securityEvent.findFirstOrThrow(); assert.equal(ev.severity, 'LOW'); assert.ok(!/attack|spoof|malicious/i.test(ev.description));
});

test('ML outage fails safe: reading is quarantined (never accepted) and an ML_SERVICE_FAILURE event is raised', async () => {
  ml.down = true; const r = await ingest(s); assert.equal(r.status, 202); assert.equal(r.body.decision, 'QUARANTINE');
  assert.deepEqual(await eventTypes(), ['ML_SERVICE_FAILURE']); assert.equal((await db.telemetry.findFirstOrThrow()).processingStatus, 'QUARANTINED');
});

test('blocked and inactive sensors get 403; suspicious sensors are held for review even when readings look normal', async () => {
  await db.sensor.update({ where: { sensorId: 'WS-001' }, data: { status: 'BLOCKED' } });
  assert.equal((await ingest(s)).status, 403); assert.deepEqual(await eventTypes(), ['BLOCKED_SENSOR']);
  await db.sensor.update({ where: { sensorId: 'WS-001' }, data: { status: 'INACTIVE' } }); assert.equal((await ingest(s)).status, 403);
  await db.sensor.update({ where: { sensorId: 'WS-001' }, data: { status: 'SUSPICIOUS' } });
  const r = await ingest(s); assert.equal(r.status, 202); assert.equal(r.body.decision, 'FLAG');
});

test('stale or future timestamps -> 409 REPLAY_ATTACK and the sequence number is not burned', async () => {
  const old = new Date(Date.now() - 10 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z'); const future = new Date(Date.now() + 10 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  assert.equal((await ingest(s, {}, { ts: old })).status, 409); assert.equal((await ingest(s, {}, { ts: future })).status, 409);
  assert.deepEqual(await eventTypes(), ['REPLAY_ATTACK', 'REPLAY_ATTACK']); assert.equal(await db.replayRecord.count(), 0);
});

test('a client cannot smuggle in its own verdict or extra fields: strict schema -> 400, not stored', async () => {
  const r = await ingest(s, { anomalyScore: 0, decision: 'ACCEPT' }); assert.equal(r.status, 400); assert.equal(r.body.code, 'INVALID_PAYLOAD');
  assert.equal(await db.telemetry.count(), 0); assert.deepEqual(await eventTypes(), ['INVALID_TELEMETRY']);
  assert.equal((await ingest(s, { temperature: 'hot' })).status, 400);
});

test('malformed bodies and oversize bodies are rejected cleanly without a stack trace', async () => {
  const bad = await ingest(s, {}, { rawOverride: '{not json' }); assert.equal(bad.status, 400); assert.ok(!JSON.stringify(bad.body).includes('SyntaxError'));
  const big = await ingest(s, {}, { rawOverride: JSON.stringify({ pad: 'x'.repeat(40_000) }) }); assert.equal(big.status, 413);
});

test('responses to sensors never reveal scores, explanations, thresholds or credentials', async () => {
  ml.next = { anomalyScore: QUARANTINE_SCORE, prediction: 'ANOMALY', explanation: 'LEAK-CHECK-EXPLANATION' };
  const r = await ingest(s); const text = JSON.stringify(r.body);
  assert.ok(!/0\.9996|LEAK-CHECK|threshold|anomaly/i.test(text)); assert.ok(!text.includes(s.secret) && !text.includes(s.apiKey));
});

test('drift soft rule produces SENSOR_DRIFT event; regional corroboration downgrades moderate IF flag to ACCEPT', async () => {
  ml.next = {
    anomalyScore: 0.2,
    prediction: 'ANOMALY',
    ruleDetails: [{ rule: 'SENSOR_DRIFT', category: 'drift', severity: 'MEDIUM', hard: false, message: 'CUSUM drift' }],
    rulesTriggered: ['SENSOR_DRIFT'],
    driftActive: true,
  };
  const d = await ingest(s);
  assert.equal(d.status, 202);
  assert.equal(d.body.decision, 'FLAG');
  assert.deepEqual(await eventTypes(), ['SENSOR_DRIFT']);

  ml.next = { anomalyScore: 0.992, prediction: 'NORMAL', regionalCorroborated: true, neighboursUsed: 3 };
  const c = await ingest(s);
  assert.equal(c.status, 201);
  assert.equal(c.body.decision, 'ACCEPT');
});
