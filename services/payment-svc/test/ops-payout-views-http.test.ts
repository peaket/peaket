// SCR-049 관제가 읽는 정산서와 지급 묶음의 칸(FR-062, POL-039, settlement §5.1·§9). ops-svc가 부르는 내부 경로를 HTTP로 부른다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { settlementFlow, type SettlementFlow } from './settlement-flow-support.js';
import { batch, kyc, statement } from './support/settlement-portone-harness.js';

const NOW = Date.parse('2026-12-28T06:00:00.000Z');
const AT = new Date(NOW);
const DATE = '2026-12-30';
const NAMED = randomUUID();
const UNNAMED = randomUUID();
const OPERATOR = randomUUID();

let flow: SettlementFlow;
beforeEach(async () => {
  flow = await settlementFlow({ now: NOW });
  await flow.store.saveKyc(kyc(NAMED, AT, { legalName: ' 별밤컴퍼니 ' }));
});
afterEach(async () => {
  await flow.close();
});

const read = async (path: string) => {
  const r = await flow.svc.http.inject({ method: 'GET', url: `/internal/v1/settlements/${path}` });
  expect(r.statusCode, r.payload).toBe(200);
  return JSON.parse(r.payload) as Record<string, unknown>;
};

describe('SCR-049 관제의 정산서·지급 묶음 읽기', () => {
  test('SCR-049 ① 정산서 목록과 묶음 상세는 판매자 상호를 싣고, 상호를 모르는 판매자는 null이다', async () => {
    const b = batch({ pg: 'TOSS', payoutDate: DATE, totalAmount: 1_000, statementCount: 1, at: AT });
    flow.store.batches.set(b.batchId, b);
    const paid = statement({ promoterId: NAMED, pg: 'TOSS', payoutDate: DATE, at: AT, payoutBatchId: b.batchId });
    const held = statement({ promoterId: UNNAMED, pg: 'TOSS', payoutDate: DATE, at: AT, status: 'HELD', holdReason: 'KYC' });
    for (const s of [paid, held]) await flow.store.insertStatement(s, []);

    const listed = (await read(`statements?payoutDate=${DATE}`)).items as { statementId: string; promoterName: string | null }[];
    expect(Object.fromEntries(listed.map((s) => [s.statementId, s.promoterName]))).toEqual({ [paid.statementId]: '별밤컴퍼니', [held.statementId]: null });

    const detail = await read(`payout-batches/${b.batchId}`);
    expect(detail.statements).toMatchObject([{ statementId: paid.statementId, promoterName: '별밤컴퍼니' }]);
    expect(detail.holds).toMatchObject([{ statementId: held.statementId, promoterName: null }]);
    const notices = detail.kycNotices as { promoterId: string; promoterName: string | null }[];
    expect(Object.fromEntries(notices.map((k) => [k.promoterId, k.promoterName]))).toEqual({ [NAMED]: '별밤컴퍼니', [UNNAMED]: null });
  });

  test('SCR-049 ② 묶을 때 저장한 결제사 잔액은 본 사람·시각·원장 계산값과 함께 실리고, 저장한 값이 없으면 칸이 없다', async () => {
    const seen = batch({
      pg: 'PORTONE', payoutDate: DATE, totalAmount: 1_000, statementCount: 1, at: AT,
      pgBalanceKrw: 182_450_000, pgBalanceSource: 'OPERATOR_CONSOLE', pgBalanceObservedAt: AT, pgBalanceObservedBy: OPERATOR, pgBalanceLedgerKrw: 181_970_000,
    });
    const unseen = batch({ pg: 'TOSS', payoutDate: DATE, totalAmount: 1_000, statementCount: 1, at: AT });
    for (const b of [seen, unseen]) flow.store.batches.set(b.batchId, b);

    const items = (await read(`payout-batches?payoutDate=${DATE}`)).items as { batchId: string; pgBalance?: unknown }[];
    expect(items.find((b) => b.batchId === seen.batchId)?.pgBalance).toEqual({
      amount: 182_450_000,
      ledgerAmount: 181_970_000,
      source: 'OPERATOR_CONSOLE',
      observedAt: AT.toISOString(),
      observedBy: OPERATOR,
    });
    expect(items.find((b) => b.batchId === unseen.batchId)).not.toHaveProperty('pgBalance');
  });
});
