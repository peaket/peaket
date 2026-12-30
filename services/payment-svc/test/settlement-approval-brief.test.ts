// F-06-3 S3 정산 승인 브리프의 payment 쪽 읽기(SCR-046, GAT-290, docs/features/settlement.md §4.3·§9·§10,
// docs/review/plans/F-06-3-s3.md §4.1). 정산서 원본에서 여덟 칸만 고르고, 없는 ID는 404, 내부 경로는 no-store다.
// 기준 트리에는 settlementApprovalBriefView·Settlements.statementApprovalBrief·내부 경로가 없어 실패한다.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { calculateEventStatement, type StatementRecord } from '../src/modules/settlement/index.js';
import { fact, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-19T06:00:00.000Z');
const EIGHT = ['statementId', 'status', 'grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount', 'payoutAmount'];
const SENSITIVE = [
  'kind',
  'eventId',
  'periodStart',
  'periodEnd',
  'pg',
  'pgStore',
  'revision',
  'supersedesId',
  'excludedPayments',
  'holdReason',
  'disputeDueAt',
  'payoutDate',
  'payoutBankCode',
  'payoutAccountLast4',
  'payoutBatchId',
  'promoterId',
  'adjustmentAmount',
];

let flow: SettlementFlow | undefined;
afterEach(async () => {
  await flow?.close();
  flow = undefined;
});
const open = async () => (flow = await settlementFlow({ now: NOW }));

/** 결제 원장에서 만든 정산서에, 브리프가 실으면 안 되는 칸을 모두 채워 둔다(투영이 골라내는지 본다). */
const seeded = async (f: SettlementFlow, patch: Partial<StatementRecord> = {}): Promise<StatementRecord> => {
  const { record } = calculateEventStatement({
    holidays: new Set(),
    promoterId: randomUUID(),
    eventId: randomUUID(),
    pg: 'TOSS',
    pgStore: 'STANDARD',
    commissionRateBp: 1000,
    payments: [fact({ amount: 30_000_000, cancelledAmount: 2_000_000, status: 'PARTIAL_CANCELED' })],
    kyc: undefined,
    account: undefined,
    now: new Date(NOW),
    statementId: randomUUID(),
  });
  const full: StatementRecord = {
    ...record,
    status: 'NOTIFIED',
    revision: 2,
    supersedesId: '0194c000-0000-7000-8000-00000000e001',
    excludedPayments: ['0194c000-0000-7000-8000-0000000a0001:RECONCILIATION_MISMATCH'],
    holdReason: 'KYC',
    disputeDueAt: new Date('2026-11-20T06:00:00.000Z'),
    payoutDate: '2026-11-27',
    payoutBankCode: '004',
    payoutAccountLast4: '1234',
    payoutBatchId: 'batch-0194c000',
    ...patch,
  };
  await f.store.saveStatement(full);
  return full;
};

const briefOf = (s: StatementRecord) => ({
  statementId: s.statementId,
  status: s.status,
  grossAmount: s.grossAmount,
  refundAmount: s.refundAmount,
  commissionAmount: s.commissionAmount,
  commissionVat: s.commissionVat,
  offsetAmount: s.offsetAmount,
  payoutAmount: s.payoutAmount,
});

const internalBrief = (f: SettlementFlow, statementId: string) => f.svc.http.inject({ method: 'GET', url: `/internal/v1/settlements/statements/${statementId}/approval-brief` });

describe('F-06-3 S3 payment 정산 승인 브리프', () => {
  test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ① settlementApprovalBriefView는 여덟 칸만 복사하고 결제사·계좌·묶음·대사 제외 결제·판본·기간을 버린다', async () => {
    const f = await open();
    const record = await seeded(f);
    const { settlementApprovalBriefView } = await import('../src/modules/settlement/index.js');
    const view = settlementApprovalBriefView(record);
    expect(view).toStrictEqual(briefOf(record));
    expect(Object.keys(view).sort()).toEqual([...EIGHT].sort());
    for (const key of SENSITIVE) expect({ key, present: Object.prototype.hasOwnProperty.call(view, key) }).toEqual({ key, present: false });
    // 결제사·계좌 값이 객체 어디에도 새지 않는다(문자열화해 확인)
    expect(JSON.stringify(view)).not.toContain('1234');
    expect(JSON.stringify(view)).not.toContain('batch-0194c000');
    expect(JSON.stringify(view)).not.toContain('RECONCILIATION_MISMATCH');
  });

  test('F-06-3 S3 ② Settlements.statementApprovalBrief는 여덟 칸을 주고 없는 ID는 404 not-found다(0을 채우지 않는다)', async () => {
    const f = await open();
    const record = await seeded(f);
    await expect(f.settlements.statementApprovalBrief(record.statementId)).resolves.toStrictEqual(briefOf(record));
    await expect(f.settlements.statementApprovalBrief(randomUUID())).rejects.toMatchObject({ status: 404, type: 'not-found' });
    // 없는 ID의 실패는 값이 아니라 오류다(부분 0원을 만들지 않는다)
    let missing: unknown;
    try {
      await f.settlements.statementApprovalBrief(randomUUID());
    } catch (e) {
      missing = e;
    }
    expect(missing).toMatchObject({ status: 404 });
    expect(missing).not.toHaveProperty('grossAmount');
    expect(missing).not.toHaveProperty('payoutAmount');
  });

  test('F-06-3 S3 ③ 내부 GET /internal/v1/settlements/statements/{id}/approval-brief는 200·no-store·여덟 칸이고 없는 ID는 404다', async () => {
    const f = await open();
    const record = await seeded(f);
    const res = await internalBrief(f, record.statementId);
    expect(res.statusCode, res.payload).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = JSON.parse(res.payload) as Record<string, unknown>;
    expect(body).toStrictEqual(briefOf(record));
    expect(Object.keys(body).sort()).toEqual([...EIGHT].sort());
    for (const key of SENSITIVE) expect(Object.keys(body), key).not.toContain(key);

    const missing = await internalBrief(f, randomUUID());
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(missing.payload).type).toContain('not-found');
  });

  test('F-06-3 S3 ④ payoutAmount 음수를 보존한다(0으로 자르지 않는다)', async () => {
    const f = await open();
    const record = await seeded(f, { payoutAmount: -300_000 });
    const view = await f.settlements.statementApprovalBrief(record.statementId);
    expect(view.payoutAmount).toBe(-300_000);
    const res = await internalBrief(f, record.statementId);
    expect(res.statusCode, res.payload).toBe(200);
    expect(JSON.parse(res.payload).payoutAmount).toBe(-300_000);
  });

  test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ⑤ 내부 응답 JSON의 키가 정확히 여덟 개이고 민감 값이 본문에 없다', async () => {
    const f = await open();
    const record = await seeded(f);
    const res = await internalBrief(f, record.statementId);
    const body = JSON.parse(res.payload) as Record<string, unknown>;
    expect(Object.keys(body)).toHaveLength(8);
    expect(Object.keys(body).sort()).toEqual([...EIGHT].sort());
    expect(res.payload).not.toContain('1234');
    expect(res.payload).not.toContain('batch-0194c000');
    expect(res.payload).not.toContain('RECONCILIATION_MISMATCH');
    expect(res.payload).not.toContain('KYC');
  });
});
