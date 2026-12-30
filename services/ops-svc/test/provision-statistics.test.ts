// 기관에 제공한 자료의 반기 현황(openapi getOpsProvisionStatistics, SCR-032 ⑥, FR-034, ADR-0679).
// 진짜: ComplianceModule 조립과 권한 가드, 메모리 저장소. PostgreSQL 쪽 셈은 test-int/compliance-records.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ComplianceModule, MemoryComplianceRecords, type DataRequestRecord, type ProvisionLedgerRecord } from '../src/modules/compliance/index.js';
import { FakeIdentity, quiet } from './support.js';

const identity = new FakeIdentity();
const records = new MemoryComplianceRecords();
let svc: Awaited<ReturnType<typeof createService>>;

@Module({})
class Root {}

/** 그 때 그 기관에 제출한 요청 하나 */
async function submitted(kind: DataRequestRecord['kind'], agencyName: string, submittedAt: string, subjects = 1): Promise<void> {
  const requestId = randomUUID();
  // 셈이 읽는 칸만 뜻이 있다
  await records.insertDataRequest({ requestId, kind, agencyName, subjects: Array.from({ length: subjects }, () => ({ kind: 'ACCOUNT_ID', value: '피의자-비밀' })), dataItems: ['BOOKINGS'], checklist: {} } as unknown as DataRequestRecord); // type-escape: 나머지 칸은 이 셈이 읽지 않는다 SCR-032
  records.ledgers.set(requestId, { requestId, submittedAtMs: Date.parse(submittedAt) } as unknown as ProvisionLedgerRecord); // type-escape: 위와 같다 SCR-032
}
const get = (half: string, role: Parameters<FakeIdentity['ops']>[0] = 'operator') => svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/provision-statistics/${half}`, headers: identity.ops(role) });

beforeAll(async () => {
  svc = await createService({ name: 'ops-svc-provision', module: { module: Root, imports: [ComplianceModule.register({ storage: 'memory', records })] }, env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: Date.parse('2027-01-10T00:00:00Z') }), logDestination: quiet(), adminAuthz: identity });
  await submitted('CDR', '서울경찰청', '2026-07-01T00:00:00+09:00', 2);
  await submitted('CDR', '서울경찰청', '2026-12-31T23:59:59+09:00');
  await submitted('SUBSCRIBER', '서울경찰청', '2026-10-01T00:00:00+09:00');
  await submitted('CDR', '부산지방검찰청', '2026-10-01T00:00:00+09:00');
  await submitted('CDR', '서울경찰청', '2026-06-30T23:59:59+09:00');
  await submitted('CDR', '서울경찰청', '2027-01-01T00:00:00+09:00');
});
afterAll(async () => {
  await svc.close();
});

test('SCR-032 ⑥-3 한국 시각 반기 안에 제출한 것만 종류와 기관마다 세고, 대상자 값은 싣지 않는다', async () => {
  const res = await get('2026-H2');
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    halfYear: '2026-H2',
    from: '2026-06-30T15:00:00.000Z',
    to: '2026-12-31T15:00:00.000Z',
    items: [
      { kind: 'CDR', agencyName: '부산지방검찰청', documents: 1, subjects: 1 },
      { kind: 'CDR', agencyName: '서울경찰청', documents: 2, subjects: 3 },
      { kind: 'SUBSCRIBER', agencyName: '서울경찰청', documents: 1, subjects: 1 },
    ],
  });
  expect(res.payload).not.toContain('피의자-비밀');
  expect((await get('2026-H1')).json<{ items: unknown[] }>().items).toHaveLength(1);
});

test('SCR-032 ⑥-4 ASVS-8.2.1 운영자와 총괄 책임자만 보고, 반기 모양이 틀리면 400이다', async () => {
  for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) expect((await get('2026-H2', role)).statusCode, role).toBe(403);
  for (const half of ['2026-H3', '2026', 'H2-2026']) expect((await get(half)).statusCode, half).toBe(400);
});
