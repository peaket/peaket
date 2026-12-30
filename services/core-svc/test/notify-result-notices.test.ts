// N-T51 맡긴 일의 결과 알림(ADR-0681, docs/features/notify.md §4.21): 신고·권리 침해 삭제 요청, 추가 확인 이의, 굿즈 주문, 보안 로그아웃, 탈퇴.
// 가짜는 시계·메일·푸시·받는 사람 조회·주문 저장소에만 쓴다. 후기 알림 어댑터·인테이크·워커·문안은 진짜다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FanNotificationWorker,
  MemoryDirectAddresses,
  MemoryFanNotifyStore,
  MemoryNotificationInboxStore,
  MemoryNotificationIntakeWriter,
  MemoryRecipientDirectory,
  NotificationIntake,
  NotifyEventHandler,
} from '../src/modules/notify/index.js';
import { IntakeReviewNotifier, type ReportRecord } from '../src/modules/review/index.js';
import { MerchOrderNotices, type MerchOrderNews, type MerchReturnRequest } from '../src/modules/shop/index.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const HOUR = 3_600_000;

function setup() {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const mail = new FakeMailTransport();
  const recipients = new MemoryRecipientDirectory();
  const addresses = new MemoryDirectAddresses();
  const accountId = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test', phone: null });
  const intake = new NotificationIntake({ store, jobWriter: new MemoryNotificationIntakeWriter(store, inbox), clock, optOutKey: OPTOUT_KEY, directAddresses: addresses });
  const worker = new FanNotificationWorker({ store, mail, push: new FakePushTransport(), recipients, clock, optOutKey: OPTOUT_KEY, directAddresses: addresses, publicOrigin: 'https://peaket.test' });
  return { clock, store, inbox, mail, addresses, accountId, intake, worker, send: () => worker.processDue(new Date(clock.now())), channels: () => [...store.jobs.values()].map((j) => `${j.kind}:${j.channel}`).sort() };
}

describe('N-T51 신고와 권리 침해 삭제 요청의 결과', () => {
  const report = (reporterAccountId: string, o: Partial<ReportRecord> = {}): ReportRecord => ({
    reportId: randomUUID(), targetId: randomUUID(), reporterAccountId, category: 'ABUSE', detail: '비밀 신고 내용', rightsHolder: false, status: 'RECEIVED', createdAtMs: NOW - HOUR, resolvedAtMs: NOW, purgeAtMs: NOW, ...o,
  } as ReportRecord);

  test('N-T51 ① 신고한 사람에게 결과를 한 번 알리고 신고 내용은 싣지 않는다. 결과가 바뀌면 다시 알린다', async () => {
    const t = setup();
    const notifier = new IntakeReviewNotifier(() => undefined);
    notifier.attach(t.intake);
    const r = report(t.accountId);
    await notifier.reportResolved(r, 'BLOCKED');
    await notifier.reportResolved(r, 'BLOCKED');
    await notifier.reportResolved({ ...r, resolvedAtMs: NOW + HOUR }, 'NO_ACTION');
    await t.send();
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['fan@example.test', '신고하신 후기의 검토 결과를 알려 드립니다'], ['fan@example.test', '신고하신 후기의 검토 결과를 알려 드립니다']]);
    expect(t.mail.sent[0]!.body).toContain('그 후기를 가렸습니다');
    expect(t.mail.sent[1]!.body).toContain('그대로 두기로 했습니다');
    expect(JSON.stringify([...t.mail.sent, ...t.inbox.rows.values()])).not.toContain('비밀 신고 내용');
  });

  test('N-T51 ② 권리 침해 삭제를 요청한 사람에게는 고른 곳으로만 알린다', async () => {
    const t = setup();
    const notifier = new IntakeReviewNotifier(() => undefined);
    notifier.attach(t.intake);
    await notifier.reportResolved(report(t.accountId, { rightsHolder: true, notifyChannel: 'APP' }), 'TEMP_BLOCKED');
    expect(t.channels()).toEqual(['REVIEW_REPORT_DECIDED:WEB_PUSH']);
    expect(t.inbox.rows.size).toBe(1);
    await notifier.reportResolved(report(t.accountId, { rightsHolder: true, notifyChannel: 'EMAIL' }), 'NO_ACTION');
    await t.send();
    expect(t.mail.sent.map((m) => m.subject)).toEqual(['권리 침해 삭제 요청의 처리 결과를 알려 드립니다']);
  });
});

describe('N-T51 추가 확인 이의·보안 로그아웃', () => {
  test('N-T51 ③ 재검토 결과마다 다른 말을 하고 같은 이의는 한 번만 알린다', async () => {
    const t = setup();
    const decided = (result: 'PASSED' | 'PASSED_LATE' | 'BLOCKED', appealId = randomUUID()) => t.intake.verificationAppealDecided({ appealId, accountId: t.accountId, eventId: randomUUID(), result });
    const appealId = randomUUID();
    await decided('PASSED', appealId);
    expect(await decided('PASSED', appealId)).toEqual({ created: 0, duplicate: 2 });
    await decided('PASSED_LATE');
    await decided('BLOCKED');
    await t.send();
    expect(t.mail.sent.map((m) => m.body.split('.')[0])).toEqual(['담당자가 다시 검토해 대기를 이어 갑니다', '담당자가 다시 검토해 자동 판단을 바로잡았습니다', '담당자가 다시 검토했지만 처음 판단을 유지합니다']);
  });

  test('N-T51 ④ 로그인 정보가 다시 쓰여 끊긴 세션만 알리고 스스로 한 로그아웃은 알리지 않는다', async () => {
    const t = setup();
    const handler = new NotifyEventHandler({ intake: t.intake });
    const ended = async (reason: string) => {
      const value = { accountId: t.accountId, sessionId: randomUUID(), reason, terminatedAt: new Date(NOW).toISOString() };
      const m = { topic: 'control.sessions-terminated', key: t.accountId, value: Buffer.from(JSON.stringify(value)), partition: 0, offset: '0' } as unknown as Parameters<NotifyEventHandler['decode']>[0]; // type-escape: Kafka 메시지의 나머지 칸은 이 처리기가 읽지 않는다 N-T51
      await handler.handle(await handler.decode(m));
    };
    await ended('LOGOUT');
    await ended('DEVICE_LIMIT');
    expect(t.store.jobs.size).toBe(0);
    await ended('REFRESH_REUSE');
    await t.send();
    expect(t.mail.sent.map((m) => m.subject)).toEqual(['보안을 위해 로그아웃했습니다']);
    expect(t.mail.sent[0]!.body).toContain('2026-12-30 12:00');
  });
});

describe('N-T51 탈퇴 완료', () => {
  test('N-T51 ⑤ 넘겨받은 주소로 한 번 보내고 주소를 바로 지운다. 다시 받아도 다시 남기지 않는다', async () => {
    const t = setup();
    const gone = randomUUID();
    const key = `ACCOUNT_WITHDRAWN:${gone}:${gone}:EMAIL`;
    expect(await t.intake.accountWithdrawn({ accountId: gone, email: 'gone@example.test' })).toEqual({ created: 1, duplicate: 0 });
    expect([...t.store.jobs.values()].map((j) => JSON.stringify(j)).join()).not.toContain('gone@example.test');
    await t.send();
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['gone@example.test', '탈퇴를 마쳤습니다']]);
    expect(await t.intake.accountWithdrawn({ accountId: gone, email: 'gone@example.test' })).toEqual({ created: 0, duplicate: 1 });
    expect(await t.addresses.get(key, new Date(NOW))).toBeUndefined();
    expect(t.inbox.rows.size).toBe(0);
  });
});

describe('N-T51 굿즈 주문 소식', () => {
  const orderId = randomUUID();
  const newsOf = (accountId: string): MerchOrderNews[] => [
    { orderId, accountId, result: 'DEPOSIT_REQUESTED', amount: 32_500, dueAt: '2026-12-31T14:59:00.000Z', sellerName: '하늘기획' },
    { orderId, accountId, result: 'PAID', amount: 32_500, sellerName: '하늘기획' },
    { orderId, accountId, result: 'SHIPPED', trackingNo: '010123456789' },
  ];
  const run = (t: ReturnType<typeof setup>, news: MerchOrderNews[], returns: MerchReturnRequest[] = []) => {
    const warnings: object[] = [];
    const notices = new MerchOrderNotices({ store: { since: async () => news, returnsRequestedSince: async () => returns }, clock: t.clock, logger: { warn: (o) => void warnings.push(o) } });
    return { notices, warnings };
  };
  const noSeller = { merchReturnRequested: async () => undefined };

  test('N-T51 ⑥ 입금 안내·주문 확인·발송을 저마다 알리고, 주문 확인 메일에 판매자와 미성년자 고지가 있다', async () => {
    const t = setup();
    const { notices, warnings } = run(t, newsOf(t.accountId));
    await notices.run(t.intake, noSeller);
    await t.send();
    expect(warnings).toEqual([]);
    const [deposit, paid, shipped] = t.mail.sent.map((m) => m.body);
    expect(deposit).toContain('2026-12-31 23:59까지 ₩32,500을 입금');
    expect(paid).toContain('판매자: 하늘기획. PEAKET은 통신판매중개자로서 이 상품 거래의 당사자가 아닙니다.');
    expect(paid).toContain('만 19세 미만 미성년자가');
    expect(paid).toContain(`https://peaket.test/my/orders/${orderId}`);
    expect(shipped).toContain('송장 번호는 010123456789입니다.');
    expect(deposit).not.toContain('판매자:');
  });

  test('N-T51 ⑫ 사는 사람이 하지 않은 취소는 까닭과 돌려줄 금액을 알리고, 환불 계좌가 필요하면 따로 알린다(ADR-0674)', async () => {
    const t = setup();
    const cancelled = (reason: string): MerchOrderNews => ({ orderId, accountId: t.accountId, result: 'CANCELLED', refundId: randomUUID(), reason, amount: 32_500, sellerName: '하늘기획' });
    const news: MerchOrderNews[] = [cancelled('SELLER_UNAVAILABLE'), cancelled('TICKET_CANCELLED'), cancelled('EVENT_CANCELLED'), cancelled('UNCLAIMED'), { orderId, accountId: t.accountId, result: 'REFUND_ACCOUNT_REQUIRED', refundId: randomUUID(), amount: 32_500 }];
    const { notices, warnings } = run(t, news);
    await notices.run(t.intake, noSeller);
    expect(warnings).toEqual([]);
    await t.send();
    const bodies = t.mail.sent.map((m) => m.body);
    // 한 주문에서 여러 번 취소돼도 저마다 알린다
    expect(bodies).toHaveLength(5);
    for (const [i, said] of ['판매자가 상품을 보낼 수 없어', '티켓이 취소되어', '공연이 취소되어', '찾아가지 않으셔서'].entries()) expect(bodies[i]).toContain(said);
    for (const body of bodies.slice(0, 4)) expect(body).toContain('₩32,500을 결제하신 수단으로 돌려 드립니다');
    expect(bodies[4]).toContain('주문 상세에서 계좌를 입력하면');
    expect(bodies.join()).not.toMatch(/SELLER_|EVENT_|TICKET_|UNCLAIMED/);
  });

  test('N-T51 ⑦ 같은 소식을 다시 봐도 알림이 늘지 않고, 하나를 알리지 못하면 그것만 다음에 다시 한다', async () => {
    const t = setup();
    const { notices, warnings } = run(t, newsOf(t.accountId));
    const told: string[] = [];
    let down = true;
    const flaky = {
      merchOrderUpdated: async (n: MerchOrderNews) => {
        if (down && n.result === 'PAID') throw new Error('DB 끊김');
        told.push(n.result);
      },
    };
    await notices.run(flaky, noSeller);
    down = false;
    await notices.run(flaky, noSeller);
    await notices.run(flaky, noSeller);
    expect(told).toEqual(['DEPOSIT_REQUESTED', 'SHIPPED', 'PAID']);
    expect(warnings).toHaveLength(1);
  });
});
