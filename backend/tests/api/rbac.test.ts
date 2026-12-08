import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import request from 'supertest';
import { app, as, createSensor, db, resetDb, seedUsers } from './helpers.js';

beforeEach(async () => { await resetDb(); await seedUsers(); });
after(async () => { await db.$disconnect(); });

const makeEvent = () => db.securityEvent.create({ data: { eventType: 'ANOMALOUS_TELEMETRY', severity: 'HIGH', description: 'test incident' } });

test('every protected endpoint rejects anonymous callers with 401', async () => {
  for (const url of ['/api/sensors', '/api/telemetry', '/api/events', '/api/quarantine', '/api/stats/overview', '/api/users', '/api/settings', '/api/audit', '/api/trusted-telemetry', '/api/analytics/model', '/api/simulator/status', '/api/forecast/trends'])
    assert.equal((await request(app).get(url)).status, 401, url);
});

test('GET access matrix: viewer / analyst / admin', async () => {
  const sim = 503;                                                         // simulator proxy: authorised but not configured in tests
  const matrix: [string, Record<string, number>][] = [
    ['/api/sensors', { VIEWER: 200, SECURITY_ANALYST: 200, ADMIN: 200 }], ['/api/telemetry', { VIEWER: 200, SECURITY_ANALYST: 200, ADMIN: 200 }],
    ['/api/events', { VIEWER: 200, SECURITY_ANALYST: 200, ADMIN: 200 }], ['/api/trusted-telemetry', { VIEWER: 200, SECURITY_ANALYST: 200, ADMIN: 200 }],
    ['/api/stats/overview', { VIEWER: 200, SECURITY_ANALYST: 200, ADMIN: 200 }], ['/api/forecast/trends', { VIEWER: 200, SECURITY_ANALYST: 200, ADMIN: 200 }],
    ['/api/quarantine', { VIEWER: 403, SECURITY_ANALYST: 200, ADMIN: 200 }], ['/api/analytics/model', { VIEWER: 403, SECURITY_ANALYST: 200, ADMIN: 200 }],
    ['/api/simulator/status', { VIEWER: 403, SECURITY_ANALYST: sim, ADMIN: sim }],
    ['/api/users', { VIEWER: 403, SECURITY_ANALYST: 403, ADMIN: 200 }], ['/api/settings', { VIEWER: 403, SECURITY_ANALYST: 403, ADMIN: 200 }], ['/api/audit', { VIEWER: 403, SECURITY_ANALYST: 403, ADMIN: 200 }],
  ];
  for (const role of ['VIEWER', 'SECURITY_ANALYST', 'ADMIN'] as const) {
    const s = await as(role);
    for (const [url, expected] of matrix) assert.equal((await s.get(url)).status, expected[role], `${role} GET ${url}`);
  }
});

test('SCENARIO 7: a viewer attempting to resolve an incident gets HTTP 403 and the incident is unchanged', async () => {
  const ev = await makeEvent(); const viewer = await as('VIEWER');
  const r = await viewer.post(`/api/events/${ev.id}/resolve`, { resolutionNotes: 'trying to close this' });
  assert.equal(r.status, 403); assert.equal(r.body.error, 'FORBIDDEN');
  assert.equal((await db.securityEvent.findUniqueOrThrow({ where: { id: ev.id } })).status, 'OPEN');
});

test('incident resolution is admin-only (analysts investigate but cannot resolve); notes are required', async () => {
  const ev = await makeEvent(); const analyst = await as('SECURITY_ANALYST'); const admin = await as('ADMIN');
  assert.equal((await analyst.post(`/api/events/${ev.id}/resolve`, { resolutionNotes: 'done' })).status, 403);
  assert.equal((await admin.post(`/api/events/${ev.id}/resolve`, {})).status, 400);
  const ok = await admin.post(`/api/events/${ev.id}/resolve`, { resolutionNotes: 'False alarm: neighbouring sensors agree' });
  assert.equal(ok.status, 200); assert.equal(ok.body.event.status, 'RESOLVED');
});

test('viewers cannot investigate, annotate, review quarantine, or control the simulator', async () => {
  const ev = await makeEvent(); const viewer = await as('VIEWER');
  for (const [url, body] of [[`/api/events/${ev.id}/investigate`, {}], [`/api/events/${ev.id}/notes`, { note: 'x' }], ['/api/quarantine/anything/approve', { notes: 'reason' }],
    ['/api/quarantine/anything/reject', { notes: 'reason' }], ['/api/simulator/start', {}], ['/api/simulator/scenario', { scenario: 'normal' }]] as [string, object][])
    assert.equal((await viewer.post(url, body)).status, 403, url);
});

test('sensor administration is admin-only; analysts may only mark a sensor suspicious', async () => {
  await createSensor('WS-001'); const viewer = await as('VIEWER'); const analyst = await as('SECURITY_ANALYST'); const admin = await as('ADMIN');
  const reg = { sensorId: 'WS-002', name: 'New', location: 'Roof' };
  assert.equal((await viewer.post('/api/sensors', reg)).status, 403); assert.equal((await analyst.post('/api/sensors', reg)).status, 403);
  for (const s of [viewer, analyst]) {
    assert.equal((await s.patch('/api/sensors/WS-001/status', { status: 'BLOCKED' })).status, 403);
    assert.equal((await s.post('/api/sensors/WS-001/rotate-credentials')).status, 403);
  }
  assert.equal((await viewer.post('/api/sensors/WS-001/mark-suspicious', { reason: 'odd readings' })).status, 403);
  const flagged = await analyst.post('/api/sensors/WS-001/mark-suspicious', { reason: 'readings disagree with neighbours' });
  assert.equal(flagged.status, 200); assert.equal(flagged.body.sensor.status, 'SUSPICIOUS');
  assert.equal((await db.securityEvent.count({ where: { eventType: 'SENSOR_FLAGGED', sensorId: 'WS-001' } })), 1);
  assert.equal((await admin.post('/api/sensors', reg)).status, 201);
});

test('user management is admin-only', async () => {
  const analyst = await as('SECURITY_ANALYST'); const viewer = await as('VIEWER');
  const body = { name: 'X', email: 'x@test.local', password: 'long-enough-password', role: 'VIEWER' };
  assert.equal((await analyst.post('/api/users', body)).status, 403); assert.equal((await viewer.post('/api/users', body)).status, 403);
  assert.equal((await analyst.del('/api/users/whatever')).status, 403);
});
