// 굿즈의 같은 항목을 새로 취소할 때 앞 환급을 어떻게 잇는지의 단위 시험(P-T79 단위 ③, FIX-va-refund-settle-2026-12-17, 시험 담당 va-refund-1217-test).
// 정본: docs/features/payment.md §6 '같은 항목을 새로 취소할 때' ①~④, ADR-0474 결정 5·6. 시도 상한 3 [가정]도 그 문서의 값이다.
// 함수 이름을 정하지 않고 MerchCancel과 메모리 저장소(포트의 짝 가짜)가 payment-svc를 어떤 (취소 ID, 시도 번호)로 부르는지와 남긴 환급 행으로 본다.
// 실제 PostgreSQL·payment-svc·결제사로 이은 시험은 payment-svc test-int/merch-va-refund-settle.int.test.ts다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryMerchPayments, MemoryProductStore, MemoryShopOrderStore, MerchCancel, type RefundRow, type ShopLogger, type ShopOrder, type ShopOrderItem } from '../src/modules/shop/index.js';

const NOW = Date.parse('2026-12-17T10:00:00+09:00');
const UNIT = 25_000;
const ACCOUNT = { bankCode: '88', accountNumber: '110-222-333333', holderName: '김굿즈' };
type Item = 'a' | 'b' | 'c';

interface Prior {
  readonly id: string;
  readonly items: readonly Item[];
  /** 거절로 끝난 까닭, 끝나지 않은 상태, 또는 환급 완료(CANCELLED) */
  readonly end: 'PG_REJECTED' | 'REFUND_ACCOUNT_REQUIRED' | 'RETRY_EXHAUSTED' | 'REQUESTED' | 'CANCEL_PENDING' | 'CANCELLED';
  /** 다시 부른 횟수 */
  readonly retried?: number;
  readonly amount?: number;
  readonly after?: string;
}

/** 앞 환급들을 만든 시각의 차례. 답은 이것에 흔들리지 않아야 한다(시험 리뷰 RV-01) */
const ORDERS = ['적은 차례', '뒤집힘', '모두 같음'] as const;
type Order = (typeof ORDERS)[number];

/** 25,000원 굿즈 셋을 산 주문과 앞 환급들 */
function fixture(priors: readonly Prior[], o: { card?: boolean; order: Order }) {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryShopOrderStore(new MemoryProductStore());
  const payments = new MemoryMerchPayments(() => clock.now());
  const alerts: Record<string, unknown>[] = [];
  const logger: ShopLogger = { info: () => undefined, warn: () => undefined, error: (x) => void alerts.push(x as Record<string, unknown>) };
  const orderId = randomUUID();
  const accountId = randomUUID();
  const paymentId = randomUUID();
  const at = new Date(NOW - 3_600_000);
  const itemIds: Record<Item, string> = { a: `a-${randomUUID()}`, b: `b-${randomUUID()}`, c: `c-${randomUUID()}` };
  const order: ShopOrder = {
    orderId,
    orderNumber: 'M261217000001',
    accountId,
    promoterId: randomUUID(),
    eventId: null,
    fulfillment: 'DELIVERY',
    status: 'PAID',
    amount: 3 * UNIT,
    shippingFee: 0,
    pgStore: 'STANDARD',
    pg: 'SIMULATOR',
    paymentId,
    stockReservedUntil: at,
    consentVersion: 'v1',
    recipientName: '김배송',
    recipientPhone: '01098765432',
    deliveryAddress: '04524 서울특별시 중구 세종대로 1',
    pickupSlotId: null,
    escrow: false,
    orderedAt: at,
    paidAt: at,
    purchaseConfirmedAt: null,
  };
  store.orders.set(orderId, order);
  for (const itemId of Object.values(itemIds)) {
    const item: ShopOrderItem = {
      itemId,
      orderId,
      promoterId: order.promoterId,
      eventId: null,
      productId: randomUUID(),
      productName: 'P-T79 상품',
      quantity: 1,
      unitAmount: UNIT,
      commissionRateBp: 1000,
      status: 'READY',
      fulfillment: 'DELIVERY',
      ticketLinked: false,
      limited: false,
      optionSnapshot: { options: {}, name: 'P-T79 상품', type: 'MERCH', schemaVersion: 1 },
      linkedTicketId: null,
      cancelReason: null,
      refundedAmount: 0,
      pickedUpAt: null,
      eventEndsAt: null,
    };
    store.items.set(itemId, item);
  }
  const listed = o.order === '뒤집힘' ? [...priors].reverse() : priors;
  for (const [n, p] of listed.entries()) {
    const open = p.end === 'REQUESTED' || p.end === 'CANCEL_PENDING';
    const createdAtMs = NOW - 1_800_000 + (o.order === '모두 같음' ? 0 : n * 1_000);
    const row: RefundRow & { resolvedAtMs: number | null; failReason: string | null } = {
      refundId: p.id,
      orderId,
      paymentId,
      itemIds: p.items.map((i) => itemIds[i]),
      amount: p.amount ?? p.items.length * UNIT,
      reason: 'USER_CANCEL',
      status: p.end === 'REQUESTED' || p.end === 'CANCEL_PENDING' || p.end === 'CANCELLED' ? p.end : 'REJECTED',
      createdAtMs,
      alerted: false,
      kind: 'USER_CANCEL',
      attempts: p.retried ?? 0,
      nextAtMs: open ? NOW + 60_000 : null,
      accountRequiredAtMs: p.end === 'REFUND_ACCOUNT_REQUIRED' ? createdAtMs : null,
      replacesRefundId: p.after ?? null,
      failReason: open || p.end === 'CANCELLED' ? null : p.end,
      resolvedAtMs: open ? null : createdAtMs,
    };
    store.refunds.set(p.id, row);
    for (const itemId of row.itemIds) store.refundItems.set(`${p.id}|${itemId}`, { refundId: p.id, itemId, resolvedAtMs: row.resolvedAtMs });
  }
  payments.details.set(orderId, { orderId, status: 'APPROVED', pg: 'SIMULATOR', virtualAccountPaid: o.card !== true });
  const use = new MerchCancel({ store, payments, reauth: { verify: async () => true }, clock, logger });
  const before = JSON.stringify([...store.refunds.values()]);
  const run = (items: readonly Item[]) =>
    use.run(accountId, 'session', orderId, { itemIds: items.map((i) => itemIds[i]), ...(o.card === true ? {} : { refundAccount: ACCOUNT }) }, { accountRef: accountId, operation: 'CANCEL_MERCH_ORDER', key: randomUUID(), requestHash: new Uint8Array(32) }, 'good');
  return { store, payments, alerts, run, orderId, unchanged: () => JSON.stringify([...store.refunds.values()]) === before };
}

const calls = (f: ReturnType<typeof fixture>) => f.payments.calls.cancel.map((c) => ({ id: c.cancellationId, attempt: c.refundAttempt ?? 0, amount: c.amount }));
const R1 = '0193f474-0000-7000-8000-000000000101';
const R2 = '0193f474-0000-7000-8000-000000000102';
const R3 = '0193f474-0000-7000-8000-000000000103';
const R4 = '0193f474-0000-7000-8000-000000000104';
const unknownOnce = { end: 'REFUND_ACCOUNT_REQUIRED', retried: 1 } as const;
const wrongAccount = { end: 'REFUND_ACCOUNT_REQUIRED', retried: 0 } as const;

describe.each(ORDERS)('P-T79 단위 ③ 새 취소가 앞 환급을 잇는 규칙(앞 환급을 만든 시각: %s)', (order) => {
  test.each<{ what: string; priors: Prior[]; pick: Item[] }>([
    { what: '앞 환급이 없으면', priors: [], pick: ['a'] },
    { what: '결제사가 업무 거절했으면', priors: [{ id: R1, items: ['a'], end: 'PG_REJECTED' }], pick: ['a'] },
    { what: '다시 부르다가 업무 거절로 끝났으면', priors: [{ id: R1, items: ['a'], end: 'PG_REJECTED', retried: 2 }], pick: ['a'] },
    { what: '첫 부름에서 바로 계좌가 거절됐으면', priors: [{ id: R1, items: ['a'], ...wrongAccount }], pick: ['a'] },
    { what: '바로 거절된 것만 이어진 사슬이면 상한 3을 다 썼어도', priors: [{ id: R1, items: ['a'], ...wrongAccount }, { id: R2, items: ['a'], ...wrongAccount, after: R1 }, { id: R3, items: ['a'], ...wrongAccount, after: R2 }, { id: R4, items: ['a'], ...wrongAccount, after: R3 }], pick: ['a'] },
    { what: '바로 거절된 환급과 묶음·금액이 달라도', priors: [{ id: R1, items: ['a'], ...wrongAccount }, { id: R2, items: ['b', 'c'], ...wrongAccount, amount: 53_000 }], pick: ['a', 'b'] },
  ])('P-T79 단위 ③ $what 새 환급 행을 만들어 그 ID와 시도 0으로 부른다', async ({ priors, pick }) => {
    const f = fixture(priors, { order });
    const view = await f.run(pick);
    expect(priors.map((p) => p.id)).not.toContain(view.cancellationId);
    expect(calls(f)).toEqual([{ id: view.cancellationId, attempt: 0, amount: pick.length * UNIT }]);
    expect(f.store.refunds.get(view.cancellationId)).toMatchObject({ replacesRefundId: null, status: 'CANCELLED' });
    expect(f.alerts).toEqual([]);
  });

  test.each<{ what: string; priors: Prior[]; pick: Item[]; first: string; tip: string; attempt: number }>([
    { what: '다시 부르기에서 계좌 필요를 받은 환급', priors: [{ id: R1, items: ['a'], ...unknownOnce }], pick: ['a'], first: R1, tip: R1, attempt: 1 },
    { what: '다시 부르기를 다 쓴 환급', priors: [{ id: R1, items: ['a'], end: 'RETRY_EXHAUSTED', retried: 5 }], pick: ['a'], first: R1, tip: R1, attempt: 1 },
    { what: '끝 행은 바로 거절됐지만 첫 행의 결과를 모른 적이 있는 사슬', priors: [{ id: R1, items: ['a'], ...unknownOnce }, { id: R2, items: ['a'], ...wrongAccount, after: R1 }], pick: ['a'], first: R1, tip: R2, attempt: 2 },
    { what: '첫 행은 바로 거절됐지만 끝 행의 결과를 모른 적이 있는 사슬', priors: [{ id: R1, items: ['a'], ...wrongAccount }, { id: R2, items: ['a'], ...unknownOnce, after: R1 }], pick: ['a'], first: R1, tip: R2, attempt: 2 },
    { what: '가운데 행만 결과를 모른 적이 있는 사슬', priors: [{ id: R1, items: ['a'], ...wrongAccount }, { id: R2, items: ['a'], ...unknownOnce, after: R1 }, { id: R3, items: ['a'], ...wrongAccount, after: R2 }], pick: ['a'], first: R1, tip: R3, attempt: 3 },
    { what: '앞 행의 결과를 모르는데 끝 행은 업무 거절된 사슬', priors: [{ id: R1, items: ['a'], ...unknownOnce }, { id: R2, items: ['a'], end: 'PG_REJECTED', after: R1 }], pick: ['a'], first: R1, tip: R2, attempt: 2 },
    { what: '고른 차례만 다른 같은 묶음', priors: [{ id: R1, items: ['a', 'b'], ...unknownOnce }], pick: ['b', 'a'], first: R1, tip: R1, attempt: 1 },
    { what: '업무 거절 뒤에 만든 나중 환급', priors: [{ id: R1, items: ['a'], end: 'PG_REJECTED' }, { id: R2, items: ['a'], ...unknownOnce }], pick: ['a'], first: R2, tip: R2, attempt: 1 },
    { what: '겹치지 않는 다른 항목의 환급이 있어도 그 항목의 환급', priors: [{ id: R1, items: ['a'], ...unknownOnce }, { id: R2, items: ['b'], ...unknownOnce }], pick: ['a'], first: R1, tip: R1, attempt: 1 },
  ])('P-T79 단위 ③ $what 은 묶음과 금액이 같으면 이어서 첫 행의 ID와 시도 $attempt 로 부르고 환급 행은 새것이다', async ({ priors, pick, first, tip, attempt }) => {
    const f = fixture(priors, { order });
    const view = await f.run(pick);
    expect(calls(f)).toEqual([{ id: first, attempt, amount: pick.length * UNIT }]);
    expect(priors.map((p) => p.id)).not.toContain(view.cancellationId);
    expect(f.store.refunds.get(view.cancellationId)).toMatchObject({ replacesRefundId: tip, status: 'CANCELLED' });
    expect(f.alerts).toEqual([]);
  });

  test.each<{ what: string; priors: Prior[]; pick: Item[]; reason: string }>([
    { what: '묶음을 늘림', priors: [{ id: R1, items: ['a'], ...unknownOnce }], pick: ['a', 'b'], reason: 'overlap' },
    { what: '묶음을 줄임', priors: [{ id: R1, items: ['a', 'b'], ...unknownOnce }], pick: ['a'], reason: 'overlap' },
    { what: '묶음의 크기는 같고 하나만 겹침', priors: [{ id: R1, items: ['a', 'b'], ...unknownOnce }], pick: ['b', 'c'], reason: 'overlap' },
    { what: '하나는 분명하고 하나는 결과를 모른 환급을 함께 고름', priors: [{ id: R1, items: ['a'], ...wrongAccount }, { id: R2, items: ['b'], ...unknownOnce }], pick: ['a', 'b'], reason: 'overlap' },
    { what: '결과를 모른 환급 둘과 만남', priors: [{ id: R1, items: ['a'], ...unknownOnce }, { id: R2, items: ['b'], ...unknownOnce }], pick: ['a', 'b'], reason: 'two-chains' },
    { what: '묶음은 같은데 금액이 다름', priors: [{ id: R1, items: ['a'], ...unknownOnce, amount: 22_000 }], pick: ['a'], reason: 'amount' },
    { what: '이을 시도 번호가 4', priors: [{ id: R1, items: ['a'], ...unknownOnce }, { id: R2, items: ['a'], ...wrongAccount, after: R1 }, { id: R3, items: ['a'], ...wrongAccount, after: R2 }, { id: R4, items: ['a'], ...wrongAccount, after: R3 }], pick: ['a'], reason: 'attempts' },
  ])('P-T79 단위 ③ $what 이면 409이고 아무것도 쓰지 않으며 부르지 않고, SEV2 한 줄에 주문 ID와 까닭 $reason 을 남긴다', async ({ priors, pick, reason }) => {
    const f = fixture(priors, { order });
    await expect(f.run(pick)).rejects.toMatchObject({ status: 409, type: 'merch-cancel-not-allowed' });
    expect({ 호출: calls(f), 그대로: f.unchanged() }).toEqual({ 호출: [], 그대로: true });
    expect(f.alerts).toEqual([expect.objectContaining({ kind: 'merch-refund-unresolved', severity: 'SEV2', orderId: f.orderId })]);
    expect(Object.values(f.alerts[0]!)).toContain(reason);
  });

  test.each(['REQUESTED', 'CANCEL_PENDING'] as const)('P-T79 단위 ③ 앞 환급이 끝나지 않았으면(%s) 지금처럼 409이고 부르지 않으며 SEV2는 없다', async (end) => {
    const f = fixture([{ id: R1, items: ['a'], end }], { order });
    await expect(f.run(['a'])).rejects.toMatchObject({ status: 409, type: 'merch-cancel-not-allowed' });
    expect({ 호출: calls(f), 그대로: f.unchanged(), 경보: f.alerts }).toEqual({ 호출: [], 그대로: true, 경보: [] });
  });

  // 항목을 READY로 읽은 바로 뒤 앞 환급이 끝난 순간의 모습이다(계획 §5.3). 실제 겹침은 payment-svc의 ⑧ 세부 7 ㉱가 본다
  test.each(
    [
      { what: '앞 환급이 완료됐으면', priors: [{ id: R1, items: ['a'], end: 'CANCELLED', retried: 1 }], pick: ['a'] },
      { what: '결과를 모른 뒤 이은 환급이 완료됐으면', priors: [{ id: R1, items: ['a'], ...unknownOnce }, { id: R2, items: ['a'], end: 'CANCELLED', after: R1 }], pick: ['a'] },
      { what: '함께 고른 다른 항목의 결과를 몰라도 하나가 완료됐으면', priors: [{ id: R1, items: ['a'], end: 'CANCELLED' }, { id: R2, items: ['b'], end: 'RETRY_EXHAUSTED', retried: 5 }], pick: ['a', 'b'] },
    ].flatMap((row) => [{ ...row, method: '가상계좌' }, { ...row, method: '카드' }]) as { what: string; priors: Prior[]; pick: Item[]; method: string }[],
  )('P-T79 단위 ③ $method: 항목은 READY인데 $what 409이고 쓰지도 부르지도 않으며 SEV2는 없다', async ({ priors, pick, method }) => {
    const f = fixture(priors, { card: method === '카드', order });
    await expect(f.run(pick)).rejects.toMatchObject({ status: 409, type: 'merch-cancel-not-allowed' });
    expect({ 호출: calls(f), 그대로: f.unchanged(), 경보: f.alerts }).toEqual({ 호출: [], 그대로: true, 경보: [] });
  });

  test('P-T79 단위 ③ 카드는 다시 부르기를 다 쓴 환급을 되살린다: 새 행을 만들지 않고 같은 취소 ID·시도 0으로 부르며, 또 모르면 다시 부를 시각이 잡힌다', async () => {
    const f = fixture([{ id: R1, items: ['a'], end: 'RETRY_EXHAUSTED', retried: 5 }], { card: true, order });
    f.payments.cancelOutcomes = ['UNKNOWN'];
    const view = await f.run(['a']);
    expect(view).toMatchObject({ cancellationId: R1, status: 'REFUND_PENDING', refundAmount: UNIT });
    expect(calls(f)).toEqual([{ id: R1, attempt: 0, amount: UNIT }]);
    expect([...f.store.refunds.keys()]).toEqual([R1]);
    expect(f.store.refunds.get(R1)).toMatchObject({ status: 'CANCEL_PENDING', attempts: 0, failReason: null, nextAtMs: NOW + 60_000 });
    // 항목 자리도 다시 잡혀 같은 항목의 취소가 겹치지 않는다
    expect([...f.store.refundItems.values()].map((x) => x.resolvedAtMs)).toEqual([null]);
  });

  test('P-T79 단위 ③ 카드의 업무 거절 뒤에는 되살리지 않고 새 ID·시도 0으로 부른다', async () => {
    const f = fixture([{ id: R1, items: ['a'], end: 'PG_REJECTED' }], { card: true, order });
    const view = await f.run(['a']);
    expect(view.cancellationId).not.toBe(R1);
    expect(calls(f)).toEqual([{ id: view.cancellationId, attempt: 0, amount: UNIT }]);
  });
});
