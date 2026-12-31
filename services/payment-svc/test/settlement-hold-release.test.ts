// 사유가 풀린 보류의 다시 확정과 놓친 지급일 옮기기(docs/planning/03 §2.12 T8, settlement §5.1·§6, ADR-0673).
// 정산서가 지급 묶음에 실제로 다시 드는지까지 본다. 상태만 CONFIRMED로 돌아오고 지급되지 않는 틀린 구현을 가려낸다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { Settlements } from '../src/modules/settlement/index.js';
import type { HoldReason, StatementRecord } from '../src/modules/settlement/domain/settlement.js';
import { batch, harness, kyc, payout, statement, SuspendedEvents, tossSeller, type Harness } from './support/settlement-portone-harness.js';

/** 월요일 08:30 KST(그날 09시 묶음 전). 다음 은행 영업일은 화요일 12-01이다 */
const MONDAY_0830 = Date.parse('2026-11-30T08:30:00+09:00');
const DAY = 86_400_000;

let clock: ReturnType<typeof fakeClock>;
let suspended: SuspendedEvents;
let balance: { amount: number };
let holidays: Set<string>;
let h: Harness;
let settlements: Settlements;
let promoterId: string;

beforeEach(() => {
  clock = fakeClock({ now: MONDAY_0830 });
  suspended = new SuspendedEvents();
  balance = { amount: 1_000_000_000 };
  holidays = new Set();
  h = harness({ now: MONDAY_0830, clock, toss: true, saleSuspensions: suspended });
  settlements = new Settlements({ ...h.deps, holidays, pgBalance: { available: async () => ({ availableAmount: balance.amount, pendingAmount: 0 }) } });
  promoterId = randomUUID();
  const at = new Date(MONDAY_0830 - 30 * DAY);
  h.store.kycs.set(promoterId, kyc(promoterId, at, { legalName: '주식회사 피켓엔터' }));
  h.store.accounts.set(promoterId, { promoterId, bankCode: '06', accountLast4: '1234', version: 1, changedAt: at, holdUntil: at, holderVerified: true, agencySyncPending: false });
  tossSeller(h.store, promoterId, 'STANDARD', 'APPROVED', at);
});

const held = async (holdReason: HoldReason, over: Partial<Parameters<typeof statement>[0]> = {}): Promise<StatementRecord> => {
  const s = statement({ promoterId, pg: 'TOSS', pgStore: 'STANDARD', payoutDate: '2026-11-25', status: 'HELD', holdReason, payoutAmount: 4_000_000, grossAmount: 5_000_000, at: new Date(MONDAY_0830 - 6 * DAY), ...over });
  await h.store.saveStatement(s);
  return s;
};
const statementOf = (s: StatementRecord) => h.store.statements.get(s.statementId)!;
/** 정산 일꾼이 09시 묶음 앞에서 하는 두 일 */
const halfHourly = async () => {
  await settlements.releaseResolvedHolds();
  await settlements.movePastPayoutDates();
};
const batchedFor = async (payoutDate: string) => {
  const b = await settlements.createPayoutBatch({ pg: 'TOSS', pgStore: 'STANDARD', payoutDate, actor: randomUUID() });
  return { count: b.statementCount, total: b.totalAmount };
};

describe('J-T7·J-T13 풀린 보류의 다시 확정(ADR-0673)', () => {
  test.each<[HoldReason, string]>([
    ['ACCOUNT_CHANGE', '계좌 변경 보류 3영업일이 끝났다'],
    ['KYC', '판매자 확인과 토스 셀러가 모두 끝났다'],
    ['SALE_SUSPENDED', '판매 중지가 풀렸다'],
    ['BALANCE', '잔액이 찼다'],
    ['ACCOUNT_MISMATCH', '예금주가 확인됐다'],
    ['RECALCULATION', '기다리는 다시 계산이 없다'],
  ])('%s 보류는 %s면 풀려 다음 지급 묶음에 든다', async (reason) => {
    const s = await held(reason);
    await halfHourly();
    expect(statementOf(s)).toMatchObject({ status: 'CONFIRMED', holdReason: null, payoutDate: '2026-12-01' });
    expect(await batchedFor('2026-12-01')).toEqual({ count: 1, total: 4_000_000 });
  });

  test('사유가 남은 보류는 그대로 두고 감사도 남기지 않는다', async () => {
    const eventId = randomUUID();
    suspended.ids.add(eventId);
    const stillSuspended = await held('SALE_SUSPENDED', { eventId });
    // 처음 사유(판매 중지)는 풀렸어도 계좌 보류가 새로 걸린 파트너. 풀면 다음 묶음이 바로 다시 보류한다
    const other = randomUUID();
    h.store.kycs.set(other, kyc(other, new Date(MONDAY_0830 - DAY), { legalName: '다른 기획사' }));
    tossSeller(h.store, other, 'STANDARD', 'APPROVED', new Date(MONDAY_0830 - DAY));
    h.store.accounts.set(other, { promoterId: other, bankCode: '06', accountLast4: '9999', version: 2, changedAt: new Date(MONDAY_0830), holdUntil: new Date(MONDAY_0830 + 2 * DAY), holderVerified: true, agencySyncPending: false });
    const newlyHeld = await held('SALE_SUSPENDED', { promoterId: other, eventId: randomUUID() });
    const audits = h.store.statementAudits.length;
    expect(await settlements.releaseResolvedHolds()).toEqual({ released: 0 });
    expect([statementOf(stillSuspended).status, statementOf(newlyHeld).status]).toEqual(['HELD', 'HELD']);
    expect(h.store.statementAudits).toHaveLength(audits);
  });

  test('잔액 부족 보류는 그 상점의 보류를 모두 줄 수 있을 때만 푼다', async () => {
    const [a, b] = [await held('BALANCE', { payoutAmount: 3_000_000 }), await held('BALANCE', { payoutAmount: 2_000_000 })];
    balance.amount = 4_999_999;
    expect(await settlements.releaseResolvedHolds()).toEqual({ released: 0 });
    balance.amount = 5_000_000;
    expect(await settlements.releaseResolvedHolds()).toEqual({ released: 2 });
    expect([statementOf(a).status, statementOf(b).status]).toEqual(['CONFIRMED', 'CONFIRMED']);
  });

  test('예약지급을 취소해 보류된 정산서는 옛 묶음에서 빠져 새 묶음에 한 번만 든다', async () => {
    const at = new Date(MONDAY_0830 - 6 * DAY);
    const old = batch({ pg: 'TOSS', pgStore: 'STANDARD', payoutDate: '2026-11-25', totalAmount: 9_000_000, statementCount: 2, at });
    await h.store.insertPayoutBatch(old);
    const s = await held('ACCOUNT_CHANGE', { payoutBatchId: old.batchId });
    await h.store.insertPayouts([payout({ batchId: old.batchId, statementId: s.statementId, seq: 1, amount: 4_000_000, status: 'CANCELED', pgPayoutId: 'tp-1', payoutDate: '2026-11-25', at })]);
    await halfHourly();
    expect(statementOf(s)).toMatchObject({ status: 'CONFIRMED', payoutBatchId: null });
    expect(h.store.batches.get(old.batchId)).toMatchObject({ totalAmount: 5_000_000, statementCount: 1 });
    expect(await batchedFor('2026-12-01')).toEqual({ count: 1, total: 4_000_000 });
  });

  test('옛 묶음에 살아 있는 지급 건이 남았으면 풀지 않는다(두 번 지급하지 않는다)', async () => {
    const at = new Date(MONDAY_0830 - 6 * DAY);
    const old = batch({ pg: 'TOSS', pgStore: 'STANDARD', payoutDate: '2026-11-25', totalAmount: 4_000_000, statementCount: 1, at });
    await h.store.insertPayoutBatch(old);
    const s = await held('ACCOUNT_CHANGE', { payoutBatchId: old.batchId });
    await h.store.insertPayouts([payout({ batchId: old.batchId, statementId: s.statementId, seq: 1, amount: 4_000_000, status: 'REQUESTED', pgPayoutId: 'tp-1', payoutDate: '2026-11-25', at })]);
    await halfHourly();
    expect(statementOf(s)).toMatchObject({ status: 'HELD', payoutBatchId: old.batchId });
  });
});

describe('J-T35 놓친 지급일(ADR-0673)', () => {
  const confirmed = async (payoutDate: string, over: Partial<Parameters<typeof statement>[0]> = {}) => held('KYC', { status: 'CONFIRMED', holdReason: null, payoutDate, ...over });

  test('이의 처리가 늦어 지급일이 지난 확정 정산서를 다음 지급일로 옮기고 감사 한 줄을 남긴다. 앞으로 올 지급일은 그대로다', async () => {
    const [late, today, future] = [await confirmed('2026-11-25'), await confirmed('2026-11-30'), await confirmed('2026-12-01')];
    expect(await settlements.movePastPayoutDates()).toEqual({ moved: 2 });
    expect([late, today, future].map((s) => statementOf(s).payoutDate)).toEqual(['2026-12-01', '2026-12-01', '2026-12-01']);
    expect(h.store.statementAudits.filter((a) => a.statementId === late.statementId)).toEqual([expect.objectContaining({ fromStatus: 'CONFIRMED', toStatus: 'CONFIRMED', reason: 'payout-date-moved', actor: 'system' })]);
    expect(h.store.statementAudits.filter((a) => a.statementId === future.statementId)).toEqual([]);
  });

  test('J-T38 ADR-0682 옮긴 정산서마다 새 지급일을 실은 사건을 한 번 낸다. 풀린 보류도 지급일이 바뀌면 알린다', async () => {
    const late = await confirmed('2026-11-25');
    const releasedHold = await held('KYC');
    await confirmed('2026-12-01');
    const before = h.store.outbox.length;
    await halfHourly();
    await halfHourly();
    const moved = h.store.outbox.slice(before).map((r) => r.value).filter((e) => e.type === 'PAYOUT_HELD');
    expect(moved.map((e) => [e.statementId, e.postponedTo, e.amount, e.holdReason]).sort()).toEqual([late, releasedHold].map((s) => [s.statementId, '2026-12-01', 4_000_000, undefined]).sort());
    expect(new Set(moved.map((e) => e.eventKey)).size).toBe(2);
  });

  test('그날 09시 묶음을 이미 만든 뒤면 하루 더 뒤의 지급일이고, 공휴일을 건너뛴다', async () => {
    clock.advance(30 * 60_000);
    const s = await confirmed('2026-11-25');
    await settlements.movePastPayoutDates();
    expect(statementOf(s).payoutDate).toBe('2026-12-02');
    holidays.add('2026-12-01');
    const t = await confirmed('2026-11-26');
    await settlements.movePastPayoutDates();
    expect(statementOf(t).payoutDate).toBe('2026-12-03');
  });

  test('묶음에 든 정산서의 지급일은 건드리지 않는다', async () => {
    const s = await confirmed('2026-11-25', { payoutBatchId: randomUUID() });
    expect(await settlements.movePastPayoutDates()).toEqual({ moved: 0 });
    expect(statementOf(s).payoutDate).toBe('2026-11-25');
  });
});
