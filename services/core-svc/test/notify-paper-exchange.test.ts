// N-T57 모바일 표를 종이로 바꾼 것을 예매자에게 알린다(ADR-0722, docs/features/notify.md §4.22).
// 가짜는 시계·메일·푸시·문자 대행·받는 사람 조회·주문 조회·공연 조회에만 쓰고, 사건 처리기·인테이크·워커·알림함 규칙은 진짜를 쓴다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { TicketEventsHandler } from '../src/consumers/ticket-events.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryNotificationInboxStore,
  MemoryNotificationIntakeWriter,
  MemoryRecipientDirectory,
  NotificationIntake,
  PaperExchangeNoticeHandler,
  SmsTransportError,
  smsByteLength,
  type BookingNoticeCatalog,
  type BookingNoticeView,
} from '../src/modules/notify/index.js';
import { TicketEndedHandler } from '../src/modules/shop/index.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-31T08:00:00.500Z');
const KIND = 'TICKET_EXCHANGED_TO_PAPER';
const ORIGIN = 'https://peaket.test';
const SHOW: BookingNoticeCatalog = { productionName: '겨울 콘서트', venueName: '피켓홀', eventStartsAt: '2026-12-31T10:30:00.000Z', tierNames: {}, seller: null };

function setup() {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const mail = new FakeMailTransport();
  const sms = new FakeSmsTransport();
  const recipients = new MemoryRecipientDirectory();
  const [orderId, eventId, booker] = [randomUUID(), randomUUID(), randomUUID()];
  recipients.rows.set(booker, { accountId: booker, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test', phone: '+821099999999' });
  const show = { down: false, answer: SHOW as BookingNoticeCatalog | undefined };
  const catalog = {
    getBookingNotice: async () => {
      if (show.down) throw new Error('connection reset');
      return show.answer;
    },
  };
  const notice: BookingNoticeView = { bookingNo: '2026123000001', status: 'CONFIRMED', noticeAllowed: true, phoneE164: '+821012345678', eventId, tierIds: ['R'] };
  const noticeReader = { get: async (id: string) => (id === orderId ? notice : undefined) };
  const intake = new NotificationIntake({ store, jobWriter: new MemoryNotificationIntakeWriter(store, inbox), clock, optOutKey: OPTOUT_KEY, catalog });
  const worker = new FanNotificationWorker({ store, inbox, mail, push: new FakePushTransport(), sms, recipients, clock, optOutKey: OPTOUT_KEY, vapid: vapidKeys(), publicOrigin: ORIGIN, noticeReader });
  const ended: string[] = [];
  const reader = { read: async (v: Uint8Array) => JSON.parse(Buffer.from(v).toString('utf8')) as Record<string, unknown> };
  const handler = new TicketEventsHandler(new TicketEndedHandler({ ticketCancelled: async (ticketId) => void ended.push(ticketId) }, reader), new PaperExchangeNoticeHandler(intake, reader));
  /** 표 한 장의 사건 */
  const deliver = async (over: Record<string, unknown> = {}) => {
    const value = { ticketId: randomUUID(), eventId, orderId, accountId: booker, type: 'EXCHANGED_TO_PAPER', occurredAt: new Date(NOW).toISOString(), eventKey: randomUUID(), ...over };
    const m = { topic: 'trade.tickets', key: eventId, value: Buffer.from(JSON.stringify(value)), partition: 0, offset: 0n, headers: {} } as unknown as Parameters<TicketEventsHandler['decode']>[0]; // type-escape: Kafka 메시지의 나머지 칸은 이 처리기가 읽지 않는다 N-T57
    const event = await handler.decode(m);
    await handler.handle(event);
    return { key: handler.keyOf(event), eventKey: handler.eventKeyOf(event) };
  };
  const subscribe = () => {
    const { p256dh, auth } = pushKeyPair();
    const now = new Date(NOW);
    return store.savePushSubscription({ id: randomUUID(), accountId: booker, endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, endpointHash: randomUUID(), service: 'FCM', p256dh, auth, expiresAt: null, boundAt: now, createdAt: now });
  };
  const run = () => worker.processDue(new Date(clock.now()));
  const jobs = () => [...store.jobs.values()].map((j) => `${j.kind}:${j.channel}`).sort();
  return { store, inbox, mail, sms, show, ended, orderId, booker, deliver, subscribe, run, jobs };
}

describe('N-T57 종이로 바꾼 표를 예매자에게 알린다', () => {
  test('N-T57 ① 표 세 장을 한 번에 바꾸면 이메일·웹 푸시·알림톡이 한 통씩이고, 같은 사건이 다시 와도 늘지 않는다', async () => {
    const t = setup();
    await t.subscribe();
    const ticketId = randomUUID();
    for (const id of [ticketId, randomUUID(), randomUUID(), ticketId]) await t.deliver({ ticketId: id });
    expect(t.jobs()).toEqual([`${KIND}:ALIMTALK`, `${KIND}:EMAIL`, `${KIND}:WEB_PUSH`]);
    expect([...t.store.jobs.values()].map((j) => [j.accountId, j.targetId])).toEqual(Array.from({ length: 3 }, () => [t.booker, t.orderId]));
    expect(await t.run()).toMatchObject({ attempted: 3, sent: 3, dead: 0, failed: 0 });
    expect(t.inbox.rows.size).toBe(1);

    await t.deliver({ ticketId });
    expect(await t.run()).toMatchObject({ attempted: 0 });
  });

  test('N-T57 ② 나중에 남은 표를 또 바꾸면 그때 한 통 더 간다', async () => {
    const t = setup();
    await t.deliver();
    await t.deliver({ occurredAt: new Date(NOW + 60_000).toISOString() });
    expect(t.jobs()).toEqual([`${KIND}:ALIMTALK`, `${KIND}:ALIMTALK`, `${KIND}:EMAIL`, `${KIND}:EMAIL`]);
  });

  test('N-T57 ③ 언제 바꿨는지와 본인이 아니면 현장에 알리라는 말이 있고, 좌석·예매번호·직원은 없다', async () => {
    const t = setup();
    await t.deliver();
    await t.run();
    const [sent] = t.mail.sent;
    expect(sent).toMatchObject({ to: 'fan@example.test', subject: '예매하신 표를 종이 표로 바꿨습니다' });
    expect(sent!.body).toBe(
      [
        '겨울 콘서트(2026-12-31 19:30). 2026-12-31 17:00에 공연장에서 이 예매의 표를 종이 표로 바꿨습니다. 바꾼 표의 휴대폰 QR은 더 쓸 수 없습니다. 본인이 아니면 바로 현장 직원에게 알려 주세요.',
        `자세히 보기: ${ORIGIN}/my/orders/${t.orderId}`,
      ].join('\n\n'),
    );
  });

  test('N-T57 ④ 알림톡은 주문의 예매자 번호로 가고, 쓸 템플릿이 없으면 짧은 문자로 한 번 간다', async () => {
    const t = setup();
    await t.deliver();
    t.sms.fail!.push(new SmsTransportError('PERMANENT', `template-missing: ${KIND}`, 400, undefined, 'template-missing'));
    await t.run();
    expect(await t.run()).toMatchObject({ attempted: 1, sent: 1 });
    // 관제 장부의 문자 대체 문안(ops-svc 카탈로그 TICKET_EXCHANGED_TO_PAPER ko v1)과 같은 글이다
    const body = '피켓: 겨울 콘서트 표를 종이로 바꿨습니다. 본인이 아니면 현장에 알려 주세요.';
    expect(t.sms.sent).toMatchObject([{ to: '+821012345678', body }]);
    expect(smsByteLength(body)).toBeLessThanOrEqual(90);
    expect(t.inbox.rows.size).toBe(1);
  });

  test('N-T57 ⑤ 공연 정보를 읽지 못하면 사건을 다시 받게 던지고, 회차가 없으면 이메일만 보낸다', async () => {
    const t = setup();
    t.show.down = true;
    await expect(t.deliver()).rejects.toThrow('connection reset');
    expect(t.jobs()).toEqual([]);
    t.show.down = false;
    t.show.answer = undefined;
    await t.deliver();
    expect(t.jobs()).toEqual([`${KIND}:EMAIL`]);
  });

  test('N-T57 ⑥ 다른 표 사건은 알리지 않고, 취소된 표의 부가 상품 환급은 그대로 된다. 모양이 틀린 사건은 던진다', async () => {
    const t = setup();
    const ticketId = randomUUID();
    for (const type of ['ISSUED', 'ENTRY_SCANNED', 'UNRECOGNIZED']) await t.deliver({ type });
    const refunded = await t.deliver({ type: 'REFUNDED', ticketId });
    expect([t.ended, refunded.key]).toEqual([[ticketId], ticketId]);
    expect(t.jobs()).toEqual([]);
    // 한 예매의 사건은 차례로 처리한다
    expect((await t.deliver()).key).toBe(t.orderId);
    await expect(t.deliver({ accountId: '' })).rejects.toThrow();
    await expect(t.deliver({ occurredAt: '어제' })).rejects.toThrow(RangeError);
  });
});
