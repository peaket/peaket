// 파트너 회차 정산서의 설명(이의 결과·상계의 까닭)과 배상 요약(openapi getPartnerEventSettlements·getPartnerEventCompensationSummary, SCR-027, ADR-0673).
// 진짜 HTTP 경로·Settlements·메모리 저장소로 본다. PostgreSQL의 합은 test-int/settlement.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type { DisputeRecord, ReceivableRecord } from '../src/modules/settlement/domain/settlement.js';
import { fact, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');
const at = (days: number) => new Date(NOW + days * 86_400_000);

let f: SettlementFlow;
afterEach(async () => {
  await f?.close();
});

async function eventStatement() {
  f = await settlementFlow({ now: NOW });
  const [promoterId, eventId] = [randomUUID(), randomUUID()];
  f.payments.set(eventId, 'TOSS', [fact()]);
  const { statementId } = await f.settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' });
  return { promoterId, eventId, statementId };
}
const get = async (tenant: string, path: string, role: 'partner_admin' | 'partner_member' = 'partner_admin') => {
  const res = await f.svc.http.inject({ method: 'GET', url: `/v1/partner/events/${path}`, headers: f.partnerHeaders(tenant, role) });
  expect(res.statusCode, res.payload).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  return JSON.parse(res.payload);
};
const dispute = (statementId: string, o: Partial<DisputeRecord>): DisputeRecord => ({
  disputeId: randomUUID(),
  statementId,
  reasonCode: 'COMMISSION',
  detail: '',
  submittedBy: randomUUID(),
  submittedAt: at(-3),
  result: null,
  resolvedAt: null,
  resolutionNote: null,
  ...o,
});

describe('J-T35 ADR-0673 파트너 회차 정산서의 설명', () => {
  test('J-T35 ADR-0673 마지막 이의의 결과와 기각한 까닭을 싣고, 이의를 처리한 사람은 싣지 않는다', async () => {
    const s = await eventStatement();
    const [first] = await get(s.promoterId, `${s.eventId}/settlements`);
    expect(first).toMatchObject({ lastDispute: null, offsets: [] });

    const resolvedBy = randomUUID();
    const older = dispute(s.statementId, { submittedAt: at(-5), result: 'ADJUSTED', resolvedAt: at(-4) });
    const last = dispute(s.statementId, { result: 'DISMISSED', resolvedAt: at(-1), resolvedBy, resolutionNote: '계약의 수수료율과 같습니다' });
    for (const d of [last, older]) f.store.disputes.set(d.disputeId, d);
    const [second] = await get(s.promoterId, `${s.eventId}/settlements`, 'partner_member');
    expect(second.lastDispute).toEqual({ reasonCode: 'COMMISSION', submittedAt: at(-3).toISOString(), result: 'DISMISSED', resolutionNote: '계약의 수수료율과 같습니다', resolvedAt: at(-1).toISOString() });
    expect(JSON.stringify(second)).not.toContain(resolvedBy);
  });

  test('J-T35 ADR-0673 상계는 까닭마다 모으고, 되돌린 상계를 빼면 정산서의 상계 금액과 같다', async () => {
    const s = await eventStatement();
    const receivable = async (cause: ReceivableRecord['cause'], moves: readonly { amount: number; kind: 'OFFSET' | 'REVERSAL' }[]) => {
      const receivableId = randomUUID();
      f.store.receivables.set(receivableId, { receivableId, promoterId: s.promoterId, pg: 'TOSS', cause, eventId: s.eventId, amount: 50_000, remaining: 0, status: 'CLOSED', createdAt: at(-9), updatedAt: at(-9) });
      for (const m of moves) await f.store.insertReceivableMove({ receivableId, statementId: s.statementId, ...m, movedAt: at(-1) });
    };
    await receivable('REFUND_AFTER_PAYOUT', [{ amount: 7_000, kind: 'OFFSET' }]);
    await receivable('REFUND_AFTER_PAYOUT', [{ amount: 3_000, kind: 'OFFSET' }]);
    await receivable('CHARGEBACK', [{ amount: 9_000, kind: 'OFFSET' }, { amount: 9_000, kind: 'REVERSAL' }]);
    await f.store.saveStatement({ ...(await f.store.findStatementById(s.statementId))!, offsetAmount: 10_000 });
    const [view] = await get(s.promoterId, `${s.eventId}/settlements`);
    expect(view.offsets).toEqual([{ cause: 'REFUND_AFTER_PAYOUT', count: 2, amount: 10_000 }]);
  });
});

describe('J-T26 ADR-0673 회차 배상 요약', () => {
  const ZERO = { count: 0, totalAmount: 0, offsetAmount: 0, guaranteeAmount: 0, collectedAmount: 0, billedAmount: 0, remainingAmount: 0 };

  test('[ASVS v5.0.0-8.2.2] J-T26 ADR-0673 먼저 보낸 배상금과 돌려받은 금액을 모으고, 다른 파트너에게는 없는 회차와 같은 0이다', async () => {
    f = await settlementFlow({ now: NOW });
    const [promoterId, eventId] = [randomUUID(), randomUUID()];
    const advance = async (o: Pick<ReceivableRecord, 'amount' | 'remaining' | 'status'>, moves: readonly { amount: number; kind: 'OFFSET' | 'REVERSAL' | 'GUARANTEE' | 'COLLECTED' }[], cause: ReceivableRecord['cause'] = 'COMPENSATION_ADVANCE') => {
      const receivableId = randomUUID();
      f.store.receivables.set(receivableId, { receivableId, promoterId, pg: null, cause, eventId, createdAt: at(-9), updatedAt: at(-9), ...o });
      for (const m of moves) await f.store.insertReceivableMove({ receivableId, statementId: null, ...m, movedAt: at(-1) });
    };
    await advance({ amount: 10_000, remaining: 0, status: 'CLOSED' }, [{ amount: 4_000, kind: 'OFFSET' }, { amount: 6_000, kind: 'GUARANTEE' }]);
    await advance({ amount: 20_000, remaining: 15_000, status: 'BILLED' }, [{ amount: 8_000, kind: 'OFFSET' }, { amount: 8_000, kind: 'REVERSAL' }, { amount: 5_000, kind: 'COLLECTED' }]);
    // 배상이 아닌 미수금은 섞지 않는다
    await advance({ amount: 99_000, remaining: 99_000, status: 'OPEN' }, [], 'CHARGEBACK');
    expect(await get(promoterId, `${eventId}/settlement-compensation`)).toEqual({ count: 2, totalAmount: 30_000, offsetAmount: 4_000, guaranteeAmount: 6_000, collectedAmount: 5_000, billedAmount: 15_000, remainingAmount: 15_000 });
    expect(await get(randomUUID(), `${eventId}/settlement-compensation`)).toEqual(ZERO);
    expect(await get(promoterId, `${randomUUID()}/settlement-compensation`)).toEqual(ZERO);
  });
});
