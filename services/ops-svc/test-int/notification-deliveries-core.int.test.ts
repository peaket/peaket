// CS 처리함의 알림 미도달 목록이 실제 core-svc 입구까지 이어지는지 보는 왕복 시험(F-06-9, notify §4.10.1, ADR-0389,
// 계획 docs/review/plans/FIX-http-unused-params-2026-12-14.md). 가짜 클라이언트의 인자만 보던 시험은 조건이 주소에 실리지 않는 결함을 놓쳤다.
// 무대: core-svc의 진짜 내부 입구(InternalNotifyDeliveriesController)·목록(NotificationDeliveries)과 메모리 저장소를 127.0.0.1의 빈 포트에 띄우고,
// ops-svc의 HttpNotificationDeliveryCore가 실제 공용 클라이언트로 부른다. 컨테이너는 쓰지 않는다.
// core-svc 원본은 의존 패키지의 빌드 결과(dist)가 있어야 읽혀 통합 시험에 둔다(CI가 빌드한 뒤 돈다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createExternalHttpClient, createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { HttpNotificationDeliveryCore } from '../src/modules/notification-deliveries/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { InternalNotifyDeliveriesController, MemoryFanNotifyStore, NotificationDeliveries, type NotificationDeliveryRecord } from '../../core-svc/src/modules/notify/index.js';

const NOW = Date.parse('2026-12-02T01:00:00.000Z');
const TOKEN = `it-${randomUUID()}`;
const ORDER = '0190f3a1-7c2e-7c00-8000-0000000000b9';

/** minutesAgo분 전에 마지막으로 보낸 배송 하나 */
const delivery = (status: NotificationDeliveryRecord['status'], minutesAgo: number): NotificationDeliveryRecord & { deliveryId: string } => {
  const deliveryId = randomUUID();
  const sentAt = new Date(NOW - minutesAgo * 60_000);
  return {
    dedupKey: `BOOKING_CONFIRMED:${ORDER}:${deliveryId}:EMAIL`,
    deliveryId,
    sentAt,
    kind: 'BOOKING_CONFIRMED',
    targetId: ORDER,
    accountId: '0190f3a1-7c2e-7c00-8000-0000000000a1',
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    resendNo: 0,
    status,
    providerMessageId: null,
    providerStatus: null,
    providerResultCode: null,
    createdAt: sentAt,
  };
};

// 가장 최근 배송이 FAILED라, 상태 거르기가 버려지면 첫 쪽의 첫 줄부터 다르다
const failed = delivery('FAILED', 1);
const dead = [delivery('DEAD', 2), delivery('DEAD', 3), delivery('DEAD', 4)] as const;
const sent = delivery('SENT', 5);

class CoreNotifyEntry {}

let core: Awaited<ReturnType<typeof createService>> | undefined;
let deliveries: HttpNotificationDeliveryCore;

beforeAll(async () => {
  const store = new MemoryFanNotifyStore();
  store.deliveries.push(sent, dead[1], failed, dead[2], dead[0]);
  core = await createService({
    name: 'core-svc',
    module: { module: CoreNotifyEntry, controllers: [InternalNotifyDeliveriesController], providers: [{ provide: NotificationDeliveries, useValue: new NotificationDeliveries({ store }) }] },
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  const { port } = await core.listen('127.0.0.1');
  deliveries = new HttpNotificationDeliveryCore(createExternalHttpClient({ provider: 'core-svc', baseUrl: `http://127.0.0.1:${port}`, timeoutCapMs: 5_000 }), TOKEN);
});

afterAll(async () => {
  await core?.close();
});

const ids = (page: { items: readonly { deliveryId: string }[] }) => page.items.map((i) => i.deliveryId);

describe('F-06-9 N-T29 ⑪ ops-svc와 core-svc의 알림 미도달 목록 왕복', () => {
  test('N-T29 ⑪ 목록의 상태 거르기와 다음 쪽이 실제 core-svc 입구까지 이어진다', async () => {
    const first = await deliveries.list({ status: 'DEAD', limit: 2 });
    expect(ids(first)).toEqual([dead[0].deliveryId, dead[1].deliveryId]);
    const cursor = first.nextCursor;
    if (cursor === null) throw new Error('다음 쪽 커서가 없다');

    const second = await deliveries.list({ status: 'DEAD', limit: 2, cursor });
    expect(ids(second)).toEqual([dead[2].deliveryId]);
    expect(second.nextCursor).toBeNull();

    expect(ids(await deliveries.list({ status: 'SENT', limit: 10 }))).toEqual([sent.deliveryId]);
    // 상태를 고르지 않으면 미도달(FAILED·DEAD·EXPIRED)만 최근 차례로 온다
    expect(ids(await deliveries.list({ limit: 10 }))).toEqual([failed, ...dead].map((d) => d.deliveryId));
  });

  test('N-T29 ⑪ core-svc가 거절한 커서와 상태는 INVALID_CURSOR·INVALID_QUERY로 온다', async () => {
    await expect(deliveries.list({ limit: 10, cursor: 'bad' })).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    await expect(deliveries.list({ limit: 10, status: 'UNKNOWN' })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
  });
});
