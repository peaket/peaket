// 돈을 움직이는 관제 쓰기 경로는 본문보다 역할을 먼저 본다(ASVS v5.0.0-8.2.1·16.3.2, docs/security/authz-matrix.md §2 7).
// 본문을 먼저 보면 권한 없는 계정이 400을 받아, 막힌 시도가 403 요청 줄로 남지 않는다. 실제 Fastify 경로로 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity, quiet } from './support.js';

const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  svc = await createService({ name: 'ops-svc', module: AppModule.register({ memory: true }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: Date.parse('2026-12-24T06:00:00.000Z') }), logDestination: quiet(), adminAuthz: identity });
}, 120_000);
afterAll(async () => {
  await svc?.close();
});

const ID = '0194f065-0000-7000-8000-000000000001';
const ROUTES = [
  ['/v1/ops/payout-batches', 'operator'],
  [`/v1/ops/receivables/${ID}/guarantee-collections`, 'commander'],
  [`/v1/ops/receivables/${ID}/billing`, 'commander'],
  [`/v1/ops/receivables/${ID}/collections`, 'commander'],
  [`/v1/ops/receivables/${ID}/write-offs`, 'commander'],
  [`/v1/ops/payout-batches/${ID}/portone-execution`, 'operator'],
  [`/v1/ops/settlements/${ID}/dispute-dismissal`, 'cs_lead'],
  ['/v1/ops/event-cancellations', 'commander'],
  [`/v1/ops/event-cancellations/${ID}/judgement`, 'commander'],
  [`/v1/ops/event-cancellations/${ID}/rejections`, 'commander'],
  [`/v1/ops/event-cancellations/${ID}/pauses`, 'commander'],
  [`/v1/ops/event-cancellations/${ID}/resumptions`, 'commander'],
] as const;

describe('돈을 움직이는 관제 쓰기 경로의 역할', () => {
  test.each(ROUTES)('J-T27 R-T22 [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-16.3.2] %s는 본문이 틀려도 권한 없는 역할에 403이고, %s에게만 400이다', async (url, allowed) => {
    const post = (role: 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead') =>
      svc.http.inject({ method: 'POST', url, headers: { ...identity.ops(role), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify({ wrong: true }) });
    for (const role of ['viewer', 'cs_agent'] as const) expect({ role, code: (await post(role)).statusCode }).toEqual({ role, code: 403 });
    expect((await post(allowed)).statusCode).toBe(400);
  });
});
