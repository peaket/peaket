// F-06-10 N-T33 후속: 발송기 intake가 대표 작업과 알림함 한 행을 같은 동작으로 쓰는지 본다.
// 정본: docs/features/notify.md §4.11(같은 트랜잭션·채널을 뺀 논리 키), ADR-0390, docs/data.md §2 ⑥.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  MemoryNotificationInboxStore,
  MemoryNotificationIntakeWriter,
  NotificationIntake,
  WalletReminderGuard,
  notificationInboxCategoryOf,
  notificationInboxLogicalKeyFromDedupKey,
  notificationInboxRecordForJob,
  type NotificationEventDirectory,
  type NotificationInboxRecord,
  type NotificationInboxWriter,
  type NotifyEvent,
  type Recipient,
  type RecipientDirectory,
  type WalletReminderCandidate,
  type WalletReminderSource,
} from '../src/modules/notify/index.js';
import type { NotificationJob } from '../src/modules/notify/domain/fan-notify-records.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1_000;

const jobOf = (o: Partial<NotificationJob> & { dedupKey: string }): NotificationJob => ({
  kind: 'BOOKING_CONFIRMED',
  targetId: randomUUID(),
  accountId: randomUUID(),
  channel: 'EMAIL',
  vars: {},
  status: 'PENDING',
  attempts: 0,
  nextAttemptAt: new Date(NOW),
  leaseUntil: null,
  expiresAt: new Date(NOW + DAY),
  createdAt: new Date(NOW),
  ...o,
});

const harness = () => {
  const clock = fakeClock({ now: NOW });
  const jobs = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const writer = new MemoryNotificationIntakeWriter(jobs, inbox);
  const intake = new NotificationIntake({ store: jobs, jobWriter: writer, clock, optOutKey: OPTOUT_KEY });
  return { clock, jobs, inbox, intake };
};

describe('N-T33 발송기 → 알림함 연결', () => {
  test('N-T33 ① 대표 작업 하나를 만들면 알림함 한 행이 종류·분류·대상·vars·문안 판과 함께 남는다', async () => {
    const h = harness();
    const accountId = randomUUID();
    const orderId = randomUUID();
    const vars = { productionName: '겨울 콘서트', orderId, amount: 110_000 };

    const r = await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'EMAIL', vars });
    expect(r).toBe('created');
    expect(h.jobs.jobs.size).toBe(1);
    expect([...h.inbox.rows.values()]).toHaveLength(1);
    expect([...h.inbox.rows.values()][0]).toMatchObject({
      accountId,
      kind: 'BOOKING_CONFIRMED',
      category: 'BOOKING',
      targetRef: orderId,
      vars,
      templateVersion: 'v1',
      createdAt: new Date(NOW),
      readAt: null,
    });
    expect([...h.inbox.rows.values()][0]!.logicalKey).toBe(`BOOKING_CONFIRMED:${orderId}:${accountId}`);
  });

  test('N-T33 ② 같은 논리 키를 다시 보내도 알림함은 한 행이고, 다른 채널도 같은 행을 쓴다', async () => {
    const h = harness();
    const accountId = randomUUID();
    const orderId = randomUUID();
    const vars = { productionName: '겨울 콘서트', orderId };

    expect(await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'EMAIL', vars })).toBe('created');
    expect(await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'EMAIL', vars })).toBe('duplicate');
    expect(h.jobs.jobs.size).toBe(1);
    expect(h.inbox.rows.size).toBe(1);

    // 같은 알림의 웹 푸시 작업은 따로 만들되 알림함 행은 늘리지 않는다
    expect(await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'WEB_PUSH', vars })).toBe('created');
    expect(h.jobs.jobs.size).toBe(2);
    expect(h.inbox.rows.size).toBe(1);
    expect([...h.inbox.rows.values()][0]!.logicalKey).toBe(`BOOKING_CONFIRMED:${orderId}:${accountId}`);
  });

  test('N-T33 ③ 이메일·푸시·문자 대체가 모두 와도 한 행이고, vars는 대표 작업 값이다', async () => {
    const h = harness();
    const accountId = randomUUID();
    const eventKey = randomUUID();

    expect(await h.intake.loginMethodChanged({ eventKey, accountId, change: 'LINKED', provider: 'kakao' })).toEqual({ created: 2, duplicate: 0 });
    expect(h.jobs.jobs.size).toBe(2);
    expect(await h.intake.smsFallback({ kind: 'LOGIN_METHOD_LINKED', targetId: eventKey, accountId })).toBe('created');
    expect(h.jobs.jobs.size).toBe(3);

    expect([...h.inbox.rows.values()]).toHaveLength(1);
    expect([...h.inbox.rows.values()][0]).toMatchObject({
      kind: 'LOGIN_METHOD_LINKED',
      category: 'SECURITY',
      targetRef: eventKey,
      vars: { provider: 'kakao' },
      templateVersion: 'v1',
    });
    expect([...h.inbox.rows.values()][0]!.logicalKey).toBe(`LOGIN_METHOD_LINKED:${eventKey}:${accountId}`);
  });

  test('N-T33 ⑤ 알림함 쓰기가 실패하면 방금 만든 작업·중복 키도 남지 않는다', async () => {
    class FailingInbox extends MemoryNotificationInboxStore {
      override async insert(_record: NotificationInboxRecord): Promise<{ created: boolean }> {
        throw new Error('inbox 쓰기 실패');
      }
    }
    const clock = fakeClock({ now: NOW });
    const jobs = new MemoryFanNotifyStore();
    const inbox = new FailingInbox();
    const intake = new NotificationIntake({ store: jobs, jobWriter: new MemoryNotificationIntakeWriter(jobs, inbox), clock, optOutKey: OPTOUT_KEY });
    const accountId = randomUUID();

    await expect(intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: randomUUID(), accountId, channel: 'EMAIL', vars: { productionName: '겨울 콘서트' } })).rejects.toThrow('inbox 쓰기 실패');
    expect(jobs.jobs.size).toBe(0);
    expect(jobs.dedup.size).toBe(0);
    expect(inbox.rows.size).toBe(0);
  });

  test('N-T33 ④ 조립은 core_app이 아니라 core_notify 연결로 intake writer를 만든다', () => {
    const source = readFileSync(new URL('../src/modules/notify/notify.module.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/new DrizzleNotificationIntakeWriter\(\s*o\.senderDatabase!?\s*\)/);
    expect(source).not.toMatch(/new DrizzleNotificationIntakeWriter\(\s*o\.appDatabase/);
    expect(source).toMatch(/NOTIFICATION_INTAKE_WRITER/);
  });
});

describe('N-T33 알림함 논리 키·분류', () => {
  test('같은 논리 알림의 이메일·푸시 중복 키는 채널을 뺀 한 키가 되고, 대체·흡수 통지는 넣지 않는다', () => {
    const accountId = randomUUID();
    const orderId = randomUUID();
    const base = `BOOKING_CONFIRMED:${orderId}:CONFIRMED:${accountId}`;
    const email = notificationInboxRecordForJob(jobOf({ targetId: orderId, accountId, dedupKey: `${base}:EMAIL`, templateVersion: 'v7' }), randomUUID());
    const push = notificationInboxRecordForJob(jobOf({ targetId: orderId, accountId, channel: 'WEB_PUSH', dedupKey: `${base}:WEB_PUSH:${'k'.repeat(43)}` }), randomUUID());

    expect(email?.logicalKey).toBe(base);
    expect(push?.logicalKey).toBe(base);
    expect(email).toMatchObject({ category: 'BOOKING', targetRef: orderId, templateVersion: 'v7' });
    expect(notificationInboxLogicalKeyFromDedupKey(`${base}:EMAIL`)).toBe(base);
    expect(notificationInboxLogicalKeyFromDedupKey('not-a-job-key')).toBeNull();
    expect(notificationInboxRecordForJob(jobOf({ kind: 'ACCOUNT_MERGED_ABSORBED', dedupKey: `ACCOUNT_MERGED_ABSORBED:${orderId}:${accountId}:EMAIL` }), randomUUID())).toBeNull();
    expect(notificationInboxRecordForJob(jobOf({ kind: 'LOGIN_METHOD_LINKED', dedupKey: `LOGIN_METHOD_LINKED:${orderId}:${accountId}:SMS:fallback` }), randomUUID())).toBeNull();
  });

  test('분류는 화면 칩에 맞춰 종류를 옮긴다', () => {
    expect(notificationInboxCategoryOf('BOOKING_CONFIRMED')).toBe('BOOKING');
    expect(notificationInboxCategoryOf('REFUNDED')).toBe('CANCEL_REFUND');
    expect(notificationInboxCategoryOf('EVENT_POSTPONED')).toBe('EVENT_ALERT');
    expect(notificationInboxCategoryOf('TRANSFER_OFFERED')).toBe('TRANSFER');
    expect(notificationInboxCategoryOf('DEVICE_KEY_REISSUED')).toBe('ENTRY');
    expect(notificationInboxCategoryOf('LOGIN_METHOD_LINKED')).toBe('SECURITY');
    expect(notificationInboxCategoryOf('AD')).toBe('AD');
  });
});

// F-06-1-D4: 예약 안내(`nextAttemptAt`이 미래)의 알림함 행을 적재할 때가 아니라 첫 발송 시도에 만든다.
// 정본: docs/features/notify.md §4.11('알림함 행은 첫 발송 시도에 만든다')·§4.15('알림함 행 시점'), ADR-0390 결정 3·6, ADR-0438 결정 7.
// 가짜는 경계(다른 서비스인 회차 디렉터리·월렛 원천, 바깥 대행 전송기, 받는 사람 조회, 시계)에만 두고
// 인테이크·writer·알림함 저장소·워커·실제 WalletReminderGuard는 진짜를 쓴다.
const MINUTE = 60_000;
const kst = (text: string): Date => new Date(`${text}+09:00`);

/** 기준 트리에는 워커 deps에 `inbox`가 없다. 지역 교집합 타입이라 기준 트리에서도 컴파일되고, 기준 트리 워커는 이 값을 무시한다 */
type D4WorkerDeps = ConstructorParameters<typeof FanNotificationWorker>[0] & { inbox: NotificationInboxWriter };

/** core event 디렉터리 대역(다른 서비스 경계). 가드는 find만 본다 */
class D4EventDirectory implements NotificationEventDirectory {
  readonly rows = new Map<string, NotifyEvent>();

  async find(eventId: string): Promise<NotifyEvent | undefined> {
    return this.rows.get(eventId);
  }

  async listStartingBetween(from: Date, until: Date): Promise<NotifyEvent[]> {
    return [...this.rows.values()].filter((e) => e.startsAt.getTime() >= from.getTime() && e.startsAt.getTime() < until.getTime());
  }
}

/** ticket-svc ListWalletReminderCandidates 대역(다른 서비스 경계). 한 회차의 한 쪽만 준다 */
class D4WalletReminderSource implements WalletReminderSource {
  readonly pages = new Map<string, WalletReminderCandidate[]>();

  put(eventId: string, candidates: WalletReminderCandidate[]): void {
    this.pages.set(eventId, candidates);
  }

  async list(eventId: string): Promise<{ candidates: readonly WalletReminderCandidate[]; nextCursor: string | null }> {
    return { candidates: [...(this.pages.get(eventId) ?? [])], nextCursor: null };
  }
}

/** identity BatchGetRecipients 대역. 이메일은 includeEmail, 전화번호는 includePhone일 때만 준다 */
class D4Directory implements RecipientDirectory {
  readonly rows = new Map<string, Recipient>();

  async getMany(accountIds: readonly string[], includeEmail: boolean, includePhone?: boolean): Promise<Recipient[]> {
    return accountIds.map((accountId) => {
      const r = this.rows.get(accountId);
      if (!r) return { accountId, status: 'NOT_FOUND', verified: false, locale: 'ko' };
      return {
        accountId,
        status: r.status,
        verified: r.verified,
        locale: r.locale,
        ...(includeEmail ? { email: r.email ?? null } : {}),
        ...(includePhone ? { phone: r.phone ?? null } : {}),
      };
    });
  }
}

/** D4 전용 하네스. 기존 N-T33 `harness()`와 따로 두어 즉시 알림 시험을 흔들지 않는다 */
function d4Harness(now: Date) {
  const clock = fakeClock({ now: now.getTime() });
  const store = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const mail = new FakeMailTransport();
  const push = new FakePushTransport();
  const sms = new FakeSmsTransport();
  const recipients = new D4Directory();
  const events = new D4EventDirectory();
  const source = new D4WalletReminderSource();
  const reasons: string[] = [];
  const intake = new NotificationIntake({ store, jobWriter: new MemoryNotificationIntakeWriter(store, inbox), clock, optOutKey: OPTOUT_KEY });
  const worker = () => {
    const deps: D4WorkerDeps = {
      store,
      mail,
      push,
      sms,
      recipients,
      clock,
      optOutKey: OPTOUT_KEY,
      walletReminderGuard: new WalletReminderGuard({ source, events, clock }),
      inbox,
      signals: { suppressed: (reason) => reasons.push(reason) },
    };
    return new FanNotificationWorker(deps);
  };
  return { clock, store, inbox, mail, push, sms, recipients, events, source, reasons, intake, worker };
}

/** 회차 시작 12-24 20:00, 입장 12-24 19:00. D-1 슬롯은 12-23 18:00, 24H 슬롯은 12-23 19:00이다(notify §4.15) */
const d4Event = (): NotifyEvent => ({
  eventId: randomUUID(),
  productionId: randomUUID(),
  openAt: kst('2026-12-01T00:00:00'),
  startsAt: kst('2026-12-24T20:00:00'),
  entryOpensAt: kst('2026-12-24T19:00:00'),
  status: 'SCHEDULED',
  saleReview: 'APPROVED',
  saleApprovedAt: kst('2026-11-01T00:00:00'),
});

const d4Candidate = (event: NotifyEvent, accountId: string, keyRegistered: boolean): WalletReminderCandidate => ({
  ticketId: randomUUID(),
  eventId: event.eventId,
  accountId,
  keyRegistered,
  status: 'ISSUED',
});

/**
 * 생산자(`WalletOpenReminderProducer`)가 부르는 것과 같은 모양으로 예약 안내 두 채널을 적는다.
 * 생산자를 직접 돌리면 같은 회차의 DAY·24H 작업까지 함께 생겨 계획 §2.3의 '작업 2행' 수치와 어긋난다.
 * 생산자 자체는 N-T19 ⑳~㉒가 보고, 이 시험은 행 시점만 본다.
 */
async function enqueueWalletNotice(
  h: ReturnType<typeof d4Harness>,
  o: { event: NotifyEvent; accountId: string; slot: 'D-1' | '24H'; slotAt: Date },
): Promise<{ emailKey: string; smsKey: string }> {
  const targetId = `${o.event.eventId}:${o.slot}`;
  const vars =
    o.slot === 'D-1'
      ? { title: '공연이 내일입니다', body: '월렛에서 티켓을 열어 두세요.', url: '/my/tickets' }
      : { title: '입장용 휴대폰 키를 등록해 주세요', body: '입장 24시간 전입니다. 월렛에서 입장용 키를 등록해 주세요.', url: '/my/tickets' };
  for (const channel of ['EMAIL', 'SMS'] as const) {
    expect(await h.intake.notice({ kind: 'WALLET_OPEN_REMINDER', targetId, accountId: o.accountId, channel, vars, nextAttemptAt: o.slotAt, expiresAt: o.event.startsAt })).toBe('created');
  }
  return {
    emailKey: `WALLET_OPEN_REMINDER:${targetId}:${o.accountId}:EMAIL`,
    smsKey: `WALLET_OPEN_REMINDER:${targetId}:${o.accountId}:SMS`,
  };
}

describe('F-06-1-D4 예약 안내 알림함 행 시점', () => {
  test('F061D ① 예약 안내는 슬롯 전에는 알림함에 없고, 슬롯의 첫 발송 시도에 한 행이 생긴다', async () => {
    const slotAt = kst('2026-12-23T18:00:00');
    const h = d4Harness(kst('2026-12-23T17:55:00'));
    const event = d4Event();
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com', phone: '+821012345678' });
    h.source.put(event.eventId, [d4Candidate(event, accountId, false)]);
    const keys = await enqueueWalletNotice(h, { event, accountId, slot: 'D-1', slotAt });

    // 슬롯 전: 작업 2행은 있지만 알림함은 0행이다. 기준 트리는 여기서 이미 1행이다(D4 그대로)
    expect(h.store.jobs.size).toBe(2);
    expect([...h.inbox.rows.values()]).toHaveLength(0);

    // 슬롯의 첫 발송 시도: 이메일·문자가 같은 논리 알림 한 행을 만든다
    h.clock.advance(slotAt.getTime() - h.clock.now());
    expect(await h.worker().processDue(slotAt)).toMatchObject({ attempted: 2, sent: 2, retrying: 0, expired: 0 });
    expect(h.mail.sent).toHaveLength(1);
    expect(h.mail.sent[0]!.messageKey).toBe(keys.emailKey);
    expect(h.sms.sent).toHaveLength(1);
    expect(h.sms.sent![0]!.messageKey).toBe(keys.smsKey);

    const rows = [...h.inbox.rows.values()];
    expect(rows).toHaveLength(1);
    expect(rows[0]!).toMatchObject({
      accountId,
      kind: 'WALLET_OPEN_REMINDER',
      category: 'ENTRY',
      targetRef: `${event.eventId}:D-1`,
      logicalKey: `WALLET_OPEN_REMINDER:${event.eventId}:D-1:${accountId}`,
      vars: { title: '공연이 내일입니다', body: '월렛에서 티켓을 열어 두세요.', url: '/my/tickets' },
      templateVersion: 'v1',
      createdAt: slotAt,
      readAt: null,
    });

    // 조립: 워커의 알림함 쓰기는 core_notify(senderDatabase) 연결이고, core_app 읽기 저장소(inboxStore)가 아니다(M5, N-T33 ④와 같은 방식)
    const source = readFileSync(new URL('../src/modules/notify/notify.module.ts', import.meta.url), 'utf8');
    expect(
      /const inboxWriter[\s\S]{0,400}?new DrizzleNotificationInboxStore\(\s*o\.senderDatabase!?\s*\)/.test(source),
      '워커의 알림함 쓰기는 core_notify(senderDatabase) 연결로 만든다',
    ).toBe(true);
    const workerFactory = source.slice(source.indexOf('provide: FanNotificationWorker'));
    expect(workerFactory).toMatch(/inbox:\s*inboxWriter/);
    expect(workerFactory).not.toMatch(/inbox:\s*inboxStore/);
  });

  test('F061D ② 첫 시도가 실패해 다시 집힌 예약 안내는 행을 늘리지 않고, 재시도가 보낸 뒤에도 한 행이다', async () => {
    const slotAt = kst('2026-12-23T18:00:00');
    const h = d4Harness(kst('2026-12-23T17:55:00'));
    const event = d4Event();
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com', phone: '+821012345678' });
    h.source.put(event.eventId, [d4Candidate(event, accountId, false)]);
    const keys = await enqueueWalletNotice(h, { event, accountId, slot: 'D-1', slotAt });
    expect([...h.inbox.rows.values()]).toHaveLength(0);

    // 슬롯 첫 시도: 메일 대행사 5xx 한 번, 문자는 보낸다
    h.mail.fail.push(new MailTransportError('RETRYABLE', 'mail provider 503', 503));
    h.clock.advance(slotAt.getTime() - h.clock.now());
    const worker = h.worker();
    expect(await worker.processDue(slotAt)).toMatchObject({ attempted: 2, sent: 1, retrying: 1, expired: 0 });
    expect(h.mail.sent).toHaveLength(0);
    expect(h.sms.sent).toHaveLength(1);
    // 첫 간격은 1분이다(notify §12 N-T19 재시도 간격)
    const retryAt = new Date(slotAt.getTime() + MINUTE);
    const retried = h.store.jobs.get(keys.emailKey);
    expect(retried).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(retried!.nextAttemptAt.getTime()).toBe(retryAt.getTime());
    // 첫 시도의 행 하나, 만든 때는 첫 시도 시각이다
    expect([...h.inbox.rows.values()]).toHaveLength(1);
    expect([...h.inbox.rows.values()][0]!.createdAt).toEqual(slotAt);

    // 다시 집힌 시도가 보낸 뒤에도 행은 그대로 한 행이다((account_id, logical_key) 유일)
    h.clock.advance(MINUTE);
    expect(await worker.processDue(retryAt)).toMatchObject({ attempted: 1, sent: 1, expired: 0 });
    expect(h.mail.sent.map((m) => m.messageKey)).toEqual([keys.emailKey]);
    expect(h.store.jobs.has(keys.emailKey)).toBe(false);
    expect([...h.inbox.rows.values()]).toHaveLength(1);
  });

  test('F061D ③ 사전 재확인이 거절한 예약 안내는 보내지 않고 알림함에도 남기지 않는다', async () => {
    const slotAt = kst('2026-12-23T19:00:00');
    const h = d4Harness(kst('2026-12-23T18:55:00'));
    const event = d4Event();
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com', phone: '+821012345678' });
    // 적재 때는 키 미등록(24H 안내 대상)이었고, 슬롯 전에 키를 등록했다
    const ticket = d4Candidate(event, accountId, false);
    h.source.put(event.eventId, [ticket]);
    await enqueueWalletNotice(h, { event, accountId, slot: '24H', slotAt });
    // 적재 직후와 가드 거절 뒤를 함께 보이려고 soft로 둔다. 둘 다 실패해야 이 시험이 통과한다(기준 트리는 둘 다 1행)
    expect.soft([...h.inbox.rows.values()]).toHaveLength(0);

    ticket.keyRegistered = true;
    h.clock.advance(slotAt.getTime() - h.clock.now());
    expect(await h.worker().processDue(slotAt)).toMatchObject({ attempted: 2, sent: 0, expired: 2, failed: 0, dead: 0 });
    expect(h.mail.sent).toHaveLength(0);
    expect(h.sms.sent).toHaveLength(0);
    expect(h.store.jobs.size).toBe(0);
    expect(h.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(h.reasons.sort()).toEqual(['wallet-key-registered', 'wallet-key-registered']);
    // 거절은 행을 만들지 않고, 적재 때 만든 행도 없다
    expect([...h.inbox.rows.values()]).toHaveLength(0);
  });
});
