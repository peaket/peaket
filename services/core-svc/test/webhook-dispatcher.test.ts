// 파트너 웹훅 발송기·DLQ 시험(BUILD_ORDER BAT-610 잔여, N-T5·N-T15, FR-025).
import { fakeClock } from '@peaket/platform';
import { createHmac, randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryWebhookStore, WebhookDispatcher, Webhooks, WebhookWorker, retryDelayMs, webhookSignature } from '../src/modules/notify/index.js';
import { WEBHOOK_DUE_BATCH, WEBHOOK_ENDPOINT_CONCURRENCY } from '../src/modules/notify/application/dispatcher.js';
import type { WebhookEndpointRecord } from '../src/modules/notify/domain/webhook.js';
import type { WebhookTransport } from '../src/modules/notify/domain/ports.js';
import { onceOf } from './support.js';

const NOW = new Date('2026-11-15T00:00:00.000Z');
const PROMOTER = randomUUID();
const SECRET = `whsec_${Buffer.from('new-key-of-this-test-32-bytes---').toString('base64')}`;
const OLD_SECRET = `whsec_${Buffer.from('old-key-of-this-test-32-bytes---').toString('base64')}`;

const endpoint = (o: Partial<WebhookEndpointRecord> = {}): WebhookEndpointRecord => ({
  endpointId: randomUUID(),
  promoterId: PROMOTER,
  url: 'https://partner.example.com/hook',
  eventTypes: ['order.confirmed'],
  status: 'ACTIVE',
  disabledReason: null,
  secret: SECRET,
  previousSecret: null,
  secretIssuedAt: new Date('2026-11-01T00:00:00Z'),
  previousSecretValidUntil: null,
  version: 1,
  ...o,
});

class Receiver implements WebhookTransport {
  readonly calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  constructor(private statuses: number[] = [200]) {}
  async send(input: { url: string; headers: Record<string, string>; body: string }) {
    this.calls.push(input);
    return { status: this.statuses.shift() ?? 500 };
  }
}

const dispatcher = (store: MemoryWebhookStore, transport: WebhookTransport) => new WebhookDispatcher({ store, transport, clock: fakeClock({ now: NOW.getTime() }) });

describe('N-T5·N-T15 웹훅 발송기', () => {
  test('Standard Webhooks 서명은 id.timestamp.body HMAC이고 옛 비밀을 24시간 함께 보낸다 [ASVS v5.0.0-11.4.1] [ASVS v5.0.0-11.4.3]', async () => {
    const store = new MemoryWebhookStore();
    const e = endpoint({ previousSecret: OLD_SECRET, previousSecretValidUntil: new Date(NOW.getTime() + 60_000) });
    await store.insertEndpoint(e, onceOf('CREATE_PARTNER_WEBHOOK'));
    const receiver = new Receiver([200]);
    const d = dispatcher(store, receiver);
    const [delivery] = await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: { orderId: 'o1' }, occurredAt: NOW });
    expect(delivery).toMatchObject({ status: 'PENDING', attemptCount: 0 });
    const result = await d.processDue(NOW);
    expect(result).toMatchObject({ attempted: 1, succeeded: 1 });
    const call = receiver.calls[0]!;
    const body = JSON.stringify({ type: 'order.confirmed', timestamp: NOW.toISOString(), data: { orderId: 'o1' } });
    expect(call.body).toBe(body);
    const expectedNew = `v1,${createHmac('sha256', 'new-key-of-this-test-32-bytes---').update(`${delivery!.webhookId}.${Math.floor(NOW.getTime() / 1000)}.${body}`).digest('base64')}`;
    const expectedOld = `v1,${createHmac('sha256', 'old-key-of-this-test-32-bytes---').update(`${delivery!.webhookId}.${Math.floor(NOW.getTime() / 1000)}.${body}`).digest('base64')}`;
    expect(call.headers['webhook-signature']).toBe(`${expectedNew} ${expectedOld}`);
    expect(call.headers['webhook-id']).toBe(delivery!.webhookId);
    expect(store.deliveries.get(delivery!.deliveryId)).toMatchObject({ status: 'SUCCEEDED', attemptCount: 1 });
  });

  test('N-T5 서명은 Standard Webhooks 공개 예시 값과 같다(공개 라이브러리로 확인된다)', () => {
    // 값의 출처: standard-webhooks 저장소의 라이브러리 시험(비밀·ID·시각·본문·서명)
    expect(webhookSignature(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'], 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}')).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });

  test('N-T15 시험 웹훅은 한 번만 보내고, 실패가 쌓여도 다시 보내거나 주소를 끄거나 알림을 남기지 않는다', async () => {
    const store = new MemoryWebhookStore();
    const e = endpoint({ eventTypes: [] });
    await store.insertEndpoint(e, onceOf('CREATE_PARTNER_WEBHOOK'));
    let now = NOW.getTime();
    const webhooks = new Webhooks({ store, clock: { ...fakeClock(), now: () => now } });
    const receiver = new Receiver(Array(60).fill(500));
    const d = dispatcher(store, receiver);
    // 끄는 문턱(DEAD 50건)을 넘긴다
    for (let i = 0; i < 60; i += 1) {
      await webhooks.sendTest(PROMOTER, e.endpointId);
      expect(await d.processDue(new Date(now))).toMatchObject({ attempted: 1, dead: 1, retrying: 0, disabled: [] });
      now += 60_000;
    }
    expect(receiver.calls).toHaveLength(60);
    expect(JSON.parse(receiver.calls[0]!.body)).toEqual({ type: 'webhook.test', timestamp: NOW.toISOString(), data: { endpointId: e.endpointId } });
    expect(store.endpoints.get(e.endpointId)!.status).toBe('ACTIVE');
    expect(await store.inbox.list({ promoterId: PROMOTER, accountId: randomUUID() }, { cursor: null, limit: 10 })).toEqual([]);
    // 시험 실패는 그 뒤 실제 발송이 실패했을 때 끄는 셈에도 들지 않는다
    expect(await store.countDeadSince(e.endpointId, new Date(0))).toBe(0);
  });

  test('N-T5 5xx는 1분·5분·30분·2시간·6시간·12시간 뒤 다시 보내고 마지막에 DEAD다', async () => {
    expect([1, 2, 3, 4, 5, 6].map(retryDelayMs)).toEqual([60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000]);
    expect(retryDelayMs(7)).toBeNull();
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint(), onceOf('CREATE_PARTNER_WEBHOOK'));
    const receiver = new Receiver([500, 500, 500, 500, 500, 500, 500]);
    const d = dispatcher(store, receiver);
    const [delivery] = await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: {}, occurredAt: NOW });
    let at = NOW;
    const waits = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000];
    for (const [i, wait] of waits.entries()) {
      const r = await d.processDue(at);
      expect(r.retrying, `try ${i + 1}`).toBe(1);
      at = new Date(at.getTime() + wait);
      expect(store.deliveries.get(delivery!.deliveryId)!.nextAttemptAt?.getTime()).toBe(at.getTime());
    }
    const last = await d.processDue(at);
    expect(last.dead).toBe(1);
    expect(store.deliveries.get(delivery!.deliveryId)).toMatchObject({ status: 'DEAD', attemptCount: 7, lastHttpStatus: 500 });
  });

  test('N-T15 5일 성공 없이 DEAD 50건이면 DISABLED(FAILING)가 되고 알림 훅이 불린다', async () => {
    const store = new MemoryWebhookStore();
    const e = endpoint();
    await store.insertEndpoint(e, onceOf('CREATE_PARTNER_WEBHOOK'));
    // 이미 49건이 DEAD인 상태를 만든다(상수와 다른 시험 값).
    for (let i = 0; i < 49; i += 1) {
      const id = randomUUID();
      store.deliveries.set(id, {
        deliveryId: id,
        endpointId: e.endpointId,
        webhookId: `old-${i}`,
        eventType: 'order.confirmed',
        status: 'DEAD',
        attemptCount: 7,
        lastHttpStatus: 500,
        lastError: 'http-500',
        nextAttemptAt: null,
        createdAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
        finishedAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
        payload: {},
      });
    }
    const receiver = new Receiver(Array(7).fill(500));
    const notices: string[] = [];
    const d = new WebhookDispatcher({ store, transport: receiver, clock: fakeClock({ now: NOW.getTime() }), onDisabled: (x) => notices.push(x.endpointId) });
    const [delivery] = await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: {}, occurredAt: NOW });
    let at = NOW;
    for (const wait of [0, 60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000]) {
      at = new Date(at.getTime() + wait);
      await d.processDue(at);
    }
    expect(store.deliveries.get(delivery!.deliveryId)!.status).toBe('DEAD');
    expect(store.endpoints.get(e.endpointId)).toMatchObject({ status: 'DISABLED', disabledReason: 'FAILING', version: 2 });
    expect(notices).toEqual([e.endpointId]);
  });

  test('N-T15 다시 보낸 것은 같은 webhook-id이고 새 webhook-timestamp다', async () => {
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint(), onceOf('CREATE_PARTNER_WEBHOOK'));
    const receiver = new Receiver([200, 200]);
    const d = dispatcher(store, receiver);
    const [delivery] = await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: { a: 1 }, occurredAt: NOW });
    await d.processDue(NOW);
    const later = new Date(NOW.getTime() + 120_000);
    store.deliveries.set(delivery!.deliveryId, { ...store.deliveries.get(delivery!.deliveryId)!, status: 'DEAD', attemptCount: 7, finishedAt: NOW });
    await store.redeliver(PROMOTER, delivery!.deliveryId, later);
    await d.processDue(later);
    expect(receiver.calls).toHaveLength(2);
    expect(receiver.calls[1]!.headers['webhook-id']).toBe(receiver.calls[0]!.headers['webhook-id']);
    expect(receiver.calls[1]!.headers['webhook-timestamp']).not.toBe(receiver.calls[0]!.headers['webhook-timestamp']);
    expect(receiver.calls[1]!.body).toBe(receiver.calls[0]!.body);
  });

  test('C-T51 ADR-0676 관제가 다시 보내기를 멈춘 동안 실패한 것은 기다리고 처음 보내는 것은 나간다', async () => {
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint(), onceOf('CREATE_PARTNER_WEBHOOK'));
    const receiver = new Receiver([500, 200, 200]);
    let paused = false;
    const d = new WebhookDispatcher({ store, transport: receiver, clock: fakeClock({ now: NOW.getTime() }), isRetryPaused: () => paused });
    const send = (orderId: string) => d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: { orderId }, occurredAt: NOW });
    await send('failed-once');
    await d.processDue(NOW);
    paused = true;
    await send('first-time');
    const later = new Date(NOW.getTime() + 3_600_000);
    await d.processDue(later);
    expect(receiver.calls.map((c) => JSON.parse(c.body).data.orderId)).toEqual(['failed-once', 'first-time']);
    paused = false;
    await d.processDue(later);
    expect(receiver.calls.map((c) => JSON.parse(c.body).data.orderId)).toEqual(['failed-once', 'first-time', 'failed-once']);
  });

  test('N-T5 3xx는 성공이 아니라 재시도다', async () => {
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint(), onceOf('CREATE_PARTNER_WEBHOOK'));
    const receiver = new Receiver([302, 200]);
    const d = dispatcher(store, receiver);
    const [delivery] = await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: {}, occurredAt: NOW });
    expect((await d.processDue(NOW)).retrying).toBe(1);
    expect(store.deliveries.get(delivery!.deliveryId)).toMatchObject({ status: 'RETRYING', lastHttpStatus: 302 });
    expect((await d.processDue(new Date(NOW.getTime() + 60_000))).succeeded).toBe(1);
  });

  test('구독하지 않은 이벤트·꺼진 엔드포인트에는 발송 행을 만들지 않는다', async () => {
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint({ eventTypes: ['event.sold_out'] }), onceOf('CREATE_PARTNER_WEBHOOK'));
    await store.insertEndpoint(endpoint({ status: 'DISABLED', disabledReason: 'PARTNER' }), onceOf('CREATE_PARTNER_WEBHOOK'));
    const d = dispatcher(store, new Receiver());
    expect(await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: {} })).toHaveLength(0);
    expect(await d.enqueue({ promoterId: PROMOTER, eventType: 'nope' as never, data: {} }).catch((e) => e)).toMatchObject({ status: 400 });
  });
});

describe('V-T24 발송 원장의 임대·중복·동시 발송', () => {
  test('V-T24 같은 사건을 두 번 받아도 끝점마다 발송 행은 하나이고 webhook-id는 사건 키다', async () => {
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint(), onceOf('CREATE_PARTNER_WEBHOOK'));
    await store.insertEndpoint(endpoint({ url: 'https://other.example.com/hook' }), onceOf('CREATE_PARTNER_WEBHOOK'));
    const receiver = new Receiver([200, 200]);
    const d = dispatcher(store, receiver);
    const event = { promoterId: PROMOTER, eventType: 'order.confirmed' as const, data: { orderId: 'o1' }, occurredAt: NOW, eventKey: 'order-confirmed:o1:3' };
    await d.enqueue(event);
    await d.enqueue(event);
    expect(store.deliveries.size).toBe(2);
    await d.processDue(NOW);
    expect(receiver.calls.map((c) => c.headers['webhook-id'])).toEqual(['order-confirmed:o1:3', 'order-confirmed:o1:3']);
  });

  test('V-T24 한 묶음의 최악 시간(전송 상한 10초)이 임대 2분보다 짧고, 끝점마다 동시에 4개까지만 보내며 느린 끝점이 다른 끝점을 막지 않는다', async () => {
    expect((WEBHOOK_DUE_BATCH / WEBHOOK_ENDPOINT_CONCURRENCY) * 10_000).toBeLessThan(2 * 60_000);
    const store = new MemoryWebhookStore();
    const slow = endpoint();
    const fast = endpoint({ url: 'https://fast.example.com/hook' });
    await store.insertEndpoint(slow, onceOf('CREATE_PARTNER_WEBHOOK'));
    await store.insertEndpoint(fast, onceOf('CREATE_PARTNER_WEBHOOK'));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let open = 0;
    let peak = 0;
    const done: string[] = [];
    const d = dispatcher(store, {
      send: async ({ url }) => {
        if (url === slow.url) {
          peak = Math.max(peak, ++open);
          await gate;
          open -= 1;
        }
        done.push(url);
        return { status: 200 };
      },
    });
    for (let i = 0; i < 9; i += 1) await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: { i }, occurredAt: NOW });
    const round = d.processDue(NOW);
    await expect.poll(() => done.filter((u) => u === fast.url).length).toBe(9);
    expect(done).not.toContain(slow.url);
    release();
    expect(await round).toMatchObject({ attempted: 18, succeeded: 18 });
    expect(peak).toBe(4);
  });

  test('V-T24 재시도를 다 쓴 DEAD만 세고, 파트너가 끈 끝점의 남은 행은 세지 않는다', async () => {
    const store = new MemoryWebhookStore();
    const e = endpoint();
    await store.insertEndpoint(e, onceOf('CREATE_PARTNER_WEBHOOK'));
    let dead = 0;
    const d = new WebhookDispatcher({ store, transport: new Receiver([]), clock: fakeClock({ now: NOW.getTime() }), onDead: () => (dead += 1) });
    await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: {}, occurredAt: NOW });
    let at = NOW.getTime();
    for (const wait of [0, 60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000]) await d.processDue(new Date((at += wait)));
    expect(dead).toBe(1);
    await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: {}, occurredAt: NOW });
    store.endpoints.set(e.endpointId, { ...e, status: 'DISABLED', disabledReason: 'PARTNER' });
    expect(await d.processDue(new Date(at))).toMatchObject({ dead: 1 });
    expect(dead).toBe(1);
  });

  test('V-T24 워커는 한 묶음이 가득 차면 다음 틱을 기다리지 않고 이어서 보낸다', async () => {
    const store = new MemoryWebhookStore();
    await store.insertEndpoint(endpoint(), onceOf('CREATE_PARTNER_WEBHOOK'));
    const n = WEBHOOK_DUE_BATCH * 2 + 1;
    const receiver = new Receiver(Array(n).fill(200));
    const d = dispatcher(store, receiver);
    for (let i = 0; i < n; i += 1) await d.enqueue({ promoterId: PROMOTER, eventType: 'order.confirmed', data: { i }, occurredAt: NOW });
    const worker = new WebhookWorker(d, fakeClock({ now: NOW.getTime() }), 60_000, () => undefined);
    worker.start();
    await worker.tick();
    worker.stop();
    expect(receiver.calls).toHaveLength(n);
  });
});
