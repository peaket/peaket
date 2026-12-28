// J-T35 ⑪ CS 처리함 '정산 이의' 건이 읽는 정산서와 이의(payment 내부 GET .../dispute, docs/features/settlement.md §4.2·§9, openapi CsCaseDetail.statementDispute).
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { fact, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';
import { seedTossSellers } from './settlement-support.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');
const HOUR = 60 * 60 * 1_000;

let flow: SettlementFlow | undefined;
afterEach(async () => {
  await flow?.close();
  flow = undefined;
});

/** 통지된 회차 정산서 하나(판매 3,000만·환급 200만·수수료 10%) */
const notified = async () => {
  const f = (flow = await settlementFlow({ now: NOW }));
  const promoterId = randomUUID();
  const eventId = randomUUID();
  await f.settlements.recordKyc(promoterId, 'VERIFIED');
  await seedTossSellers(f.store, promoterId);
  f.payments.set(eventId, 'TOSS', [fact({ amount: 30_000_000, cancelledAmount: 2_000_000, status: 'PARTIAL_CANCELED' })]);
  const { statementId } = await f.settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' });
  return { f, promoterId, eventId, statementId };
};
const read = (f: SettlementFlow, statementId: string) => f.svc.http.inject({ method: 'GET', url: `/internal/v1/settlements/statements/${statementId}/dispute` });

describe('J-T35 ⑪ 정산 이의 건의 상세', () => {
  test('[ASVS v5.0.0-8.2.2] J-T35 ⑪ 금액 항목·상태·이의 내용만 주고 결제사·계좌·묶음과 이의를 낸 계정은 주지 않는다', async () => {
    const { f, promoterId, eventId, statementId } = await notified();
    f.at(NOW + HOUR);
    expect((await f.dispute(promoterId, statementId, { reasonCode: 'COMMISSION', detail: '수수료율이 계약과 다릅니다' })).statusCode).toBe(202);
    const disputeId = (await f.store.listDisputes(statementId))[0]?.disputeId;
    const res = await read(f, statementId);
    expect(res.statusCode, res.payload).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(res.payload)).toStrictEqual({
      statementId,
      kind: 'EVENT',
      eventId,
      periodStart: null,
      periodEnd: null,
      grossAmount: 30_000_000,
      refundAmount: 2_000_000,
      commissionAmount: 2_800_000,
      commissionVat: 280_000,
      offsetAmount: 0,
      payoutAmount: 24_920_000,
      status: 'DISPUTED',
      disputeDueAt: '2026-11-20T01:00:00.000Z',
      disputeId,
      disputeReasonCode: 'COMMISSION',
      disputeDetail: '수수료율이 계약과 다릅니다',
      disputedAt: '2026-11-18T02:00:00.000Z',
      disputeResult: null,
    });
  });

  test('J-T35 ⑪ 기각하면 그 이의의 결과를 주고, 다시 이의를 내면 열린 이의를 준다', async () => {
    const { f, promoterId, statementId } = await notified();
    await f.dispute(promoterId, statementId, { reasonCode: 'OFFSET' });
    await f.settlements.dismissDispute(statementId, { reason: '원장과 같다', actorId: randomUUID() });
    expect(JSON.parse((await read(f, statementId)).payload)).toMatchObject({ status: 'NOTIFIED', disputeReasonCode: 'OFFSET', disputeDetail: null, disputeResult: 'DISMISSED' });
    f.at(NOW + HOUR);
    await f.dispute(promoterId, statementId, { reasonCode: 'GROSS_AMOUNT' });
    expect(JSON.parse((await read(f, statementId)).payload)).toMatchObject({ status: 'DISPUTED', disputeReasonCode: 'GROSS_AMOUNT', disputeResult: null });
  });

  test('J-T35 ⑪ 이의를 낸 적이 없는 정산서, 없는 정산서, ID가 아닌 값은 404다', async () => {
    const { f, statementId } = await notified();
    for (const id of [statementId, randomUUID(), 'not-an-id']) expect({ id, code: (await read(f, id)).statusCode }).toEqual({ id, code: 404 });
  });
});
