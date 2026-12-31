// 알림 발송 파드에 구매 서버 주소가 빠진 설정 오류(RX-02, docs/features/notify.md).
// 보내지 않아도 되는 주문으로 보고 버리면 예매 확정 알림이 영영 가지 않는다. 남겨 두고 다시 해야 주소를 넣은 뒤 나간다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { FakeMailTransport, FakePushTransport, FanNotificationWorker, MemoryFanNotifyStore, MemoryRecipientDirectory, type NotificationJob } from '../src/modules/notify/index.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-30T10:00:00+09:00');
const HOUR = 3_600_000;

test.each(['BOOKING_CONFIRMED', 'DEPOSIT_DUE_SOON'] as const)('N-T25 주문을 읽는 길이 없으면 %s 알림을 버리지 않고 다시 시도로 남긴다', async (kind) => {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const worker = new FanNotificationWorker({ store, mail, push: new FakePushTransport(), recipients: new MemoryRecipientDirectory(), clock, optOutKey: OPTOUT_KEY });
  const orderId = randomUUID();
  const job = { dedupKey: `${kind}:${orderId}`, kind, targetId: orderId, accountId: randomUUID(), channel: 'EMAIL', requestedChannel: 'EMAIL', vars: {}, status: 'PENDING', attempts: 0, nextAttemptAt: new Date(NOW), leaseUntil: null, templateVersion: 'v1', createdAt: new Date(NOW), expiresAt: new Date(NOW + 24 * HOUR) } satisfies NotificationJob;
  await store.enqueue(job, new Date(NOW));

  const result = await worker.processDue(new Date(NOW));

  expect(result).toMatchObject({ suppressed: 0, retrying: 1, sent: 0 });
  expect(store.jobs.get(job.dedupKey)?.status).toBe('RETRYING');
});
