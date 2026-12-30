// N-T48 주문·결제·취소·환급·배상 알림(ADR-0680, docs/features/notify.md §4.20, d5 §9.1).
// 가짜는 시계·메일·푸시·받는 사람 조회·주문 조회에만 쓴다. 사건 처리기·인테이크·워커·알림함 규칙은 진짜다.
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
  NotifyEventHandler,
  type BookingNoticeView,
} from '../src/modules/notify/index.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const HOUR = 3_600_000;
const ORIGIN = 'https://peaket.test';

function setup() {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const mail = new FakeMailTransport();
  const recipients = new MemoryRecipientDirectory();
  const accountId = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test', phone: null });
  const orderId = randomUUID();
  const order: { status: string } = { status: 'AWAITING_DEPOSIT' };
  const noticeReader = {
    get: async (): Promise<BookingNoticeView> => ({ bookingNo: null, status: order.status, noticeAllowed: false, phoneE164: null, eventId: randomUUID(), tierIds: [] }),
  };
  const intake = new NotificationIntake({ store, jobWriter: new MemoryNotificationIntakeWriter(store, inbox), clock, optOutKey: OPTOUT_KEY });
  const worker = new FanNotificationWorker({ store, mail, push: new FakePushTransport(), recipients, clock, optOutKey: OPTOUT_KEY, vapid: vapidKeys(), publicOrigin: ORIGIN, noticeReader });
  const handler = new NotifyEventHandler({ intake });
  const deliver = async (type: string, fields: Record<string, unknown> = {}) => {
    const value = {
      eventId: randomUUID(), orderId, accountId, type, amount: 220_000, seatIds: [], items: [], seatAssignment: 'PICK', occurredAt: new Date(NOW).toISOString(), eventKey: randomUUID(), ...fields,
    };
    const m = { topic: 'trade.orders', key: orderId, value: Buffer.from(JSON.stringify(value)), partition: 0, offset: '0' } as unknown as Parameters<NotifyEventHandler['decode']>[0]; // type-escape: Kafka 메시지의 나머지 칸은 이 처리기가 읽지 않는다 N-T48
    await handler.handle(await handler.decode(m));
  };
  const subscribe = () => {
    const { p256dh, auth } = pushKeyPair();
    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const now = new Date(NOW);
    return store.savePushSubscription({ id: randomUUID(), accountId, endpoint, endpointHash: randomUUID(), service: 'FCM', p256dh, auth, expiresAt: null, boundAt: now, createdAt: now });
  };
  const sendDue = async (atMs = NOW) => {
    if (atMs > clock.now()) clock.advance(atMs - clock.now());
    await worker.processDue(new Date(atMs));
  };
  return { store, inbox, mail, order, orderId, accountId, deliver, subscribe, sendDue, kinds: () => [...store.jobs.values()].map((j) => `${j.kind}:${j.channel}`) };
}

describe('N-T48 주문·환급 알림', () => {
  test('N-T48 ① 표마다의 환급은 저마다의 금액으로 따로 알리고, 같은 사건을 다시 받아도 늘지 않는다', async () => {
    const t = setup();
    const first = { refundAmount: 99_000, refundReason: 'USER', eventKey: randomUUID() };
    await t.deliver('REFUND_COMPLETED', first);
    await t.deliver('REFUND_COMPLETED', { refundAmount: 49_500, refundReason: 'USER' });
    await t.deliver('REFUND_COMPLETED', first);
    // 주문이 모두 환급됐다는 사건은 같은 환급을 다시 말하는 것이라 알리지 않는다
    await t.deliver('REFUNDED', { refundAmount: 49_500 });
    await t.sendDue();
    expect(t.mail.sent.map((m) => /환급 금액 (₩[\d,]+)/.exec(m.body)?.[1]).sort()).toEqual(['₩49,500', '₩99,000']);
    expect(t.mail.sent[0]!.body).toContain(`${ORIGIN}/my/orders/${t.orderId}`);
  });

  test('N-T48 ② 돌려줄 금액이 없는 취소는 0원 환급이라고 하지 않는다', async () => {
    const t = setup();
    await t.deliver('REFUND_COMPLETED', { refundAmount: 0, refundReason: 'USER' });
    await t.sendDue();
    expect(t.mail.sent.map((m) => [m.subject, m.body.includes('₩')])).toEqual([['취소가 끝났습니다', false]]);
  });

  test('N-T48 ③ 환급 실패 알림에 내부 코드가 나가지 않는다', async () => {
    const t = setup();
    for (const code of ['target-not-found', 'failed', 'REJECTED', 'REFUND_ACCOUNT_REQUIRED']) await t.deliver('REFUND_FAILED', { fanNoticeReason: code });
    await t.sendDue();
    expect(t.mail.sent).toHaveLength(4);
    for (const m of t.mail.sent) expect(`${m.subject} ${m.body}`).not.toMatch(/target-not-found|failed|REJECTED|REFUND_ACCOUNT/);
    expect(t.mail.sent.filter((m) => m.body.includes('계좌를 확인하지 못했습니다'))).toHaveLength(1);
  });

  test('N-T48 ④ 환급 계좌와 배상 계좌 요청은 입력 화면 주소를 싣고, 다시 보낸 요청은 다시 알린다', async () => {
    const t = setup();
    const cancellationId = randomUUID();
    const compensationId = randomUUID();
    await t.deliver('REFUND_ACCOUNT_REQUESTED', { refundAmount: 99_000, cancellationId });
    await t.deliver('REFUND_ACCOUNT_REQUESTED', { refundAmount: 99_000, cancellationId });
    await t.deliver('COMPENSATION_ACCOUNT_REQUESTED', { refundAmount: 9_900, compensationId });
    await t.sendDue();
    const bodies = t.mail.sent.map((m) => m.body);
    expect(bodies.filter((b) => b.includes(`${ORIGIN}/my/refunds/${cancellationId}/account`) && b.includes('₩99,000'))).toHaveLength(2);
    expect(bodies.filter((b) => b.includes(`${ORIGIN}/my/compensations/${compensationId}`) && b.includes('₩9,900'))).toHaveLength(1);
  });

  test('N-T48 ⑤ 입금 안내에 금액과 기한이 있고, 아직 입금하지 않았으면 기한 6시간 전에 한 번 더 알린다', async () => {
    const t = setup();
    const dueMs = NOW + 30 * HOUR;
    await t.deliver('AWAITING_DEPOSIT', { depositDueAt: new Date(dueMs).toISOString() });
    await t.sendDue();
    // 2026-12-30 12:00(KST) + 30시간
    expect(t.mail.sent.map((m) => m.body)).toEqual([expect.stringMatching(/2026-12-31 18:00까지 ₩220,000을 입금/)]);
    await t.sendDue(dueMs - 6 * HOUR - 1);
    expect(t.mail.sent).toHaveLength(1);
    await t.sendDue(dueMs - 6 * HOUR);
    expect(t.mail.sent.map((m) => m.subject)).toEqual(['입금을 기다리고 있습니다', '입금 기한이 곧 끝납니다']);
  });

  test('N-T48 ⑥ 그사이 입금했거나 취소된 주문에는 기한 알림을 보내지 않는다', async () => {
    const t = setup();
    const dueMs = NOW + 30 * HOUR;
    await t.deliver('AWAITING_DEPOSIT', { depositDueAt: new Date(dueMs).toISOString() });
    await t.sendDue();
    t.order.status = 'CONFIRMED';
    await t.sendDue(dueMs - 6 * HOUR);
    expect(t.mail.sent).toHaveLength(1);
    expect(t.store.jobs.size).toBe(0);
  });

  test('N-T48 ⑦ 기한을 모르거나 기한이 가까운 입금 안내에는 기한 알림을 잡지 않는다', async () => {
    const t = setup();
    await t.deliver('AWAITING_DEPOSIT');
    await t.deliver('DEPOSIT_REVERSED', { depositDueAt: new Date(NOW + 6 * HOUR).toISOString() });
    expect(t.kinds()).toEqual(['DEPOSIT_REQUESTED:EMAIL', 'DEPOSIT_REVERSED:EMAIL']);
  });

  test('N-T48 ⑧ 결과를 기다리던 실패와 입금 기한 실패만 알리고, 결제창에서 본 실패는 알리지 않는다', async () => {
    const t = setup();
    await t.deliver('FAILED', { failedFrom: 'RESERVED' });
    await t.deliver('FAILED');
    expect(t.kinds()).toEqual([]);
    await t.deliver('FAILED', { failedFrom: 'UNKNOWN' });
    await t.deliver('FAILED', { failedFrom: 'AWAITING_DEPOSIT' });
    expect(t.kinds()).toEqual(['PAYMENT_FAILED:EMAIL', 'DEPOSIT_EXPIRED:EMAIL']);
  });

  test('N-T48 ⑨ 발급 지연·발급 불가·취소 접수·취소 무효·배상 송금을 저마다 알린다', async () => {
    const t = setup();
    await t.deliver('ISSUE_DELAYED');
    await t.deliver('COMPENSATED');
    await t.deliver('CANCELLATION_REQUESTED');
    await t.deliver('CANCELLATION_VOIDED');
    await t.deliver('COMPENSATION_PAID', { compensationAmount: 22_000 });
    await t.deliver('COMPENSATION_FAILED', { compensationAmount: 22_000 });
    await t.sendDue();
    expect(t.mail.sent.map((m) => m.subject)).toEqual([
      '결제가 끝났고 티켓을 발급하고 있습니다',
      '티켓을 발급하지 못해 결제를 취소했습니다',
      '취소를 접수했습니다',
      '취소가 무효로 처리되었습니다',
      '배상금을 보냈습니다',
      '배상금을 보내지 못했습니다',
    ]);
    expect(t.mail.sent[1]!.body).toContain('₩220,000');
    expect(t.mail.sent[4]!.body).toContain('₩22,000');
  });

  test('N-T48 ⑩ 웹 푸시를 받는 계정이면 웹 푸시도 적고, 알림함에는 한 줄만 남긴다', async () => {
    const t = setup();
    await t.subscribe();
    await t.deliver('REFUND_COMPLETED', { refundAmount: 99_000, refundReason: 'USER' });
    expect(t.kinds()).toEqual(['REFUNDED:EMAIL', 'REFUNDED:WEB_PUSH']);
    const rows = [...t.inbox.rows.values()];
    expect(rows.map((r) => [r.kind, r.category, r.accountId])).toEqual([['REFUNDED', 'CANCEL_REFUND', t.accountId]]);
  });
});
