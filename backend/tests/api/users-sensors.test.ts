import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import request from 'supertest';
import { app, as, db, EMAILS, H, ingest, resetDb, seedUsers, type TestSensor } from './helpers.js';

beforeEach(async () => { await resetDb(); await seedUsers(); });
after(async () => { await db.$disconnect(); });

test('admin creates users: password policy, duplicate email, no hash returned, new user can log in', async () => {
  const admin = await as('ADMIN'); const body = { name: 'New Analyst', email: 'New.Analyst@Test.Local', password: 'a-long-enough-password', role: 'SECURITY_ANALYST' };
  const r = await admin.post('/api/users', body); assert.equal(r.status, 201); assert.equal(r.body.user.email, 'new.analyst@test.local'); assert.ok(!JSON.stringify(r.body).match(/passwordHash|a-long-enough/));
  assert.equal((await admin.post('/api/users', body)).status, 409);
  assert.equal((await admin.post('/api/users', { ...body, email: 'x@test.local', password: 'short' })).status, 400);
  assert.equal((await admin.post('/api/users', { ...body, email: 'y@test.local', role: 'ROOT' })).status, 400);
  assert.equal((await request(app).post('/api/auth/login').set(H).send({ email: 'new.analyst@test.local', password: 'a-long-enough-password' })).status, 200);
  assert.ok((await db.user.findUniqueOrThrow({ where: { email: 'new.analyst@test.local' } })).passwordHash.startsWith('$2'));      // bcrypt
  assert.ok(!JSON.stringify((await admin.get('/api/users')).body).includes('passwordHash'));
  assert.ok((await db.auditLog.count({ where: { action: 'USER_CREATED' } })) >= 1);
});

test('the last administrator cannot be demoted or deleted, and nobody can delete themselves', async () => {
  const admin = await as('ADMIN'); const me = await db.user.findUniqueOrThrow({ where: { email: EMAILS.ADMIN } });
  const demote = await admin.patch(`/api/users/${me.id}`, { role: 'VIEWER' }); assert.equal(demote.status, 409); assert.equal(demote.body.error, 'LAST_ADMIN');
  assert.equal((await admin.del(`/api/users/${me.id}`)).status, 409);
  const viewer = await db.user.findUniqueOrThrow({ where: { email: EMAILS.VIEWER } }); assert.equal((await admin.patch(`/api/users/${viewer.id}`, { role: 'SECURITY_ANALYST' })).status, 200);
  assert.equal((await admin.del(`/api/users/${viewer.id}`)).status, 204); assert.equal((await admin.del(`/api/users/${viewer.id}`)).status, 404);
});

test('sensor registration returns credentials once; nothing secret is ever listed or stored in plain text', async () => {
  const admin = await as('ADMIN'); const r = await admin.post('/api/sensors', { sensorId: 'WS-010', name: 'Roof', location: 'North' });
  assert.equal(r.status, 201); const { apiKey, secret } = r.body.credentials; assert.ok(apiKey.startsWith('sh_') && secret.length === 64);
  const stored = await db.sensor.findUniqueOrThrow({ where: { sensorId: 'WS-010' } });
  assert.notEqual(stored.apiKeyHash, apiKey); assert.equal(stored.apiKeyHash.length, 64); assert.ok(stored.secretKey.startsWith('v1:')); assert.ok(!stored.secretKey.includes(secret));
  for (const url of ['/api/sensors', '/api/sensors/WS-010']) { const t = JSON.stringify((await admin.get(url)).body); assert.ok(!/apiKeyHash|secretKey/.test(t) && !t.includes(apiKey) && !t.includes(secret), url); }
  assert.equal((await admin.post('/api/sensors', { sensorId: 'WS-010', name: 'Dup', location: 'x' })).status, 409);
  assert.equal((await admin.post('/api/sensors', { sensorId: 'bad id!', name: 'x', location: 'x' })).status, 400);
  assert.equal((await admin.post('/api/sensors', { sensorId: 'WS-011', name: 'x', location: 'x', latitude: 200 })).status, 400);
  assert.equal((await admin.get('/api/sensors/NOPE')).status, 404);
  const good = await ingest({ sensorId: 'WS-010', apiKey, secret }); assert.equal(good.status, 201);                          // the issued credentials really work
});

test('rotating credentials invalidates the old pair immediately and returns a working new pair', async () => {
  const admin = await as('ADMIN'); const reg = await admin.post('/api/sensors', { sensorId: 'WS-020', name: 'Roof', location: 'x' }); const old: TestSensor = { sensorId: 'WS-020', ...reg.body.credentials };
  assert.equal((await ingest(old)).status, 201);
  const rot = await admin.post('/api/sensors/WS-020/rotate-credentials'); assert.equal(rot.status, 200); const fresh: TestSensor = { sensorId: 'WS-020', ...rot.body.credentials };
  assert.equal((await ingest(old)).status, 401); assert.equal((await ingest({ ...old, apiKey: fresh.apiKey })).status, 401);                // new key + old secret also fails
  assert.equal((await ingest(fresh)).status, 201); assert.ok(await db.auditLog.findFirst({ where: { action: 'SENSOR_CREDENTIALS_ROTATED', targetId: 'WS-020' } }));
});

test('status changes take effect on the next reading and are audited: block, reactivate', async () => {
  const admin = await as('ADMIN'); const reg = await admin.post('/api/sensors', { sensorId: 'WS-030', name: 'Roof', location: 'x' }); const t: TestSensor = { sensorId: 'WS-030', ...reg.body.credentials };
  assert.equal((await admin.patch('/api/sensors/WS-030/status', { status: 'BLOCKED', reason: 'spoofed readings' })).status, 200); assert.equal((await ingest(t)).status, 403);
  assert.equal((await admin.patch('/api/sensors/WS-030/status', { status: 'SUSPICIOUS' })).status, 400);                                   // only set via mark-suspicious
  assert.equal((await admin.patch('/api/sensors/WS-030/status', { status: 'ACTIVE' })).status, 200); assert.equal((await ingest(t)).status, 201);
  const audits = await db.auditLog.findMany({ where: { action: 'SENSOR_STATUS_CHANGED' }, orderBy: { createdAt: 'asc' } }); assert.equal(audits.length, 2); assert.equal((audits[0]!.details as { reason: string }).reason, 'spoofed readings');
});

test('sensor list reports telemetry and anomaly counts; overview KPIs reflect real data', async () => {
  const admin = await as('ADMIN'); const reg = await admin.post('/api/sensors', { sensorId: 'WS-040', name: 'Roof', location: 'x' }); const t: TestSensor = { sensorId: 'WS-040', ...reg.body.credentials };
  await ingest(t); await ingest(t); await ingest(t, { humidity: 150 });
  const list = await admin.get('/api/sensors'); const row = list.body.sensors.find((x: { sensorId: string }) => x.sensorId === 'WS-040'); assert.equal(row.telemetryCount, 3); assert.equal(row.anomalyCount, 1);
  const ov = await admin.get('/api/stats/overview'); assert.equal(ov.status, 200); assert.equal(ov.body.kpis.totalSensors, 1); assert.equal(ov.body.kpis.totalTelemetry, 3); assert.equal(ov.body.kpis.trustedReadings, 2); assert.equal(ov.body.kpis.anomaliesDetected, 1);
  assert.equal(ov.body.incidentsBySeverity.length, 4); assert.ok(ov.body.telemetryVolume.length >= 1);
});

test('settings expose configuration but never secrets; audit log records administrative actions', async () => {
  const admin = await as('ADMIN'); const set = JSON.stringify((await admin.get('/api/settings')).body);
  assert.ok(!/JWT_SECRET|test-jwt-secret|SENSOR_SECRET|passwordHash/.test(set)); assert.match(set, /flagThreshold/);
  await admin.post('/api/sensors', { sensorId: 'WS-050', name: 'Roof', location: 'x' });
  const audit = await admin.get('/api/audit?action=SENSOR_REGISTERED'); assert.equal(audit.status, 200); assert.equal(audit.body.total, 1); assert.equal((await admin.get('/api/audit?bogus=1')).status, 400);
});
