// F-06-3 S1c payment 내부 만료 경로의 HTTP 경계(시험 담당, 2026-12-08).
// 정본: docs/features/settlement.md §5.1 '15시 만료의 구현'(내부 POST …/payout-batches/{batchId}/expiry, 판매자 목록·첫 만료 표시,
// 다시 부르면 처음 답, 지급 건이 있으면 409 payout-batch-not-expellable), docs/review/plans/F-06-3-s1c.md §3.4 H-01·H-02.
// 실제 SettlementModule·컨트롤러·응답 직렬화를 띄우고(settlement-flow-support.ts의 settlementFlow) 메모리 저장소만 쓴다.
// 응답 스키마에서 칸 하나가 빠지면 직렬화가 그 칸을 버려도 가짜끼리의 단위 시험은 초록이다(계획 G-09). 여기서는 응답 JSON을 그대로 본다.
// 조립에 내부 토큰을 걸지 않으므로(settlementFlow) 토큰 거절은 보지 않는다(계획 H-02 '없으면 적지 않는다').
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { calculateEventStatement } from '../src/modules/settlement/index.js';
import type { PayoutBatchRecord, PayoutRecord, StatementRecord } from '../src/modules/settlement/domain/settlement.js';
import { fact, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-26T00:00:00.000Z');
const PAYOUT_DATE = '2026-12-01';
const POSTPONED = '2026-12-02';

// RV-03: 서비스 기동(첫 모듈 가져오기 포함)은 시험 본문이 아니라 준비 단계에서 한다. 시험마다 새 조립이라 격리는 그대로다
let flow: SettlementFlow;
beforeEach(async () => {
  flow = await settlementFlow({ now: NOW });
});
afterEach(async () => {
  await flow.close();
});

const batchRecord = (status: 'PREPARED' | 'PENDING_APPROVAL'): PayoutBatchRecord => ({
  batchId: randomUUID(),
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutDate: PAYOUT_DATE,
  totalAmount: 0,
  statementCount: 0,
  approvalId: null,
  portoneBulkPayoutId: null,
  pgBalanceKrw: null,
  pgBalanceSource: null,
  pgBalanceObservedAt: null,
  pgBalanceObservedBy: null,
  pgBalanceLedgerKrw: null,
  status,
  submitAttempts: 0,
  nextSubmitAt: null,
  submitDeadlineAt: null,
  lastSubmitError: null,
  dateRetryUsed: false,
  createdAt: new Date(NOW),
  updatedAt: new Date(NOW),
});

/** 같은 결제사·상점·지급일의 확정 정산서(미결속). PREPARED 묶음 만료가 함께 미루는 대상이다 */
const confirmedStatement = async (f: SettlementFlow, promoterId: string, payoutBatchId: string | null = null): Promise<StatementRecord> => {
  const { record } = calculateEventStatement({
    promoterId,
    eventId: randomUUID(),
    pg: 'TOSS',
    pgStore: 'STANDARD',
    commissionRateBp: 1000,
    payments: [fact({ amount: 10_000_000 })],
    kyc: undefined,
    account: undefined,
    now: new Date(NOW),
    statementId: randomUUID(),
  });
  const confirmed: StatementRecord = { ...record, status: 'CONFIRMED', payoutDate: PAYOUT_DATE, payoutBatchId };
  await f.store.saveStatement(confirmed);
  return confirmed;
};

const expiryUrl = (batchId: string): string => `/internal/v1/settlements/payout-batches/${batchId}/expiry`;
const json = (r: { payload: string }): Record<string, unknown> => JSON.parse(r.payload) as Record<string, unknown>;
const typeOf = (r: { payload: string }): string => String(json(r)['type']).split('/').pop() ?? '';

describe('F-06-3 S1c payment 내부 만료 경로', () => {
  test('F-06-3 S1c R-T29 ④-4 내부 만료 경로는 판매자 목록과 첫 만료 표시를 응답에 싣고 다시 부르면 처음 답을 준다', async () => {
    const f = flow;
    const batch = batchRecord('PREPARED');
    f.store.batches.set(batch.batchId, batch);
    const promoterB = `b-${randomUUID()}`;
    const promoterA = `a-${randomUUID()}`;
    await confirmedStatement(f, promoterB);
    await confirmedStatement(f, promoterA);

    const first = await f.internal(expiryUrl(batch.batchId), { approvalId: randomUUID(), postponedPayoutDate: POSTPONED });

    expect(first.statusCode, first.payload).toBe(200);
    // 정확히 다섯 칸(직렬화가 칸을 버리거나 더하지 않는다). 판매자 목록은 정렬·중복 없음
    expect(Object.keys(json(first)).sort()).toEqual(['batchId', 'firstExpiry', 'postponedPayoutDate', 'promoterIds', 'status']);
    expect(json(first)).toEqual({ batchId: batch.batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [promoterA, promoterB], firstExpiry: true });

    // 다른 날짜로 다시 불러도 처음 미룬 날짜·같은 목록이고 firstExpiry만 false다
    const second = await f.internal(expiryUrl(batch.batchId), { approvalId: randomUUID(), postponedPayoutDate: '2026-12-09' });

    expect(second.statusCode, second.payload).toBe(200);
    expect(json(second)).toEqual({ batchId: batch.batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: [promoterA, promoterB], firstExpiry: false });
  });

  test('F-06-3 S1c R-T29 ④-2 내부 만료 경로는 본문이 틀리면 invalid-query로 거절하고, 없는 묶음은 404, 지급 건이 있으면 409다', async () => {
    const f = flow;
    const batch = batchRecord('PENDING_APPROVAL');
    f.store.batches.set(batch.batchId, batch);
    const statement = await confirmedStatement(f, randomUUID(), batch.batchId);

    // 본문 모양 틀림은 invalid-query로 거절하고 묶음을 바꾸지 않는다. 정본(docs/api/guidelines.md '오류 코드의 뜻', openapi 문제 목록
    // invalid-query)은 400이지만 이 내부 경로는 지금 422를 낸다(docs/lanes/lane5-cleanup.md의 알려진 어긋남, 고침은 이 묶음 밖).
    // 그래서 상태는 둘 가운데 하나만 받는다(2xx·404·409·5xx는 실패, RV-01)
    const malformed: Record<string, unknown> = {
      noApprovalId: { postponedPayoutDate: POSTPONED },
      emptyApprovalId: { approvalId: '', postponedPayoutDate: POSTPONED },
      noDate: { approvalId: randomUUID() },
      slashDate: { approvalId: randomUUID(), postponedPayoutDate: '2026/12/02' },
      shortDate: { approvalId: randomUUID(), postponedPayoutDate: '2026-12-2' },
    };
    for (const [name, body] of Object.entries(malformed)) {
      const r = await f.internal(expiryUrl(batch.batchId), body);
      expect({ name, rejected: [400, 422].includes(r.statusCode), type: typeOf(r) }).toEqual({ name, rejected: true, type: 'invalid-query' });
      expect({ name, status: f.store.batches.get(batch.batchId)?.status }).toEqual({ name, status: 'PENDING_APPROVAL' });
    }
    expect(f.store.batches.get(batch.batchId)?.status).toBe('PENDING_APPROVAL');

    const missing = await f.internal(expiryUrl(randomUUID()), { approvalId: randomUUID(), postponedPayoutDate: POSTPONED });
    expect({ status: missing.statusCode, type: typeOf(missing) }).toEqual({ status: 404, type: 'not-found' });

    // 지급 건이 이미 있는 묶음은 409 payout-batch-not-expellable이고 아무것도 바꾸지 않는다(settlement §5.1)
    const payout: PayoutRecord = {
      payoutId: randomUUID(),
      batchId: batch.batchId,
      statementId: statement.statementId,
      seq: 1,
      amount: statement.payoutAmount,
      refPayoutId: `${statement.statementId}-1`,
      pgPayoutId: null,
      status: 'REQUESTED',
      errorCode: null,
      pgTransferId: null,
      transferCheck: null,
      transferCheckedAt: null,
      payoutDate: PAYOUT_DATE,
      failureClass: null,
      retryOfPayoutId: null,
      autoRetryCount: 0,
      createdAt: new Date(NOW),
      updatedAt: new Date(NOW),
    };
    await f.store.savePayout(payout);
    const outboxBefore = f.store.outbox.length;
    const auditsBefore = f.store.payoutBatchAudits.length;

    const blocked = await f.internal(expiryUrl(batch.batchId), { approvalId: randomUUID(), postponedPayoutDate: POSTPONED });

    expect({ status: blocked.statusCode, type: typeOf(blocked) }).toEqual({ status: 409, type: 'payout-batch-not-expellable' });
    const after = f.store.batches.get(batch.batchId);
    expect({ status: after?.status, postponedPayoutDate: after?.postponedPayoutDate ?? null, postponedPromoterIds: after?.postponedPromoterIds ?? null }).toEqual({
      status: 'PENDING_APPROVAL',
      postponedPayoutDate: null,
      postponedPromoterIds: null,
    });
    expect(await f.store.findStatementById(statement.statementId)).toMatchObject({ payoutBatchId: batch.batchId, payoutDate: PAYOUT_DATE });
    expect(f.store.outbox.length).toBe(outboxBefore);
    expect(f.store.payoutBatchAudits.length).toBe(auditsBefore);
  });
});
