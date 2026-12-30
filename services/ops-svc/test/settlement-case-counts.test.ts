// 정산 건의 종류별 열린 수(openapi getOpsSettlementCaseCounts, SCR-049, ADR-0679).
// 진짜: ops-svc 조립(메모리)과 CS 처리함 저장소, 권한 가드. PostgreSQL 쪽 셈은 test-int/cs-cases.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { CsCaseKit, CsCaseKind } from '../src/modules/cases/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;
let kit: CsCaseKit;

beforeAll(async () => {
  svc = await createService({ name: 'ops-svc', module: AppModule.register({ memory: true }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW }), logDestination: quiet(), adminAuthz: identity });
  kit = svc.app.get<CsCaseKit>(Symbol.for('peaket.ops.cs-case-kit'));
});
afterAll(async () => {
  await svc.close();
});

const receive = (kind: CsCaseKind) => kit.receive.handle({ eventKey: randomUUID(), kind, sourceId: randomUUID(), category: 'TEST', createdAt: new Date(NOW).toISOString() }, NOW);
const get = (role: Parameters<FakeIdentity['ops']>[0]) => svc.http.inject({ method: 'GET', url: '/v1/ops/settlement-case-counts', headers: identity.ops(role) });

test('SCR-049 정산 건 수 ④ 정산 건만 종류마다 세고, 0건인 종류도 준다. 다른 건과 해결한 건은 세지 않는다', async () => {
  await receive('PAYOUT_FAILED');
  await receive('PAYOUT_FAILED');
  await receive('REFUND_FAILED');
  const open = await kit.store.list({ statuses: ['OPEN'], kinds: ['PAYOUT_FAILED'], limit: 10 });
  await receive('PAYOUT_DELAYED');
  const [delayed] = await kit.store.list({ statuses: ['OPEN'], kinds: ['PAYOUT_DELAYED'], limit: 1 });
  await kit.store.update({ ...delayed!, status: 'RESOLVED', version: delayed!.version + 1 }, delayed!.version);
  expect(open).toHaveLength(2);
  const res = await get('viewer');
  expect(res.statusCode).toBe(200);
  const { items } = res.json<{ items: { kind: string; openCount: number }[] }>();
  expect(Object.fromEntries(items.map((i) => [i.kind, i.openCount]))).toEqual({ SELLER_KYC_REQUIRED: 0, PAYOUT_ERROR: 0, PAYOUT_FAILED: 2, PAYOUT_DELAYED: 0, PORTONE_PAYOUT_EXECUTION: 0, PORTONE_LEDGER_MISMATCH: 0, PG_BALANCE_MISMATCH: 0 });
});

test('SCR-049 정산 건 수 ⑤ ASVS-8.2.1 정산 화면을 쓰지 않는 CS 두 역할은 403이다', async () => {
  for (const role of ['cs_agent', 'cs_lead'] as const) expect((await get(role)).statusCode, role).toBe(403);
  for (const role of ['operator', 'commander'] as const) expect((await get(role)).statusCode, role).toBe(200);
});
