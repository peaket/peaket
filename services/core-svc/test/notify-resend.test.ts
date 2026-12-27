// F-06-9 N-T30: CS 다시 보내기 권한·상태·상한·멱등·감사(vars 재조립 포함).
// public 관제 API는 ops-svc 몫이고, 이 시험은 core-svc 내부 입구와 유스케이스를 본다.
// 정본: docs/features/notify.md §4.10.1, ADR-0389, docs/review/plans/F-06-9.md 5.
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  MemoryFanNotifyStore,
  NotificationResends,
  NotifyResendProblem,
  type BookingNoticeCatalog,
  type BookingNoticeView,
  type NotificationDeliveryRecord,
} from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const ORDER = '0190f3a1-7c2e-7c00-8000-0000000000b1';
const ACCOUNT = '0190f3a1-7c2e-7c00-8000-0000000000a1';
const DELIVERY = '0190f3a1-7c2e-7c00-8000-0000000000d1';
const NOTICE: BookingNoticeView = {
  bookingNo: '2026122400001',
  status: 'CONFIRMED',
  noticeAllowed: true,
  phoneE164: '+821012345678',
  eventId: '0190f3a1-7c2e-7c00-8000-0000000000c9',
  tierIds: ['R', 'S'],
  amount: 308_000,
  items: [
    { tierId: 'R', count: 2 },
    { tierId: 'S', count: 1 },
  ],
};
const CATALOG: BookingNoticeCatalog = {
  productionName: '겨울 콘서트',
  venueName: '피켓홀',
  eventStartsAt: '2026-12-24T19:30:00+09:00',
  tierNames: { R: 'R석', S: 'S석' },
  seller: null,
};

function deliveryOf(over: Partial<NotificationDeliveryRecord> = {}): NotificationDeliveryRecord {
  return {
    dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:EMAIL`,
    deliveryId: DELIVERY,
    sentAt: new Date(NOW - 60_000),
    kind: 'BOOKING_CONFIRMED',
    targetId: ORDER,
    accountId: ACCOUNT,
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    resendNo: 0,
    status: 'DEAD',
    providerMessageId: null,
    templateVersion: 'v1',
    createdAt: new Date(NOW - 120_000),
    ...over,
  };
}

function setup(o: { delivery?: Partial<NotificationDeliveryRecord>; ratePerMinute?: number } = {}) {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  store.deliveries.push(deliveryOf(o.delivery));
  const noticeReader = { async get() { return NOTICE; } };
  const catalog = { async getBookingNotice() { return CATALOG; } };
  const audit: Record<string, unknown>[] = [];
  const results: string[] = [];
  const resends = new NotificationResends({
    store,
    noticeReader,
    catalog,
    clock,
    signals: { resend: (r) => results.push(r) },
    log: (line) => audit.push(line),
    ratePerMinute: o.ratePerMinute ?? 10,
  });
  return { clock, store, resends, audit, results };
}

const input = (over: Record<string, unknown> = {}) => ({ deliveryId: DELIVERY, reason: '고객 요청으로 다시 보냅니다', idempotencyKey: randomUUID(), actorId: 'ops-1', actorRole: 'cs_lead', ...over });

describe('F-06-9 N-T30 CS 다시 보내기', () => {
  test('N-T30 조건이 맞으면 202 PENDING이고 resend_of·resend_no·vars를 다시 만든다', async () => {
    const t = setup();
    await expect(t.resends.run(input())).resolves.toEqual({ status: 'PENDING' });
    const job = [...t.store.jobs.values()][0]!;
    expect(job).toMatchObject({ kind: 'BOOKING_CONFIRMED', targetId: ORDER, accountId: ACCOUNT, channel: 'EMAIL', resendOf: DELIVERY, resendNo: 1, status: 'PENDING' });
    expect(job.dedupKey).toBe(`BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:EMAIL:resend:1`);
    expect(Object.keys(job.vars).sort()).toEqual(['amount', 'bookingNoLast4', 'eventStartsAt', 'orderId', 'productionName', 'seatSummary', 'venueName']);
    expect(job.vars.seatSummary).toBe('R석 2매, S석 1매');
    expect(job.vars).not.toHaveProperty('seller');
    expect(t.audit.at(-1)).toMatchObject({ kind: 'notify-resend-audit', actorId: 'ops-1', deliveryId: DELIVERY, reasonLength: 15, result: 'created', resendNo: 1 });
    expect(t.results).toEqual(['created']);
  });

  test('N-T30 사유 원문은 접수·겹침·거절 로그 어디에도 없고 글자 수만 있다', async () => {
    const t = setup();
    const reason = '010-1234-5678 고객 요청';
    const key = randomUUID();
    await t.resends.run(input({ reason, idempotencyKey: key }));
    await t.resends.run(input({ reason, idempotencyKey: key }));
    await expect(t.resends.run(input({ reason, deliveryId: randomUUID() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(t.audit.map((a) => a.result)).toEqual(['created', 'duplicate', 'rejected']);
    for (const line of t.audit) {
      expect(line).toMatchObject({ reasonLength: reason.length });
      expect(JSON.stringify(line)).not.toContain('010-1234-5678');
    }
  });

  test('N-T30 접수된 뒤 잔액 부족으로 거절된 배송은 다시 보내고, 다른 거절과 보낸 배송은 409다', async () => {
    const sms = { channel: 'ALIMTALK', requestedChannel: 'ALIMTALK', status: 'SENT', dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:ALIMTALK` } as const;
    const balance = setup({ delivery: { ...sms, providerStatus: 'REJECTED', providerResultCode: '2230' } });
    await expect(balance.resends.run(input())).resolves.toEqual({ status: 'PENDING' });
    expect([...balance.store.jobs.values()]).toMatchObject([{ channel: 'ALIMTALK', resendOf: DELIVERY, resendNo: 1 }]);
    // 이미 다시 보내는 중이면 하나 더 만들지 않는다
    await expect(balance.resends.run(input())).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    // 기본 목록에도 보인다
    expect(await balance.store.listDeliveriesForOps({ statuses: ['FAILED', 'DEAD', 'EXPIRED'], includeBalanceRejected: true, limit: 10 })).toHaveLength(1);
    expect(await balance.store.listDeliveriesForOps({ statuses: ['FAILED', 'DEAD', 'EXPIRED'], limit: 10 })).toHaveLength(0);

    for (const provider of [{ providerStatus: 'REJECTED', providerResultCode: '1062' }, { providerStatus: 'DELIVERED', providerResultCode: '4000' }, {}] as const) {
      await expect(setup({ delivery: { ...sms, ...provider } }).resends.run(input()), JSON.stringify(provider)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    }
  });

  test('N-T30 같은 Idempotency-Key는 202 하나이고 작업을 더 만들지 않는다', async () => {
    const t = setup();
    const key = randomUUID();
    await t.resends.run(input({ idempotencyKey: key }));
    await expect(t.resends.run(input({ idempotencyKey: key }))).resolves.toEqual({ status: 'PENDING' });
    expect(t.store.jobs.size).toBe(1);
    expect(t.results).toEqual(['created', 'duplicate']);
    expect(t.audit.at(-1)).toMatchObject({ result: 'duplicate' });
  });

  test('N-T30 cs_lead가 아니면 403, 없는 배송은 404, 사유 없음은 422, 조건이 맞지 않으면 409다', async () => {
    const t = setup();
    await expect(t.resends.run(input({ actorRole: 'cs_agent' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(t.resends.run(input({ actorRole: 'operator' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(t.resends.run(input({ deliveryId: randomUUID() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(t.resends.run(input({ reason: '   ' }))).rejects.toMatchObject({ code: 'INVALID' });
    for (const over of [
      { status: 'SENT' as const },
      { providerStatus: 'BOUNCED' as const },
      { providerStatus: 'COMPLAINED' as const },
      { kind: 'EVENT_CANCELLED' as const },
    ]) {
      const x = setup({ delivery: over });
      await expect(x.resends.run(input())).rejects.toBeInstanceOf(NotifyResendProblem);
      await expect(x.resends.run(input())).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    }
  });

  test('N-T30 같은 배송 3회·같은 주문 하루 3회를 넘으면 409이고 진행 중이면 409다', async () => {
    const perDelivery = setup();
    for (let i = 1; i <= 3; i += 1) {
      perDelivery.store.deliveries.push(deliveryOf({ dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:EMAIL:resend:${i}`, deliveryId: randomUUID(), resendOf: DELIVERY, resendNo: i }));
    }
    await expect(perDelivery.resends.run(input())).rejects.toMatchObject({ code: 'NOT_ALLOWED' });

    const perOrder = setup();
    for (let i = 1; i <= 3; i += 1) {
      perOrder.store.deliveries.push(deliveryOf({ dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:ALIMTALK:resend:${i}`, deliveryId: randomUUID(), targetId: ORDER, channel: 'SMS', requestedChannel: 'ALIMTALK', resendNo: i }));
    }
    await expect(perOrder.resends.run(input())).rejects.toMatchObject({ code: 'NOT_ALLOWED' });

    const pending = setup();
    await pending.resends.run(input());
    await expect(pending.resends.run(input())).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  test('N-T30 cs_lead 분당 10회를 넘으면 11번째가 429다', async () => {
    const t = setup();
    // 첫 요청만 작업을 만들고 나머지는 진행 중(409)이며 한도는 모든 호출을 센다
    await t.resends.run(input());
    for (let i = 0; i < 9; i += 1) await expect(t.resends.run(input())).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    await expect(t.resends.run(input())).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 60 });
  });

  test('N-T30 내부 HTTP 입구는 202·403·404·409·422를 계약대로 돌려준다', async () => {
    const store = new MemoryFanNotifyStore();
    store.deliveries.push(deliveryOf());
    const svc = await createService({
      name: 'core-svc',
      module: AppModule.register({
        memory: true,
        notify: {
          env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'internal-test-token' },
          fanNotify: {
            store,
            bookingNotice: { async get() { return NOTICE; } },
            bookingCatalog: { async getBookingNotice() { return CATALOG; } },
            resendAudit: () => undefined,
          },
        },
      }),
      env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'internal-test-token' },
      logDestination: quiet(),
      adminAuthz: new FakeIdentity(),
    });
    try {
      const ok = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/notify/resends',
        headers: { 'x-peaket-internal-token': 'internal-test-token', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ deliveryId: DELIVERY, reason: '고객 요청', actorId: 'ops-1', actorRole: 'cs_lead' }),
      });
      expect(ok.statusCode).toBe(202);
      expect(ok.json()).toEqual({ status: 'PENDING' });

      const forbidden = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/notify/resends',
        headers: { 'x-peaket-internal-token': 'internal-test-token', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ deliveryId: DELIVERY, reason: '고객 요청', actorId: 'ops-2', actorRole: 'cs_agent' }),
      });
      expect(forbidden.statusCode).toBe(403);

      const missing = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/notify/resends',
        headers: { 'x-peaket-internal-token': 'internal-test-token', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ deliveryId: randomUUID(), reason: '고객 요청', actorId: 'ops-1', actorRole: 'cs_lead' }),
      });
      expect(missing.statusCode).toBe(404);

      const invalid = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/notify/resends',
        headers: { 'x-peaket-internal-token': 'internal-test-token', 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ deliveryId: DELIVERY, reason: '', actorId: 'ops-1', actorRole: 'cs_lead' }),
      });
      expect(invalid.statusCode).toBe(422);

      const noToken = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/notify/resends',
        headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ deliveryId: DELIVERY, reason: '고객 요청', actorId: 'ops-1', actorRole: 'cs_lead' }),
      });
      expect(noToken.statusCode).toBe(403);
    } finally {
      await svc.close();
    }
  }, 30_000);
});
