// F-06-9-queue: CS 건 열기 대기열(notification_cs_case_job)의 보이기·다시 열기·지표(GAT-252-cs 열린 질문 Q3·Q4).
// 정본: docs/features/notify.md §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기'·§11 'CS 건 열기가 밀리지 않는다'·'CS 건 열기 대기열 지표',
//       docs/observability.md §5 '알림 발송 신호', docs/data.md notification_cs_case_job, docs/review/plans/F-06-9-queue.md §2·§4·§5.
// 가짜는 경계에만 둔다: 시계(fakeClock), 메일·문자 전송기(Fake*Transport), ops CS 건 sink(배열 기록), 제공자 원장(FakeLedger).
// 저장소는 진짜 MemoryFanNotifyStore이고, 고정 대기 없이 processDue(now)·pollOnce()로만 시간을 민다.
// 아직 없는 이름(csCaseQueueStates·requeueCsCase·csCaseQueueStats·NotifyUsagePoller의 csCaseQueue)은 계획 §4의 공개 인터페이스다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PlatformMetrics, createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationDeliveries,
  NotifyCsCaseUnavailable,
  NotifyUsagePoller,
  PromNotifySignals,
  notifyCsCaseEventKey,
  type BookingNoticeCatalog,
  type BookingNoticeView,
  type NotificationDeliveryRecord,
  type NotificationJob,
  type NotifyCsCaseInput,
  type NotifyCsCaseJob,
  type NotifyCsCaseJobStatus,
  type NotifyCsCaseSink,
  type NotifyUsageLedger,
  type NotifyUsageSnapshot,
  type Recipient,
} from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const MIN = 60_000;
const TOKEN = 'internal-test-token';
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

/** ops `POST /internal/v1/cs-cases` 대역. open이 불리면 input을 남기고, 예약한 실패가 있으면 던진다 */
class FakeCsSink implements NotifyCsCaseSink {
  readonly opened: NotifyCsCaseInput[] = [];
  readonly failures: Error[] = [];

  async open(input: NotifyCsCaseInput): Promise<void> {
    this.opened.push(input);
    const failure = this.failures.shift();
    if (failure) throw failure;
  }
}

/** 제공자 원장 대역(NotifyUsagePoller가 함께 읽는다). 이 파일은 원장 값을 보지 않는다 */
class FakeLedger implements NotifyUsageLedger {
  async read(): Promise<NotifyUsageSnapshot> {
    return { monthByChannel: {}, emailUtcDay: 0, email24h: 0, textKstDay: 0, sesBounce24h: 0, sesComplaint24h: 0 };
  }
}

/** 상태 읽기를 몇 번, 어떤 ID로 불렀는지 센다(한 쪽에 한 번, N+1 없음) */
class CountingStore extends MemoryFanNotifyStore {
  readonly statesCalls: string[][] = [];

  override async csCaseQueueStates(deliveryIds: readonly string[]) {
    this.statesCalls.push([...deliveryIds]);
    return super.csCaseQueueStates(deliveryIds);
  }
}

/** 첫 읽기는 성공하고, fail을 켜면 대기열 통계 읽기가 실패한다 */
class FlakyStatsStore extends MemoryFanNotifyStore {
  fail = false;

  override async csCaseQueueStats(now: Date) {
    if (this.fail) throw new Error('notification_cs_case_job read failed');
    return super.csCaseQueueStats(now);
  }
}

function deliveryOf(o: { deliveryId?: string; status?: NotificationDeliveryRecord['status']; resendOf?: string; sentAt?: number }): NotificationDeliveryRecord {
  const accountId = randomUUID();
  return {
    dedupKey: `BOOKING_CONFIRMED:${randomUUID()}:CONFIRMED:${accountId}:EMAIL${o.resendOf ? ':resend:1' : ''}`,
    deliveryId: o.deliveryId ?? randomUUID(),
    sentAt: new Date(o.sentAt ?? NOW - MIN),
    kind: 'BOOKING_CONFIRMED',
    targetId: ORDER,
    accountId,
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    ...(o.resendOf ? { resendOf: o.resendOf } : {}),
    resendNo: o.resendOf ? 1 : 0,
    status: o.status ?? 'DEAD',
    providerMessageId: null,
    createdAt: new Date((o.sentAt ?? NOW - MIN) - MIN),
  };
}

function csCaseOf(o: { deliveryId: string; status: NotifyCsCaseJobStatus; createdAt?: number; attempts?: number; nextAttemptAt?: number; leaseUntil?: number | null; lastError?: string | null; completedAt?: number | null }): NotifyCsCaseJob {
  const created = o.createdAt ?? NOW - 30 * MIN;
  const finished = o.status === 'DONE' || o.status === 'DEAD';
  return {
    eventKey: notifyCsCaseEventKey(o.deliveryId),
    deliveryId: o.deliveryId,
    reason: 'DEAD',
    provider: null,
    resultCode: null,
    occurredAt: new Date(created),
    status: o.status,
    attempts: o.attempts ?? (finished ? 8 : o.status === 'RETRYING' ? 3 : 0),
    nextAttemptAt: new Date(o.nextAttemptAt ?? created + 5 * MIN),
    leaseUntil: o.leaseUntil === undefined || o.leaseUntil === null ? null : new Date(o.leaseUntil),
    lastError: o.lastError === undefined ? (o.status === 'PENDING' ? null : 'http-503') : o.lastError,
    createdAt: new Date(created),
    updatedAt: new Date(created + 5 * MIN),
    completedAt: o.completedAt === undefined ? (finished ? new Date(created + 20 * MIN) : null) : o.completedAt === null ? null : new Date(o.completedAt),
  };
}

const seed = (store: MemoryFanNotifyStore, row: NotifyCsCaseJob): void => {
  store.csCases.set(row.eventKey, row);
};

const rowOf = (store: MemoryFanNotifyStore, deliveryId: string): NotifyCsCaseJob => {
  const row = store.csCases.get(notifyCsCaseEventKey(deliveryId));
  expect(row, `CS 대기열 행이 없다(${deliveryId})`).toBeInstanceOf(Object);
  return row!;
};

async function coreApp(store: MemoryFanNotifyStore) {
  return createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      notify: { env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN }, fanNotify: { store, recipients: new MemoryRecipientDirectory() } },
    }),
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
}

interface WorkerHarness {
  store: MemoryFanNotifyStore;
  mail: FakeMailTransport;
  sink: FakeCsSink;
  worker: FanNotificationWorker;
  accountId: string;
  registry: PlatformMetrics['registry'];
}

/** 진짜 워커와 진짜 PromNotifySignals(시험마다 새 레지스트리). 가짜는 전송기·sink·시계뿐이다 */
function workerHarness(): WorkerHarness {
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const recipients = new MemoryRecipientDirectory();
  const accountId = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test', phone: '+821012345678' } satisfies Recipient);
  const sink = new FakeCsSink();
  const registry = new PlatformMetrics('core-svc').registry;
  const signals = new PromNotifySignals().register(registry);
  const worker = new FanNotificationWorker({
    store,
    mail,
    sms: new FakeSmsTransport(),
    push: new FakePushTransport(),
    recipients,
    clock: fakeClock({ now: NOW }),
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
    csCases: sink,
    signals,
    log: () => undefined,
  });
  return { store, mail, sink, worker, accountId, registry };
}

/** 예매 확정 이메일을 영구 실패로 끝내 대기열 행 하나(PENDING)를 만든다. 원래 배송 ID를 돌려준다 */
async function deadBookingEmail(h: WorkerHarness, at: number): Promise<string> {
  const targetId = randomUUID();
  const job: NotificationJob = {
    dedupKey: `BOOKING_CONFIRMED:${targetId}:CONFIRMED:${h.accountId}:EMAIL`,
    kind: 'BOOKING_CONFIRMED',
    targetId,
    accountId: h.accountId,
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    vars: { productionName: '겨울 콘서트', eventStartsAt: '2026-12-24T10:30:00.000Z', venueName: '피켓홀', seatSummary: 'R석 1매', amount: 100_000, bookingNoLast4: '0001', orderId: targetId },
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: new Date(at),
    leaseUntil: null,
    expiresAt: new Date(at + 3_600_000),
    createdAt: new Date(at),
  };
  await h.store.enqueue(job, new Date(at));
  h.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
  expect(await h.worker.processDue(new Date(at))).toMatchObject({ attempted: 1, dead: 1 });
  const delivery = await h.store.findDelivery(job.dedupKey);
  expect(delivery).toMatchObject({ status: 'DEAD', kind: 'BOOKING_CONFIRMED', channel: 'EMAIL' });
  expect(rowOf(h.store, delivery!.deliveryId!)).toMatchObject({ status: 'PENDING', attempts: 0 });
  return delivery!.deliveryId!;
}

type Registry = PlatformMetrics['registry'];

/** 한 지표의 시계열(라벨·값). 지표가 없거나 시계열을 지웠으면 빈 배열이다 */
async function series(registry: Registry, name: string): Promise<{ labels: Record<string, string | number>; value: number }[]> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === name);
  return (metric?.values ?? []).map((v) => ({ labels: { ...v.labels } as Record<string, string | number>, value: v.value }));
}

describe('F-06-9-queue CS 건 열기 대기열 보이기·다시 열기(N-T29)', () => {
  test('N-T29 ㉑ 알림 미도달 목록의 한 줄은 그 배송의 CS 건 열기 상태를 싣고, 다시 보낸 배송은 원래 배송의 행을 본다', async () => {
    const store = new CountingStore();
    const dead = deliveryOf({ status: 'DEAD', sentAt: NOW - 1 * MIN });
    const retrying = deliveryOf({ status: 'DEAD', sentAt: NOW - 2 * MIN });
    const done = deliveryOf({ status: 'EXPIRED', sentAt: NOW - 3 * MIN });
    const noRow = deliveryOf({ status: 'FAILED', sentAt: NOW - 4 * MIN });
    // 다시 보낸 배송: 대기열 event_key는 원래 배송(retrying) ID로 만들어진다(GAT-252-cs ⑫)
    const resend = deliveryOf({ status: 'DEAD', resendOf: retrying.deliveryId!, sentAt: NOW - 30_000 });
    store.deliveries.push(dead, retrying, done, noRow, resend);
    seed(store, csCaseOf({ deliveryId: dead.deliveryId!, status: 'DEAD' }));
    seed(store, csCaseOf({ deliveryId: retrying.deliveryId!, status: 'RETRYING' }));
    seed(store, csCaseOf({ deliveryId: done.deliveryId!, status: 'DONE' }));

    const page = await new NotificationDeliveries({ store }).list({ limit: 10 });
    const byId = new Map(page.items.map((i) => [i.deliveryId, i]));
    expect(page.items.map((i) => i.deliveryId)).toEqual([resend.deliveryId, dead.deliveryId, retrying.deliveryId, done.deliveryId, noRow.deliveryId]);
    expect(byId.get(dead.deliveryId!)).toMatchObject({ status: 'DEAD', csCaseQueue: 'DEAD' });
    expect(byId.get(retrying.deliveryId!)).toMatchObject({ csCaseQueue: 'RETRYING' });
    expect(byId.get(done.deliveryId!)).toMatchObject({ status: 'EXPIRED', csCaseQueue: 'DONE' });
    // 행이 없으면 칸을 빼지 않고 null이다
    expect(byId.get(noRow.deliveryId!)!.csCaseQueue).toBeNull();
    expect(byId.get(resend.deliveryId!)).toMatchObject({ resendNo: 1, csCaseQueue: 'RETRYING' });

    // 한 쪽(5줄)의 배송 ID를 모아 상태를 한 번에 읽는다(N+1 없음)
    expect(store.statesCalls).toHaveLength(1);
    expect(store.statesCalls[0]).toEqual(expect.arrayContaining([dead.deliveryId, retrying.deliveryId, done.deliveryId, noRow.deliveryId]));
    expect(store.statesCalls[0]!.length).toBeLessThanOrEqual(5);

    // 내부 HTTP 응답(ops-svc가 읽는 모양)에도 같은 칸이 실린다
    const svc = await coreApp(store);
    try {
      const r = await svc.http.inject({ method: 'GET', url: '/internal/v1/notify/deliveries?limit=10', headers: { 'x-peaket-internal-token': TOKEN } });
      expect(r.statusCode).toBe(200);
      const items = (r.json() as { items: { deliveryId: string; csCaseQueue?: unknown }[] }).items;
      expect(items.map((i) => [i.deliveryId, i.csCaseQueue])).toEqual([
        [resend.deliveryId, 'RETRYING'],
        [dead.deliveryId, 'DEAD'],
        [retrying.deliveryId, 'RETRYING'],
        [done.deliveryId, 'DONE'],
        [noRow.deliveryId, null],
      ]);
    } finally {
      await svc.close();
    }
  }, 30_000);

  test('N-T29 ㉒ DEAD 행만 PENDING·시도 0·지금 시각으로 되돌리고, 처리 중이면 그대로 202, DONE이면 409, 없으면 404다', async () => {
    const store = new MemoryFanNotifyStore();
    const deadId = randomUUID();
    const retryingId = randomUUID();
    const pendingId = randomUUID();
    const doneId = randomUUID();
    const leased = NOW + 90_000;
    seed(store, csCaseOf({ deliveryId: deadId, status: 'DEAD', attempts: 8, lastError: 'http-503', completedAt: NOW - 10 * MIN }));
    seed(store, csCaseOf({ deliveryId: retryingId, status: 'RETRYING', attempts: 3, nextAttemptAt: NOW + 25 * MIN, lastError: 'http-503' }));
    seed(store, csCaseOf({ deliveryId: pendingId, status: 'PENDING', attempts: 0, nextAttemptAt: NOW - MIN, leaseUntil: leased }));
    seed(store, csCaseOf({ deliveryId: doneId, status: 'DONE', attempts: 2 }));
    const before = new Map([retryingId, pendingId, doneId].map((id) => [id, structuredClone(rowOf(store, id))]));

    const svc = await coreApp(store);
    const requeue = (deliveryId: string, headers: Record<string, string> = { 'x-peaket-internal-token': TOKEN }) =>
      svc.http.inject({ method: 'POST', url: `/internal/v1/notify/cs-case-jobs/${deliveryId}/requeue`, headers });
    try {
      // DEAD → PENDING·시도 0·다음 시각 지금, 임대·오류·완료 칸을 비운다
      const revived = await requeue(deadId);
      expect(revived.statusCode).toBe(202);
      expect(revived.json()).toMatchObject({ status: 'PENDING' });
      expect(rowOf(store, deadId)).toMatchObject({
        eventKey: notifyCsCaseEventKey(deadId),
        deliveryId: deadId,
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(NOW),
        leaseUntil: null,
        lastError: null,
        completedAt: null,
        updatedAt: new Date(NOW),
      });

      // 다시 눌러도(이제 PENDING) 202이고 행은 그대로다
      const snapshot = structuredClone(rowOf(store, deadId));
      const again = await requeue(deadId);
      expect(again.statusCode).toBe(202);
      expect(again.json()).toMatchObject({ status: 'PENDING' });
      expect(rowOf(store, deadId)).toEqual(snapshot);

      // 처리 중(RETRYING·PENDING)이면 바꾸지 않고 202: 시도·다음 시각·임대·오류가 그대로다
      for (const id of [retryingId, pendingId]) {
        const r = await requeue(id);
        expect(r.statusCode, id).toBe(202);
        expect(r.json()).toMatchObject({ status: 'PENDING' });
        expect(rowOf(store, id)).toEqual(before.get(id));
      }

      // DONE은 409, 행은 그대로
      const done = await requeue(doneId);
      expect(done.statusCode).toBe(409);
      expect(rowOf(store, doneId)).toEqual(before.get(doneId));

      // 행이 없으면(30일 정리 뒤 포함) 404이고 새 행을 만들지 않는다
      const missingId = randomUUID();
      expect((await requeue(missingId)).statusCode).toBe(404);
      expect(store.csCases.has(notifyCsCaseEventKey(missingId))).toBe(false);
      expect(store.csCases.size).toBe(4);

      // 내부 토큰이 없으면 바꾸지 않는다
      seed(store, csCaseOf({ deliveryId: deadId, status: 'DEAD', attempts: 8 }));
      const noToken = await requeue(deadId, {});
      expect([401, 403]).toContain(noToken.statusCode);
      expect(rowOf(store, deadId)).toMatchObject({ status: 'DEAD', attempts: 8 });
    } finally {
      await svc.close();
    }
  }, 30_000);

  test('N-T29 ㉓ 되돌린 행은 다음 바퀴에 같은 사건 키로 ops를 한 번 불러 DONE이 된다', async () => {
    const h = workerHarness();
    const deliveryId = await deadBookingEmail(h, NOW);
    // ops 입구가 4xx로 거절해 행이 DEAD가 된다(GAT-252-cs ⑰)
    h.sink.failures.push(new NotifyCsCaseUnavailable(422, false));
    await h.worker.processDue(new Date(NOW + 1_000));
    expect(rowOf(h.store, deliveryId)).toMatchObject({ status: 'DEAD', attempts: 1 });
    expect(h.sink.opened).toHaveLength(1);
    // DEAD는 다음 바퀴에 집지 않는다
    await h.worker.processDue(new Date(NOW + 60_000));
    expect(h.sink.opened).toHaveLength(1);

    // 원인을 고친 뒤 사람이 다시 연다
    const t = NOW + 10 * MIN;
    expect(await h.store.requeueCsCase(deliveryId, new Date(t))).toBe('REQUEUED');
    expect(rowOf(h.store, deliveryId)).toMatchObject({ status: 'PENDING', attempts: 0, nextAttemptAt: new Date(t), completedAt: null, lastError: null });

    await h.worker.processDue(new Date(t));
    expect(h.sink.opened).toHaveLength(2);
    expect(h.sink.opened[1]).toMatchObject({ deliveryId, reason: 'DEAD' });
    // 같은 event_key의 같은 행이 DONE이 된다(행은 하나뿐, 시도는 0에서 다시 센다)
    expect(h.store.csCases.size).toBe(1);
    expect(rowOf(h.store, deliveryId)).toMatchObject({ eventKey: notifyCsCaseEventKey(deliveryId), status: 'DONE', attempts: 1, leaseUntil: null, lastError: null });
    expect(rowOf(h.store, deliveryId).completedAt?.getTime()).toBe(t);

    // 다음 바퀴에 다시 부르지 않고, DONE은 되돌리지 않는다
    await h.worker.processDue(new Date(t + 60_000));
    expect(h.sink.opened).toHaveLength(2);
    expect(await h.store.requeueCsCase(deliveryId, new Date(t + 2 * MIN))).toBe('ALREADY_DONE');
    expect(await h.store.requeueCsCase(randomUUID(), new Date(t + 2 * MIN))).toBe('NOT_FOUND');
  });
});

describe('F-06-9-queue CS 건 열기 대기열 지표(N-T32)', () => {
  test('N-T32 ⑫ 대기열 지표는 처리 중 행 수와 가장 오래된 행의 나이를 내고 DEAD를 까닭별로 센다', async () => {
    // ── 게이지: 저장소의 처리 중 행에서 나온다(워커가 센 값이 아니다) ──
    const store = new MemoryFanNotifyStore();
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'PENDING', createdAt: NOW - 10 * MIN }));
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'RETRYING', createdAt: NOW - 40 * MIN }));
    // 끝난 행은 더 오래됐어도 세지 않는다
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'DONE', createdAt: NOW - 120 * MIN }));
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'DEAD', createdAt: NOW - 180 * MIN }));
    expect(await store.csCaseQueueStats(new Date(NOW))).toEqual({ open: 2, oldestOpenCreatedAt: new Date(NOW - 40 * MIN) });

    const registry = new PlatformMetrics('core-svc').registry;
    const signals = new PromNotifySignals().register(registry);
    const poller = new NotifyUsagePoller({ ledger: new FakeLedger(), signals, clock: () => NOW, csCaseQueue: store });
    await poller.pollOnce();
    expect(await series(registry, 'notify_cs_case_job_open')).toEqual([{ labels: {}, value: 2 }]);
    expect(await series(registry, 'notify_cs_case_job_oldest_open_seconds')).toEqual([{ labels: {}, value: 2_400 }]);

    // ── 계수: 워커가 행을 DEAD로 바꿀 때 센다. 8번째 실패는 max_attempts, 4xx·accepted:false는 rejected ──
    const h = workerHarness();
    const exhausted = await deadBookingEmail(h, NOW);
    h.sink.failures.push(...Array.from({ length: 8 }, () => new NotifyCsCaseUnavailable(503, true)));
    let at = NOW + 1_000;
    for (let round = 0; round < 8 && rowOf(h.store, exhausted).status !== 'DEAD'; round += 1) {
      await h.worker.processDue(new Date(at));
      at = Math.max(at + 1_000, rowOf(h.store, exhausted).nextAttemptAt.getTime());
    }
    expect(rowOf(h.store, exhausted)).toMatchObject({ status: 'DEAD', attempts: 8 });
    // 재시도(RETRYING) 일곱 번은 세지 않는다. 라벨마다 0부터 내야 첫 한 건이 increase()에 보인다
    expect(await series(h.registry, 'notify_cs_case_job_dead_total')).toEqual([{ labels: { reason: 'max_attempts' }, value: 1 }, { labels: { reason: 'rejected' }, value: 0 }]);

    for (const failure of [new NotifyCsCaseUnavailable(422, false), new NotifyCsCaseUnavailable(200, false)]) {
      at += 60_000;
      const rejected = await deadBookingEmail(h, at);
      h.sink.failures.push(failure);
      at += 1_000;
      await h.worker.processDue(new Date(at));
      expect(rowOf(h.store, rejected)).toMatchObject({ status: 'DEAD', attempts: 1 });
    }
    const dead = await series(h.registry, 'notify_cs_case_job_dead_total');
    expect(dead.sort((a, b) => String(a.labels.reason).localeCompare(String(b.labels.reason)))).toEqual([
      { labels: { reason: 'max_attempts' }, value: 1 },
      { labels: { reason: 'rejected' }, value: 2 },
    ]);
    // 라벨은 reason 하나뿐이다(배송 ID·주소·주문 ID 없음)
    for (const s of dead) expect(Object.keys(s.labels)).toEqual(['reason']);
  });

  // RV-01(F-06-9-queue 시험 리뷰 1회차): 시험 조립이 아니라 운영 시작 파일이 폴러에 대기열 저장소를 넘기는지 본다.
  // 선례 test/control-sync-wiring.test.ts. notification_cs_case_job은 core_notify만 읽으므로(0078, docs/data.md) 알림 연결(notifyDatabase)로 만든 저장소여야 한다
  test('N-T32 ⑫-b 운영 시작 파일은 NotifyUsagePoller에 알림 연결(core_notify)로 만든 대기열 저장소를 csCaseQueue로 넘기고 폴러를 켠다', () => {
    const code = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    const at = code.indexOf('new NotifyUsagePoller({');
    expect(at, 'main.ts에 new NotifyUsagePoller({ 가 없다').toBeGreaterThan(0);
    const args = code.slice(at, code.indexOf('});', at));
    const m = /\bcsCaseQueue:\s*([^,\n}]+)/.exec(args);
    expect(m, `NotifyUsagePoller 인자에 csCaseQueue가 없다:\n${args}`).not.toBeNull();
    const value = m![1]!.trim();
    // 값은 new DrizzleFanNotifyStore(notifyDatabase)이거나 그것을 담은 이름이다
    const direct = /^new DrizzleFanNotifyStore\(notifyDatabase\)$/.test(value);
    const named = /^[A-Za-z_$][\w$]*$/.test(value) && new RegExp(String.raw`\b(?:const|let)\s+` + value + String.raw`\s*(?::[^=]+)?=\s*new DrizzleFanNotifyStore\(notifyDatabase\)`).test(code);
    expect(direct || named, `csCaseQueue: ${value}는 new DrizzleFanNotifyStore(notifyDatabase)가 아니다`).toBe(true);
    // 만든 폴러를 켠다(30초 주기, 정본 §11 'CS 건 열기 대기열 지표')
    expect(code).toMatch(/\bnotifyUsagePoller\.start\(\)/);
  });

  test('N-T32 ⑬ 표를 못 읽으면 대기열 게이지 시계열을 지우고 0을 만들지 않으며, 처리 중 행이 없으면 나이 시계열이 없다', async () => {
    const store = new FlakyStatsStore();
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'RETRYING', createdAt: NOW - 45 * MIN }));
    const registry = new PlatformMetrics('core-svc').registry;
    const signals = new PromNotifySignals().register(registry);
    const logs: Record<string, unknown>[] = [];
    const poller = new NotifyUsagePoller({ ledger: new FakeLedger(), signals, clock: () => NOW, csCaseQueue: store, log: (line) => logs.push(line) });

    // 읽기 전에는 시계열이 없다(등록만으로 0을 만들지 않는다)
    expect(await series(registry, 'notify_cs_case_job_open')).toEqual([]);
    expect(await series(registry, 'notify_cs_case_job_oldest_open_seconds')).toEqual([]);

    await poller.pollOnce();
    expect(await series(registry, 'notify_cs_case_job_open')).toEqual([{ labels: {}, value: 1 }]);
    expect(await series(registry, 'notify_cs_case_job_oldest_open_seconds')).toEqual([{ labels: {}, value: 2_700 }]);

    // 읽기 실패: 마지막 값을 두지 않고 두 시계열을 지운다(0도 만들지 않는다)
    store.fail = true;
    await expect(poller.pollOnce()).resolves.toBeUndefined();
    expect(await series(registry, 'notify_cs_case_job_open')).toEqual([]);
    expect(await series(registry, 'notify_cs_case_job_oldest_open_seconds')).toEqual([]);

    // 다시 읽히면 돌아온다. 처리 중 행이 없으면 open은 0이고 나이 시계열은 없다
    store.fail = false;
    store.csCases.clear();
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'DONE', createdAt: NOW - 90 * MIN }));
    seed(store, csCaseOf({ deliveryId: randomUUID(), status: 'DEAD', createdAt: NOW - 95 * MIN }));
    expect(await store.csCaseQueueStats(new Date(NOW))).toEqual({ open: 0, oldestOpenCreatedAt: null });
    await poller.pollOnce();
    expect(await series(registry, 'notify_cs_case_job_open')).toEqual([{ labels: {}, value: 0 }]);
    expect(await series(registry, 'notify_cs_case_job_oldest_open_seconds')).toEqual([]);
  });
});
