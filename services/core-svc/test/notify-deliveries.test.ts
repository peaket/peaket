// F-06-9 N-T30 CS 처리함 알림 미도달 건 목록(notify §4.10.1, ADR-0389, d5 §7.6).
// core-svc 내부 입구 GET /internal/v1/notify/deliveries는 상태로 거르고, 받는 사람은 가린 값만 주며, 커서로 다음 쪽을 준다.
// 정본: docs/api/openapi.yaml listOpsNotificationDeliveries, docs/features/notify.md §4.10.1.
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationDeliveries,
  type NotificationDeliveryRecord,
} from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-02T10:00:00+09:00');
const ACCOUNT = '0190f3a1-7c2e-7c00-8000-0000000000a1';
const ACCOUNT2 = '0190f3a1-7c2e-7c00-8000-0000000000a2';
const ORDER = '0190f3a1-7c2e-7c00-8000-0000000000b9';

function deliveryOf(over: Partial<NotificationDeliveryRecord> = {}): NotificationDeliveryRecord {
  return {
    dedupKey: `BOOKING_CONFIRMED:${ORDER}:CONFIRMED:${ACCOUNT}:EMAIL`,
    deliveryId: randomUUID(),
    sentAt: new Date(NOW - 60_000),
    kind: 'BOOKING_CONFIRMED',
    targetId: ORDER,
    accountId: ACCOUNT,
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    resendNo: 0,
    status: 'DEAD',
    providerMessageId: null,
    providerStatus: 'BOUNCED',
    providerResultCode: '550',
    createdAt: new Date(NOW - 120_000),
    ...over,
  };
}

function setup() {
  const store = new MemoryFanNotifyStore();
  const recipients = new MemoryRecipientDirectory();
  recipients.rows.set(ACCOUNT, { accountId: ACCOUNT, status: 'ACTIVE', verified: true, locale: 'ko', email: 'minji@example.com', phone: '+821012345678' });
  recipients.rows.set(ACCOUNT2, { accountId: ACCOUNT2, status: 'ACTIVE', verified: true, locale: 'ko', email: 'doyun@example.com', phone: '+821087654321' });
  const log: Record<string, unknown>[] = [];
  const list = new NotificationDeliveries({ store, recipients, log: (line) => log.push(line) });
  return { store, recipients, list, log };
}

describe('F-06-9 N-T30 알림 배송 목록(가림·커서)', () => {
  test('N-T30 ⑨ 기본은 미도달 세 상태만 최근 순으로 주고 받는 사람·주문은 가린 값만 준다', async () => {
    const t = setup();
    const dead = deliveryOf();
    const failed = deliveryOf({ deliveryId: randomUUID(), status: 'FAILED', providerStatus: null, providerResultCode: null, sentAt: new Date(NOW - 120_000) });
    const delivered = deliveryOf({ deliveryId: randomUUID(), status: 'SENT', providerStatus: 'DELIVERED', sentAt: new Date(NOW - 180_000) });
    const alimtalk = deliveryOf({ deliveryId: randomUUID(), accountId: ACCOUNT2, channel: 'SMS', requestedChannel: 'ALIMTALK', status: 'EXPIRED', sentAt: new Date(NOW - 240_000) });
    const old = deliveryOf({ deliveryId: undefined, status: 'DEAD', sentAt: new Date(NOW - 300_000) });
    t.store.deliveries.push(dead, failed, delivered, alimtalk, old);

    const page = await t.list.list({ limit: 10 });
    expect(page.items.map((i) => i.deliveryId)).toEqual([dead.deliveryId, failed.deliveryId, alimtalk.deliveryId]);
    expect(page.items[0]).toMatchObject({
      kind: 'BOOKING_CONFIRMED',
      channel: 'EMAIL',
      status: 'DEAD',
      providerStatus: 'BOUNCED',
      providerResultCode: '550',
      recipientMasked: 'm***@example.com',
      attempts: 6,
      resendNo: 0,
      orderIdMasked: '****00b9',
    });
    expect(page.items[2]).toMatchObject({ channel: 'SMS', requestedChannel: 'ALIMTALK', recipientMasked: '****4321', attempts: 1 });
    expect(JSON.stringify(page)).not.toContain('minji@example.com');
    expect(JSON.stringify(page)).not.toContain('+821012345678');
    expect(page.items[0]!.lastAttemptAt).toBe(dead.sentAt.toISOString());
  });

  test('N-T30 ⑨ 상태로 거르고 커서로 다음 쪽을 이어 읽는다', async () => {
    const t = setup();
    const rows = [0, 1, 2].map((i) => deliveryOf({ deliveryId: randomUUID(), status: 'DEAD', sentAt: new Date(NOW - i * 60_000) }));
    t.store.deliveries.push(...rows, deliveryOf({ deliveryId: randomUUID(), status: 'FAILED', sentAt: new Date(NOW - 180_000) }));

    const first = await t.list.list({ status: 'DEAD', limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await t.list.list({ status: 'DEAD', limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((i) => i.deliveryId)).toEqual([rows[2]!.deliveryId]);
    expect(second.nextCursor).toBeNull();

    expect((await t.list.list({ status: 'FAILED', limit: 10 })).items.map((i) => i.status)).toEqual(['FAILED']);
    await expect(t.list.list({ status: 'UNKNOWN', limit: 10 })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    await expect(t.list.list({ status: 'DEAD', limit: 101 })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    await expect(t.list.list({ status: 'DEAD', limit: 10, cursor: 'not-a-cursor' })).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  });

  test('N-T30 ⑨ 받는 사람 조회가 실패해도 목록은 주고 그 칸만 비운다', async () => {
    const t = setup();
    t.store.deliveries.push(deliveryOf());
    const broken = new NotificationDeliveries({
      store: t.store,
      recipients: { getMany: async () => { throw new Error('identity down'); } },
      log: (line) => t.log.push(line),
    });
    const page = await broken.list({ limit: 10 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.recipientMasked).toBeNull();
    expect(t.log.at(-1)).toMatchObject({ kind: 'notify-delivery-list-recipient-unavailable' });
  });

  test('N-T30 ⑨ 내부 HTTP는 내부 토큰을 보고 200·400을 계약대로 돌려주며 no-store다', async () => {
    const store = new MemoryFanNotifyStore();
    store.deliveries.push(deliveryOf());
    const recipients = new MemoryRecipientDirectory();
    recipients.rows.set(ACCOUNT, { accountId: ACCOUNT, status: 'ACTIVE', verified: true, locale: 'ko', email: 'minji@example.com', phone: '+821012345678' });
    const svc = await createService({
      name: 'core-svc',
      module: AppModule.register({
        memory: true,
        notify: { env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'internal-test-token' }, fanNotify: { store, recipients } },
      }),
      env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'internal-test-token' },
      clock: fakeClock({ now: NOW }),
      logDestination: quiet(),
      adminAuthz: new FakeIdentity(),
    });
    try {
      const ok = await svc.http.inject({
        method: 'GET',
        url: '/internal/v1/notify/deliveries?status=DEAD&limit=10',
        headers: { 'x-peaket-internal-token': 'internal-test-token' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['cache-control']).toContain('no-store');
      expect(ok.json()).toMatchObject({ items: [{ kind: 'BOOKING_CONFIRMED', recipientMasked: 'm***@example.com' }], nextCursor: null });

      const badStatus = await svc.http.inject({
        method: 'GET',
        url: '/internal/v1/notify/deliveries?status=UNKNOWN',
        headers: { 'x-peaket-internal-token': 'internal-test-token' },
      });
      expect(badStatus.statusCode).toBe(400);

      const badCursor = await svc.http.inject({
        method: 'GET',
        url: '/internal/v1/notify/deliveries?cursor=bad',
        headers: { 'x-peaket-internal-token': 'internal-test-token' },
      });
      expect(badCursor.statusCode).toBe(400);

      const noToken = await svc.http.inject({ method: 'GET', url: '/internal/v1/notify/deliveries' });
      expect([401, 403]).toContain(noToken.statusCode);
    } finally {
      await svc.close();
    }
  }, 30_000);
});
