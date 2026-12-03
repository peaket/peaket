// PRF-175(BAT-012) 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) CS 건과 '시스템 잘못이 확인된 환불'(ADR-0106 결정 3, ADR-0400).
// purchase-svc가 POST /internal/v1/cs-cases로 보내는 모양(eventKey·kind·sourceId = 주문 ID·category = 과금 사건 종류·createdAt)을 그대로 쓴다.
// 기한 확인 4시간(벽시계)은 TICKET_NOT_ISSUED와 같은 [가정]이다(계획 docs/review/plans/BAT-011.md '잔여 2026-12-03').
// 실제 AppModule(메모리)에 승인 수명주기를 꽂고, purchase 주문 근거(approval-basis)만 짝 가짜(ApprovalLifecycleTargets를 satisfies)로 바꾼다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { ApprovalLifecycleDeps } from '../src/modules/approvals/index.js';
import { deadlinesOf, weekendOnlyCalendar } from '../src/modules/cases/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T01:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();
const PAYER = randomUUID();
const bases = new Map<string, { refundableAmount: number }>();

const targets = {
  async basis(_kind: string, targetRef: string) {
    const b = bases.get(targetRef);
    return b ? { targetAccountId: PAYER, orderId: targetRef, refundableAmount: b.refundableAmount, entryRecorded: false } : undefined;
  },
  async changed() {
    return 'OK' as const;
  },
} satisfies NonNullable<ApprovalLifecycleDeps['targets']>;

let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-charged-closed',
    module: AppModule.register({ memory: true, approvals: { lifecycle: { targets } } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

const open = (orderId: string, category = 'APPROVED', eventKey = randomUUID()) =>
  svc.http.inject({
    method: 'POST',
    url: '/internal/v1/cs-cases',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ eventKey, kind: 'CHARGED_ON_CLOSED_ORDER', sourceId: orderId, category, createdAt: new Date(NOW).toISOString() }),
  });
const post = (url: string, who: Record<string, string>, payload?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

describe('PRF-175 닫힌 주문 과금 CS 건', () => {
  test('P-T39 ④ PRF-175 ① ops가 CHARGED_ON_CLOSED_ORDER 건을 받아 열고, 같은 eventKey 재전송은 같은 건이다', async () => {
    const orderId = randomUUID();
    const eventKey = randomUUID();
    const first = await open(orderId, 'APPROVED', eventKey);
    expect(first.statusCode).toBe(202);
    const body = json(first);
    expect(body).toEqual({ accepted: true, caseId: expect.any(String) });
    expect(json(await open(orderId, 'APPROVED', eventKey))).toEqual({ accepted: true, caseId: body.caseId });

    const lead = identity.ops('cs_lead');
    const view = json(await get(`/v1/ops/cases/${body.caseId as string}`, lead));
    expect(view).toMatchObject({ kind: 'CHARGED_ON_CLOSED_ORDER', targetRef: orderId, category: 'APPROVED', status: 'OPEN', resultDueAt: new Date(NOW + 4 * HOUR).toISOString() });
  });

  test('P-T39 ④ PRF-175 ② 기한은 결과 칸 하나, 벽시계 4시간이다(영업일 달력과 무관)', () => {
    const friday = Date.parse('2026-12-04T14:30:00.000Z');
    const d = deadlinesOf({ kind: 'CHARGED_ON_CLOSED_ORDER', category: 'AWAITING_DEPOSIT', baseMs: friday }, weekendOnlyCalendar);
    expect(d).toEqual({ progressDueMs: null, resultDueMs: friday + 4 * HOUR });
  });

  test('P-T39 ④ PRF-175 ③ cs_lead의 시스템 잘못 환불은 주문 ID·남은 환급액으로 SYSTEM_FAULT_REFUND 승인(사유 코드 CHARGED_ON_CLOSED_ORDER)을 만들고 건을 해결한다', async () => {
    const orderId = randomUUID();
    bases.set(orderId, { refundableAmount: 77_000 });
    const caseId = json(await open(orderId)).caseId as string;
    const lead = identity.ops('cs_lead');
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, lead, { reason: '닫힌 주문에 승인이 늦게 와 과금됨' });
    expect(r.statusCode, r.payload).toBe(201);
    expect(json(r)).toMatchObject({ kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount: 77_000, reasonCode: 'CHARGED_ON_CLOSED_ORDER', status: 'PENDING_APPROVAL' });
    expect(json(await get(`/v1/ops/cases/${caseId}`, lead))).toMatchObject({ status: 'RESOLVED' });
  });

  test('P-T39 ④ PRF-175 ④ 다시 발권은 이 종류에 409이고, 남은 환급액이 0이면 시스템 잘못 환불도 409이며 건은 열린 채다', async () => {
    const orderId = randomUUID();
    bases.set(orderId, { refundableAmount: 0 });
    const caseId = json(await open(orderId)).caseId as string;
    const agent = identity.ops('cs_agent');
    const reissue = await post(`/v1/ops/cases/${caseId}/ticket-reissue`, agent);
    expect(reissue.statusCode).toBe(409);
    const lead = identity.ops('cs_lead');
    const nothing = await post(`/v1/ops/cases/${caseId}/system-refund`, lead, { reason: '환불' });
    expect(nothing.statusCode).toBe(409);
    expect(json(nothing).type).toContain('case-nothing-to-refund');
    expect(json(await get(`/v1/ops/cases/${caseId}`, lead))).toMatchObject({ status: 'OPEN' });
  });
});
