// trade.settlements에 실제로 실리는 알림 사건을 장면마다 진짜 유스케이스로 만든다(PS-07, ADR-0517 결정 2, 계획 FEAT-partner-inbox-settle-2026-12-22).
// 값은 Outbox에 적힌 것을 JSON으로 한 번 오간 것이다(저장소가 JSON.stringify로 적는다). core-svc test/partner-inbox-settle-source.test.ts도 이 파일을 읽어
// 받는 쪽 처리기에 그대로 넣는다: 두 서비스의 꼴이 어긋나면 그 시험이 실패한다.
import { expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { MemorySettlementStore, SettlementEventValue } from '../../src/modules/settlement/index.js';
import { approvedFacts, CountingProducts, fact, productItem, settlementFlow, type SettlementFlow } from '../settlement-flow-support.js';
import { seedTossSellers } from '../settlement-support.js';
import { fact as recalcFact, recalcHarness } from './recalc-harness.js';
import { kst, tossHarness } from './toss-harness.js';

const HOUR = 3_600_000;
/** 2026-11-18(수) 10:00 KST */
export const NOTIFY_AT = Date.parse('2026-11-18T01:00:00.000Z');

export interface Scene {
  /** 그 장면이 끝난 뒤 그 정산서의 사건(차례대로) */
  readonly events: SettlementEventValue[];
  readonly store: MemorySettlementStore;
}
const sceneOf = (store: MemorySettlementStore, statementId: string): Scene => ({
  store,
  events: store.outbox.filter((m) => m.topic === 'trade.settlements' && m.value.statementId === statementId).map((m) => JSON.parse(JSON.stringify(m.value)) as SettlementEventValue),
});

async function withFlow(o: Parameters<typeof settlementFlow>[0], run: (f: SettlementFlow) => Promise<string>): Promise<Scene> {
  const f = await settlementFlow(o);
  try {
    return sceneOf(f.store, await run(f));
  } finally {
    await f.close();
  }
}
const notified = async (f: SettlementFlow) => {
  const [promoterId, eventId] = [randomUUID(), randomUUID()];
  await f.settlements.recordKyc(promoterId, 'VERIFIED');
  await seedTossSellers(f.store, promoterId);
  f.payments.set(eventId, 'TOSS', [fact({ amount: 30_000_000, cancelledAmount: 2_000_000, status: 'PARTIAL_CANCELED' })]);
  return { ...(await f.settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' })), promoterId };
};
const disputed = async (f: SettlementFlow) => {
  const s = await notified(f);
  f.at(NOTIFY_AT + HOUR);
  const res = await f.dispute(s.promoterId, s.statementId, { reasonCode: 'COMMISSION' });
  expect(res.statusCode, res.payload).toBe(202);
  const [d] = await f.store.listDisputes(s.statementId);
  f.at(NOTIFY_AT + 24 * HOUR);
  return { ...s, disputeId: d!.disputeId };
};

/** 회차 정산서를 처음 계산해 통지한다 */
export const firstNotice = (): Promise<Scene> => withFlow({ now: NOTIFY_AT }, async (f) => (await notified(f)).statementId);

/** 상품 정산서를 처음 계산해 통지한다 */
export async function firstProductNotice(): Promise<Scene> {
  const products = new CountingProducts();
  products.rows = [productItem({ grossAmount: 50_000, refundedAmount: 5_000, basisDate: '2026-11-10' })];
  return withFlow({ now: NOTIFY_AT, products }, async (f) => (await f.settlements.calculateProduct({ periodStart: '2026-11-09', periodEnd: '2026-11-15' })).items[0]!.statementId);
}

/** 이의를 기각해 같은 정산서를 다시 통지한다. 기각하는 길은 둘이고, 판본(revision)은 그대로다 */
export const dismissedNotice = (via: 'dismissal' | 'resolution', revision = 1): Promise<Scene> =>
  withFlow({ now: NOTIFY_AT }, async (f) => {
    const s = await disputed(f);
    if (revision !== 1) await f.store.saveStatement({ ...(await f.store.findStatementById(s.statementId))!, revision });
    if (via === 'dismissal') {
      const res = await f.internal(`/internal/v1/settlements/statements/${s.statementId}/dispute-dismissal`, { reason: '판매 대금은 원장과 같습니다', actorId: randomUUID() });
      expect(res.statusCode, res.payload).toBe(200);
    } else await f.settlements.resolveDispute(s.statementId, s.disputeId, 'DISMISSED', randomUUID());
    return s.statementId;
  });

/** 이의를 인정한 조정을 적용해 다시 통지한다. 판본은 1 그대로다 */
export const adjustedNotice = (): Promise<Scene> =>
  withFlow({ now: NOTIFY_AT }, async (f) => {
    const s = await disputed(f);
    const [approvalId, requestedBy] = [randomUUID(), randomUUID()];
    const what = { amount: 500_000, reasonCode: 'COMMISSION' };
    const registered = await f.internal(`/internal/v1/settlements/statements/${s.statementId}/adjustments`, { approvalId, requestedBy, disputeId: s.disputeId, ...what });
    expect(registered.statusCode, registered.payload).toBe(201);
    f.adjustmentApprovals.rows.set(approvalId, approvedFacts({ approvalId, statementId: s.statementId, requestedBy, at: f.clock.now(), ...what }));
    const applied = await f.internal(`/internal/v1/settlements/adjustments/${approvalId}/application`);
    expect(applied.statusCode, applied.payload).toBe(200);
    return s.statementId;
  });

/** 회차 취소 환급 뒤 다시 계산한 새 판(판본 2)을 통지한다 */
export async function recalculatedNotice(): Promise<Scene> {
  const h = recalcHarness({ now: NOTIFY_AT });
  const [promoterId, eventId, requestId] = [randomUUID(), randomUUID(), randomUUID()];
  const paid = recalcFact({ amount: 10_000_000, refundedAt: null });
  h.payments.set(eventId, 'TOSS', [paid], 'STANDARD');
  await h.settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' });
  h.at(NOTIFY_AT + 24 * HOUR);
  await h.settlements.openEventRecalculation({ requestId, eventId, kind: 'CANCEL', confirmedAt: new Date(h.clock.now()) });
  h.payments.set(eventId, 'TOSS', [recalcFact({ ...paid, cancelledAmount: 4_000_000, status: 'PARTIAL_CANCELED', refundedAt: new Date(h.clock.now()) })], 'STANDARD');
  h.at(NOTIFY_AT + 48 * HOUR);
  const done = await h.settlements.completeEventRecalculation(requestId, { completedAt: new Date(h.clock.now()) });
  return sceneOf(h.store, done.recalculated[0]!.newStatementId);
}

/** 토스 지급이 끝난다 */
export async function paidNotice(): Promise<Scene> {
  const x = await tossHarness({ now: kst('2026-12-04T10:00:00.000') });
  try {
    const promoterId = randomUUID();
    await x.partner(promoterId);
    const s = await x.confirmed({ promoterId, amount: 2_345_678, payoutDate: '2026-12-07' });
    await x.settlements.executeBatch(await x.approvedBatch({ payoutDate: '2026-12-07' }));
    x.at(kst('2026-12-07T15:00:00.000'));
    await x.settlements.applyPayoutFact({ pgPayoutId: x.payoutsOf(s.statementId)[0]!.pgPayoutId!, status: 'COMPLETED', observedAt: new Date(x.clock.now()) });
    return sceneOf(x.store, s.statementId);
  } finally {
    await x.close();
  }
}
