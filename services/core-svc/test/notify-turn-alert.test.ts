// N-T39 차례 임박 웹 푸시(ADR-0533, docs/features/notify.md §4.18): 받는 입구와 발송 워커. 실제 PostgreSQL과 gRPC는 test-int/notify-turn-alert.int.test.ts다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { FakeMailTransport, FakePushTransport, FakeSmsTransport, FanNotificationWorker, MemoryFanNotifyStore, MemoryRecipientDirectory, NotificationIntake, type PushSendResult } from '../src/modules/notify/index.js';
import { OPTOUT_KEY, pushKeyPair, rfc8291Decrypt, vapidKeys } from './fan-notify-support.js';
import { NOW_MS } from './support.js';

const MIN = 60_000;

class FlakyPush extends FakePushTransport {
  status: number | undefined;
  override async send(input: Parameters<FakePushTransport['send']>[0]): Promise<PushSendResult> {
    return this.status ? { status: this.status } : super.send(input);
  }
}

function setup() {
  const clock = fakeClock({ now: NOW_MS });
  const store = new MemoryFanNotifyStore();
  const push = new FlakyPush();
  const mail = new FakeMailTransport();
  const sms = new FakeSmsTransport();
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY });
  const worker = new FanNotificationWorker({ store, mail, push, sms, smsFallback: intake, recipients: new MemoryRecipientDirectory(), clock, optOutKey: OPTOUT_KEY, vapid: vapidKeys() });
  const accountId = randomUUID();
  const keys = pushKeyPair();
  const subscribe = () =>
    store.insertPushSubscription({ id: randomUUID(), accountId, endpoint: 'https://fcm.googleapis.com/fcm/send/turn', endpointHash: 'h'.repeat(43), service: 'FCM', p256dh: keys.p256dh, auth: keys.auth, expiresAt: null, boundAt: new Date(NOW_MS), createdAt: new Date(NOW_MS) }, 10);
  const alert = (o: { queueEntryId?: string; validUntilMs?: number } = {}) => ({ accountId, queueEntryId: o.queueEntryId ?? randomUUID(), validUntilMs: o.validUntilMs ?? NOW_MS + 15 * MIN });
  return { clock, store, push, mail, sms, intake, worker, keys, subscribe, alert };
}

describe('N-T39 차례 임박 웹 푸시', () => {
  test('N-T39 ① 같은 대기 참여는 여러 번 받아도 한 번 보내고, 본문은 대기실로 가는 문안이다', async () => {
    const t = setup();
    await t.subscribe();
    const a = t.alert({ validUntilMs: NOW_MS + 10 * MIN });
    expect(await t.intake.turnAlerts({ eventId: 'event-1', alerts: [a] })).toEqual({ created: 1, duplicate: 0, expired: 0 });
    expect(await t.intake.turnAlerts({ eventId: 'event-1', alerts: [a] })).toEqual({ created: 0, duplicate: 1, expired: 0 });
    expect(await t.worker.processDue(new Date(NOW_MS))).toMatchObject({ sent: 1 });
    expect(await t.intake.turnAlerts({ eventId: 'event-1', alerts: [a] })).toEqual({ created: 0, duplicate: 1, expired: 0 });
    await t.worker.processDue(new Date(NOW_MS));
    expect(t.push.sent).toHaveLength(1);
    const m = t.push.sent[0]!;
    // 푸시 서비스에는 남은 유예(10분)까지만 둔다
    expect(m.headers).toMatchObject({ ttl: '600', urgency: 'high' });
    expect(m.headers.topic).not.toContain(a.queueEntryId);
    const body = JSON.parse(rfc8291Decrypt(m.body, { privateKey: t.keys.privateKey, p256dh: t.keys.p256dh, auth: t.keys.auth })) as Record<string, unknown>;
    expect(body).toMatchObject({ kind: 'QUEUE_TURN_SOON', title: '차례가 가까워졌습니다', url: '/queue/event-1', tag: m.headers.topic });
  });

  test('N-T39 ② 쓸모 있는 끝이 지났으면 적지 않고, 1분 안에 보내지 못한 작업은 버린다', async () => {
    const t = setup();
    await t.subscribe();
    expect(await t.intake.turnAlerts({ eventId: 'event-1', alerts: [t.alert({ validUntilMs: NOW_MS }), t.alert()] })).toEqual({ created: 1, duplicate: 0, expired: 1 });
    expect(await t.worker.processDue(new Date(NOW_MS + MIN))).toMatchObject({ sent: 0, expired: 1 });
    expect(t.push.sent).toHaveLength(0);
  });

  test('N-T39 ③ 푸시 서비스가 503이면 늦게 다시 보내지 않는다. 구독이 없거나 실패해도 문자·이메일로 바꾸지 않는다', async () => {
    const t = setup();
    await t.intake.turnAlerts({ eventId: 'event-1', alerts: [t.alert()] });
    expect(await t.worker.processDue(new Date(NOW_MS))).toMatchObject({ suppressed: 1 });
    await t.subscribe();
    t.push.status = 503;
    await t.intake.turnAlerts({ eventId: 'event-1', alerts: [t.alert()] });
    expect(await t.worker.processDue(new Date(NOW_MS))).toMatchObject({ retrying: 0, expired: 1 });
    expect(t.store.jobs.size).toBe(0);
    expect([t.mail.sent, t.sms.sent ?? []]).toEqual([[], []]);
  });

  test('N-T39 ④ 모양이 틀리면 하나도 적지 않는다', async () => {
    const t = setup();
    for (const bad of [
      { eventId: 'a/b', alerts: [t.alert()] },
      { eventId: 'event-1', alerts: [t.alert(), { ...t.alert(), accountId: 'x' }] },
      { eventId: 'event-1', alerts: [t.alert({ queueEntryId: 'x' })] },
      { eventId: 'event-1', alerts: Array.from({ length: 101 }, () => t.alert()) },
    ])
      await expect(t.intake.turnAlerts(bad)).rejects.toMatchObject({ code: 'INVALID' });
    expect(t.store.jobs.size).toBe(0);
  });
});
