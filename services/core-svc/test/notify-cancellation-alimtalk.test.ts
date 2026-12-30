// N-T45 회차 취소 확정 알림톡·문자 대체(ADR-0661, docs/features/notify.md §4.19, d5 §9.1 '회차 취소·연기').
// 가짜는 시계·메일·문자 대행·받는 사람 조회·주문 조회·공연 조회에만 쓰고, 인테이크·워커·알림함 규칙은 진짜를 쓴다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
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
  PromNotifySignals,
  SmsTransportError,
  smsByteLength,
  type BookingNoticeCatalog,
  type BookingNoticeReader,
  type BookingNoticeView,
  type TradeNoticeEvent,
} from '../src/modules/notify/index.js';
import { unavailableSms } from '../src/modules/notify/adapters/fake-transports.js';
import type { NoticeCatalogView, SmsTransport, TextSkipReason } from '../src/modules/notify/domain/fan-notify-ports.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const KIND = 'EVENT_CANCELLATION_CONFIRMED';
const SHOW: BookingNoticeCatalog = { productionName: '겨울 콘서트', venueName: '피켓홀', eventStartsAt: '2027-01-09T10:30:00.000Z', tierNames: {}, seller: null };

class Catalog implements NoticeCatalogView {
  readonly calls: { eventId: string; tierIds: readonly string[] }[] = [];
  answer: BookingNoticeCatalog | undefined = SHOW;
  down = false;
  async getBookingNotice(eventId: string, tierIds: readonly string[]): Promise<BookingNoticeCatalog | undefined> {
    this.calls.push({ eventId, tierIds });
    if (this.down) throw new Error('connection reset');
    return this.answer;
  }
}

function setup(o: { phone?: string | null; budgetExhausted?: boolean; sms?: SmsTransport } = {}) {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const mail = new FakeMailTransport();
  const sms = new FakeSmsTransport();
  const recipients = new MemoryRecipientDirectory();
  const catalog = new Catalog();
  const accountId = randomUUID();
  // 계정의 번호는 주문의 예매자 번호와 다르다. 이 번호로 가면 안 된다
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test', phone: '+821099999999' });

  const event: TradeNoticeEvent = { type: KIND, orderId: randomUUID(), eventId: randomUUID(), accountId, occurredAtMs: NOW, fanNoticeReason: '주최 측 사정으로 회차가 취소되었습니다' };
  // 취소된 주문이라 예매 확정 알림은 허용하지 않는다(noticeAllowed=false). 취소 안내는 그래도 가야 한다
  const notice: BookingNoticeView = { bookingNo: '2026123000001', status: 'REFUNDED', noticeAllowed: false, phoneE164: o.phone === undefined ? '+821012345678' : o.phone, eventId: event.eventId, tierIds: ['R'] };
  const noticeReader: BookingNoticeReader = { get: async (orderId) => (orderId === event.orderId ? notice : undefined) };

  const skipped: string[] = [];
  const fallbacks: string[] = [];
  class RecordingSignals extends PromNotifySignals {
    override textSkipped(reason: TextSkipReason): void {
      skipped.push(reason);
    }
    override templateFallback(reason: 'no_active'): void {
      fallbacks.push(reason);
    }
    override budgetExhausted(): boolean {
      return o.budgetExhausted ?? false;
    }
  }
  const signals = new RecordingSignals();
  const intake = new NotificationIntake({ store, jobWriter: new MemoryNotificationIntakeWriter(store, inbox), clock, optOutKey: OPTOUT_KEY, catalog, signals });
  const worker = new FanNotificationWorker({ store, inbox, mail, push: new FakePushTransport(), sms: o.sms ?? sms, recipients, clock, optOutKey: OPTOUT_KEY, noticeReader, signals });
  const run = () => worker.processDue(new Date(clock.now()));
  const keyOf = (channel: string) => `${KIND}:${event.orderId}:${accountId}:${channel}`;
  const deliveryOf = (channel: string) => store.deliveries.find((d) => d.dedupKey === keyOf(channel));
  const inboxRows = () => [...inbox.rows.values()].map((r) => r.logicalKey);
  return { store, mail, sms, catalog, event, intake, run, keyOf, deliveryOf, inboxRows, skipped, fallbacks };
}

describe('N-T45 회차 취소 확정을 알림톡으로도 보낸다', () => {
  test('N-T45 ① 취소 사건 하나에 이메일과 알림톡이 한 번씩 가고, 같은 사건이 다시 와도 늘지 않는다', async () => {
    const t = setup();
    expect(await t.intake.tradeEvent(t.event)).toBe('created');
    expect([...t.store.jobs.keys()].sort()).toEqual([t.keyOf('ALIMTALK'), t.keyOf('EMAIL')]);
    expect(t.catalog.calls).toEqual([{ eventId: t.event.eventId, tierIds: [] }]);
    expect(await t.intake.tradeEvent(t.event)).toBe('duplicate');

    expect(await t.run()).toMatchObject({ attempted: 2, sent: 2, dead: 0, failed: 0 });
    expect(t.mail.sent).toHaveLength(1);
    expect(t.sms.sent).toHaveLength(1);
    expect(t.sms.sent![0]).toMatchObject({
      to: '+821012345678',
      kind: KIND,
      locale: 'ko',
      templateVariables: { 공연명: '겨울 콘서트', 회차일시: '2027-01-09 19:30' },
      queuedAtMs: NOW,
      allowSmsFallback: true,
    });
    expect(t.deliveryOf('ALIMTALK')).toMatchObject({ status: 'SENT', channel: 'ALIMTALK', requestedChannel: 'ALIMTALK' });

    expect(await t.intake.tradeEvent(t.event)).toBe('duplicate');
    expect(await t.run()).toMatchObject({ attempted: 0 });
    expect(t.inboxRows()).toEqual([`${KIND}:${t.event.orderId}:${t.event.accountId}`]);
  });

  test('N-T45 ② 쓸 템플릿이 없으면 문자로 한 번 가고, 알림함에는 한 줄만 남는다', async () => {
    const t = setup();
    await t.intake.tradeEvent(t.event);
    t.sms.fail!.push(new SmsTransportError('PERMANENT', `template-missing: ${KIND}`, 400, undefined, 'template-missing'));
    await t.run();
    expect(t.fallbacks).toEqual(['no_active']);
    expect(await t.run()).toMatchObject({ attempted: 1, sent: 1 });
    expect(await t.run()).toMatchObject({ attempted: 0 });

    // 관제 장부의 문자 대체 문안(ops-svc 카탈로그 EVENT_CANCELLATION_CONFIRMED ko v1)과 같은 글이고, 짧은 문자(90바이트) 안이다
    const body = '피켓: 겨울 콘서트 2027-01-09 19:30 회차 취소. 환불은 결제 수단으로 처리됩니다.';
    expect(t.sms.sent).toEqual([{ to: '+821012345678', body, messageKey: `${t.keyOf('ALIMTALK')}:SMS` }]);
    expect(smsByteLength(body)).toBeLessThanOrEqual(90);
    expect(t.mail.sent).toHaveLength(1);
    expect(t.inboxRows()).toEqual([`${KIND}:${t.event.orderId}:${t.event.accountId}`]);
  });

  test('N-T45 ③ 대행사가 같은 요청에서 문자로 바꿔 보내면 문자 작업을 더 만들지 않는다', async () => {
    const t = setup();
    await t.intake.tradeEvent(t.event);
    t.sms.results!.push({ channel: 'SMS', providerMessageId: 'solapi-1' });
    await t.run();
    expect(await t.run()).toMatchObject({ attempted: 0 });
    expect(t.sms.sent).toHaveLength(1);
    expect(t.deliveryOf('ALIMTALK')).toMatchObject({ status: 'SENT', channel: 'SMS', requestedChannel: 'ALIMTALK' });
  });

  test.each([
    ['번호가 없으면', null, 'no_phone'],
    ['해외 번호면', '+12025550123', 'foreign'],
  ])('N-T45 ④ %s 알림톡만 건너뛰고 이메일은 간다', async (_name, phone, reason) => {
    const t = setup({ phone });
    await t.intake.tradeEvent(t.event);
    expect(await t.run()).toMatchObject({ sent: 1, suppressed: 1, dead: 0, failed: 0 });
    expect(t.mail.sent).toHaveLength(1);
    expect(t.sms.sent).toEqual([]);
    expect(t.skipped).toEqual([reason]);
  });

  test('N-T45 ⑤ 월 예산이 바닥나면 알림톡은 가고 문자 대체만 하지 않는다', async () => {
    const t = setup({ budgetExhausted: true });
    await t.intake.tradeEvent(t.event);
    await t.run();
    expect(t.sms.sent).toEqual([expect.objectContaining({ kind: KIND, allowSmsFallback: false })]);

    const missing = setup({ budgetExhausted: true });
    await missing.intake.tradeEvent(missing.event);
    missing.sms.fail!.push(new SmsTransportError('PERMANENT', 'template-missing', 400, undefined, 'template-missing'));
    await missing.run();
    expect(await missing.run()).toMatchObject({ attempted: 0 });
    expect(missing.sms.sent).toEqual([]);
  });

  test('N-T45 ⑤-b 문자 작업을 만든 뒤 예산이 바닥나면 그 문자도 보내지 않는다', async () => {
    const o = { budgetExhausted: false };
    const t = setup(o);
    await t.intake.tradeEvent(t.event);
    t.sms.fail!.push(new SmsTransportError('PERMANENT', 'template-missing', 400, undefined, 'template-missing'));
    await t.run();
    o.budgetExhausted = true;
    expect(await t.run()).toMatchObject({ attempted: 1, sent: 0, suppressed: 1 });
    expect(t.skipped).toEqual(['budget']);
    expect(t.sms.sent).toEqual([]);
  });

  test('N-T45 ⑥ 문자 대행이 꺼져 있으면 실패로 남기지 않고 건너뛴다. 이메일은 간다', async () => {
    const t = setup({ sms: unavailableSms });
    await t.intake.tradeEvent(t.event);
    expect(await t.run()).toMatchObject({ sent: 1, suppressed: 1, dead: 0, failed: 0, retrying: 0 });
    expect(await t.run()).toMatchObject({ attempted: 0 });
    expect(t.skipped).toEqual(['no_provider']);
    expect(t.mail.sent).toHaveLength(1);
  });

  test('N-T45 ⑦ 공연 정보를 읽다 실패하면 아무것도 적지 않고, 사건을 다시 받으면 이메일과 알림톡을 함께 적는다', async () => {
    const t = setup();
    t.catalog.down = true;
    await expect(t.intake.tradeEvent(t.event)).rejects.toThrow('connection reset');
    // 이메일에도 공연 이름과 일시가 들어가야 하므로 읽지 못한 채로 먼저 보내지 않는다(ADR-0680)
    expect([...t.store.jobs.keys()]).toEqual([]);

    t.catalog.down = false;
    expect(await t.intake.tradeEvent(t.event)).toBe('created');
    expect([...t.store.jobs.keys()].sort()).toEqual([t.keyOf('ALIMTALK'), t.keyOf('EMAIL')]);
  });

  test('N-T45 ⑦-b 없는 회차면 이메일만 간다', async () => {
    const t = setup();
    t.catalog.answer = undefined;
    expect(await t.intake.tradeEvent(t.event)).toBe('created');
    expect([...t.store.jobs.keys()]).toEqual([t.keyOf('EMAIL')]);
  });

  test('N-T45 ⑧ 연기·환급·환급 실패에는 알림톡을 보내지 않는다(웹 푸시를 받지 않는 계정이면 이메일만 간다)', async () => {
    const t = setup();
    const { orderId, eventId, accountId } = t.event;
    for (const type of ['EVENT_POSTPONED', 'REFUNDED', 'REFUND_FAILED'] as const) await t.intake.tradeEvent({ type, orderId, eventId, accountId });
    expect([...t.store.jobs.values()].map((j) => j.channel)).toEqual(['EMAIL', 'EMAIL', 'EMAIL']);
  });
});
