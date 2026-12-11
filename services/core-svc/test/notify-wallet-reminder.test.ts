// F-06-1-wallet N-T19 ⑳~㉓, F-06-1-int N-T19 ㉙: WALLET_OPEN_REMINDER 예약 생산자와 발송 직전 재확인, 재시도한 안내(계획 docs/review/plans/F-06-1-int.md §1.2 D1).
// 정본: docs/features/notify.md §4.15, docs/design/d5 §9.1(4253·4318), docs/features/offline-gate.md §2,
//       ADR-0438, 계획 docs/review/plans/F-06-1-wallet.md §15.
// 가짜는 경계(시계·WalletReminderSource·회차 디렉터리·메일·문자 전송기·받는 사람 조회)에만 두고,
// 인테이크·중복 키·메모리 저장소·워커는 진짜를 쓴다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  NotificationIntake,
  type NotificationJob,
  type Recipient,
  type RecipientDirectory,
} from '../src/modules/notify/index.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** KST(UTC+9) 고정. 한국은 서머타임이 없다(계획 §15.2) */
const kst = (text: string): Date => new Date(`${text}+09:00`);

interface Candidate {
  ticketId: string;
  eventId: string;
  accountId: string;
  keyRegistered: boolean;
  status: string;
  /** 원천이 실수로 더 실은 값. 생산자가 작업·로그로 옮기지 않는지 본다 */
  [extra: string]: unknown;
}

type EventStatus = 'SCHEDULED' | 'CANCELLED' | 'POSTPONED';

interface EventRow {
  eventId: string;
  productionId: string;
  openAt: Date;
  startsAt: Date;
  entryOpensAt: Date | null;
  status: EventStatus;
  saleReview: string;
  saleApprovedAt: Date | null;
}

interface ProducerResult {
  planned: number;
  created: number;
  duplicate: number;
  skipped: number;
}

type Producer = { runOnce(now: Date): Promise<ProducerResult> };

type GuardReason = 'event-changed' | 'event-cancelled' | 'ticket-changed' | 'key-registered';
type GuardResult = { allowed: true } | { allowed: false; reason: GuardReason };
type Guard = { recheck(job: NotificationJob, now: Date): Promise<GuardResult> };

interface WideNoticeInput {
  kind: string;
  targetId: string;
  accountId: string;
  channel: 'EMAIL' | 'SMS';
  vars: Record<string, string>;
  nextAttemptAt?: Date;
  expiresAt?: Date;
}
type WideIntake = { notice(input: WideNoticeInput): Promise<'created' | 'duplicate'> };

/** 구현 전 트리에는 생산자 모듈이 없다. 동적 가져오기라 수집(collection)이 아니라 시험 실행에서 까닭이 드러난다 */
async function loadProducer(): Promise<new (deps: Record<string, unknown>) => Producer> {
  const url = new URL('../src/modules/notify/application/wallet-open-reminder.ts', import.meta.url).href;
  let mod: Record<string, unknown>;
  try {
    mod = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`월렛 안내 생산자 모듈이 아직 없다: ${e instanceof Error ? e.message : String(e)}`);
  }
  expect(mod.WalletOpenReminderProducer, '월렛 안내 생산자 모듈이 아직 없다').toBeTypeOf('function');
  return mod.WalletOpenReminderProducer as new (deps: Record<string, unknown>) => Producer;
}

async function loadGuard(): Promise<new (deps: Record<string, unknown>) => Guard> {
  const url = new URL('../src/modules/notify/application/wallet-reminder-guard.ts', import.meta.url).href;
  let mod: Record<string, unknown>;
  try {
    mod = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`월렛 안내 가드 모듈이 아직 없다: ${e instanceof Error ? e.message : String(e)}`);
  }
  expect(mod.WalletReminderGuard, '월렛 안내 가드 모듈이 아직 없다').toBeTypeOf('function');
  return mod.WalletReminderGuard as new (deps: Record<string, unknown>) => Guard;
}

/** core event 디렉터리 대역(다른 저장소 경계). 28시간 창은 부르는 쪽이 넘긴 from·until로 자른다 */
class FakeEventDirectory {
  readonly rows = new Map<string, EventRow>();
  readonly calls: { from: Date; until: Date }[] = [];

  async listStartingBetween(from: Date, until: Date): Promise<EventRow[]> {
    this.calls.push({ from, until });
    return [...this.rows.values()].filter((e) => e.startsAt.getTime() >= from.getTime() && e.startsAt.getTime() < until.getTime());
  }

  async find(eventId: string): Promise<EventRow | undefined> {
    return this.rows.get(eventId);
  }
}

/** ticket-svc ListWalletReminderCandidates 대역(다른 서비스 경계). 한 회차의 한 쪽만 준다 */
class FakeWalletReminderSource {
  readonly pages = new Map<string, { candidates: Candidate[]; nextCursor: string | null }>();
  readonly calls: { eventId: string; cursor: string | null; limit: number }[] = [];

  put(eventId: string, candidates: Candidate[], nextCursor: string | null = null): void {
    this.pages.set(eventId, { candidates, nextCursor });
  }

  async list(eventId: string, cursor: string | null, limit: number): Promise<{ candidates: Candidate[]; nextCursor: string | null }> {
    this.calls.push({ eventId, cursor, limit });
    const page = this.pages.get(eventId);
    if (!page) return { candidates: [], nextCursor: null };
    // 이 시험은 한 쪽짜리 원천만 쓴다. 다음 커서는 빈 쪽으로 답한다
    if (cursor !== null) return { candidates: [], nextCursor: null };
    return { candidates: [...page.candidates], nextCursor: page.nextCursor };
  }
}

/** identity BatchGetRecipients 대역. 이메일은 includeEmail, 전화번호는 includePhone일 때만 준다 */
class Directory implements RecipientDirectory {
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

function harness(now: Date) {
  const clock = fakeClock({ now: now.getTime() });
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const push = new FakePushTransport();
  const sms = new FakeSmsTransport();
  const recipients = new Directory();
  const events = new FakeEventDirectory();
  const source = new FakeWalletReminderSource();
  const logs: Record<string, unknown>[] = [];
  const reasons: string[] = [];
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY });
  const producer = async () => {
    const Producer = await loadProducer();
    return new Producer({ events, source, intake, clock, log: (line: Record<string, unknown>) => logs.push(line) });
  };
  const workerWithGuard = (guard: Guard) => {
    const deps: Record<string, unknown> = {
      store,
      mail,
      push,
      sms,
      recipients,
      clock,
      optOutKey: OPTOUT_KEY,
      walletReminderGuard: guard,
      signals: { suppressed: (reason: string) => reasons.push(reason) },
      log: (line: Record<string, unknown>) => logs.push(line),
    };
    return new FanNotificationWorker(deps as unknown as ConstructorParameters<typeof FanNotificationWorker>[0]);
  };
  return { clock, store, mail, push, sms, recipients, events, source, logs, reasons, intake, producer, workerWithGuard };
}

function eventRow(o: { startsAt: Date; entryOpensAt?: Date | null; status?: EventStatus }): EventRow {
  return {
    eventId: randomUUID(),
    productionId: randomUUID(),
    openAt: new Date(o.startsAt.getTime() - 30 * DAY),
    startsAt: o.startsAt,
    entryOpensAt: o.entryOpensAt ?? null,
    status: o.status ?? 'SCHEDULED',
    saleReview: 'APPROVED',
    saleApprovedAt: new Date('2026-11-01T00:00:00Z'),
  };
}

function candidate(event: EventRow, accountId: string, o: { ticketId?: string; keyRegistered?: boolean; status?: string; extra?: Record<string, unknown> } = {}): Candidate {
  return {
    ticketId: o.ticketId ?? randomUUID(),
    eventId: event.eventId,
    accountId,
    keyRegistered: o.keyRegistered ?? false,
    status: o.status ?? 'ISSUED',
    ...(o.extra ?? {}),
  };
}

/** 작업 키는 인테이크 규칙 `{kind}:{targetId}:{accountId}:{channel}`, targetId는 `{eventId}:{slot}`이다(계획 §15.1 Q7) */
const jobKey = (eventId: string, slot: string, accountId: string, channel: 'EMAIL' | 'SMS'): string =>
  `WALLET_OPEN_REMINDER:${eventId}:${slot}:${accountId}:${channel}`;

async function enqueueWalletJobs(
  h: ReturnType<typeof harness>,
  o: { event: EventRow; slot: 'D-1' | 'DAY' | '24H'; accountId: string; slotAt: Date },
): Promise<void> {
  const intake = h.intake as unknown as WideIntake;
  for (const channel of ['EMAIL', 'SMS'] as const) {
    const r = await intake.notice({
      kind: 'WALLET_OPEN_REMINDER',
      targetId: `${o.event.eventId}:${o.slot}`,
      accountId: o.accountId,
      channel,
      vars: { title: '월렛 안내', body: '월렛에서 티켓을 열어 두세요.', url: '/my/tickets' },
      nextAttemptAt: o.slotAt,
      expiresAt: o.event.startsAt,
    });
    expect(r).toBe('created');
  }
}

describe('N-T19 ⑳ 월렛 안내 슬롯 시각', () => {
  test('N-T19 ⑳ D-1 18:00·DAY 09:00·24H 19:00에 nextAttemptAt을 두고 expiresAt은 회차 시작이다', async () => {
    const now = kst('2026-12-23T17:55:00');
    const h = harness(now);
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.source.put(event.eventId, [candidate(event, accountId)]);
    const producer = await h.producer();

    await producer.runOnce(now);

    // 28시간 창: now..now+28h. 이 회차는 26시간 5분 뒤 시작이라 들어온다
    expect(h.events.calls).toEqual([{ from: now, until: new Date(now.getTime() + 28 * HOUR) }]);
    // 후보 조회는 회차마다 1,000개씩이다(계획 §15.2)
    expect(h.source.calls.length).toBeGreaterThan(0);
    expect(h.source.calls.every((c) => c.eventId === event.eventId && c.limit === 1_000)).toBe(true);

    const expected = new Map<string, Date>([
      [jobKey(event.eventId, 'D-1', accountId, 'EMAIL'), kst('2026-12-23T18:00:00')],
      [jobKey(event.eventId, 'D-1', accountId, 'SMS'), kst('2026-12-23T18:00:00')],
      [jobKey(event.eventId, 'DAY', accountId, 'EMAIL'), kst('2026-12-24T09:00:00')],
      [jobKey(event.eventId, 'DAY', accountId, 'SMS'), kst('2026-12-24T09:00:00')],
      [jobKey(event.eventId, '24H', accountId, 'EMAIL'), kst('2026-12-23T19:00:00')],
      [jobKey(event.eventId, '24H', accountId, 'SMS'), kst('2026-12-23T19:00:00')],
    ]);
    expect(h.store.jobs.size).toBe(6);
    for (const [key, slotAt] of expected) {
      const job = h.store.jobs.get(key);
      expect(job, key).toBeDefined();
      expect(job!.kind).toBe('WALLET_OPEN_REMINDER');
      expect(job!.channel).toBe(key.endsWith(':EMAIL') ? 'EMAIL' : 'SMS');
      expect(job!.nextAttemptAt.getTime()).toBe(slotAt.getTime());
      expect(job!.expiresAt.getTime()).toBe(event.startsAt.getTime());
    }
  });

  test('N-T19 ⑳ 입장이 10:00 전이면 DAY 08:00, 24H가 밤이면 앞의 20:00으로 당긴다', async () => {
    // now는 KST 2026-12-25 19:55. 두 회차 모두 28시간 창 안이다
    const now = kst('2026-12-25T19:55:00');
    const h = harness(now);
    const earlyEntry = eventRow({ startsAt: kst('2026-12-26T20:00:00'), entryOpensAt: kst('2026-12-26T09:30:00') });
    const nightEntry = eventRow({ startsAt: kst('2026-12-26T23:30:00'), entryOpensAt: kst('2026-12-26T23:00:00') });
    h.events.rows.set(earlyEntry.eventId, earlyEntry);
    h.events.rows.set(nightEntry.eventId, nightEntry);
    const earlyAccount = randomUUID();
    const nightAccount = randomUUID();
    h.source.put(earlyEntry.eventId, [candidate(earlyEntry, earlyAccount)]);
    h.source.put(nightEntry.eventId, [candidate(nightEntry, nightAccount)]);
    const producer = await h.producer();

    await producer.runOnce(now);

    // 입장 09:30(KST)은 10:00 전이라 DAY가 08:00이다
    const earlyDay = h.store.jobs.get(jobKey(earlyEntry.eventId, 'DAY', earlyAccount, 'EMAIL'));
    expect(earlyDay?.nextAttemptAt.getTime()).toBe(kst('2026-12-26T08:00:00').getTime());
    // 24H 원래 시각 23:00(KST)은 밤이라 앞의 20:00으로 당긴다. DAY는 09:00 그대로다
    const night24h = h.store.jobs.get(jobKey(nightEntry.eventId, '24H', nightAccount, 'EMAIL'));
    expect(night24h?.nextAttemptAt.getTime()).toBe(kst('2026-12-25T20:00:00').getTime());
    const nightDay = h.store.jobs.get(jobKey(nightEntry.eventId, 'DAY', nightAccount, 'EMAIL'));
    expect(nightDay?.nextAttemptAt.getTime()).toBe(kst('2026-12-26T09:00:00').getTime());
    // D-1 18:00은 now보다 1시간 55분 이르러 10분 유예 밖이다
    expect(h.store.jobs.has(jobKey(earlyEntry.eventId, 'D-1', earlyAccount, 'EMAIL'))).toBe(false);
    expect(h.store.jobs.has(jobKey(nightEntry.eventId, 'D-1', nightAccount, 'EMAIL'))).toBe(false);
  });

  test('N-T19 ⑳ 슬롯이 now-10분 정각이면 만들고 1ms 더 이르면 건너뛴다', async () => {
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });

    // D-1 18:00의 정확히 10분 뒤: 경계는 포함이다
    const onGrace = harness(kst('2026-12-23T18:10:00'));
    onGrace.events.rows.set(event.eventId, event);
    const onAccount = randomUUID();
    onGrace.source.put(event.eventId, [candidate(event, onAccount)]);
    const onProducer = await onGrace.producer();
    await onProducer.runOnce(kst('2026-12-23T18:10:00'));
    expect(onGrace.store.jobs.has(jobKey(event.eventId, 'D-1', onAccount, 'EMAIL'))).toBe(true);
    expect(onGrace.store.jobs.size).toBe(6);

    // 경계보다 1ms 이르면 D-1만 건너뛰고 미래 슬롯(DAY·24H)은 만든다
    const pastGrace = harness(kst('2026-12-23T18:10:00.001'));
    pastGrace.events.rows.set(event.eventId, event);
    const pastAccount = randomUUID();
    pastGrace.source.put(event.eventId, [candidate(event, pastAccount)]);
    const pastProducer = await pastGrace.producer();
    await pastProducer.runOnce(kst('2026-12-23T18:10:00.001'));
    expect(pastGrace.store.jobs.has(jobKey(event.eventId, 'D-1', pastAccount, 'EMAIL'))).toBe(false);
    expect(pastGrace.store.jobs.has(jobKey(event.eventId, 'DAY', pastAccount, 'EMAIL'))).toBe(true);
    expect(pastGrace.store.jobs.has(jobKey(event.eventId, '24H', pastAccount, 'EMAIL'))).toBe(true);
    expect(pastGrace.store.jobs.size).toBe(4);
  });

  test('N-T19 ⑳ now+28시간 뒤에 시작하는 회차는 조회 창 밖이라 만들지 않는다', async () => {
    const now = kst('2026-12-23T17:55:00');
    const h = harness(now);
    const outside = eventRow({ startsAt: new Date(now.getTime() + 28 * HOUR + 1), entryOpensAt: null });
    h.events.rows.set(outside.eventId, outside);
    h.source.put(outside.eventId, [candidate(outside, randomUUID())]);
    const producer = await h.producer();

    const result = await producer.runOnce(now);

    expect(h.events.calls).toEqual([{ from: now, until: new Date(now.getTime() + 28 * HOUR) }]);
    expect(h.store.jobs.size).toBe(0);
    expect(result.created).toBe(0);
  });
});

describe('N-T19 ㉑ 월렛 안내 대상', () => {
  test('N-T19 ㉑ 현재 보유자별로 묶고 ISSUED·ACTIVE만, 24H는 묶음에 키가 하나도 없을 때만 만들며 두 번째 바퀴는 중복이다', async () => {
    const now = kst('2026-12-23T17:55:00');
    const h = harness(now);
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    h.events.rows.set(event.eventId, event);
    const holderA = randomUUID();
    const holderB = randomUUID();
    const refundedHolder = randomUUID();
    // A는 같은 회차 두 장 가운데 하나만 키가 있다 -> 24H는 만들지 않는다
    h.source.put(event.eventId, [
      candidate(event, holderA, { keyRegistered: true, status: 'ISSUED' }),
      candidate(event, holderA, { keyRegistered: false, status: 'ACTIVE' }),
      // B는 두 장 모두 키가 없다 -> 24H를 한 통으로 묶는다
      candidate(event, holderB, { keyRegistered: false, status: 'ACTIVE' }),
      candidate(event, holderB, { keyRegistered: false, status: 'ISSUED' }),
      // 환불된 표는 대상이 아니다(원천 계약 밖 값이 와도 생산자가 거른다)
      candidate(event, refundedHolder, { keyRegistered: false, status: 'REFUNDED' }),
    ]);
    const producer = await h.producer();

    await producer.runOnce(now);

    const keys = [...h.store.jobs.keys()].sort();
    const expected = [
      jobKey(event.eventId, '24H', holderB, 'EMAIL'),
      jobKey(event.eventId, '24H', holderB, 'SMS'),
      jobKey(event.eventId, 'D-1', holderA, 'EMAIL'),
      jobKey(event.eventId, 'D-1', holderA, 'SMS'),
      jobKey(event.eventId, 'D-1', holderB, 'EMAIL'),
      jobKey(event.eventId, 'D-1', holderB, 'SMS'),
      jobKey(event.eventId, 'DAY', holderA, 'EMAIL'),
      jobKey(event.eventId, 'DAY', holderA, 'SMS'),
      jobKey(event.eventId, 'DAY', holderB, 'EMAIL'),
      jobKey(event.eventId, 'DAY', holderB, 'SMS'),
    ].sort();
    expect(keys).toEqual(expected);
    expect(h.store.jobs.size).toBe(10);
    // 현재 보유자 accountId가 작업의 받는 계정이다(결제자·다른 계정이 아니다)
    expect(h.store.jobs.get(jobKey(event.eventId, 'D-1', holderA, 'EMAIL'))!.accountId).toBe(holderA);
    expect(h.store.jobs.get(jobKey(event.eventId, '24H', holderB, 'SMS'))!.accountId).toBe(holderB);
    // A는 키가 하나 있어도 D-1·DAY는 받는다
    expect(h.store.jobs.has(jobKey(event.eventId, 'D-1', holderA, 'EMAIL'))).toBe(true);
    expect(h.store.jobs.has(jobKey(event.eventId, '24H', holderA, 'EMAIL'))).toBe(false);
    expect(keys.some((k) => k.includes(refundedHolder))).toBe(false);

    const second = await producer.runOnce(now);
    expect(second.created).toBe(0);
    expect(h.store.jobs.size).toBe(10);
    // 두 번째 바퀴는 같은 중복 키에 걸린다
    expect(second.duplicate).toBeGreaterThan(0);
  });
});

describe('N-T19 ㉒ 월렛 안내 채널·문안·개인정보', () => {
  test('N-T19 ㉒ EMAIL·SMS 두 작업만 만들고 vars는 title·body·url뿐이며 원천 응답·로그에 이메일·전화번호가 없다', async () => {
    const now = kst('2026-12-23T17:55:00');
    const h = harness(now);
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.recipients.rows.set(accountId, {
      accountId,
      status: 'ACTIVE',
      verified: true,
      locale: 'ko',
      email: 'fan@example.com',
      phone: '+821012345678',
    });
    // 원천이 실수로 개인정보를 더 실어도 생산자는 작업·로그로 옮기지 않아야 한다
    h.source.put(event.eventId, [
      candidate(event, accountId, {
        extra: { email: 'leak@example.com', phone: '+821099998888', payerAccountId: randomUUID(), seatLabel: 'A-12' },
      }),
    ]);
    const producer = await h.producer();

    await producer.runOnce(now);

    expect(h.store.jobs.size).toBe(6);
    expect(new Set([...h.store.jobs.values()].map((j) => j.channel))).toEqual(new Set(['EMAIL', 'SMS']));
    for (const job of h.store.jobs.values()) {
      expect(Object.keys(job.vars).sort()).toEqual(['body', 'title', 'url']);
      for (const value of Object.values(job.vars)) expect(typeof value).toBe('string');
      expect(job.vars).not.toHaveProperty('email');
      expect(job.vars).not.toHaveProperty('phone');
    }
    const written = JSON.stringify({ jobs: [...h.store.jobs.values()], logs: h.logs });
    for (const pii of ['leak@example.com', '+821099998888', 'A-12']) expect(written).not.toContain(pii);

    // D-1 시각이 되면 진짜 워커가 이메일 한 통·문자 한 통을 보낸다(대역 전송기)
    h.clock.advance(kst('2026-12-23T18:00:00').getTime() - h.clock.now());
    const worker = h.workerWithGuard({ recheck: async () => ({ allowed: true }) });
    expect(await worker.processDue(new Date(h.clock.now()))).toMatchObject({ attempted: 2, sent: 2 });
    expect(h.mail.sent).toHaveLength(1);
    expect(h.sms.sent).toHaveLength(1);
    expect(h.sms.sent![0]!.body.startsWith('[피켓] ')).toBe(true);
    expect(h.store.deliveries.map((d) => d.channel).sort()).toEqual(['EMAIL', 'SMS']);
    expect(h.store.deliveries.every((d) => d.status === 'SENT')).toBe(true);
  });
});

describe('N-T19 ㉓ 발송 직전 재확인', () => {
  test('N-T19 ㉓ 키가 등록되면 24H 작업을 보내지 않고 EXPIRED·wallet-key-registered로 끝낸다', async () => {
    const createAt = kst('2026-12-23T18:55:00');
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    const h = harness(createAt);
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    const ticket = candidate(event, accountId, { keyRegistered: false });
    h.source.put(event.eventId, [ticket]);
    await enqueueWalletJobs(h, { event, slot: '24H', accountId, slotAt: kst('2026-12-23T19:00:00') });
    const Guard = await loadGuard();
    const guard = new Guard({ source: h.source, events: h.events, clock: h.clock });
    const worker = h.workerWithGuard(guard);
    // 보내기 전에 키를 등록했다
    ticket.keyRegistered = true;
    h.clock.advance(kst('2026-12-23T19:00:00').getTime() - h.clock.now());

    const result = await worker.processDue(new Date(h.clock.now()));

    expect(result).toMatchObject({ attempted: 2, sent: 0, expired: 2, failed: 0, dead: 0 });
    expect(h.mail.sent).toHaveLength(0);
    expect(h.sms.sent).toHaveLength(0);
    expect(h.store.jobs.size).toBe(0);
    expect(h.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(h.reasons.sort()).toEqual(['wallet-key-registered', 'wallet-key-registered']);
  });

  test('N-T19 ㉓ 보유자가 바뀌거나 티켓 상태가 바뀌면 EXPIRED·wallet-ticket-changed로 끝낸다', async () => {
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    const slotAt = kst('2026-12-23T18:00:00');
    const createAt = kst('2026-12-23T17:55:00');

    // 보유자 변경: 작업을 만든 계정이 더 이상 그 회차의 현재 보유자가 아니다
    const moved = harness(createAt);
    moved.events.rows.set(event.eventId, event);
    const oldHolder = randomUUID();
    moved.source.put(event.eventId, [candidate(event, oldHolder)]);
    await enqueueWalletJobs(moved, { event, slot: 'D-1', accountId: oldHolder, slotAt });
    const Guard = await loadGuard();
    const movedGuard = new Guard({ source: moved.source, events: moved.events, clock: moved.clock });
    const movedWorker = moved.workerWithGuard(movedGuard);
    moved.source.put(event.eventId, [candidate(event, randomUUID())]);
    moved.clock.advance(slotAt.getTime() - moved.clock.now());

    expect(await movedWorker.processDue(new Date(moved.clock.now()))).toMatchObject({ attempted: 2, sent: 0, expired: 2 });
    expect(moved.mail.sent).toHaveLength(0);
    expect(moved.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(moved.reasons.sort()).toEqual(['wallet-ticket-changed', 'wallet-ticket-changed']);

    // 티켓 상태 변경: 같은 보유자라도 유효 상태(ISSUED·ACTIVE)가 아니다
    const refunded = harness(createAt);
    refunded.events.rows.set(event.eventId, event);
    const holder = randomUUID();
    refunded.source.put(event.eventId, [candidate(event, holder)]);
    await enqueueWalletJobs(refunded, { event, slot: 'D-1', accountId: holder, slotAt });
    const refundedGuard = new Guard({ source: refunded.source, events: refunded.events, clock: refunded.clock });
    const refundedWorker = refunded.workerWithGuard(refundedGuard);
    refunded.source.put(event.eventId, [candidate(event, holder, { status: 'REFUNDED' })]);
    refunded.clock.advance(slotAt.getTime() - refunded.clock.now());

    expect(await refundedWorker.processDue(new Date(refunded.clock.now()))).toMatchObject({ attempted: 2, sent: 0, expired: 2 });
    expect(refunded.mail.sent).toHaveLength(0);
    expect(refunded.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(refunded.reasons.sort()).toEqual(['wallet-ticket-changed', 'wallet-ticket-changed']);
  });

  test('N-T19 ㉓ 회차가 연기되면 EXPIRED·wallet-event-changed, 취소되면 EXPIRED·wallet-event-cancelled로 끝낸다', async () => {
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    const slotAt = kst('2026-12-23T18:00:00');
    const createAt = kst('2026-12-23T17:55:00');
    const accountId = randomUUID();

    // 연기: 시작 시각이 바뀌어 다시 계산한 D-1 슬롯이 작업의 nextAttemptAt과 다르다
    const postponed = harness(createAt);
    postponed.events.rows.set(event.eventId, event);
    postponed.source.put(event.eventId, [candidate(event, accountId)]);
    await enqueueWalletJobs(postponed, { event, slot: 'D-1', accountId, slotAt });
    const Guard = await loadGuard();
    const postponedGuard = new Guard({ source: postponed.source, events: postponed.events, clock: postponed.clock });
    const postponedWorker = postponed.workerWithGuard(postponedGuard);
    postponed.events.rows.set(event.eventId, { ...event, startsAt: kst('2026-12-24T21:00:00'), status: 'POSTPONED' });
    postponed.clock.advance(slotAt.getTime() - postponed.clock.now());

    expect(await postponedWorker.processDue(new Date(postponed.clock.now()))).toMatchObject({ attempted: 2, sent: 0, expired: 2 });
    expect(postponed.mail.sent).toHaveLength(0);
    expect(postponed.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(postponed.reasons.sort()).toEqual(['wallet-event-changed', 'wallet-event-changed']);

    // 취소: 회차 상태가 CANCELLED다
    const cancelled = harness(createAt);
    cancelled.events.rows.set(event.eventId, event);
    cancelled.source.put(event.eventId, [candidate(event, accountId)]);
    await enqueueWalletJobs(cancelled, { event, slot: 'D-1', accountId, slotAt });
    const cancelledGuard = new Guard({ source: cancelled.source, events: cancelled.events, clock: cancelled.clock });
    const cancelledWorker = cancelled.workerWithGuard(cancelledGuard);
    cancelled.events.rows.set(event.eventId, { ...event, status: 'CANCELLED' });
    cancelled.clock.advance(slotAt.getTime() - cancelled.clock.now());

    expect(await cancelledWorker.processDue(new Date(cancelled.clock.now()))).toMatchObject({ attempted: 2, sent: 0, expired: 2 });
    expect(cancelled.mail.sent).toHaveLength(0);
    expect(cancelled.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(cancelled.reasons.sort()).toEqual(['wallet-event-cancelled', 'wallet-event-cancelled']);
  });

  test('N-T19 ㉓ 연기된 회차는 새 일정으로 다시 예약하고 새 작업만 보낸다(D2·D3, ADR-0451)', async () => {
    const createAt = kst('2026-12-23T17:55:00');
    const newStart = kst('2026-12-24T21:00:00');
    const event = eventRow({ startsAt: newStart, entryOpensAt: kst('2026-12-24T20:00:00'), status: 'POSTPONED' });
    const h = harness(createAt);
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com', phone: '+821012345678' });
    h.source.put(event.eventId, [candidate(event, accountId)]);
    const producer = await h.producer();

    await producer.runOnce(createAt);

    // 새 일정(12-24 21:00) 기준 D-1 18:00·24H 20:00. 중복 키 끝에 슬롯 시각이 붙는다
    const d1 = kst('2026-12-23T18:00:00');
    const h24 = kst('2026-12-23T20:00:00');
    const d1Key = `${jobKey(event.eventId, 'D-1', accountId, 'EMAIL')}:${d1.getTime()}`;
    const h24Key = `${jobKey(event.eventId, '24H', accountId, 'SMS')}:${h24.getTime()}`;
    expect(h.store.jobs.has(d1Key)).toBe(true);
    expect(h.store.jobs.has(h24Key)).toBe(true);
    expect(h.store.jobs.get(d1Key)!.expiresAt.getTime()).toBe(newStart.getTime());
    expect(h.store.jobs.get(d1Key)!.nextAttemptAt.getTime()).toBe(d1.getTime());

    // 같은 일정에서 두 번째 바퀴는 같은 꼬리표라 중복이다
    const again = await producer.runOnce(createAt);
    expect(again.created).toBe(0);
    expect(again.duplicate).toBeGreaterThan(0);

    // 새 일정의 D-1 시각에 가드가 통과시켜 보낸다
    const Guard = await loadGuard();
    const worker = h.workerWithGuard(new Guard({ source: h.source, events: h.events, clock: h.clock }));
    h.clock.advance(d1.getTime() - h.clock.now());
    const result = await worker.processDue(new Date(h.clock.now()));
    expect(result).toMatchObject({ attempted: 2, sent: 2, expired: 0 });
    expect(h.reasons).toEqual([]);
  });

  test('N-T19 ㉓ 중복 키 꼬리표는 숫자만 받고 키 끝에 붙는다', async () => {
    const h = harness(kst('2026-12-23T17:55:00'));
    const eventId = randomUUID();
    const accountId = randomUUID();
    const input = {
      kind: 'WALLET_OPEN_REMINDER' as const,
      targetId: `${eventId}:D-1`,
      accountId,
      channel: 'EMAIL' as const,
      vars: { title: '월렛 안내', body: '월렛에서 티켓을 열어 두세요.', url: '/my/tickets' },
    };

    expect(await h.intake.notice({ ...input, dedupSuffix: '1700000000000' })).toBe('created');
    expect(h.store.jobs.has(`WALLET_OPEN_REMINDER:${eventId}:D-1:${accountId}:EMAIL:1700000000000`)).toBe(true);
    await expect(h.intake.notice({ ...input, dedupSuffix: 'abc' })).rejects.toThrow();
  });
});

describe('N-T19 ㉙ 재시도한 월렛 안내(F-06-1-int D1)', () => {
  test('N-T19 ㉙ 재시도 작업은 자기 재시도 시각 때문에 event-changed로 끝나지 않고, 첫 시도의 슬롯 어긋남은 그대로 event-changed다(D1)', async () => {
    // 회차 시작 12-24 20:00 KST, 입장 19:00. D-1 슬롯은 시작일(KST) 전날 18:00이다(notify §4.15, d5 §9.1 '전날 18:00')
    const event = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    const slotAt = kst('2026-12-23T18:00:00');
    const h = harness(kst('2026-12-23T17:55:00'));
    h.events.rows.set(event.eventId, event);
    const accountId = randomUUID();
    h.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.com', phone: '+821012345678' });
    h.source.put(event.eventId, [candidate(event, accountId)]);
    await enqueueWalletJobs(h, { event, slot: 'D-1', accountId, slotAt });
    const Guard = await loadGuard();
    const worker = h.workerWithGuard(new Guard({ source: h.source, events: h.events, clock: h.clock }));
    const emailKey = jobKey(event.eventId, 'D-1', accountId, 'EMAIL');
    const smsKey = jobKey(event.eventId, 'D-1', accountId, 'SMS');

    // 첫 시도: 메일 대행사가 5xx(일시 실패)를 한 번 낸다. 문자는 간다
    h.mail.fail.push(new MailTransportError('RETRYABLE', 'mail provider 503', 503));
    h.clock.advance(slotAt.getTime() - h.clock.now());
    expect(await worker.processDue(slotAt)).toMatchObject({ attempted: 2, sent: 1, retrying: 1, expired: 0 });
    // 5xx는 간격을 두고 다시 보낸다. 첫 간격은 1분이다(notify §12 N-T19 판정 '1분·5분…')
    const retryAt = new Date(slotAt.getTime() + MINUTE);
    const retried = h.store.jobs.get(emailKey);
    expect(retried).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(retried!.nextAttemptAt.getTime()).toBe(retryAt.getTime());
    expect(h.store.deliveries.map((d) => [d.dedupKey, d.status])).toEqual([[smsKey, 'SENT']]);

    // 다시 집힌 시도: 회차·보유자·티켓·키가 그대로라 보낸다. 자기 재시도 시각(18:01)을 '일정 바뀜'으로 보지 않는다(notify §4.15 '보내기 직전 재확인', ADR-0438 결정 7)
    h.clock.advance(MINUTE);
    expect(await worker.processDue(retryAt)).toMatchObject({ attempted: 1, sent: 1, expired: 0 });
    expect(h.reasons).toEqual([]);
    expect(h.mail.sent.map((m) => m.messageKey)).toEqual([emailKey]);
    expect(h.store.jobs.has(emailKey)).toBe(false);
    expect(h.store.deliveries.filter((d) => d.dedupKey === emailKey).map((d) => d.status)).toEqual(['SENT']);

    // 첫 시도(attempts=0)의 슬롯 어긋남은 여전히 event-changed다. 시작 시각은 그대로이고 입장만 09:30으로 당겨져
    // DAY 슬롯이 09:00에서 08:00(입장 10:00 KST 전)으로 바뀌었다(고침이 슬롯 비교를 통째로 없애지 않게)
    const moved = harness(kst('2026-12-23T17:55:00'));
    moved.events.rows.set(event.eventId, event);
    const holder = randomUUID();
    moved.source.put(event.eventId, [candidate(event, holder)]);
    const daySlot = kst('2026-12-24T09:00:00');
    await enqueueWalletJobs(moved, { event, slot: 'DAY', accountId: holder, slotAt: daySlot });
    const movedWorker = moved.workerWithGuard(new Guard({ source: moved.source, events: moved.events, clock: moved.clock }));
    moved.events.rows.set(event.eventId, { ...event, entryOpensAt: kst('2026-12-24T09:30:00') });
    moved.clock.advance(daySlot.getTime() - moved.clock.now());

    expect(await movedWorker.processDue(daySlot)).toMatchObject({ attempted: 2, sent: 0, expired: 2 });
    expect(moved.mail.sent).toHaveLength(0);
    expect(moved.sms.sent).toHaveLength(0);
    expect(moved.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(moved.reasons.sort()).toEqual(['wallet-event-changed', 'wallet-event-changed']);
  });

  test('N-T19 ㉙ 재시도 작업도 재시도 시각 전에 보유자가 바뀌거나 회차 시작이 바뀌면 보내지 않고 EXPIRED와 사유를 남긴다(RV-01)', async () => {
    // 두 회차 모두 12-24 20:00 시작·19:00 입장이라 D-1 슬롯은 12-23 18:00이다(notify §4.15, d5 §9.1 '전날 18:00')
    const moved = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    const rescheduled = eventRow({ startsAt: kst('2026-12-24T20:00:00'), entryOpensAt: kst('2026-12-24T19:00:00') });
    const slotAt = kst('2026-12-23T18:00:00');
    const h = harness(kst('2026-12-23T17:55:00'));
    h.events.rows.set(moved.eventId, moved);
    h.events.rows.set(rescheduled.eventId, rescheduled);
    const holder = randomUUID();
    const other = randomUUID();
    for (const accountId of [holder, other]) h.recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: `${accountId.slice(0, 8)}@example.com`, phone: '+821012345678' });
    h.source.put(moved.eventId, [candidate(moved, holder)]);
    h.source.put(rescheduled.eventId, [candidate(rescheduled, other)]);
    await enqueueWalletJobs(h, { event: moved, slot: 'D-1', accountId: holder, slotAt });
    await enqueueWalletJobs(h, { event: rescheduled, slot: 'D-1', accountId: other, slotAt });
    const Guard = await loadGuard();
    const worker = h.workerWithGuard(new Guard({ source: h.source, events: h.events, clock: h.clock }));
    const movedEmail = jobKey(moved.eventId, 'D-1', holder, 'EMAIL');
    const rescheduledEmail = jobKey(rescheduled.eventId, 'D-1', other, 'EMAIL');

    // 첫 시도: 두 이메일이 메일 대행사 5xx로 다시 시도로 남는다(문자는 간다)
    h.mail.fail.push(new MailTransportError('RETRYABLE', 'mail provider 503', 503), new MailTransportError('RETRYABLE', 'mail provider 503', 503));
    h.clock.advance(slotAt.getTime() - h.clock.now());
    expect(await worker.processDue(slotAt)).toMatchObject({ attempted: 4, sent: 2, retrying: 2, expired: 0 });
    expect(h.store.jobs.get(movedEmail)).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(h.store.jobs.get(rescheduledEmail)).toMatchObject({ status: 'RETRYING', attempts: 1 });

    // 재시도 시각 전에 원천이 깨진다: 양도로 보유자가 바뀌고, 다른 회차는 시작이 21:00으로 늦춰진다
    h.source.put(moved.eventId, [candidate(moved, randomUUID())]);
    h.events.rows.set(rescheduled.eventId, { ...rescheduled, startsAt: kst('2026-12-24T21:00:00') });
    const reasonsBefore = h.reasons.length;
    const retryAt = new Date(slotAt.getTime() + MINUTE);
    h.clock.advance(MINUTE);

    // 재시도에서도 회차 시작·보유자는 다시 본다(notify §4.15 '보내기 직전 재확인', ADR-0438 결정 7)
    expect(await worker.processDue(retryAt)).toMatchObject({ attempted: 2, sent: 0, expired: 2 });
    expect(h.mail.sent).toHaveLength(0);
    expect(h.store.jobs.has(movedEmail)).toBe(false);
    expect(h.store.jobs.has(rescheduledEmail)).toBe(false);
    expect(h.store.deliveries.filter((d) => d.dedupKey === movedEmail || d.dedupKey === rescheduledEmail).map((d) => [d.dedupKey, d.status]).sort()).toEqual(
      [
        [movedEmail, 'EXPIRED'],
        [rescheduledEmail, 'EXPIRED'],
      ].sort(),
    );
    expect(h.reasons.slice(reasonsBefore).sort()).toEqual(['wallet-event-changed', 'wallet-ticket-changed']);
  });
});
