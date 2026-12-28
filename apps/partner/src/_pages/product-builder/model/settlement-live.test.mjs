// J-T18 상품 정산서 화면의 금액·상태·이의 기한(SCR-023 §4.5). 읽지 못했을 때는 product-reads.test.mjs의 MS-16이 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDispute, latestWeekPayout, periodText, statementTitle, statusBadge, statusText, won } from './settlement-live.ts';

const statement = (over = {}) => ({
  statementId: 's1',
  kind: 'PRODUCT',
  pgStore: 'ESCROW',
  periodStart: '2026-10-05',
  periodEnd: '2026-10-11',
  grossAmount: 3120000,
  refundAmount: 0,
  commissionAmount: 312000,
  commissionVat: 31200,
  offsetAmount: 0,
  payoutAmount: 2776800,
  status: 'NOTIFIED',
  disputeDueAt: '2026-10-14T14:59:59.000Z',
  payoutDate: '2026-10-16',
  ...over,
});

test('J-T18 상품 정산서 금액은 원 단위로 쉼표를 찍는다', () => {
  assert.equal(won(2776800), '₩2,776,800');
  assert.equal(won(null), '—');
});

test('J-T18 결제 상점과 기간을 화면 말로 바꾼다', () => {
  assert.equal(statementTitle(statement()), '토스페이먼츠 에스크로');
  assert.equal(statementTitle(statement({ pgStore: 'STANDARD' })), '토스페이먼츠 일반');
  assert.equal(statementTitle(statement({ pgStore: 'NEW_STORE' })), '토스페이먼츠 알 수 없는 상점');
  assert.equal(statementTitle(statement({ pg: 'PORTONE', pgStore: 'STANDARD' })), '포트원');
  assert.equal(periodText(statement()), '2026-10-05 ~ 2026-10-11');
});

test('J-T18 지급 보류는 사유를 함께 보인다', () => {
  assert.equal(statusText(statement({ status: 'HELD', holdReason: 'KYC' })), '지급 보류 · KYC 확인 필요');
  assert.equal(statusBadge(statement({ status: 'HELD' })), 'badge badge-warning');
});

test('J-T18 이의는 통지 뒤 2영업일 안에만 낼 수 있다', () => {
  assert.equal(canDispute(statement(), new Date('2026-10-14T00:00:00.000Z')), true);
  assert.equal(canDispute(statement(), new Date('2026-10-15T00:00:00.000Z')), false);
  assert.equal(canDispute(statement({ status: 'CONFIRMED', disputeDueAt: '2099-01-01T00:00:00.000Z' })), false);
  assert.equal(canDispute(statement({ status: 'DISPUTED', disputeDueAt: '2099-01-01T00:00:00.000Z' })), false);
  assert.equal(canDispute(statement({ disputeDueAt: undefined })), false);
});

test('SCR-023 가장 최근 주의 지급액: 그 주의 정산서만 상점마다 더한다. 옛 주와 새 판으로 바뀐 판은 빼고, 모르는 금액이 있으면 합계를 말하지 않는다', () => {
  const week = { periodStart: '2026-10-12', periodEnd: '2026-10-18' };
  const list = [
    statement({ ...week, payoutAmount: 100, status: 'SUPERSEDED' }),
    statement({ payoutAmount: 7_000 }),
    statement({ ...week, payoutAmount: 2_000 }),
    statement({ ...week, pgStore: 'STANDARD', payoutAmount: -500 }),
  ];
  assert.deepEqual(latestWeekPayout(list), { period: '2026-10-12 ~ 2026-10-18', count: 2, amount: 1_500 });
  assert.equal(latestWeekPayout([...list, statement({ ...week, payoutAmount: undefined })]).amount, null);
  assert.equal(latestWeekPayout([]), null);
});
