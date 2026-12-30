// N-T49 회차 취소·연기 이메일과 양도받은 사람의 알림(ADR-0680, docs/features/notify.md §4.19, docs/design/d5 §9.3 ①~④, FR-055).
// 가짜는 시계·메일·푸시·받는 사람 조회·공연 조회·양도 조회에만 쓴다. 문안은 정본의 글과 대조한다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryNotificationInboxStore,
  MemoryNotificationIntakeWriter,
  MemoryRecipientDirectory,
  NotificationIntake,
  type BookingNoticeCatalog,
  type TradeNoticeEvent,
} from '../src/modules/notify/index.js';
import type { NoticeCatalogView, OrderTransferReader, OrderTransfers } from '../src/modules/notify/domain/fan-notify-ports.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const SHOW: BookingNoticeCatalog = { productionName: '겨울 콘서트', venueName: '피켓홀', eventStartsAt: '2027-01-09T10:30:00.000Z', tierNames: {}, sellerName: '하늘기획', seller: null };
const INTERMEDIARY = 'PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다.';

class Transfers implements OrderTransferReader {
  readonly calls: Parameters<OrderTransferReader['read']>[0][] = [];
  answer: OrderTransfers = { holderAccountIds: [], withdrawnOffers: 0 };
  down = false;
  async read(q: Parameters<OrderTransferReader['read']>[0]): Promise<OrderTransfers> {
    this.calls.push(q);
    if (this.down) throw new Error('ticket-svc UNAVAILABLE');
    return this.answer;
  }
}

function setup(show: BookingNoticeCatalog | undefined = SHOW) {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const mail = new FakeMailTransport();
  const recipients = new MemoryRecipientDirectory();
  const transfers = new Transfers();
  const person = (email: string): string => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email, phone: null });
    return accountId;
  };
  const payer = person('payer@example.test');
  const catalog: NoticeCatalogView = { getBookingNotice: async () => show };
  const intake = new NotificationIntake({ store, jobWriter: new MemoryNotificationIntakeWriter(store, inbox), clock, optOutKey: OPTOUT_KEY, catalog, orderTransfers: transfers });
  const worker = new FanNotificationWorker({ store, mail, push: new FakePushTransport(), recipients, clock, optOutKey: OPTOUT_KEY, catalog, publicOrigin: 'https://peaket.test/' });
  const event = (o: Partial<TradeNoticeEvent> = {}): TradeNoticeEvent => ({
    type: 'EVENT_CANCELLATION_CONFIRMED',
    orderId: randomUUID(),
    eventId: randomUUID(),
    accountId: payer,
    eventKey: randomUUID(),
    fanNoticeReason: '공연장 안전 점검으로 공연을 열 수 없습니다',
    tickets: [{ seatId: randomUUID(), price: 99_000 }, { seatId: randomUUID(), price: 55_000 }],
    refundDueAt: '2027-01-05T14:59:59.999Z',
    ...o,
  });
  const send = async (e: TradeNoticeEvent) => {
    await intake.tradeEvent(e);
    await worker.processDue(new Date(NOW));
  };
  const mailTo = (email: string) => mail.sent.filter((m) => m.to === email);
  return { store, inbox, mail, transfers, intake, person, payer, event, send, mailTo };
}

describe('N-T49 회차 취소 이메일', () => {
  test('N-T49 ① 제목과 본문에 공연명·일시·장소·매수·금액·환급 마감일·사유·판매자 고지가 있다', async () => {
    const t = setup();
    const e = t.event();
    await t.send(e);
    const [m] = t.mailTo('payer@example.test');
    expect(m!.subject).toBe('[피켓] 겨울 콘서트 2027-01-09 19:30 공연이 취소되었습니다');
    for (const text of [
      '겨울 콘서트 2027-01-09 19:30(피켓홀) 공연이 취소되었습니다.',
      '취소 사유: 공연장 안전 점검으로 공연을 열 수 없습니다',
      '결제하신 2매 ₩154,000은 공제 없이 전액 환급합니다. 결제하신 수단으로 2027년 1월 5일까지 결제 취소를 마치며',
      `예매 내역 보기: https://peaket.test/my/orders/${e.orderId}`,
      `판매자: 하늘기획. ${INTERMEDIARY}`,
    ])
      expect(m!.body).toContain(text);
    // 해당하지 않는 문단은 넣지 않는다
    expect(m!.body).not.toMatch(/가상계좌|배상금|양도/);
    expect(m!.html).toContain('<h1');
  });

  test('N-T49 ② 가상계좌·배상 대상·양도한 표·거둔 양도 요청이 있으면 그 문단만 더한다', async () => {
    const t = setup();
    t.transfers.answer = { holderAccountIds: [t.person('friend@example.test')], withdrawnOffers: 2 };
    await t.send(t.event({ refundAccountRequired: true, compensationAmount: 15_400 }));
    const [m] = t.mailTo('payer@example.test');
    expect(m!.body).toContain('가상계좌로 결제하셨다면 환급받을 계좌를 알려 주셔야 환급됩니다.');
    expect(m!.body).toContain('배상금 ₩15,400(실제 결제 금액의 10%)을 판매자를 대신해 피켓이 먼저 지급합니다.');
    expect(m!.body).toContain('다른 분께 양도한 티켓도 환급은 결제하신 분께 갑니다.');
    expect(m!.body).toContain('보내신 양도 요청 2건은 공연 취소로 철회했고');
  });

  test('N-T49 ③ 표를 양도받은 사람에게 따로 한 통씩 보내고, 금액은 알리지 않는다', async () => {
    const t = setup();
    const e = t.event();
    t.transfers.answer = { holderAccountIds: [t.person('friend@example.test'), t.person('family@example.test')], withdrawnOffers: 0 };
    await t.send(e);
    await t.send(e);
    expect(t.transfers.calls[0]).toEqual({ orderId: e.orderId, seatIds: e.tickets!.map((x) => x.seatId), change: 'CANCELLED' });
    for (const to of ['friend@example.test', 'family@example.test']) {
      const mails = t.mailTo(to);
      expect(mails.map((m) => m.subject)).toEqual(['[피켓] 겨울 콘서트 2027-01-09 19:30 공연이 취소되었습니다']);
      expect(mails[0]!.body).toContain('가지고 계신 티켓은 양도받은 티켓이라 환급은 결제하신 분께 갑니다.');
      expect(mails[0]!.body).toContain(INTERMEDIARY);
      expect(mails[0]!.body).not.toContain('₩');
      expect(mails[0]!.body).not.toContain(e.orderId);
    }
    expect(t.mailTo('payer@example.test')).toHaveLength(1);
    expect([...t.inbox.rows.values()].map((r) => r.kind).sort()).toEqual(['EVENT_CANCELLATION_CONFIRMED', 'EVENT_CANCELLED_HOLDER', 'EVENT_CANCELLED_HOLDER']);
  });

  test('N-T49 ④ 양도 상황을 읽지 못하면 아무것도 적지 않고 던져 사건을 다시 받게 한다', async () => {
    const t = setup();
    t.transfers.down = true;
    await expect(t.intake.tradeEvent(t.event())).rejects.toThrow('ticket-svc UNAVAILABLE');
    expect(t.store.jobs.size).toBe(0);
  });

  test('N-T49 ⑤ 긴 사유와 긴 공연 이름도 알림 크기 상한 안에 들어간다', async () => {
    const t = setup({ ...SHOW, productionName: '가'.repeat(200) });
    await t.send(t.event({ fanNoticeReason: '나'.repeat(400), compensationAmount: 1, refundAccountRequired: true }));
    const [m] = t.mailTo('payer@example.test');
    expect(m!.body).toContain(`취소 사유: ${'나'.repeat(200)}\n`);
  });

  test('N-T49 ⑥ HTML에서는 공연 이름과 사유가 태그로 읽히지 않는다 [ASVS v5.0.0-1.2.1]', async () => {
    const t = setup({ ...SHOW, productionName: '<b>쇼</b>' });
    await t.send(t.event({ fanNoticeReason: '<img src=x>' }));
    const html = t.mailTo('payer@example.test')[0]!.html!;
    expect(html).not.toMatch(/<b>쇼|<img/);
    expect(html).toContain('&lt;b&gt;쇼&lt;/b&gt;');
  });
});

describe('N-T49 회차 연기 이메일', () => {
  const POSTPONED = { type: 'EVENT_POSTPONED', postponedTo: '2027-02-20T10:30:00.000Z', refundWindowClosesAt: '2027-02-20T10:30:00.000Z' } as const;

  test('N-T49 ⑦ 원래 일정과 바뀐 일정, 신청 기한이 있고 환급 신청 화면으로 간다', async () => {
    const t = setup();
    await t.send(t.event({ ...POSTPONED, originalStartsAt: SHOW.eventStartsAt }));
    const [m] = t.mailTo('payer@example.test');
    expect(m!.subject).toBe('[피켓] 겨울 콘서트 공연 일정이 2027-02-20 19:30로 바뀌었습니다');
    expect(m!.body).toContain('원래 일정: 2027-01-09 19:30 · 피켓홀\n바뀐 일정: 2027-02-20 19:30 · 피켓홀');
    expect(m!.body).toContain('2027-02-20 19:30(바뀐 공연 시작 전)까지 공제 없이 전액 환급을 신청할 수 있습니다.');
    expect(m!.body).toContain('환급 신청하기: https://peaket.test/my/tickets');
  });

  test('N-T49 ⑧ 공연 정보가 이미 새 일정이면 원래 일정을 새 일정으로 적지 않는다', async () => {
    const t = setup({ ...SHOW, eventStartsAt: POSTPONED.postponedTo });
    await t.send(t.event(POSTPONED));
    expect(t.mailTo('payer@example.test')[0]!.body).toContain('원래 일정: 예매 내역에서 확인해 주세요\n바뀐 일정: 2027-02-20 19:30');
  });

  test('N-T49 ⑨ 같은 회차를 다시 연기하면 다시 알리고, 양도받은 사람에게는 돌려주는 길을 알린다', async () => {
    const t = setup();
    const e = t.event({ ...POSTPONED, originalStartsAt: SHOW.eventStartsAt });
    t.transfers.answer = { holderAccountIds: [t.person('friend@example.test')], withdrawnOffers: 0 };
    await t.send(e);
    await t.send({ ...e, eventKey: randomUUID(), originalStartsAt: POSTPONED.postponedTo, postponedTo: '2027-03-06T10:30:00.000Z' });
    expect(t.mailTo('payer@example.test')).toHaveLength(2);
    const holder = t.mailTo('friend@example.test');
    expect(holder).toHaveLength(2);
    expect(holder[0]!.body).toContain('[결제자에게 돌려주기]로 티켓을 돌려준 뒤 결제하신 분이 신청합니다.');
    expect(t.transfers.calls[0]!.change).toBe('POSTPONED');
  });
});
