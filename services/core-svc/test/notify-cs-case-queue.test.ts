// F-06-9 GAT-252-cs: 알림 실패 CS 건 열기 대기열(notification_cs_case_job)의 영속화·임대·재시도·정리.
// 정본: docs/features/notify.md §4.10.1·§10, docs/data.md notification_cs_case_job, ADR-0109·0389,
//       docs/review/plans/GAT-252-cs.md §4·§5·§6.
// 가짜는 경계에만 둔다: 시계(fakeClock), 메일·문자 전송기(Fake*Transport), ops CS 건 sink(배열 기록),
// 저장소는 진짜 MemoryFanNotifyStore다. 고정 sleeps 없이 processDue(now)로만 시간을 민다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PgDialect } from 'drizzle-orm/pg-core';
import { fakeClock, type Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CORE_MAINTENANCE_TASK_NAMES, coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationResends,
  NotifyCsCaseUnavailable,
  SmsTransportError,
  notifyCsCaseEventKey,
  type BookingNoticeCatalog,
  type BookingNoticeView,
  type NotificationDeliveryRecord,
  type NotificationJob,
  type NotifyCsCaseInput,
  type NotifyCsCaseJob,
  type NotifyCsCaseReason,
  type NotifyCsCaseSink,
  type Recipient,
} from '../src/modules/notify/index.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const DELIVERY = '0190f3a1-7c2e-7c00-8000-0000000000d1';
const ACCOUNT = '0190f3a1-7c2e-7c00-8000-0000000000a1';
const ORDER = '0190f3a1-7c2e-7c00-8000-0000000000b1';

const NOTICE: BookingNoticeView = {
  bookingNo: '2026122400001',
  status: 'CONFIRMED',
  noticeAllowed: true,
  phoneE164: '+821012345678',
  eventId: '0190f3a1-7c2e-7c00-8000-0000000000c9',
  tierIds: ['R'],
  amount: 100_000,
  items: [{ tierId: 'R', count: 1 }],
};

const CATALOG: BookingNoticeCatalog = {
  productionName: '겨울 콘서트',
  venueName: '피켓홀',
  eventStartsAt: '2026-12-24T19:30:00+09:00',
  tierNames: { R: 'R석' },
  seller: {
    legalName: '(주)겨울공연',
    representative: '김대표',
    address: '서울특별시 중구 세종대로 1',
    phone: '02-1234-5678',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
  },
};

/** ops `POST /internal/v1/cs-cases` 대역. open이 불리면 input을 남기고, 예약한 실패가 있으면 던진다. */
class FakeCsSink implements NotifyCsCaseSink {
  readonly opened: NotifyCsCaseInput[] = [];
  readonly failures: Error[] = [];

  async open(input: NotifyCsCaseInput): Promise<void> {
    this.opened.push(input);
    const failure = this.failures.shift();
    if (failure) throw failure;
  }
}

interface StoreCalls {
  finishJob: number;
  insertDelivery: number;
  deleteJob: number;
}

interface Harness {
  clock: ReturnType<typeof fakeClock>;
  store: MemoryFanNotifyStore;
  mail: FakeMailTransport;
  sms: FakeSmsTransport;
  recipients: MemoryRecipientDirectory;
  sink: FakeCsSink;
  logs: Record<string, unknown>[];
  accountId: string;
  worker: FanNotificationWorker;
  /** RV-01: 워커가 CS 경로에서 finishJob을 쓰고 insertDelivery/deleteJob을 따로 쓰지 않는지 센다 */
  calls?: StoreCalls;
}

/**
 * RV-01: CS 경로가 `finishJob`을 정확히 한 번 부르고 `insertDelivery`·`deleteJob`을 직접 부르지 않는지 센다.
 * `finishJob` 내부가 `insertDelivery`·`deleteJob`을 쓰는 것은 정상이므로 그 사이의 호출은 세지 않는다.
 */
function instrumentStore(store: MemoryFanNotifyStore): StoreCalls {
  const calls: StoreCalls = { finishJob: 0, insertDelivery: 0, deleteJob: 0 };
  let insideFinishJob = false;
  const insertDelivery = store.insertDelivery.bind(store);
  const deleteJob = store.deleteJob.bind(store);
  const finishJob = (store as unknown as Partial<CsQueueStore>).finishJob;

  store.insertDelivery = async (record) => {
    if (!insideFinishJob) calls.insertDelivery += 1;
    return insertDelivery(record);
  };
  store.deleteJob = async (dedupKey) => {
    if (!insideFinishJob) calls.deleteJob += 1;
    return deleteJob(dedupKey);
  };
  (store as unknown as { finishJob: CsQueueStore['finishJob'] }).finishJob = async (record) => {
    calls.finishJob += 1;
    expect(typeof finishJob, 'GAT-252-cs 구현: MemoryFanNotifyStore.finishJob이 없다').toBe('function');
    insideFinishJob = true;
    try {
      return await finishJob!.call(store, record);
    } finally {
      insideFinishJob = false;
    }
  };
  return calls;
}

function newWorkerFor(o: {
  store: MemoryFanNotifyStore;
  mail: FakeMailTransport;
  sms: FakeSmsTransport;
  recipients: MemoryRecipientDirectory;
  clock: ReturnType<typeof fakeClock>;
  sink?: FakeCsSink;
  logs: Record<string, unknown>[];
}): FanNotificationWorker {
  return new FanNotificationWorker({
    store: o.store,
    mail: o.mail,
    sms: o.sms,
    push: new FakePushTransport(),
    recipients: o.recipients,
    clock: o.clock,
    optOutKey: Buffer.alloc(32, 1).toString('base64url'),
    noticeReader: {
      async get() {
        return NOTICE;
      },
      async getPhone() {
        return '+821012345678';
      },
    },
    catalog: {
      async getBookingNotice() {
        return CATALOG;
      },
    },
    ...(o.sink ? { csCases: o.sink } : {}),
    log: (line) => o.logs.push(line),
  });
}

/** sink를 끼운 워커(기본) 또는 sink 없는 워커(④)를 만든다. 같은 저장소로 새 워커를 만들면 재시작이다. */
function setup(o: { sink?: boolean; spy?: boolean } = {}): Harness {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const sms = new FakeSmsTransport();
  const recipients = new MemoryRecipientDirectory();
  const accountId = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test', phone: '+821012345678' } satisfies Recipient);
  const sink = new FakeCsSink();
  const logs: Record<string, unknown>[] = [];
  const calls = o.spy ? instrumentStore(store) : undefined;
  const worker = newWorkerFor({ store, mail, sms, recipients, clock, logs, ...(o.sink === false ? {} : { sink }) });
  return { clock, store, mail, sms, recipients, sink, logs, accountId, worker, ...(calls ? { calls } : {}) };
}

const restart = (h: Harness): FanNotificationWorker => newWorkerFor({ store: h.store, mail: h.mail, sms: h.sms, recipients: h.recipients, clock: h.clock, sink: h.sink, logs: h.logs });

function jobOf(o: { accountId: string; kind?: string; channel?: 'EMAIL' | 'SMS'; resendOf?: string; expiresAt?: Date; at?: Date }): NotificationJob {
  const at = o.at ?? new Date(NOW);
  const kind = o.kind ?? 'BOOKING_CONFIRMED';
  const channel = o.channel ?? 'EMAIL';
  const targetId = randomUUID();
  return {
    dedupKey: `${kind}:${targetId}:CONFIRMED:${o.accountId}:${channel}${o.resendOf ? ':resend:1' : ''}`,
    kind,
    targetId,
    accountId: o.accountId,
    channel,
    requestedChannel: channel,
    vars:
      kind === 'EVENT_CANCELLATION_CONFIRMED'
        ? { fanNoticeReason: '공연이 취소되었습니다' }
        : { productionName: '겨울 콘서트', eventStartsAt: '2026-12-24T10:30:00.000Z', venueName: '피켓홀', seatSummary: 'R석 1매', amount: 100_000, bookingNoLast4: '0001', orderId: targetId },
    ...(o.resendOf ? { resendOf: o.resendOf, resendNo: 1 } : {}),
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: at,
    leaseUntil: null,
    expiresAt: o.expiresAt ?? new Date(at.getTime() + 3_600_000),
    createdAt: at,
  };
}

function deliveryOf(o: { job: NotificationJob; deliveryId?: string; status?: NotificationDeliveryRecord['status']; at?: Date }): NotificationDeliveryRecord {
  return {
    dedupKey: o.job.dedupKey,
    deliveryId: o.deliveryId ?? randomUUID(),
    sentAt: o.at ?? new Date(NOW),
    kind: o.job.kind,
    targetId: o.job.targetId,
    accountId: o.job.accountId,
    channel: o.job.channel,
    requestedChannel: o.job.channel,
    ...(o.job.resendOf ? { resendOf: o.job.resendOf } : {}),
    resendNo: o.job.resendNo ?? 0,
    status: o.status ?? 'DEAD',
    providerMessageId: null,
    createdAt: o.job.createdAt,
  };
}

function csCaseOf(o: { deliveryId: string; reason?: NotifyCsCaseReason; at?: Date; status?: NotifyCsCaseJob['status']; attempts?: number; leaseUntil?: Date | null; lastError?: string | null; completedAt?: Date | null }): NotifyCsCaseJob {
  const at = o.at ?? new Date(NOW);
  return {
    eventKey: notifyCsCaseEventKey(o.deliveryId),
    deliveryId: o.deliveryId,
    reason: o.reason ?? 'DEAD',
    provider: null,
    resultCode: null,
    occurredAt: at,
    status: o.status ?? 'PENDING',
    attempts: o.attempts ?? 0,
    nextAttemptAt: at,
    leaseUntil: o.leaseUntil ?? null,
    lastError: o.lastError ?? null,
    createdAt: at,
    updatedAt: at,
    completedAt: o.completedAt ?? null,
  };
}

/** 메모리 저장소의 CS 건 큐를 좁은 모양으로 꺼내 쓴다. 이름이 사라지거나 모양이 바뀌면 그 자리에서 까닭을 적은 단언으로 실패한다 */
interface CsQueueStore {
  readonly csCases: Map<string, NotifyCsCaseJob>;
  finishJob(record: { job: NotificationJob; delivery: NotificationDeliveryRecord; csCase?: NotifyCsCaseJob }): Promise<void>;
  leaseDueCsCases(now: Date, limit: number, leaseMs: number): Promise<NotifyCsCaseJob[]>;
  saveCsCase(record: NotifyCsCaseJob): Promise<void>;
}

const csCasesOf = (store: MemoryFanNotifyStore): Map<string, NotifyCsCaseJob> => {
  const rows = (store as unknown as Partial<CsQueueStore>).csCases;
  expect(rows, 'GAT-252-cs 구현: MemoryFanNotifyStore.csCases 맵이 없다').toBeInstanceOf(Map);
  return rows!;
};

const finishJobOf = (store: MemoryFanNotifyStore): CsQueueStore['finishJob'] => {
  const fn = (store as unknown as Partial<CsQueueStore>).finishJob;
  expect(typeof fn, 'GAT-252-cs 구현: FanNotifyStore.finishJob이 없다').toBe('function');
  return fn!.bind(store);
};

const leaseCsCasesOf = (store: MemoryFanNotifyStore): CsQueueStore['leaseDueCsCases'] => {
  const fn = (store as unknown as Partial<CsQueueStore>).leaseDueCsCases;
  expect(typeof fn, 'GAT-252-cs 구현: FanNotifyStore.leaseDueCsCases가 없다').toBe('function');
  return fn!.bind(store);
};

const saveCsCaseOf = (store: MemoryFanNotifyStore): CsQueueStore['saveCsCase'] => {
  const fn = (store as unknown as Partial<CsQueueStore>).saveCsCase;
  expect(typeof fn, 'GAT-252-cs 구현: FanNotifyStore.saveCsCase가 없다').toBe('function');
  return fn!.bind(store);
};

const rowFor = (store: MemoryFanNotifyStore, deliveryId: string): NotifyCsCaseJob => {
  const key = notifyCsCaseEventKey(deliveryId);
  const row = csCasesOf(store).get(key);
  expect(row, `GAT-252-cs 구현: CS 대기열 행이 없다(${key})`).toBeDefined();
  return row!;
};

interface QueueExports {
  CS_CASE_MAX_ATTEMPTS: number;
  csCaseRetryDelayMs(attempt: number): number;
}

/** 새 도메인 상수·함수는 정적 import로 파일 전체를 죽이지 않고 시험마다 확인한다. */
async function queueExports(): Promise<QueueExports> {
  const mod = (await import('../src/modules/notify/index.js')) as unknown as Partial<QueueExports>;
  expect(mod.CS_CASE_MAX_ATTEMPTS, 'GAT-252-cs 구현: CS_CASE_MAX_ATTEMPTS 내보내기가 없다').toBe(8);
  expect(typeof mod.csCaseRetryDelayMs, 'GAT-252-cs 구현: csCaseRetryDelayMs 내보내기가 없다').toBe('function');
  return mod as QueueExports;
}

/** 예매 확정 이메일을 영구 실패로 끝내 CS 대기열 행 하나를 만든다. 반환값은 만들어진 원래 배송 ID다. */
async function deadBookingEmail(h: Harness): Promise<{ job: NotificationJob; deliveryId: string }> {
  const job = jobOf({ accountId: h.accountId });
  await h.store.enqueue(job, new Date(NOW));
  h.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
  const r = await h.worker.processDue(new Date(NOW + 1_000));
  expect(r).toMatchObject({ attempted: 1, dead: 1 });
  const delivery = (await h.store.findDelivery(job.dedupKey))!;
  expect(delivery.status).toBe('DEAD');
  return { job, deliveryId: delivery.deliveryId! };
}

describe('F-06-9 GAT-252-cs 알림 실패 CS 건 영속 대기열', () => {
  test('N-T29 ⑫ DEAD·EXPIRED 예매 확정 이메일은 원장·작업 삭제와 같은 저장소 호출로 CS 대기열 행을 남기고, 재시작한 워커가 집어 한 번 연다', async () => {
    const h = setup({ spy: true });
    const { job, deliveryId } = await deadBookingEmail(h);

    // RV-01: 워커는 CS 경로에서 finishJob을 정확히 한 번만 부르고, insertDelivery·deleteJob을 따로 부르지 않는다
    expect(h.calls).toEqual({ finishJob: 1, insertDelivery: 0, deleteJob: 0 });

    // 발송을 끝낸 바퀴에는 ops를 부르지 않고, 같은 저장소 호출(finishJob)이 원장 DEAD·작업 삭제·행 PENDING을 남긴다
    expect(h.sink.opened).toHaveLength(0);
    expect(await h.store.findJob(job.dedupKey)).toBeUndefined();
    const created = rowFor(h.store, deliveryId);
    expect(created).toMatchObject({
      eventKey: notifyCsCaseEventKey(deliveryId),
      deliveryId,
      reason: 'DEAD',
      provider: null,
      resultCode: null,
      status: 'PENDING',
      attempts: 0,
      leaseUntil: null,
      completedAt: null,
    });
    expect(created.nextAttemptAt.getTime()).toBe(NOW + 1_000);
    expect(csCasesOf(h.store).size).toBe(1);

    // 재시작: 같은 저장소를 쓰는 새 워커가 다음 바퀴에 한 번 연다
    const restarted = restart(h);
    await restarted.processDue(new Date(NOW + 2_000));
    expect(h.sink.opened).toHaveLength(1);
    expect(h.sink.opened[0]).toMatchObject({ deliveryId, reason: 'DEAD', provider: null, resultCode: null });
    expect(rowFor(h.store, deliveryId)).toMatchObject({ status: 'DONE', attempts: 1, leaseUntil: null, lastError: null });
    expect(rowFor(h.store, deliveryId).completedAt?.getTime()).toBe(NOW + 2_000);

    // 같은 배송을 다시 끝내도(행이 이미 DONE) 행은 하나이고 ops도 한 번뿐이다
    const duplicateJob = jobOf({ accountId: h.accountId });
    await finishJobOf(h.store)({ job: duplicateJob, delivery: deliveryOf({ job: duplicateJob, deliveryId, status: 'DEAD' }), csCase: csCaseOf({ deliveryId, at: new Date(NOW + 3_000) }) });
    expect(csCasesOf(h.store).size).toBe(1);
    await restarted.processDue(new Date(NOW + 4_000));
    expect(h.sink.opened).toHaveLength(1);
    expect(rowFor(h.store, deliveryId)).toMatchObject({ status: 'DONE', attempts: 1 });

    // EXPIRED도 같은 흐름이다
    const expiredJob = jobOf({ accountId: h.accountId, expiresAt: new Date(NOW + 5_000) });
    await h.store.enqueue(expiredJob, new Date(NOW + 5_000));
    const expired = await restarted.processDue(new Date(NOW + 5_000));
    expect(expired).toMatchObject({ attempted: 1, expired: 1 });
    const expiredDelivery = (await h.store.findDelivery(expiredJob.dedupKey))!;
    expect(expiredDelivery.status).toBe('EXPIRED');
    expect(h.sink.opened).toHaveLength(1);
    expect(rowFor(h.store, expiredDelivery.deliveryId!)).toMatchObject({ reason: 'EXPIRED', status: 'PENDING' });
    await restarted.processDue(new Date(NOW + 6_000));
    expect(h.sink.opened).toHaveLength(2);
    expect(rowFor(h.store, expiredDelivery.deliveryId!)).toMatchObject({ status: 'DONE', attempts: 1 });

    // 다시 보내기 배송이 DEAD면 원래 배송 ID로 모은다(ADR-0389)
    const originalDeliveryId = randomUUID();
    const resendJob = jobOf({ accountId: h.accountId, resendOf: originalDeliveryId });
    await h.store.enqueue(resendJob, new Date(NOW + 7_000));
    h.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
    const resend = await restarted.processDue(new Date(NOW + 7_000));
    expect(resend).toMatchObject({ attempted: 1, dead: 1 });
    const resendDelivery = (await h.store.findDelivery(resendJob.dedupKey))!;
    expect(resendDelivery.resendOf).toBe(originalDeliveryId);
    expect(h.sink.opened).toHaveLength(2);
    const resendCase = rowFor(h.store, originalDeliveryId);
    expect(resendCase).toMatchObject({ eventKey: notifyCsCaseEventKey(originalDeliveryId), deliveryId: originalDeliveryId, reason: 'DEAD', status: 'PENDING' });
    await restarted.processDue(new Date(NOW + 8_000));
    expect(h.sink.opened).toHaveLength(3);
    expect(h.sink.opened[2]!.deliveryId).toBe(originalDeliveryId);
    // EXPIRED·다시 보내기 경로도 워커가 insertDelivery·deleteJob을 따로 부르지 않는다(내부 호출은 세지 않는다)
    expect(h.calls).toMatchObject({ insertDelivery: 0, deleteJob: 0 });
    expect(h.calls!.finishJob).toBeGreaterThanOrEqual(3);
  });

  test('N-T29 ⑬ 같은 배송의 CS 건 요청을 두 번 넣어도 행 하나이고 ops 요청도 한 번이다', async () => {
    const h = setup();
    const original = randomUUID();
    const first = jobOf({ accountId: h.accountId });
    await h.store.enqueue(first, new Date(NOW));
    await finishJobOf(h.store)({ job: first, delivery: deliveryOf({ job: first, deliveryId: original, status: 'DEAD' }), csCase: csCaseOf({ deliveryId: original, at: new Date(NOW) }) });

    const second = jobOf({ accountId: h.accountId });
    await h.store.enqueue(second, new Date(NOW));
    await finishJobOf(h.store)({ job: second, delivery: deliveryOf({ job: second, status: 'DEAD' }), csCase: csCaseOf({ deliveryId: original, at: new Date(NOW + 500) }) });

    expect(csCasesOf(h.store).size).toBe(1);
    expect(rowFor(h.store, original)).toMatchObject({ status: 'PENDING', attempts: 0, deliveryId: original });

    await h.worker.processDue(new Date(NOW + 1_000));
    expect(h.sink.opened).toHaveLength(1);
    expect(rowFor(h.store, original)).toMatchObject({ status: 'DONE', attempts: 1 });

    // 이미 DONE인 행은 같은 event_key를 다시 넣어도 PENDING으로 돌아가지 않는다
    const third = jobOf({ accountId: h.accountId });
    await h.store.enqueue(third, new Date(NOW + 1_500));
    await finishJobOf(h.store)({ job: third, delivery: deliveryOf({ job: third, status: 'DEAD' }), csCase: csCaseOf({ deliveryId: original, at: new Date(NOW + 1_500) }) });
    expect(rowFor(h.store, original)).toMatchObject({ status: 'DONE', attempts: 1 });
    await h.worker.processDue(new Date(NOW + 2_000));
    expect(h.sink.opened).toHaveLength(1);
    expect(csCasesOf(h.store).size).toBe(1);
  });

  test('N-T29 ⑭ 임대가 살아 있으면 다른 워커가 집지 않고, 임대가 끝나야 다시 집는다', async () => {
    const h = setup();
    const deliveryId = randomUUID();
    const job = jobOf({ accountId: h.accountId });
    await h.store.enqueue(job, new Date(NOW));
    await finishJobOf(h.store)({ job, delivery: deliveryOf({ job, deliveryId, status: 'DEAD' }), csCase: csCaseOf({ deliveryId, at: new Date(NOW) }) });

    // 두 워커가 같은 순간에 집어도 한 행은 한 워커만 임대한다(memory 저장소의 check-then-set 사이에 await가 없어야 한다)
    const [a, b] = await Promise.all([leaseCsCasesOf(h.store)(new Date(NOW), 1, 120_000), leaseCsCasesOf(h.store)(new Date(NOW), 1, 120_000)]);
    expect(a.length + b.length).toBe(1);
    const leased = (a[0] ?? b[0])!;
    expect(leased.eventKey).toBe(notifyCsCaseEventKey(deliveryId));
    expect(leased.leaseUntil).toEqual(new Date(NOW + 120_000));

    // 임대가 살아 있는 동안(119초)에는 다른 워커가 집지 않는다
    expect(await leaseCsCasesOf(h.store)(new Date(NOW + 119_000), 1, 120_000)).toHaveLength(0);
    expect(rowFor(h.store, deliveryId)).toMatchObject({ status: 'PENDING', attempts: 0 });

    // 120초가 지나면 다시 집고 새 임대를 건다
    const again = await leaseCsCasesOf(h.store)(new Date(NOW + 121_000), 1, 120_000);
    expect(again).toHaveLength(1);
    expect(again[0]!.eventKey).toBe(notifyCsCaseEventKey(deliveryId));
    expect(again[0]!.leaseUntil).toEqual(new Date(NOW + 121_000 + 120_000));
  });

  test('N-T29 ⑮ ops 503이면 30초 뒤로 미루고, 성공하면 DONE이 되며, 늦은 저장은 DONE을 되돌리지 않는다', async () => {
    const h = setup();
    const { deliveryId } = await deadBookingEmail(h);
    const t = NOW + 2_000;

    h.sink.failures.push(new NotifyCsCaseUnavailable(503, true));
    await h.worker.processDue(new Date(t));
    let row = rowFor(h.store, deliveryId);
    expect(row).toMatchObject({ status: 'RETRYING', attempts: 1, leaseUntil: null, lastError: 'http-503' });
    expect(row.nextAttemptAt.getTime()).toBe(t + 30_000);
    expect(h.sink.opened).toHaveLength(1);
    const late = structuredClone(row);

    // RV-02: 두 번째 CS 행은 t에 due이고, 같은 t+29초에 정상 발송 작업도 due다.
    // 전역 30초 쉼이 CS 행만 미루고 발송 작업은 막지 않는지, due인 CS 행을 0건 집는지 본다.
    const secondDeliveryId = randomUUID();
    const secondJob = jobOf({ accountId: h.accountId });
    await h.store.enqueue(secondJob, new Date(t));
    await finishJobOf(h.store)({ job: secondJob, delivery: deliveryOf({ job: secondJob, deliveryId: secondDeliveryId, status: 'DEAD' }), csCase: csCaseOf({ deliveryId: secondDeliveryId, at: new Date(t) }) });
    const normalJob = jobOf({ accountId: h.accountId, kind: 'EVENT_CANCELLATION_CONFIRMED', at: new Date(t + 29_000) });
    await h.store.enqueue(normalJob, new Date(t + 29_000));

    const paused = await h.worker.processDue(new Date(t + 29_000));
    expect(paused).toMatchObject({ attempted: 1, sent: 1 });
    expect(h.sink.opened).toHaveLength(1);
    expect(rowFor(h.store, secondDeliveryId)).toMatchObject({ status: 'PENDING', attempts: 0 });
    expect(rowFor(h.store, deliveryId).status).toBe('RETRYING');
    expect(h.mail.sent).toHaveLength(1);

    // 쉼이 끝나면 먼저 due인 두 번째 CS 행을 열고, 다음 바퀴에 첫 번째 행을 다시 연다
    await h.worker.processDue(new Date(t + 31_000));
    expect(h.sink.opened).toHaveLength(2);
    expect(h.sink.opened[1]!.deliveryId).toBe(secondDeliveryId);
    expect(rowFor(h.store, secondDeliveryId)).toMatchObject({ status: 'DONE', attempts: 1 });
    expect(rowFor(h.store, deliveryId).status).toBe('RETRYING');

    await h.worker.processDue(new Date(t + 32_000));
    expect(h.sink.opened).toHaveLength(3);
    row = rowFor(h.store, deliveryId);
    expect(row).toMatchObject({ status: 'DONE', attempts: 2, leaseUntil: null, lastError: null });
    expect(row.completedAt?.getTime()).toBe(t + 32_000);

    // 임대가 만료된 늦은 워커가 옛 RETRYING 행을 저장해도 DONE을 되돌리지 않는다
    await saveCsCaseOf(h.store)({ ...late, status: 'RETRYING', attempts: 1, nextAttemptAt: new Date(t + 30_000) });
    expect(rowFor(h.store, deliveryId)).toMatchObject({ status: 'DONE', attempts: 2 });
    await h.worker.processDue(new Date(t + 62_000));
    expect(h.sink.opened).toHaveLength(3);
  });

  test('N-T29 ⑯ 8번째 실패는 DEAD이고 그 뒤로는 집지 않으며 오류 로그 한 줄만 남긴다', async () => {
    const { csCaseRetryDelayMs } = await queueExports();
    const delays = [30_000, 60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000];
    for (const [i, ms] of delays.entries()) expect(csCaseRetryDelayMs(i + 1)).toBe(ms);

    const h = setup();
    const { deliveryId } = await deadBookingEmail(h);
    h.sink.failures.push(...Array.from({ length: 8 }, () => new NotifyCsCaseUnavailable(503, true)));

    let now = NOW + 2_000;
    for (let attempt = 1; attempt <= 7; attempt += 1) {
      await h.worker.processDue(new Date(now));
      const row = rowFor(h.store, deliveryId);
      expect(row).toMatchObject({ status: 'RETRYING', attempts: attempt, leaseUntil: null, lastError: 'http-503' });
      expect(row.nextAttemptAt.getTime()).toBe(now + delays[attempt - 1]!);
      now = row.nextAttemptAt.getTime();
    }

    await h.worker.processDue(new Date(now));
    const dead = rowFor(h.store, deliveryId);
    expect(dead).toMatchObject({ status: 'DEAD', attempts: 8, leaseUntil: null, lastError: 'http-503' });
    expect(dead.completedAt?.getTime()).toBe(now);
    const deadLogs = h.logs.filter((l) => l.kind === 'notify-cs-case-dead');
    expect(deadLogs).toHaveLength(1);
    // RV-04: DEAD 로그는 error 수준이고 배송·까닭·시도·분류를 남긴다
    expect(deadLogs[0]).toMatchObject({ level: 'error', kind: 'notify-cs-case-dead', deliveryId, reason: 'DEAD', attempts: 8, error: 'http-503' });
    expect(await leaseCsCasesOf(h.store)(new Date(now + 1), 10, 120_000)).toEqual([]);
    await h.worker.processDue(new Date(now + 60_000));
    expect(h.sink.opened).toHaveLength(8);
  });

  test('N-T29 ⑰ 다시 보내도 같은 4xx·accepted:false는 바로 DEAD이고 재시도하지 않는다', async () => {
    for (const failure of [new NotifyCsCaseUnavailable(422, false), new NotifyCsCaseUnavailable(200, false)]) {
      const h = setup();
      const { deliveryId } = await deadBookingEmail(h);
      h.sink.failures.push(failure);
      await h.worker.processDue(new Date(NOW + 2_000));
      const row = rowFor(h.store, deliveryId);
      expect(row).toMatchObject({ status: 'DEAD', attempts: 1, leaseUntil: null, completedAt: new Date(NOW + 2_000) });
      expect(h.sink.opened).toHaveLength(1);
      expect(h.logs.filter((l) => l.kind === 'notify-cs-case-dead')).toHaveLength(1);

      // RV-03: DEAD가 된 뒤 옛 RETRYING 행을 늦게 저장해도 DEAD·attempts가 유지되고 다시 집히지 않는다
      await saveCsCaseOf(h.store)({ ...row, status: 'RETRYING', attempts: 1, nextAttemptAt: new Date(NOW + 2_000 + 30_000), leaseUntil: null, completedAt: null });
      expect(rowFor(h.store, deliveryId)).toMatchObject({ status: 'DEAD', attempts: 1, completedAt: new Date(NOW + 2_000) });
      expect(await leaseCsCasesOf(h.store)(new Date(NOW + 2_000 + 30_000), 10, 120_000)).toEqual([]);

      // 다음 바퀴에도 집지 않는다
      await h.worker.processDue(new Date(NOW + 2_000 + 30_000));
      expect(h.sink.opened).toHaveLength(1);
      expect(await leaseCsCasesOf(h.store)(new Date(NOW + 2_000 + 30_000), 10, 120_000)).toEqual([]);
    }
  });

  test('N-T29 ⑱ 대기열 행과 로그에는 배송 ID·까닭·분류만 있고 이메일·전화번호·주문 ID·응답 본문이 없다', async () => {
    class SinkExploded extends Error {
      constructor() {
        super('smtp rejected fan@example.test 01012345678 order 0190f3a1-7c2e-7c00-8000-0000000000b1 body 응답 본문');
        this.name = 'SinkExploded';
      }
    }

    const h = setup();
    const { job, deliveryId } = await deadBookingEmail(h);
    h.sink.failures.push(new SinkExploded());
    await h.worker.processDue(new Date(NOW + 2_000));

    const row = rowFor(h.store, deliveryId);
    expect(row.lastError).toBe('SinkExploded');
    expect(row.lastError!.length).toBeLessThanOrEqual(64);
    // RV-04: 분류만 있는 것이 아니라 배송 ID·까닭·시각·제공자 결과 자리 같은 안전한 필드는 있어야 한다
    expect(row).toMatchObject({ deliveryId, reason: 'DEAD', lastError: 'SinkExploded', provider: null, resultCode: null });
    expect(row.occurredAt).toBeInstanceOf(Date);

    const secrets = ['fan@example.test', '01012345678', job.targetId, '응답 본문'];
    const rowJson = JSON.stringify(row);
    for (const secret of secrets) expect(rowJson).not.toContain(secret);
    const columnNames = Object.keys(row).join(',').toLowerCase();
    for (const bad of ['email', 'phone', 'order', 'body', 'content', 'address']) expect(columnNames).not.toContain(bad);

    // 이 묶음이 새로 쓰는 CS 대기열 로그도 분류만 남긴다(발송 원장의 기존 notify-dead 로그와 섞지 않는다)
    const csLogs = h.logs.filter((l) => typeof l.kind === 'string' && l.kind.startsWith('notify-cs-case'));
    expect(csLogs.length).toBeGreaterThan(0);
    const retryLog = csLogs.find((l) => l.kind === 'notify-cs-case-retry');
    expect(retryLog).toMatchObject({ deliveryId, reason: 'DEAD', error: 'SinkExploded' });
    const logJson = JSON.stringify(csLogs);
    for (const secret of secrets) expect(logJson).not.toContain(secret);
  });

  test('N-T29 ⑲ 예매 확정 이메일이 아닌 끝(문자·웹 푸시·다른 종류)과 싱크가 없을 때는 대기열 행을 만들지 않는다', async () => {
    // 문자만 DEAD
    const smsHarness = setup();
    const smsJob = jobOf({ accountId: smsHarness.accountId, channel: 'SMS' });
    await smsHarness.store.enqueue(smsJob, new Date(NOW));
    smsHarness.sms.fail!.push(new SmsTransportError('PERMANENT', 'solapi-permanent'));
    expect(await smsHarness.worker.processDue(new Date(NOW + 1_000))).toMatchObject({ dead: 1 });
    expect((await smsHarness.store.findDelivery(smsJob.dedupKey))!.channel).toBe('SMS');
    expect(csCasesOf(smsHarness.store).size).toBe(0);
    await smsHarness.worker.processDue(new Date(NOW + 2_000));
    expect(smsHarness.sink.opened).toHaveLength(0);

    // 예매 확정이 아닌 이메일 DEAD
    const eventHarness = setup();
    const eventJob = jobOf({ accountId: eventHarness.accountId, kind: 'EVENT_CANCELLATION_CONFIRMED' });
    await eventHarness.store.enqueue(eventJob, new Date(NOW));
    eventHarness.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
    expect(await eventHarness.worker.processDue(new Date(NOW + 1_000))).toMatchObject({ dead: 1 });
    expect(csCasesOf(eventHarness.store).size).toBe(0);
    expect(eventHarness.sink.opened).toHaveLength(0);

    // csCases sink가 없으면 행을 만들지 않는다(설정 없는 시험·로컬)
    const noSink = setup({ sink: false });
    const noSinkJob = jobOf({ accountId: noSink.accountId });
    await noSink.store.enqueue(noSinkJob, new Date(NOW));
    noSink.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
    expect(await noSink.worker.processDue(new Date(NOW + 1_000))).toMatchObject({ dead: 1 });
    expect((await noSink.store.findDelivery(noSinkJob.dedupKey))!.status).toBe('DEAD');
    const rows = (noSink.store as unknown as { csCases?: Map<string, unknown> }).csCases;
    expect(rows?.size ?? 0).toBe(0);
  });

  test('N-T29 ⑳-a 0078은 notification_cs_case_job과 상태·이유·시도·다음 시각·임대·완료 칸, 부분 인덱스, core_notify·core_maintenance 권한을 만든다', () => {
    const sql = readFileSync(new URL('../migrations/0078_notification_cs_case_job.sql', import.meta.url), 'utf8');
    expect(sql).toMatch(/create table "notification_cs_case_job"/i);
    expect(sql).toMatch(/"event_key"\s+text\s+primary key/i);
    for (const col of ['delivery_id', 'reason', 'occurred_at', 'status', 'attempts', 'next_attempt_at', 'created_at', 'updated_at']) {
      expect(sql).toMatch(new RegExp(`"${col}"\\s+(uuid|text|timestamptz|integer)\\s+not null`, 'i'));
    }
    for (const col of ['provider', 'result_code', 'lease_until', 'last_error', 'completed_at']) {
      expect(sql).toMatch(new RegExp(`"${col}"\\s+(text|timestamptz)`, 'i'));
    }
    expect(sql).toMatch(/"status"\s+text\s+not null\s+default 'PENDING'/i);
    expect(sql).toMatch(/"attempts"\s+integer\s+not null\s+default 0/i);
    expect(sql).toMatch(/notification_cs_case_job_status_check[\s\S]*?check \("status" in \('PENDING', 'RETRYING', 'DONE', 'DEAD'\)\)/i);
    expect(sql).toMatch(/notification_cs_case_job_reason_check[\s\S]*?check \("reason" in \('BOUNCED', 'COMPLAINED', 'DEAD', 'EXPIRED'\)\)/i);
    expect(sql).toMatch(/notification_cs_case_job_provider_check[\s\S]*?check \("provider" is null or "provider" in \('ses', 'solapi'\)\)/i);
    expect(sql).toMatch(/notification_cs_case_job_attempts_check[\s\S]*?check \("attempts" >= 0\)/i);
    expect(sql).toMatch(/notification_cs_case_job_event_key_check[\s\S]*?char_length\("event_key"\) between 1 and 200/i);
    expect(sql).toMatch(/notification_cs_case_job_error_check[\s\S]*?char_length\("last_error"\) <= 64/i);
    expect(sql).toMatch(/create index "notification_cs_case_job_due_idx"\s+on "notification_cs_case_job" \("next_attempt_at"\)\s+where "status" in \('PENDING', 'RETRYING'\)/i);
    expect(sql).toMatch(/create index "notification_cs_case_job_delivery_idx"\s+on "notification_cs_case_job" \("delivery_id"\)/i);
    expect(sql).toMatch(/grant select, insert, update on "notification_cs_case_job" to core_notify/i);
    expect(sql).toMatch(/grant select, delete on "notification_cs_case_job" to core_maintenance/i);
    expect(sql).not.toMatch(/to core_app/i);
    expect(sql).not.toMatch(/"email"|"phone"|"order_id"|"body"|"content"/i);

    const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
    const e77 = journal.entries.find((e) => e.tag === '0077_kopis_report_unsent_idx');
    const e78 = journal.entries.find((e) => e.tag === '0078_notification_cs_case_job');
    expect(e77).toBeDefined();
    expect(e78).toMatchObject({ idx: 78, when: 1_796_000_000_024 });
    expect(e78!.when).toBeGreaterThan(e77!.when);
  });

  test('N-T29 ⑳-b 정비 일 목록에 notification-cs-case-purge가 있고 DONE·DEAD 30일 지난 행만 지운다', async () => {
    expect(CORE_MAINTENANCE_TASK_NAMES).toContain('notification-cs-case-purge');
    const sent: { text: string; params: unknown[] }[] = [];
    const dialect = new PgDialect();
    const database = {
      db: {
        execute: async (query: unknown) => {
          const { sql, params } = dialect.sqlToQuery(query as never);
          sent.push({ text: sql, params });
          return { rows: [], rowCount: 0 };
        },
      },
      transaction: async () => undefined,
    } as unknown as Database;
    const { tasks } = coreMaintenanceTasks(database, fakeClock({ now: NOW }), { PEAKET_ENV: 'local' });
    const task = tasks.find((t) => t.name === 'notification-cs-case-purge');
    expect(task?.when).toBe('daily');
    await task!.run(new AbortController().signal);
    const text = sent.at(-1)!.text;
    expect(text).toMatch(/delete\s+from\s+"?notification_cs_case_job"?/i);
    expect(text).toMatch(/status\s+in\s*\(\s*'DONE'\s*,\s*'DEAD'\s*\)/i);
    expect(text).toMatch(/completed_at\s*<\s*now\(\)\s*-\s*interval\s*'30 days'/i);
    expect(text).not.toContain("'PENDING'");
    expect(text).not.toContain("'RETRYING'");
  });

  test('N-T30 ⑫ 다시 보내기 작업은 새 워커가 재시작 뒤 임대해 한 번 보내고 원장 resendNo=1이다', async () => {
    const clock = fakeClock({ now: NOW });
    const store = new MemoryFanNotifyStore();
    const original = deliveryOf({
      job: {
        dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:EMAIL`,
        kind: 'BOOKING_CONFIRMED',
        targetId: ORDER,
        accountId: ACCOUNT,
        channel: 'EMAIL',
        vars: {},
        status: 'DEAD',
        attempts: 0,
        nextAttemptAt: new Date(NOW),
        leaseUntil: null,
        expiresAt: new Date(NOW + 86_400_000),
        createdAt: new Date(NOW - 60_000),
      },
      deliveryId: DELIVERY,
      status: 'DEAD',
      at: new Date(NOW - 60_000),
    });
    store.deliveries.push(original);
    const resends = new NotificationResends({
      store,
      noticeReader: { async get() { return NOTICE; } },
      catalog: { async getBookingNotice() { return CATALOG; } },
      clock,
      ratePerMinute: 10,
    });
    await expect(resends.run({ deliveryId: DELIVERY, reason: '고객 요청으로 다시 보냅니다', idempotencyKey: randomUUID(), actorId: 'ops-1', actorRole: 'cs_lead' })).resolves.toEqual({ status: 'PENDING' });
    expect(store.jobs.size).toBe(1);

    // core가 작업을 만든 뒤 재시작해도 작업은 DB(여기서는 같은 메모리 저장소)에 남아 새 워커가 집는다
    const mail = new FakeMailTransport();
    const recipients = new MemoryRecipientDirectory();
    recipients.rows.set(ACCOUNT, { accountId: ACCOUNT, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test' } satisfies Recipient);
    const logs: Record<string, unknown>[] = [];
    const worker = newWorkerFor({ store, mail, sms: new FakeSmsTransport(), recipients, clock, logs });
    expect(await worker.processDue(new Date(NOW + 1_000))).toMatchObject({ attempted: 1, sent: 1 });
    expect(mail.sent).toHaveLength(1);
    const sentDelivery = store.deliveries.find((d) => d.resendOf === DELIVERY)!;
    expect(sentDelivery).toMatchObject({ status: 'SENT', resendOf: DELIVERY, resendNo: 1 });
    expect(store.jobs.size).toBe(0);

    // 다음 바퀴에 다시 보내지 않는다(한 번만)
    await worker.processDue(new Date(NOW + 2_000));
    expect(mail.sent).toHaveLength(1);
    const rows = (store as unknown as { csCases?: Map<string, unknown> }).csCases;
    expect(rows?.size ?? 0).toBe(0);
  });
});
