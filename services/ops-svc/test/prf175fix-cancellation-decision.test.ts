// PRF-175-FIX FX-08(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D8·§4).
// '취소 뒤 입장' 이상 표시(FLAGGED) 건의 취소 결정(VOID·REFUND)도 해결된 건을 다시 고치지 못하고, REFUND가 만드는 환불 승인 업무는 건마다 하나다(ADR-0423 결정 1).
// 정본: docs/features/transfer-refund.md §7.1 첫 구현('해결된 건은 다시 고치지 못한다(409)'), payment §11 P-T19 ②(CS 확인으로 취소가 최종 무효 처리),
// ADR-0423 결정 1(cancellation-decision도 이미 해결한 건이면 ticket-svc·purchase를 부르기 전에 409 case-already-resolved,
// 승인 ID = UUID 버전 8(SHA-256('ApprovalRequest:case-cancellation-refund:' + 건 ID) 앞 16바이트)), openapi createOpsCaseCancellationDecision.
// 조립: 실제 AppModule(메모리)에 승인 수명주기를 꽂고 purchase 승인 근거·취소 행 무효(targets)와 ticket-svc 무효·실행(executors)만 포트를 satisfies한 기록 대역으로 바꾼다.
// FLAGGED 건의 대상은 취소 ID이고 purchase 근거가 주문 ID로 풀어 준다(IR-11). 근거 값 모양은 purchase ApprovalBasisOrders.basis의 칸이고,
// 취소 행을 무효로 끝낸 뒤의 근거는 cancellationState VOIDED다(purchase 근거가 그 취소 행 상태를 싣는다).
// 시험 리뷰 반영(review-fix): TR-04 저장 충돌 가드(FX-08 세부 4·5), TR-10 다시 누름(FX-03 세부 3·4), TR-11 VOID 뒤 VOID(FX-08 세부 6),
// 시험 이의 8 판단(ADR-0423 결정 1 '동시 VOID 둘', 계획 §4 '시험 이의 8'): 동시 VOID 둘(FX-08 세부 7)과 취소 행 무효 거짓(FX-08 세부 8).
// 대역은 진짜 계약을 따른다: purchase 취소 행 무효는 조건부 갱신이라 바꾼 행이 있을 때만 참(ADR-0423 결정 1),
// ticket-svc VoidTickets는 (주문, 발권 세대)로 멱등이라 다시 부르면 voided 0·already_entered 같은 값(ticket.proto VoidTicketsResponse).
// 장애 주입은 저장소 어댑터 경계(MemoryCsCaseStore.prototype.update·MemoryApprovalLifecycleStore.prototype.insert 한 번)에서만 하고 afterEach가 되돌린다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { ApprovalLifecycleDeps } from '../src/modules/approvals/index.js';
import { MemoryApprovalLifecycleStore } from '../src/modules/approvals/adapters/memory-lifecycle-store.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryCsCaseStore } from '../src/modules/cases/index.js';
import type { ApprovalReauthVerifier, ReauthAct } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-04T01:00:00.000Z');
const identity = new FakeIdentity();
const PAYER = randomUUID();
/** 취소 ID → 그 취소의 승인 근거(주문 ID로 푼 값) */
const flagged = new Map<string, { orderId: string; eventId: string; ticketId: string }>();
/** purchase 승인 근거를 읽은 대상(호출마다 하나) */
const basisCalls: string[] = [];
/** purchase 취소 행 무효(IR-30) 호출(답과 상관없이 호출마다 하나) */
const cancellationVoids: string[] = [];
/** 취소 행 무효가 참을 돌려준(행을 바꾼) 취소 ID. 근거의 cancellationState VOIDED는 이 목록에서 온다 */
const voidedCancellations: string[] = [];
/** 이 취소 ID는 취소 행 무효가 행을 바꾸지 못하고 거짓을 돌려준다(상태는 VOIDED가 아닌 채로 남는다) */
const refusedCancellations = new Set<string>();

const targets = {
  async basis(_kind: string, targetRef: string) {
    basisCalls.push(targetRef);
    const f = flagged.get(targetRef);
    if (!f) return undefined;
    const cancellationState = voidedCancellations.includes(targetRef) ? 'VOIDED' : 'REQUESTED';
    return { targetAccountId: PAYER, orderId: f.orderId, refundableAmount: 33_333, entryRecorded: true, issueGeneration: 1, eventId: f.eventId, ticketIds: [f.ticketId], cancellationState };
  },
  async changed() {
    return 'OK' as const;
  },
  async voidCancellation(cancellationId: string) {
    cancellationVoids.push(cancellationId);
    // 조건부 갱신: 아직 무효가 아닌 행이 있을 때만 바꾸고 참(ADR-0423 결정 1)
    if (refusedCancellations.has(cancellationId) || voidedCancellations.includes(cancellationId)) return false;
    voidedCancellations.push(cancellationId);
    return true;
  },
} satisfies NonNullable<ApprovalLifecycleDeps['targets']>;

type Executors = NonNullable<ApprovalLifecycleDeps['executors']>;
/** ticket-svc 티켓 무효(IR-30) 호출 */
const voidOrders: NonNullable<Parameters<NonNullable<Executors['voidOrder']>>[0]>[] = [];
/** ticket-svc 티켓 무효의 답(호출마다 하나): 이번 호출로 무효가 된 티켓 수 */
const voidAnswers: { orderId: string; voided: number }[] = [];
/** 이미 무효로 한 (주문, 발권 세대) */
const voidedGenerations = new Set<string>();
const executors = {
  async refund(i: Parameters<Executors['refund']>[0]) {
    return { status: 'REFUNDED' as const, cancellationId: i.approvalId, refundAmount: i.amount };
  },
  async voidOrder(i: Parameters<NonNullable<Executors['voidOrder']>>[0]) {
    voidOrders.push(i);
    // ticket-svc VoidTickets는 입장 기록이 있는 티켓 수를 함께 답한다(service-ports.ts TicketReclaimClient.voidOrder).
    // (주문, 발권 세대)로 멱등: 다시 부르면 voided 0, already_entered는 같은 값(ticket.proto VoidTicketsResponse)
    const key = `${i.orderId}:${String(i.issueGeneration)}`;
    const voided = voidedGenerations.has(key) ? 0 : 1;
    voidedGenerations.add(key);
    voidAnswers.push({ orderId: i.orderId, voided });
    return { voided, alreadyEntered: 1 };
  },
  async reclaim(): ReturnType<Executors['reclaim']> {
    throw new Error('이 시험은 양도 회수를 부르지 않는다');
  },
} satisfies Executors;

class TestReauth implements ApprovalReauthVerifier {
  async verify(_token: string | undefined, _o: { sessionId: string; act: ReauthAct }): Promise<{ accountId: string; factors: string[] }> {
    throw Object.assign(new Error('reauth-required'), { type: 'reauth-required', status: 403 });
  }
}

const audit = new MemoryAuditChain();
let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-prf175fix-cancellation-decision',
    module: AppModule.register({ memory: true, auditChain: audit, approvals: { reauth: new TestReauth(), lifecycle: { targets, executors } } }),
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

const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const decide = (caseId: string, decision: 'VOID' | 'REFUND', reason: string) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/cases/${caseId}/cancellation-decision`, headers: { ...identity.ops('cs_lead'), 'content-type': 'application/json' }, payload: JSON.stringify({ decision, reason }) });

/** FLAGGED 건 하나를 연다(대상 = 취소 ID, category ENTRY_AFTER_CANCEL) */
const openFlagged = async (): Promise<{ cancellationId: string; orderId: string; caseId: string }> => {
  const cancellationId = randomUUID();
  const orderId = randomUUID();
  flagged.set(cancellationId, { orderId, eventId: randomUUID(), ticketId: randomUUID() });
  const r = await svc.http.inject({
    method: 'POST',
    url: '/internal/v1/cs-cases',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ eventKey: randomUUID(), kind: 'FLAGGED', sourceId: cancellationId, category: 'ENTRY_AFTER_CANCEL', createdAt: new Date(NOW).toISOString() }),
  });
  expect(r.statusCode, r.payload).toBe(202);
  return { cancellationId, orderId, caseId: json(r).caseId as string };
};
const approvalsOf = async (targetRef: string): Promise<Record<string, unknown>[]> => {
  const r = await get('/v1/ops/approval-requests?limit=100', identity.ops('cs_lead'));
  expect(r.statusCode, r.payload).toBe(200);
  return (json(r).items as Record<string, unknown>[]).filter((a) => a.targetRef === targetRef);
};
const caseOf = async (caseId: string): Promise<Record<string, unknown>> => json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead')));
/** 한 건의 바깥 호출 수: [purchase 근거, ticket-svc 무효, purchase 취소 행 무효] */
const callsOf = (f: { cancellationId: string; orderId: string }): [number, number, number] => [
  basisCalls.filter((r) => r === f.cancellationId).length,
  voidOrders.filter((v) => v.orderId === f.orderId).length,
  cancellationVoids.filter((c) => c === f.cancellationId).length,
];
/** ADR-0423 결정 1의 고정 승인 ID(RFC 9562 §5.8 UUID 버전 8, 씨앗은 결정 1의 글 그대로) */
const cancellationRefundApprovalId = (caseId: string): string => {
  const b = Buffer.from(createHash('sha256').update(`ApprovalRequest:case-cancellation-refund:${caseId}`).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

describe('PRF-175-FIX FX-08 FLAGGED 취소 결정의 해결된 건과 동시 두 요청', () => {
  test('P-T19 ② PRF-175-FIX FX-08 세부 1 REFUND로 해결된 FLAGGED 건에 VOID·REFUND를 다시 보내면 둘 다 409 case-already-resolved이고 purchase 근거·ticket-svc 무효·취소 행 무효 호출이 늘지 않으며 승인 업무는 하나다', async () => {
    const f = await openFlagged();
    const first = await decide(f.caseId, 'REFUND', '기록 오류 확인');
    expect(first.statusCode, first.payload).toBe(200);
    expect(json(first)).toMatchObject({ caseId: f.caseId, status: 'RESOLVED', resultNote: 'cancellation-decision:REFUND:기록 오류 확인' });
    const before = callsOf(f);

    const voidAgain = await decide(f.caseId, 'VOID', '입장 기록 확인');
    expect([voidAgain.statusCode, json(voidAgain).type], voidAgain.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    const refundAgain = await decide(f.caseId, 'REFUND', '다시 환급');
    expect([refundAgain.statusCode, json(refundAgain).type], refundAgain.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);

    expect(callsOf(f)).toEqual(before);
    expect(callsOf(f).slice(1)).toEqual([0, 0]);
    expect((await approvalsOf(f.cancellationId)).map((a) => a.reasonText)).toEqual(['기록 오류 확인']);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'cancellation-decision:REFUND:기록 오류 확인' });
  });

  test('P-T19 ② PRF-175-FIX FX-08 세부 2 VOID로 해결된(취소 최종 무효) FLAGGED 건에 REFUND를 보내면 409 case-already-resolved이고 환불 승인 업무는 0이며 purchase 근거를 다시 읽지 않는다', async () => {
    const f = await openFlagged();
    const first = await decide(f.caseId, 'VOID', '입장 기록 확인');
    expect(first.statusCode, first.payload).toBe(200);
    expect(callsOf(f).slice(1)).toEqual([1, 1]);
    const basisAfterVoid = callsOf(f)[0];

    const refund = await decide(f.caseId, 'REFUND', '환급으로 바꿈');
    expect([refund.statusCode, json(refund).type], refund.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect(await approvalsOf(f.cancellationId)).toEqual([]);
    expect(callsOf(f)).toEqual([basisAfterVoid, 1, 1]);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'cancellation-decision:VOID:입장 기록 확인' });
  });

  test('P-T19 ② PRF-175-FIX FX-08 세부 3 같은 FLAGGED 건에 REFUND 두 요청이 동시에 오면 200 하나·409 case-already-resolved 하나이고, 승인 업무는 건의 고정 ID(case-cancellation-refund) 하나다', async () => {
    const f = await openFlagged();
    const [a, b] = await Promise.all([decide(f.caseId, 'REFUND', '요청 A'), decide(f.caseId, 'REFUND', '요청 B')]);
    expect([a.statusCode, b.statusCode].sort(), `${a.payload} | ${b.payload}`).toEqual([200, 409]);
    const lost = a.statusCode === 409 ? a : b;
    expect(json(lost).type).toEqual(expect.stringContaining('case-already-resolved'));
    const approvals = await approvalsOf(f.cancellationId);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ kind: 'SYSTEM_FAULT_REFUND', targetRef: f.cancellationId, amount: 33_333, reasonCode: 'FLAGGED_REFUND' });
    expect(approvals[0]!.approvalId).toBe(cancellationRefundApprovalId(f.caseId));
    expect((await caseOf(f.caseId)).status).toBe('RESOLVED');
  });
});

/** 같은 승인 ID의 저장 충돌(PostgreSQL 기본 키 위반과 같은 모양, ADR-0423 결정 1) */
const pkeyConflict = (constraint = 'approval_request_pkey'): Error =>
  Object.assign(new Error(`duplicate key value violates unique constraint "${constraint}"`), { code: '23505', constraint });
/** 저장소가 던지는 DB 연결 오류(pg 57P01과 같은 모양) */
const dbDown = (): Error => Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });

describe('PRF-175-FIX FX-08 저장 충돌 가드와 VOID 뒤 VOID', () => {
  test('P-T19 ② PRF-175-FIX FX-08 세부 4 FLAGGED 건 OPEN·승인 없음에서 REFUND의 승인 저장이 23505·approval_request_pkey로 부딪히면 5xx가 아니라 409 case-already-resolved이고 건은 OPEN·승인 0이다(시험 리뷰 TR-04, ADR-0423 결정 1)', async () => {
    const f = await openFlagged();
    vi.spyOn(MemoryApprovalLifecycleStore.prototype, 'insert').mockRejectedValueOnce(pkeyConflict());
    const r = await decide(f.caseId, 'REFUND', '겨룬 결정');
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'OPEN', resultNote: null });
    expect(await approvalsOf(f.cancellationId)).toEqual([]);
  });

  test('P-T19 ② PRF-175-FIX FX-08 세부 5 23505라도 제약이 approval_request_pkey가 아니면 5xx이고 건은 OPEN·승인 0이다(ADR-0423 결정 1)', async () => {
    const f = await openFlagged();
    vi.spyOn(MemoryApprovalLifecycleStore.prototype, 'insert').mockRejectedValueOnce(pkeyConflict('approval_vote_pkey'));
    const r = await decide(f.caseId, 'REFUND', '다른 제약');
    expect(Math.trunc(r.statusCode / 100), r.payload).toBe(5);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'OPEN' });
    expect(await approvalsOf(f.cancellationId)).toEqual([]);
  });

  test('P-T19 ② PRF-175-FIX FX-08 세부 6 VOID로 해결된 FLAGGED 건에 VOID를 다시 보내면 409 case-already-resolved이고 ticket-svc 무효·취소 행 무효·근거 호출이 늘지 않는다(시험 리뷰 TR-11의 차례 쪽, ADR-0423 결정 1)', async () => {
    const f = await openFlagged();
    const first = await decide(f.caseId, 'VOID', '입장 기록 확인');
    expect(first.statusCode, first.payload).toBe(200);
    const before = callsOf(f);
    expect(before.slice(1)).toEqual([1, 1]);
    const again = await decide(f.caseId, 'VOID', '다시 무효');
    expect([again.statusCode, json(again).type], again.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect(callsOf(f)).toEqual(before);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'cancellation-decision:VOID:입장 기록 확인' });
  });
});

/** 한 건의 해결 감사 줄(CS_CASE_UPDATED 가운데 RESOLVED로 바뀐 줄) */
const resolveAuditsOf = (caseId: string) => audit.entries.filter((e) => e.recordType === 'CS_CASE_UPDATED' && e.recordId === caseId && e.record.payload.toStatus === 'RESOLVED');

// 시험 이의 8 판단(ADR-0423 결정 1 '동시 VOID 둘'): 잠금·고정 키를 더하지 않고 purchase 취소 행 무효의 조건부 갱신이 가른다.
// 진 요청은 취소 행 무효가 거짓이면 근거의 취소 상태를 다시 읽어 VOIDED면 건을 마저 해결(이미 해결이면 그대로)하고 409 case-already-resolved,
// 그 밖이면 409 case-cancellation-void-failed다
describe('PRF-175-FIX FX-08 동시 VOID 둘과 취소 행 무효 거짓', () => {
  test('P-T19 ② PRF-175-FIX FX-08 세부 7 같은 FLAGGED 건에 VOID 두 요청이 동시에 오면 200 하나·409 case-already-resolved 하나이고, 취소 행 무효는 한 번만 참이며 건 RESOLVED·해결 감사 한 줄, ticket-svc 무효는 한두 번이고 무효가 된 티켓 합은 한 번 몫이다(시험 이의 8)', async () => {
    const f = await openFlagged();
    const [a, b] = await Promise.all([decide(f.caseId, 'VOID', '요청 A'), decide(f.caseId, 'VOID', '요청 B')]);
    expect([a.statusCode, b.statusCode].sort(), `${a.payload} | ${b.payload}`).toEqual([200, 409]);
    const [won, lost] = a.statusCode === 200 ? [a, b] : [b, a];
    expect(json(lost).type, lost.payload).toEqual(expect.stringContaining('case-already-resolved'));

    // 취소 행 무효가 참을 돌려준(행을 바꾼) 횟수는 1
    expect(voidedCancellations.filter((c) => c === f.cancellationId)).toHaveLength(1);
    // 건은 이긴 요청의 사유로 한 번만 해결된다
    const reasonOfWinner = json(won).resultNote;
    expect(['cancellation-decision:VOID:요청 A', 'cancellation-decision:VOID:요청 B']).toContain(reasonOfWinner);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'RESOLVED', resultNote: reasonOfWinner });
    expect(resolveAuditsOf(f.caseId)).toHaveLength(1);
    // ticket-svc 무효는 (주문, 세대)로 멱등이라 한두 번 불려도 무효가 된 티켓 합은 한 번 몫(1)이다
    const calls = voidOrders.filter((v) => v.orderId === f.orderId).length;
    expect(calls).toBeGreaterThanOrEqual(1);
    expect(calls).toBeLessThanOrEqual(2);
    expect(voidAnswers.filter((v) => v.orderId === f.orderId).reduce((n, v) => n + v.voided, 0)).toBe(1);
    // VOID는 환불 승인 업무를 만들지 않는다
    expect(await approvalsOf(f.cancellationId)).toEqual([]);
  });

  test('P-T19 ② PRF-175-FIX FX-08 세부 8 취소 행 무효가 거짓이고 근거의 취소 상태가 VOIDED가 아니면 409 case-cancellation-void-failed이고 건은 OPEN·해결 감사 0이다(시험 이의 8, 지금 동작 그대로)', async () => {
    const f = await openFlagged();
    refusedCancellations.add(f.cancellationId);
    const r = await decide(f.caseId, 'VOID', '입장 기록 확인');
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, expect.stringContaining('case-cancellation-void-failed')]);
    expect(voidedCancellations.filter((c) => c === f.cancellationId)).toEqual([]);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'OPEN', resultNote: null });
    expect(resolveAuditsOf(f.caseId)).toEqual([]);
  });
});

// 시험 리뷰 TR-10(계획 §9-11, ADR-0423 결정 1 'cancellation-decision의 다시 누름'): 건 해결 쓰기가 한 번 실패한 뒤 다시 누르면
// REFUND는 system-refund와 같이 마저 해결하고 409, VOID는 근거의 취소 상태가 이미 VOIDED이고 건이 열려 있으면 ticket-svc를 부르지 않고 이번 사유로 마저 해결하고 409다
describe('PRF-175-FIX FX-03 취소 결정의 건 해결 쓰기 실패와 다시 누름', () => {
  test('P-T19 ② PRF-175-FIX FX-03 세부 3 FLAGGED REFUND의 건 해결 쓰기가 한 번 실패하면 5xx·승인 1·건 OPEN이고, 다시 누르면 purchase 근거를 읽지 않고 건을 마저 해결해 409 case-already-resolved·승인 그대로 1(같은 ID)·결과 메모는 첫 사유다', async () => {
    const f = await openFlagged();
    vi.spyOn(MemoryCsCaseStore.prototype, 'update').mockRejectedValueOnce(dbDown());
    const first = await decide(f.caseId, 'REFUND', '첫 사유');
    expect(Math.trunc(first.statusCode / 100), first.payload).toBe(5);
    const after = await approvalsOf(f.cancellationId);
    expect(after.map((a) => [a.status, a.reasonText])).toEqual([['PENDING_APPROVAL', '첫 사유']]);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'OPEN', resultNote: null });

    const basisBefore = callsOf(f)[0];
    const again = await decide(f.caseId, 'REFUND', '다시 누른 사유');
    expect([again.statusCode, json(again).type], again.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect((await approvalsOf(f.cancellationId)).map((a) => [a.approvalId, a.reasonText])).toEqual([[after[0]!.approvalId, '첫 사유']]);
    expect(callsOf(f)[0]).toBe(basisBefore);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'cancellation-decision:REFUND:첫 사유' });
    expect(after[0]!.approvalId).toBe(cancellationRefundApprovalId(f.caseId));
  });

  test('P-T19 ② PRF-175-FIX FX-03 세부 4 FLAGGED VOID의 건 해결 쓰기가 한 번 실패하면 5xx·건 OPEN이고(무효는 끝남), 다시 누르면 ticket-svc를 다시 부르지 않고 이번 사유로 건을 마저 해결해 409 case-already-resolved다', async () => {
    const f = await openFlagged();
    vi.spyOn(MemoryCsCaseStore.prototype, 'update').mockRejectedValueOnce(dbDown());
    const first = await decide(f.caseId, 'VOID', '입장 기록 확인');
    expect(Math.trunc(first.statusCode / 100), first.payload).toBe(5);
    expect(callsOf(f).slice(1)).toEqual([1, 1]);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'OPEN', resultNote: null });

    const again = await decide(f.caseId, 'VOID', '다시 누른 무효');
    expect([again.statusCode, json(again).type], again.payload).toEqual([409, expect.stringContaining('case-already-resolved')]);
    expect(callsOf(f).slice(1)).toEqual([1, 1]);
    expect(await caseOf(f.caseId)).toMatchObject({ status: 'RESOLVED', resultNote: 'cancellation-decision:VOID:다시 누른 무효' });
    expect(await approvalsOf(f.cancellationId)).toEqual([]);
  });
});
