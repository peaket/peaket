// PRF-175-FIX FX-01·FX-02(①②)·FX-03·FX-07(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §4).
// 건에서 만드는 '시스템 잘못이 확인된 환불'(SYSTEM_FAULT_REFUND)은 건마다 승인 업무 하나다(ADR-0423 결정 1): 해결된 건의 다시 요청, 두 요청의 겨룸,
// 승인 저장 뒤 건 해결 쓰기 실패의 다시 누름 모두 승인은 하나이고, 승인 ID는 건에서 고정한 UUID 버전 8이다. 건 경로의 요청 역할은 실제 역할로 남는다(결정 4).
// 정본: docs/features/transfer-refund.md §3.2(시스템 잘못 환불: 요청 cs_agent, 승인 cs_lead 1인)·§7.1 첫 구현('해결된 건은 다시 고치지 못한다(409)')·§7.2('승인 ID가 멱등키'),
// ADR-0400 결정 4, ADR-0423 결정 1·4, openapi createOpsCaseSystemRefund(201·403·404·409). FX-01·FX-02의 첫 시험은 PRF-175 '넘길 결함' 1·2의 재현 본문이다.
// 조립: 실제 AppModule(메모리)에 승인 수명주기를 꽂고 purchase 주문 근거(targets)·실행(executors)만 포트를 satisfies한 기록 대역으로 바꾼다(cs-charged-closed-case.test.ts와 같은 꼴).
// 장애 주입은 저장소 어댑터 경계에서만 한다: MemoryCsCaseStore.prototype.update·MemoryApprovalLifecycleStore.prototype.insert가 한 번 DB 연결 오류를 던진다(업무 로직은 진짜).
// 시험 리뷰 반영(review-fix): TR-04 승인 저장 충돌(23505·approval_request_pkey) 가드를 따로 가르는 결정적 시험(FX-02 세부 5~7), TR-05 확인 차례 표(FX-01 세부 5).
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalLifecycle, type ApprovalLifecycleDeps } from '../src/modules/approvals/index.js';
import { MemoryApprovalLifecycleStore } from '../src/modules/approvals/adapters/memory-lifecycle-store.js';
import { MemoryCsCaseStore } from '../src/modules/cases/index.js';
import type { ApprovalReauthVerifier, ReauthAct } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-04T01:00:00.000Z');
const identity = new FakeIdentity();
const PAYER = randomUUID();
/** 주문 ID → 남은 환급액(purchase 승인 근거의 refundableAmount) */
const bases = new Map<string, number>();
/** purchase 주문 근거를 읽은 대상(호출마다 하나) */
const basisCalls: string[] = [];

const targets = {
  async basis(_kind: string, targetRef: string) {
    basisCalls.push(targetRef);
    const refundableAmount = bases.get(targetRef);
    return refundableAmount === undefined ? undefined : { targetAccountId: PAYER, orderId: targetRef, refundableAmount, entryRecorded: false };
  },
  async changed() {
    return 'OK' as const;
  },
} satisfies NonNullable<ApprovalLifecycleDeps['targets']>;

type Executors = NonNullable<ApprovalLifecycleDeps['executors']>;
/** 승인 뒤 실행 호출(purchase ApprovalRefunds 경계) */
const refundCalls: Parameters<Executors['refund']>[0][] = [];
const executors = {
  async refund(i: Parameters<Executors['refund']>[0]) {
    refundCalls.push(i);
    // purchase ApprovalRefunds는 첫 취소 행 ID로 승인 ID를 쓰고 남은 환급액 전액을 답한다(test-int/approval-refund.int.test.ts R-T26 ①)
    return { status: 'REFUNDED' as const, cancellationId: i.approvalId, refundAmount: i.amount };
  },
  async reclaim(): ReturnType<Executors['reclaim']> {
    throw new Error('이 시험은 양도 회수를 부르지 않는다');
  },
} satisfies Executors;

/** 승인 재인증 대역: 정한 토큰이면 그 세션의 계정이 다시 인증한 것으로 답한다(approval-lifecycle-http.test.ts의 TestReauth와 같은 꼴) */
const reauthSessions = new Map<string, string>();
class TestReauth implements ApprovalReauthVerifier {
  async verify(token: string | undefined, o: { sessionId: string; act: ReauthAct }): Promise<{ accountId: string; factors: string[] }> {
    if (token !== 'approval-token' || o.act !== 'APPROVAL') throw Object.assign(new Error('reauth-required'), { type: 'reauth-required', status: 403 });
    return { accountId: reauthSessions.get(o.sessionId) ?? '', factors: ['password', 'totp'] };
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-prf175fix-system-refund',
    module: AppModule.register({ memory: true, approvals: { reauth: new TestReauth(), lifecycle: { targets, executors } } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

type RefundableKind = 'CHARGED_ON_CLOSED_ORDER' | 'TICKET_NOT_ISSUED';
/** 건 종류마다 purchase가 보내는 category(payment §2 '닫힌 주문에 과금'은 과금 사건 종류, '`TICKET_NOT_ISSUED` 건 생산'은 DEADLINE_EXCEEDED·AUTO_RETRY_STOPPED) */
const CATEGORY: Record<RefundableKind, string> = { CHARGED_ON_CLOSED_ORDER: 'APPROVED', TICKET_NOT_ISSUED: 'DEADLINE_EXCEEDED' };

const post = (url: string, who: Record<string, string>, payload?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

/** 남은 환급액을 정해 그 종류의 건 하나를 연다(purchase가 보내는 내부 경로) */
const openCase = async (kind: RefundableKind, refundableAmount = 10_000): Promise<{ orderId: string; caseId: string }> => {
  const orderId = randomUUID();
  bases.set(orderId, refundableAmount);
  const r = await svc.http.inject({
    method: 'POST',
    url: '/internal/v1/cs-cases',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ eventKey: randomUUID(), kind, sourceId: orderId, category: CATEGORY[kind], createdAt: new Date(NOW).toISOString() }),
  });
  expect(r.statusCode, r.payload).toBe(202);
  return { orderId, caseId: json(r).caseId as string };
};
const systemRefund = (caseId: string, who: Record<string, string>, reason: string) => post(`/v1/ops/cases/${caseId}/system-refund`, who, { reason });
/** 한 대상의 승인 업무(모든 상태) */
const approvalsOf = async (targetRef: string): Promise<Record<string, unknown>[]> => {
  const r = await get('/v1/ops/approval-requests?limit=100', identity.ops('cs_lead'));
  expect(r.statusCode, r.payload).toBe(200);
  return (json(r).items as Record<string, unknown>[]).filter((a) => a.targetRef === targetRef);
};
const caseOf = async (caseId: string): Promise<Record<string, unknown>> => json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead')));
const basisCallsOf = (orderId: string): number => basisCalls.filter((ref) => ref === orderId).length;
const refundsOf = (orderId: string) => refundCalls.filter((c) => c.targetRef === orderId);
/** 승인(재인증 토큰·지금 판의 If-Match와 함께) */
const approve = async (who: Record<string, string>, approvalId: string) => {
  reauthSessions.set(who['x-session-id']!, who['x-user-id']!);
  const version = Number(json(await get(`/v1/ops/approval-requests/${approvalId}`, who)).version);
  return svc.http.inject({
    method: 'POST',
    url: `/v1/ops/approval-requests/${approvalId}/approvals`,
    headers: { ...who, 'content-type': 'application/json', 'x-reauth-token': 'approval-token', 'If-Match': `"${version}"` },
    payload: '{}',
  });
};
/**
 * ADR-0423 결정 1의 고정 승인 ID: SHA-256(씨앗)의 앞 16바이트에 UUID 버전 8·변형 비트를 맞춘 값(RFC 9562 §5.8).
 * 씨앗은 결정 1의 글 그대로 'ApprovalRequest:case-system-refund:' + 건 ID다
 */
const caseApprovalId = (caseId: string): string => {
  const b = Buffer.from(createHash('sha256').update(`ApprovalRequest:case-system-refund:${caseId}`).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
/** 저장소가 던지는 DB 연결 오류(pg 57P01과 같은 모양) */
const dbDown = (): Error => Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });

/** FX-01 표: 해결된 건에 다시 요청하면 409 case-already-resolved, 승인 하나 그대로, purchase 근거를 다시 읽지 않는다 */
async function resolvedThenAgain(kind: RefundableKind): Promise<void> {
  const { orderId, caseId } = await openCase(kind);
  const first = await systemRefund(caseId, identity.ops('cs_lead'), '첫 요청');
  expect(first.statusCode, first.payload).toBe(201);
  const basisAfterFirst = basisCallsOf(orderId);
  const again = await systemRefund(caseId, identity.ops('cs_lead'), '두 번째 요청');
  expect([again.statusCode, json(again).type], again.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
  expect((await approvalsOf(orderId)).map((a) => [a.approvalId, a.reasonText])).toEqual([[json(first).approvalId, '첫 요청']]);
  expect(basisCallsOf(orderId)).toBe(basisAfterFirst);
  expect(await caseOf(caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'system-refund:첫 요청' });
  expect(refundsOf(orderId)).toEqual([]);
}

/** FX-02 표: 같은 건에 두 cs_lead가 동시에 요청하면 201 하나·409 case-already-resolved 하나·승인 하나 */
async function raced(kind: RefundableKind): Promise<void> {
  const { orderId, caseId } = await openCase(kind);
  const [a, b] = await Promise.all([systemRefund(caseId, identity.ops('cs_lead'), '요청 A'), systemRefund(caseId, identity.ops('cs_lead'), '요청 B')]);
  expect([a.statusCode, b.statusCode].sort(), `${a.payload} | ${b.payload}`).toEqual([201, 409]);
  const [won, lost] = a.statusCode === 201 ? [a, b] : [b, a];
  expect(json(lost).type).toEqual(expect.stringContaining('case-already-resolved'));
  expect((await approvalsOf(orderId)).map((x) => x.approvalId)).toEqual([json(won).approvalId]);
  expect(json(won).approvalId).toBe(caseApprovalId(caseId));
  expect((await caseOf(caseId)).status).toBe('RESOLVED');
}

describe('PRF-175-FIX FX-01 해결된 건의 다시 요청', () => {
  // PRF-175 '넘길 결함' 1의 재현 본문(이름 앞머리만 바꿈)
  test('P-T39 ④ PRF-175-FIX FX-01 세부 1 해결된 건에 시스템 잘못 환불을 다시 요청하면 409이고 승인 업무는 하나 그대로다(transfer-refund §7.1 해결된 건은 다시 고치지 못한다)', async () => {
    const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
    expect((await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '첫 요청' })).statusCode).toBe(201);
    const again = await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '두 번째 요청' });
    expect(again.statusCode, again.payload).toBe(409);
    expect(await approvalsOf(orderId)).toHaveLength(1);
  });

  test('P-T39 ④ PRF-175-FIX FX-01 세부 2 해결된 닫힌 주문 과금 건의 다시 요청은 409 case-already-resolved이고 승인 업무·purchase 근거 읽기·실행은 첫 요청 그대로다(ADR-0423 결정 1)', async () => {
    await resolvedThenAgain('CHARGED_ON_CLOSED_ORDER');
  });

  test('P-T39 ② PRF-175-FIX FX-01 세부 3 해결된 미발권(TICKET_NOT_ISSUED) 건의 다시 요청도 409 case-already-resolved이고 승인 업무·purchase 근거 읽기·실행은 첫 요청 그대로다(ADR-0423 결정 1, PRF-175 넘길 결함 9 (b))', async () => {
    await resolvedThenAgain('TICKET_NOT_ISSUED');
  });

  test('P-T39 ④ PRF-175-FIX FX-01 세부 4 건 경로의 승인 ID는 건에서 고정한 UUID 버전 8(SHA-256(ApprovalRequest:case-system-refund: + 건 ID) 앞 16바이트)이라 건마다 다르다(ADR-0423 결정 1)', async () => {
    const one = await openCase('CHARGED_ON_CLOSED_ORDER');
    const two = await openCase('TICKET_NOT_ISSUED');
    const a = await systemRefund(one.caseId, identity.ops('cs_lead'), '닫힌 주문에 늦은 승인');
    const b = await systemRefund(two.caseId, identity.ops('cs_lead'), '발권 기한 넘김');
    expect([a.statusCode, b.statusCode], `${a.payload} | ${b.payload}`).toEqual([201, 201]);
    expect([json(a).approvalId, json(b).approvalId]).toEqual([caseApprovalId(one.caseId), caseApprovalId(two.caseId)]);
    expect(json(a).approvalId).not.toBe(json(b).approvalId);
    expect((await approvalsOf(one.orderId)).map((x) => x.approvalId)).toEqual([caseApprovalId(one.caseId)]);
  });
});

describe('PRF-175-FIX FX-02 같은 건에 동시 두 요청', () => {
  // PRF-175 '넘길 결함' 2의 재현 본문(이름 앞머리만 바꿈)
  test('P-T39 ④ PRF-175-FIX FX-02 세부 1 같은 건에 두 cs_lead가 동시에 요청하면 201은 하나이고 승인 업무도 하나다', async () => {
    const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
    const [a, b] = await Promise.all([
      post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '요청 A' }),
      post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '요청 B' }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    expect(await approvalsOf(orderId)).toHaveLength(1);
  });

  test('P-T39 ④ PRF-175-FIX FX-02 세부 2 닫힌 주문 과금 건의 동시 두 요청: 진 쪽은 409 case-already-resolved이고 남은 승인 하나의 ID는 건의 고정 ID이며 건은 해결이다', async () => {
    await raced('CHARGED_ON_CLOSED_ORDER');
  });

  test('P-T39 ② PRF-175-FIX FX-02 세부 3 미발권 건의 동시 두 요청: 진 쪽은 409 case-already-resolved이고 남은 승인 하나의 ID는 건의 고정 ID이며 건은 해결이다', async () => {
    await raced('TICKET_NOT_ISSUED');
  });
});

describe('PRF-175-FIX FX-03 승인 저장·건 해결 쓰기 실패와 다시 누름', () => {
  test('P-T39 ④ PRF-175-FIX FX-03 세부 1 승인 저장 뒤 건 해결 쓰기가 한 번 실패하면 5xx·승인 1·건 OPEN·실행 0이고, 다시 누르면 purchase 근거를 읽지 않고 건을 마저 해결해 409 case-already-resolved·승인 그대로 1(같은 ID)·결과 메모는 첫 사유다(transfer-refund §7.2 승인 ID가 멱등키, ADR-0423 결정 1)', async () => {
    const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
    vi.spyOn(MemoryCsCaseStore.prototype, 'update').mockRejectedValueOnce(dbDown());
    const first = await systemRefund(caseId, identity.ops('cs_lead'), '첫 사유');
    expect(Math.trunc(first.statusCode / 100), first.payload).toBe(5);
    const after = await approvalsOf(orderId);
    expect(after.map((a) => [a.status, a.reasonText])).toEqual([['PENDING_APPROVAL', '첫 사유']]);
    expect(await caseOf(caseId)).toMatchObject({ status: 'OPEN', resultNote: null });
    expect(refundsOf(orderId)).toEqual([]);

    const basisBefore = basisCallsOf(orderId);
    const again = await systemRefund(caseId, identity.ops('cs_lead'), '다시 누른 사유');
    expect([again.statusCode, json(again).type], again.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect((await approvalsOf(orderId)).map((a) => [a.approvalId, a.reasonText])).toEqual([[after[0]!.approvalId, '첫 사유']]);
    expect(await caseOf(caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'system-refund:첫 사유' });
    expect(basisCallsOf(orderId)).toBe(basisBefore);
    expect(refundsOf(orderId)).toEqual([]);
    // 남은 하나는 건의 고정 승인 ID다(ADR-0423 결정 1)
    expect(after[0]!.approvalId).toBe(caseApprovalId(caseId));
    // 건 해결 시각은 주입한 시계의 지금이다(계획 §9 시험 이의 7, 벽시계 Date.now()가 아니다)
    expect((await caseOf(caseId)).resolvedAt).toBe(new Date(NOW).toISOString());
  });

  test('P-T39 ② PRF-175-FIX FX-03 세부 2 승인 저장이 한 번 실패하면 5xx·승인 0·건 OPEN이고, 다시 누르면 201·승인 1(건의 고정 ID)·건 해결이다', async () => {
    const { orderId, caseId } = await openCase('TICKET_NOT_ISSUED');
    vi.spyOn(MemoryApprovalLifecycleStore.prototype, 'insert').mockRejectedValueOnce(dbDown());
    const first = await systemRefund(caseId, identity.ops('cs_lead'), '첫 사유');
    expect(Math.trunc(first.statusCode / 100), first.payload).toBe(5);
    expect(await approvalsOf(orderId)).toEqual([]);
    expect((await caseOf(caseId)).status).toBe('OPEN');

    const again = await systemRefund(caseId, identity.ops('cs_lead'), '다시 누른 사유');
    expect(again.statusCode, again.payload).toBe(201);
    expect((await approvalsOf(orderId)).map((a) => [a.approvalId, a.reasonText])).toEqual([[json(again).approvalId, '다시 누른 사유']]);
    expect(await caseOf(caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'system-refund:다시 누른 사유' });
  });
});

describe('PRF-175-FIX FX-07 건 경로의 요청 역할', () => {
  test('P-T39 ④ PRF-175-FIX FX-07 cs_lead가 건에서 만든 시스템 잘못 환불의 requestedBy는 그 계정·cs_lead이고, 일반 경로의 cs_lead 요청은 403 approval-role-required이며, 요청자 승인 403·다른 cs_lead 1인 승인으로 실행 한 번·DONE이다(ADR-0423 결정 4, transfer-refund §3.2)', async () => {
    const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
    const requester = identity.ops('cs_lead');
    const r = await systemRefund(caseId, requester, '닫힌 주문에 늦은 승인');
    expect(r.statusCode, r.payload).toBe(201);
    const approvalId = json(r).approvalId as string;
    expect(json(r).requestedBy).toEqual({ adminAccountId: requester['x-user-id'], displayName: null, role: 'cs_lead' });
    expect(json(await get(`/v1/ops/approval-requests/${approvalId}`, identity.ops('cs_lead'))).requestedBy).toEqual({ adminAccountId: requester['x-user-id'], displayName: null, role: 'cs_lead' });

    // 일반 경로(POST /v1/ops/approval-requests)의 요청 역할은 §3.2 그대로 cs_agent다
    const general = await post('/v1/ops/approval-requests', { ...identity.ops('cs_lead'), 'idempotency-key': randomUUID() }, { kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount: 10_000, reasonCode: 'CHARGED_ON_CLOSED_ORDER', reasonText: '일반 경로 요청' });
    expect([general.statusCode, json(general).type], general.payload).toEqual([403, expect.stringContaining('approval-role-required')]);
    expect((await approvalsOf(orderId)).map((a) => a.approvalId)).toEqual([approvalId]);

    const self = await approve(requester, approvalId);
    expect([self.statusCode, json(self).type], self.payload).toEqual([403, expect.stringContaining('approval-self-not-allowed')]);
    expect(refundsOf(orderId)).toEqual([]);
    const other = identity.ops('cs_lead');
    const ok = await approve(other, approvalId);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok)).toMatchObject({ approvalId, status: 'DONE', approvals: [other['x-user-id']] });
    expect(refundsOf(orderId)).toEqual([{ approvalId, kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, targetAccountId: PAYER, amount: 10_000, reasonText: '닫힌 주문에 늦은 승인' }]);
  });
});

/** 같은 승인 ID의 저장 충돌(PostgreSQL 기본 키 위반과 같은 모양, ADR-0423 결정 1) */
const pkeyConflict = (constraint = 'approval_request_pkey'): Error =>
  Object.assign(new Error(`duplicate key value violates unique constraint "${constraint}"`), { code: '23505', constraint });

// 시험 리뷰 TR-04: '이 건의 승인이 이미 있으면 마저 해결'(미리 보기)과 '저장 충돌 → 409'는 따로 있어야 한다(ADR-0423 결정 1·계획 §9-9).
// 동시 시험은 어느 가드가 막았는지 가르지 못하므로, 건 OPEN·승인 없음에서 저장만 충돌하게 해 충돌 변환 가드 하나만 본다
describe('PRF-175-FIX FX-02 저장 충돌 가드(결정적)', () => {
  test('P-T39 ④ PRF-175-FIX FX-02 세부 5 건 OPEN·승인 없음에서 승인 저장이 23505·approval_request_pkey로 부딪히면 5xx가 아니라 409 case-already-resolved이고 건은 OPEN·승인 0·실행 0이며(이긴 요청이 해결한다), 그 뒤 다시 누르면 201이다', async () => {
    const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
    vi.spyOn(MemoryApprovalLifecycleStore.prototype, 'insert').mockRejectedValueOnce(pkeyConflict());
    const r = await systemRefund(caseId, identity.ops('cs_lead'), '겨룬 요청');
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect(await caseOf(caseId)).toMatchObject({ status: 'OPEN', resultNote: null });
    expect(await approvalsOf(orderId)).toEqual([]);
    expect(refundsOf(orderId)).toEqual([]);
    const again = await systemRefund(caseId, identity.ops('cs_lead'), '다시 누른 요청');
    expect(again.statusCode, again.payload).toBe(201);
    expect((await approvalsOf(orderId)).map((a) => a.approvalId)).toEqual([caseApprovalId(caseId)]);
  });

  test('P-T39 ④ PRF-175-FIX FX-02 세부 6 23505라도 제약이 approval_request_pkey가 아니면 409로 바꾸지 않고 5xx이며 건은 OPEN·승인 0이다(ADR-0423 결정 1)', async () => {
    const { orderId, caseId } = await openCase('TICKET_NOT_ISSUED');
    vi.spyOn(MemoryApprovalLifecycleStore.prototype, 'insert').mockRejectedValueOnce(pkeyConflict('approval_vote_pkey'));
    const r = await systemRefund(caseId, identity.ops('cs_lead'), '다른 제약');
    expect(Math.trunc(r.statusCode / 100), r.payload).toBe(5);
    expect(await caseOf(caseId)).toMatchObject({ status: 'OPEN' });
    expect(await approvalsOf(orderId)).toEqual([]);
  });

  test('P-T39 ④ PRF-175-FIX FX-02 세부 7 메모리 승인 저장소에 같은 승인 ID를 두 번 넣으면 Drizzle 기본 키와 같은 모양(code 23505·constraint approval_request_pkey)으로 던지고 처음 행이 남는다(ADR-0423 결정 1)', async () => {
    const store = new MemoryApprovalLifecycleStore();
    const orderId = randomUUID();
    bases.set(orderId, 10_000);
    const lifecycle = new ApprovalLifecycle({ store, reauth: new TestReauth(), clock: fakeClock({ now: NOW }), targets });
    const view = await lifecycle.request({ kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount: 10_000, reasonCode: 'CHARGED_ON_CLOSED_ORDER', reasonText: '첫 저장' }, { accountId: randomUUID(), role: 'cs_agent', sessionId: 'prf175fix' });
    const record = store.rows.get(view.approvalId)!;
    await expect(store.insert({ ...record, reasonText: '두 번째 저장' })).rejects.toMatchObject({ code: '23505', constraint: 'approval_request_pkey' });
    expect([store.rows.size, store.rows.get(view.approvalId)!.reasonText]).toEqual([1, '첫 저장']);
  });
});

/** 처리함 갱신으로 건을 해결한다(cs_lead, 결과 메모, 지금 판의 If-Match) */
const resolveByPatch = async (caseId: string): Promise<void> => {
  const lead = identity.ops('cs_lead');
  const current = await get(`/v1/ops/cases/${caseId}`, lead);
  const r = await svc.http.inject({
    method: 'PATCH',
    url: `/v1/ops/cases/${caseId}`,
    headers: { ...lead, 'content-type': 'application/json', 'if-match': String(current.headers.etag) },
    payload: JSON.stringify({ status: 'RESOLVED', resultNote: '결제사 기록 확인 뒤 닫음' }),
  });
  expect(r.statusCode, r.payload).toBe(200);
};

// 시험 리뷰 TR-05: ADR-0423 결정 1의 확인 차례(본문 400 → 없는 건 404 → 종류 409 case-not-refundable → 이미 해결한 건 409 case-already-resolved → … → 근거 404 → 남은 환급액 0원 409).
// 화면 글이 type마다 갈리므로(결정 5) 두 조건이 겹칠 때 앞 차례의 type이 나와야 한다. cancellation-decision은 종류(case-not-flagged) 뒤 해결 확인이다(계획 §3)
describe('PRF-175-FIX FX-01 확인 차례', () => {
  const rows: readonly (readonly [string, () => Promise<{ url: string; payload: unknown; orderId?: string }>, string])[] = [
    [
      '해결된 닫힌 주문 과금 건 + 남은 환급액 0원(실행이 끝난 뒤 두 번째 누름) → case-already-resolved',
      async () => {
        const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
        expect((await systemRefund(caseId, identity.ops('cs_lead'), '첫 요청')).statusCode).toBe(201);
        bases.set(orderId, 0);
        return { url: `/v1/ops/cases/${caseId}/system-refund`, payload: { reason: '두 번째' }, orderId };
      },
      'case-already-resolved',
    ],
    [
      '해결된 미발권 건 + 주문 근거 없음 → case-already-resolved',
      async () => {
        const { orderId, caseId } = await openCase('TICKET_NOT_ISSUED');
        expect((await systemRefund(caseId, identity.ops('cs_lead'), '첫 요청')).statusCode).toBe(201);
        bases.delete(orderId);
        return { url: `/v1/ops/cases/${caseId}/system-refund`, payload: { reason: '두 번째' }, orderId };
      },
      'case-already-resolved',
    ],
    [
      '처리함 갱신으로 해결된(승인 없는) 닫힌 주문 과금 건 + 남은 환급액 있음 → case-already-resolved(근거를 읽지 않음)',
      async () => {
        const { orderId, caseId } = await openCase('CHARGED_ON_CLOSED_ORDER');
        await resolveByPatch(caseId);
        return { url: `/v1/ops/cases/${caseId}/system-refund`, payload: { reason: '해결 뒤 요청' }, orderId };
      },
      'case-already-resolved',
    ],
    [
      '처리함 갱신으로 해결된 FLAGGED 건에 시스템 잘못 환불 → 종류가 먼저라 case-not-refundable',
      async () => {
        const ref = randomUUID();
        bases.set(ref, 10_000);
        const o = await svc.http.inject({
          method: 'POST',
          url: '/internal/v1/cs-cases',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ eventKey: randomUUID(), kind: 'FLAGGED', sourceId: ref, category: 'ENTRY_AFTER_CANCEL', createdAt: new Date(NOW).toISOString() }),
        });
        const caseId = json(o).caseId as string;
        await resolveByPatch(caseId);
        return { url: `/v1/ops/cases/${caseId}/system-refund`, payload: { reason: '환불' }, orderId: ref };
      },
      'case-not-refundable',
    ],
    [
      '해결된 미발권 건에 취소 결정 → 종류가 먼저라 case-not-flagged',
      async () => {
        const { orderId, caseId } = await openCase('TICKET_NOT_ISSUED');
        expect((await systemRefund(caseId, identity.ops('cs_lead'), '첫 요청')).statusCode).toBe(201);
        return { url: `/v1/ops/cases/${caseId}/cancellation-decision`, payload: { decision: 'REFUND', reason: '환급' }, orderId };
      },
      'case-not-flagged',
    ],
  ];

  test.each(rows)('P-T39 ④ PRF-175-FIX FX-01 세부 5 확인 차례: %s(ADR-0423 결정 1)', async (_name, setup, type) => {
    const { url, payload, orderId } = await setup();
    const before = orderId === undefined ? [] : await approvalsOf(orderId);
    const basisBefore = orderId === undefined ? 0 : basisCallsOf(orderId);
    const r = await post(url, identity.ops('cs_lead'), payload);
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, expect.stringContaining(type)]);
    if (orderId !== undefined) {
      expect((await approvalsOf(orderId)).map((a) => a.approvalId)).toEqual(before.map((a) => a.approvalId));
      expect(basisCallsOf(orderId)).toBe(basisBefore);
    }
  });
});
