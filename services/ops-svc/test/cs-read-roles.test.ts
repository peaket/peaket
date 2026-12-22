// CS 담당자의 읽기 권한(정본 docs/planning/03 §3 '불변 감사 로그·인시던트 리플레이'·'실시간 관제 대시보드' 행: CS 담당자 R).
// 감사 화면(SCR-031)이 읽는 명령 목록·체크포인트와 대시보드의 경보 목록은 CS도 읽고, 명령 상세·내기·체크포인트 만들기·검증 묶음은 그대로 403이다(ASVS 8.2.1).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-22T03:00:00.000Z');
const ID = '0194b197-0000-7000-8000-000000000001';

describe('CS 담당자의 감사·경보 읽기 권한', () => {
  const identity = new FakeIdentity();
  let svc: Awaited<ReturnType<typeof createService>>;
  const call = (method: 'GET' | 'POST', url: string, role: Parameters<FakeIdentity['ops']>[0], payload?: Record<string, unknown>) =>
    svc.http.inject({ method, url, headers: { ...identity.ops(role), ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    svc = await createService({
      name: 'ops-svc-cs-read',
      module: AppModule.register({ memory: true, nowMs: NOW }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
  });
  afterAll(async () => {
    await svc?.close();
  });

  test('FR-031 FR-029 cs_agent·cs_lead는 명령 목록·감사 체크포인트 목록·경보 목록을 읽는다', async () => {
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      for (const url of ['/v1/ops/commands?limit=100', '/v1/ops/audit-checkpoints?limit=20', '/v1/ops/alerts']) {
        expect((await call('GET', url, role)).statusCode, `${role} ${url}`).toBe(200);
      }
      // 권한은 지나고 없는 체크포인트라 404다(403이 아니다)
      expect((await call('GET', `/v1/ops/audit-checkpoints/${ID}/verification`, role)).statusCode).toBe(404);
    }
  });

  test('FR-030 cs_agent·cs_lead는 명령 상세·명령 내기·체크포인트 만들기·검증 묶음을 부를 수 없다', async () => {
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      expect((await call('GET', `/v1/ops/commands/${ID}`, role)).statusCode).toBe(403);
      expect((await call('POST', '/v1/ops/commands', role, { type: 'KILL_SWITCH', reason: 'x', params: {} })).statusCode).toBe(403);
      expect((await call('POST', '/v1/ops/audit-checkpoints', role, { reason: 'x' })).statusCode).toBe(403);
      expect((await call('POST', `/v1/ops/audit-checkpoints/${ID}/verification-bundles`, role, { seq: 1, reason: 'x' })).statusCode).toBe(403);
    }
  });
});
