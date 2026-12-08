/** HTTP-level test harness: the REAL Express app + REAL Prisma/PostgreSQL. Only the ML service is stubbed (controllable).
 *  Requires DATABASE_URL pointing at a throw-away database with migrations applied (see docker-compose.test.yml). */
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createPrisma } from '../../src/db.js';
import { NoopForwarder } from '../../src/services/forwarder.js';
import { MlUnavailableError, type MlClient } from '../../src/services/ports.js';
import { PrismaIngestRepo } from '../../src/services/prismaRepo.js';
import { canonicalString, encryptSecret, generateApiKey, generateSecret, hashApiKey, signCanonical } from '../../src/utils/crypto.js';
import type { MlResult, Role } from '../../src/types.js';

export const H = { 'X-Requested-With': 'SecureHeat' };                   // the CSRF header every browser request carries
export const PASSWORDS: Record<Role, string> = { ADMIN: 'Admin-pass-12345', SECURITY_ANALYST: 'Analyst-pass-12345', VIEWER: 'Viewer-pass-12345' };
export const EMAILS: Record<Role, string> = { ADMIN: 'admin@test.local', SECURITY_ANALYST: 'analyst@test.local', VIEWER: 'viewer@test.local' };

export const config = loadConfig({
  ...process.env, NODE_ENV: 'test', JWT_SECRET: 'test-jwt-secret-'.padEnd(48, 'x'), SENSOR_SECRET_ENC_KEY: Buffer.alloc(32, 9).toString('base64'),
  CORS_ORIGIN: 'http://localhost:5173', TIMESTAMP_WINDOW_SECONDS: '120', RATE_LIMIT_MAX: '100000', AUTH_RATE_LIMIT_MAX: '100000', INGEST_RATE_LIMIT_MAX: '100000',
});
export const db = createPrisma();

export class ControllableMl implements MlClient {
  calls = 0; down = false; next: Partial<MlResult> = {};
  reset() { this.calls = 0; this.down = false; this.next = {}; }
  async predict(): Promise<MlResult> {
    this.calls++; if (this.down) throw new MlUnavailableError('connection refused');
    return {
      anomalyScore: 0.3, prediction: 'NORMAL', mlSeverity: 'NONE', rulesTriggered: [], ruleDetails: [],
      hardRuleViolation: false, explanation: 'consistent with normal behaviour',
      supervisedProbability: null, supervisedModel: null, regionalCorroborated: false, neighboursUsed: 0, driftActive: false,
      ...this.next,
    };
  }
}
export const ml = new ControllableMl();
export const app = createApp(db, config, { repo: new PrismaIngestRepo(db), ml, forwarder: new NoopForwarder(), config });

export async function resetDb(): Promise<void> {
  await db.$executeRawUnsafe('TRUNCATE "AuditLog","SecurityEvent","Telemetry","ReplayRecord","ModelMetrics","Sensor","User" RESTART IDENTITY CASCADE');
  ml.reset();
}
export async function seedUsers(): Promise<Record<Role, { id: string }>> {
  const out = {} as Record<Role, { id: string }>;
  for (const role of Object.keys(EMAILS) as Role[]) {
    out[role] = await db.user.create({ select: { id: true }, data: { name: `${role} user`, email: EMAILS[role], role, passwordHash: bcrypt.hashSync(PASSWORDS[role], 4) } });
  }
  return out;
}

/** Logged-in session (cookie jar) with the CSRF header applied automatically to state-changing calls. */
export async function as(role: Role) {
  const a = request.agent(app);
  await a.post('/api/auth/login').set(H).send({ email: EMAILS[role], password: PASSWORDS[role] }).expect(200);
  return { get: (u: string) => a.get(u), post: (u: string, b: object = {}) => a.post(u).set(H).send(b), patch: (u: string, b: object = {}) => a.patch(u).set(H).send(b), del: (u: string) => a.delete(u).set(H) };
}

export interface TestSensor { sensorId: string; apiKey: string; secret: string }
export async function createSensor(sensorId = 'WS-001', status: 'ACTIVE' | 'INACTIVE' | 'SUSPICIOUS' | 'BLOCKED' = 'ACTIVE'): Promise<TestSensor> {
  const apiKey = generateApiKey(), secret = generateSecret();
  await db.sensor.create({ data: { sensorId, name: `Station ${sensorId}`, location: 'Test roof', status, apiKeyHash: hashApiKey(apiKey), secretKey: encryptSecret(secret, config.sensorSecretEncKey) } });
  return { sensorId, apiKey, secret };
}

let seqCounter = 1000;
export const nextSeq = () => ++seqCounter;
const BASE = { temperature: 22, humidity: 60, pressure: 1012, windSpeed: 4, windDirection: 180, rainfall: 0, solarRadiation: 300 };
export interface SendOpts { seq?: number; ts?: string; apiKey?: string | null; secret?: string; badSignature?: boolean; rawOverride?: string }

/** POST a correctly signed reading (or a deliberately broken one) to the real ingestion endpoint. */
export function ingest(s: TestSensor, over: Record<string, unknown> = {}, o: SendOpts = {}) {
  const sequenceNumber = o.seq ?? nextSeq(); const timestamp = o.ts ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const raw = o.rawOverride ?? JSON.stringify({ sensorId: s.sensorId, timestamp, sequenceNumber, ...BASE, ...over });
  const sig = o.badSignature ? 'f'.repeat(64) : signCanonical(o.secret ?? s.secret, canonicalString(s.sensorId, timestamp, sequenceNumber, raw));
  const r = request(app).post('/api/telemetry/ingest').set('Content-Type', 'application/json');
  if (o.apiKey !== null) r.set('X-API-Key', o.apiKey ?? s.apiKey);
  return r.set('X-Signature', sig).send(raw);
}
export const FLAG_SCORE = 0.992, QUARANTINE_SCORE = 0.9996;
