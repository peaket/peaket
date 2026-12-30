// 파트너 웹훅에 넣을 사건을 만드는 쪽(ADR-0564, FR-025, N-T41). 처리기·발송 원장은 진짜이고 저장소와 purchase-svc 응답만 메모리다.
import { webhookContract } from './webhook-contract.js';
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { CoreEventSaleChangedHandler } from '../src/modules/catalog/index.js';
import { HttpOrderCancellations, MemoryWebhookStore, NotifyEventHandler, SettlementNoticeHandler, WEBHOOK_EVENT_TYPES, WebhookDispatcher, WebhookSources } from '../src/modules/notify/index.js';
import { onceOf } from './support.js';
import { seatsEventReaderFromEnv } from '../src/consumers/seats-event-reader.js';

const NOW = Date.parse('2026-12-25T03:00:00.000Z');
const AT = '2026-12-25T02:59:00.000Z';
const [PROMOTER, OTHER, EVENT, ORDER, C1, C2] = Array.from({ length: 6 }, () => randomUUID()) as [string, string, string, string, string, string];

async function setup(o: { eventTypes?: readonly string[] } = {}) {
  const store = new MemoryWebhookStore();
  const add = (promoterId: string, eventTypes: readonly string[]) =>
    store.insertEndpoint({ endpointId: randomUUID(), promoterId, url: 'https://partner.example.com/h', eventTypes: [...eventTypes] as never, status: 'ACTIVE', disabledReason: null, secret: 'whsec_x', previousSecret: null, secretIssuedAt: new Date(NOW), previousSecretValidUntil: null, version: 1 }, onceOf('CREATE_PARTNER_WEBHOOK'));
  await add(PROMOTER, o.eventTypes ?? WEBHOOK_EVENT_TYPES);
  await add(OTHER, WEBHOOK_EVENT_TYPES);
  const asked: string[] = [];
  let answer: { status: number; body: unknown } = { status: 200, body: { items: [] } };
  const clock = fakeClock({ now: NOW });
  const cancellations = new HttpOrderCancellations({
    request: async (r: { path: string; params?: Record<string, string> }) => {
      asked.push(r.path.replace('{orderId}', r.params!['orderId']!));
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    },
  } as never);
  const sources = new WebhookSources({
    dispatcher: new WebhookDispatcher({ store, transport: { send: async () => ({ status: 200 }) }, clock }),
    owners: { findRound: async (id) => (id === EVENT ? { promoterId: PROMOTER } : undefined) },
    clock,
    cancellations,
  });
  const sent = () =>
    [...store.deliveries.values()].map((d) => {
      expect(store.endpoints.get(d.endpointId)!.promoterId, '다른 판매자에게 갔다').toBe(PROMOTER);
      // 계약(openapi PartnerWebhookEvent)의 필수 칸이 모두 있고 모르는 칸이 없다
      expect(webhookContract.problems(d.payload), JSON.stringify(d.payload)).toEqual([]);
      return d.payload as { type: string; timestamp: string; data: Record<string, unknown> };
    });
  return { sources, sent, asked, reply: (a: typeof answer) => void (answer = a) };
}

const order = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT,
  orderId: ORDER,
  accountId: randomUUID(),
  type: 'CONFIRMED',
  amount: 220_000,
  seatIds: ['A-1-1', 'A-1-2'],
  items: [
    { seatId: 'A-1-1', tierId: 'R', sectionId: 'A', price: 110_000 },
    { seatId: 'A-1-2', tierId: 'R', sectionId: 'A', price: 110_000 },
  ],
  seatAssignment: 'PICK',
  firstInStage: true,
  occurredAt: AT,
  eventKey: randomUUID(),
  ...over,
});
const message = (topic: string, value: unknown) => ({ topic, partition: 0, offset: '1', key: 'k', value: Buffer.from(JSON.stringify(value)) }) as never;
const noIntake = { tradeEvent: async () => undefined, loginMethodChanged: async () => undefined, newDeviceLogin: async () => undefined, adConsentChanged: async () => undefined, verificationExpiring: async () => undefined, accountMerged: async () => undefined } as never;

describe('N-T41 파트너 웹훅 사건을 만드는 쪽', () => {
  test('N-T41 ① 처음 확정된 주문만 판매자에게 한 번 간다. 등급마다 매수를 세고 계정·좌석은 싣지 않는다', async () => {
    const f = await setup();
    const h = new NotifyEventHandler({ intake: noIntake, webhooks: f.sources });
    const run = async (v: unknown) => h.handle(await h.decode(message('trade.orders', v)));
    const o = order();
    await run(o);
    await run(o); // 다시 받아도 한 건이다
    await run(order({ firstInStage: false })); // 입금 되돌림 뒤 다시 확정
    await run(order({ type: 'APPROVED' }));
    expect(f.sent()).toEqual([{ type: 'order.confirmed', timestamp: AT, data: { eventId: EVENT, orderId: ORDER, ticketCount: 2, amount: 220_000, tiers: [{ tierId: 'R', count: 2 }], confirmedAt: AT } }]);
    expect(JSON.stringify(f.sent())).not.toMatch(new RegExp(`${o.accountId}|A-1-1`));
  });

  test('N-T41 ② 취소는 표마다 한 건이고, 일부 취소와 환급 완료 사건이 겹쳐 와도 같은 취소는 한 번이다', async () => {
    const f = await setup();
    const h = new NotifyEventHandler({ intake: noIntake, webhooks: f.sources });
    const run = async (v: unknown) => h.handle(await h.decode(message('trade.orders', v)));
    const one = { cancellationId: C1, refundAmount: 99_000, cause: 'FAN', cancelledAt: AT };
    f.reply({ status: 200, body: { items: [one] } });
    await run(order({ type: 'PARTIALLY_REFUNDED' }));
    f.reply({ status: 200, body: { items: [one, { ...one, cancellationId: C2, cause: 'OPERATOR' }] } });
    await run(order({ type: 'REFUNDED', refundAmount: 99_000 }));
    expect(f.sent().map((x) => [x.type, x.data['cause'], x.data['refundAmount'], x.data['ticketCount']])).toEqual([
      ['order.cancelled', 'FAN', 99_000, 1],
      ['order.cancelled', 'OPERATOR', 99_000, 1],
    ]);
    // purchase-svc가 답하지 못하면 던져 소비자가 다시 한다
    f.reply({ status: 503, body: {} });
    await expect(run(order({ type: 'PARTIALLY_REFUNDED' }))).rejects.toThrow('503');
  });

  test('N-T41 ③ 구독하지 않은 종류는 만들지 않고 purchase-svc에도 묻지 않는다. 오래된 사건과 없는 회차도 만들지 않는다', async () => {
    const f = await setup({ eventTypes: ['event.sold_out'] });
    await f.sources.orderCancelled({ eventId: EVENT, orderId: ORDER, occurredAt: new Date(AT) });
    await f.sources.soldOut({ eventId: EVENT, version: 1, soldOutAt: new Date(NOW - 8 * 86_400_000) });
    await f.sources.soldOut({ eventId: randomUUID(), version: 1, soldOutAt: new Date(AT) });
    expect(f.asked).toEqual([]);
    expect(f.sent()).toEqual([]);
  });

  test('N-T41 ④ 매진으로 바뀐 판에서만 가고, 등급 매진만 더해진 뒤 판과 매진이 풀린 판에서는 가지 않는다', async () => {
    const f = await setup();
    let state: { version: number; status: string } | undefined;
    const store = { apply: async (e: { version: number; status: string }) => ((state = { version: e.version, status: e.status }), 'applied'), current: async () => state };
    const h = new CoreEventSaleChangedHandler(store as never, seatsEventReaderFromEnv({ PEAKET_ENV: 'local' }), { onSoldOut: (e) => f.sources.soldOut(e) });
    const sale = async (version: number, status: string, previousStatus: string) => h.handle(await h.decode(message('trade.seats', { eventId: EVENT, status, previousStatus, version, changedAt: AT, eventKey: randomUUID() })));
    await sale(1, 'ON_SALE', 'UPCOMING');
    await sale(2, 'SOLD_OUT', 'ON_SALE');
    await sale(3, 'SOLD_OUT', 'ON_SALE'); // 같은 매진인데 앞 상태를 그대로 싣는다
    await sale(4, 'ON_SALE', 'SOLD_OUT');
    await sale(5, 'SOLD_OUT', 'ON_SALE'); // 다시 매진
    expect(f.sent().map((x) => x.type)).toEqual(['event.sold_out', 'event.sold_out']);
  });

  test('N-T41 ⑤ 정산서 통지·지급 완료·지급 실패가 계약의 칸으로 가고, 지급액 칸이 없는 옛 통지는 알림함만 받는다', async () => {
    const f = await setup();
    const noticed: string[] = [];
    const h = new SettlementNoticeHandler({ settlement: async (n) => void noticed.push(n.what.type) }, f.sources);
    const base = { promoterId: PROMOTER, statementId: randomUUID(), pg: 'TOSS', pgStore: 'STANDARD', occurredAt: AT };
    const run = async (over: Record<string, unknown>) => h.handle(h.decode(message('trade.settlements', { ...base, eventKey: randomUUID(), ...over })));
    const event = { kind: 'EVENT', eventId: EVENT };
    await run({ ...event, type: 'STATEMENT_NOTIFIED', revision: 1, payoutAmount: 1_000, disputeDueAt: '2026-12-30T15:00:00.000Z' });
    await run({ kind: 'PRODUCT', eventId: null, periodStart: '2026-12-14', periodEnd: '2026-12-20', type: 'PAYOUT_COMPLETED', amount: 1_000 });
    await run({ ...event, type: 'PAYOUT_FAILED', amount: 1_000 });
    await run({ ...event, type: 'STATEMENT_NOTIFIED', revision: 1 });
    await run({ ...event, type: 'PAYOUT_HELD', amount: 1_000 });
    expect(f.sent().map((x) => x.type)).toEqual(['statement.notified', 'payout.completed', 'payout.failed']);
    expect(noticed).toEqual(['STATEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'PAYOUT_FAILED', 'STATEMENT_NOTIFIED']);
    await expect(run({ ...event, type: 'PAYOUT_FAILED' })).rejects.toThrow('지급 실패');
  });

  test('N-T41 ⑥ 회차 취소·연기 확정은 요청마다 한 번이고 연기는 새 시각과 환급 신청 기한을 싣는다', async () => {
    const f = await setup();
    const common = { eventId: EVENT, promoterId: PROMOTER, fault: 'ORGANIZER' as const, confirmedAt: new Date(AT) };
    const cancel = { ...common, requestId: randomUUID(), kind: 'CANCEL' as const };
    await f.sources.eventCancellationConfirmed(cancel);
    await f.sources.eventCancellationConfirmed(cancel);
    const newStartsAt = new Date('2027-03-05T10:00:00.000Z');
    await f.sources.eventCancellationConfirmed({ ...common, requestId: randomUUID(), kind: 'POSTPONE', newStartsAt, refundRequestDeadline: newStartsAt });
    expect(f.sent().map((x) => x.type)).toEqual(['event.cancelled', 'event.postponed']);
  });
});
