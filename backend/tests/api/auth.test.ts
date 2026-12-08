import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import request from 'supertest';
import { app, as, db, EMAILS, H, PASSWORDS, resetDb, seedUsers } from './helpers.js';

before(async () => { await resetDb(); await seedUsers(); });
after(async () => { await db.$disconnect(); });

test('login sets an httpOnly SameSite=Strict session cookie and never returns the password hash', async () => {
  const r = await request(app).post('/api/auth/login').set(H).send({ email: EMAILS.ADMIN, password: PASSWORDS.ADMIN });
  assert.equal(r.status, 200); assert.equal(r.body.user.role, 'ADMIN'); assert.ok(!JSON.stringify(r.body).includes('passwordHash'));
  const cookie = String(r.headers['set-cookie']); assert.match(cookie, /sh_token=/); assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Strict/i);
});
test('wrong password and unknown email are indistinguishable (no user enumeration)', async () => {
  const a = await request(app).post('/api/auth/login').set(H).send({ email: EMAILS.ADMIN, password: 'wrong-password-123' });
  const b = await request(app).post('/api/auth/login').set(H).send({ email: 'nobody@test.local', password: 'wrong-password-123' });
  assert.equal(a.status, 401); assert.equal(b.status, 401); assert.deepEqual(a.body, b.body); assert.equal(a.body.error, 'INVALID_CREDENTIALS');
});
test('failed logins are written to the audit log (and successful ones too)', async () => {
  await request(app).post('/api/auth/login').set(H).send({ email: EMAILS.VIEWER, password: 'nope-nope-nope' });
  await request(app).post('/api/auth/login').set(H).send({ email: EMAILS.VIEWER, password: PASSWORDS.VIEWER });
  const actions = (await db.auditLog.findMany({ select: { action: true } })).map((x) => x.action);
  assert.ok(actions.includes('LOGIN_FAILED')); assert.ok(actions.includes('LOGIN'));
});
test('CSRF defences: missing custom header and foreign Origin are both rejected before any work is done', async () => {
  const noHeader = await request(app).post('/api/auth/login').send({ email: EMAILS.ADMIN, password: PASSWORDS.ADMIN });
  assert.equal(noHeader.status, 403); assert.equal(noHeader.body.error, 'CSRF');
  const evil = await request(app).post('/api/auth/login').set(H).set('Origin', 'http://evil.example').send({ email: EMAILS.ADMIN, password: PASSWORDS.ADMIN });
  assert.equal(evil.status, 403); assert.equal(evil.body.message, 'origin not allowed');
  const ok = await request(app).post('/api/auth/login').set(H).set('Origin', 'http://localhost:5173').send({ email: EMAILS.ADMIN, password: PASSWORDS.ADMIN });
  assert.equal(ok.status, 200);
});
test('login body is validated strictly', async () => {
  const r = await request(app).post('/api/auth/login').set(H).send({ email: EMAILS.ADMIN, password: PASSWORDS.ADMIN, isAdmin: true });
  assert.equal(r.status, 400); assert.equal(r.body.error, 'VALIDATION');
  assert.equal((await request(app).post('/api/auth/login').set(H).send({ email: 'not-an-email', password: 'x' })).status, 400);
});
test('/auth/me: requires a session; garbage or tampered tokens are rejected', async () => {
  assert.equal((await request(app).get('/api/auth/me')).status, 401);
  assert.equal((await request(app).get('/api/auth/me').set('Cookie', 'sh_token=garbage')).status, 401);
  const admin = await as('ADMIN'); const me = await admin.get('/api/auth/me'); assert.equal(me.status, 200); assert.equal(me.body.user.email, EMAILS.ADMIN);
});
test('logout ends the session', async () => {
  const s = await as('VIEWER'); assert.equal((await s.get('/api/auth/me')).status, 200);
  assert.equal((await s.post('/api/auth/logout')).status, 204); assert.equal((await s.get('/api/auth/me')).status, 401);
});
test('role changes and account deletion take effect immediately (role is re-read on every request)', async () => {
  const analyst = await as('SECURITY_ANALYST'); assert.equal((await analyst.get('/api/quarantine')).status, 200);
  await db.user.update({ where: { email: EMAILS.SECURITY_ANALYST }, data: { role: 'VIEWER' } });
  assert.equal((await analyst.get('/api/quarantine')).status, 403);
  await db.user.update({ where: { email: EMAILS.SECURITY_ANALYST }, data: { role: 'SECURITY_ANALYST' } });
  const viewer = await as('VIEWER'); await db.user.delete({ where: { email: EMAILS.VIEWER } });
  assert.equal((await viewer.get('/api/auth/me')).status, 401);
});
test('forgot-password is an honest placeholder, not a fake success', async () => {
  const r = await request(app).post('/api/auth/forgot-password').set(H).send({ email: EMAILS.ADMIN });
  assert.equal(r.status, 501); assert.equal(r.body.error, 'NOT_CONFIGURED');
});
test('unknown routes return a JSON 404 without internals', async () => {
  const r = await request(app).get('/api/does-not-exist'); assert.equal(r.status, 404); assert.ok(!JSON.stringify(r.body).includes('Cannot GET'));
});
