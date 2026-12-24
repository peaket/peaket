// F-06-9 N-T29: 제공자 웹훅(SNS·Solapi) 서명·재전송·상태 매핑·멱등·고아 사건.
// 외부 대행사에 닿지 않는다. SNS 인증서 해석기·서명 개인키·시계는 이 파일이 만든다.
// 정본: docs/features/notify.md §4.9.3, ADR-0388, docs/review/plans/F-06-9.md 4.
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { createService } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  FakeMailTransport,
  FakePushTransport,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  ProviderEvents,
  ProviderWebhookError,
  type NotificationDeliveryRecord,
  type VapidConfig,
} from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';
import { vapidKeys } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const TOPIC = 'arn:aws:sns:ap-northeast-2:123456789012:peaket-notify-events';
const SECRET = Buffer.alloc(32, 5).toString('base64url');
const SIGNING_KEY = createHash('sha1').update(SECRET, 'utf8').digest('hex');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = publicKey.export({ format: 'pem', type: 'spki' }).toString();

type Sns = { Type: string; MessageId: string; TopicArn: string; Subject?: string; Message: string; Timestamp: string; SignatureVersion: '1' | '2'; SigningCertURL: string; Signature: string; SubscribeURL?: string };

const canonical = (m: Sns): string => {
  const parts = ['Message', m.Message, 'MessageId', m.MessageId];
  if (m.Type === 'SubscriptionConfirmation') parts.push('SubscribeURL', m.SubscribeURL ?? '');
  else if (m.Subject !== undefined) parts.push('Subject', m.Subject);
  parts.push('Timestamp', m.Timestamp, 'TopicArn', m.TopicArn, 'Type', m.Type);
  return `${parts.join('\n')}\n`;
};

const sns = (message: unknown, over: Partial<Sns> = {}): Sns => {
  const m: Sns = {
    Type: 'Notification',
    MessageId: over.MessageId ?? `m-${Math.random().toString(16).slice(2)}`,
    TopicArn: TOPIC,
    Subject: 'Amazon SES Email Event Notification',
    Message: JSON.stringify(message),
    Timestamp: new Date(NOW - 1_000).toISOString(),
    SignatureVersion: '2',
    SigningCertURL: 'https://sns.ap-northeast-2.amazonaws.com/SimpleNotificationService-test.pem',
    Signature: '',
    ...over,
  };
  return { ...m, Signature: sign('RSA-SHA256', Buffer.from(canonical(m), 'utf8'), privateKey).toString('base64') };
};

const sesEvent = (eventType: string, messageId: string, extra: Record<string, unknown> = {}, at = NOW - 500) => ({
  eventType,
  mail: { messageId, timestamp: new Date(at).toISOString() },
  ...extra,
});

const solapiSignature = (raw: string, ts: string): string => `t=${ts},v1=${createHmac('sha256', SIGNING_KEY).update(`${ts}.`).update(Buffer.from(raw, 'utf8')).digest('hex')}`;

function insertDelivery(store: MemoryFanNotifyStore, over: Partial<NotificationDeliveryRecord> = {}): NotificationDeliveryRecord {
  const record: NotificationDeliveryRecord = {
    dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL',
    deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d1',
    sentAt: new Date(NOW - 10_000),
    kind: 'BOOKING_CONFIRMED',
    targetId: '0190f3a1-7c2e-7c00-8000-0000000000b1',
    accountId: '0190f3a1-7c2e-7c00-8000-0000000000a1',
    channel: 'EMAIL',
    requestedChannel: 'EMAIL',
    resendNo: 0,
    status: 'SENT',
    providerMessageId: 'ses-1',
    createdAt: new Date(NOW - 20_000),
    ...over,
  };
  store.deliveries.push(record);
  return record;
}

function setup() {
  const store = new MemoryFanNotifyStore();
  const cases: { reason: string; deliveryId: string; provider: string | null; resultCode: string | null }[] = [];
  const orphan: string[] = [];
  const events = new ProviderEvents({
    wiring: {
      ses: { allowedTopicArn: TOPIC, certHost: 'sns.ap-northeast-2.amazonaws.com', certResolver: async () => PEM, now: () => NOW },
      sms: { secret: SIGNING_KEY, now: () => NOW },
    },
    store,
    subscriptions: store,
    csCases: { open: (i) => { cases.push({ reason: i.reason, deliveryId: i.deliveryId, provider: i.provider, resultCode: i.resultCode }); } },
    signals: { event: () => undefined, rejected: () => undefined, orphan: (p) => orphan.push(p) },
    clock: () => NOW,
  });
  return { store, events, cases, orphan };
}

const smsPayload = (rows: unknown[]): string => JSON.stringify(rows);
const smsHeaders = (raw: string, over: Record<string, string> = {}): Record<string, string> => ({
  'x-solapi-signature': solapiSignature(raw, String(Math.floor(NOW / 1000))),
  'x-solapi-event-name': 'SINGLE-REPORT',
  ...over,
});

describe('F-06-9 N-T29 제공자 웹훅·결과 상태', () => {
  test('N-T29 ① SNS Notification은 서명·토픽이 맞아야 200이고 SubscriptionConfirmation·틀린 서명은 4xx이며 아무것도 쓰지 않는다', async () => {
    for (const bad of [
      sns(sesEvent('Delivery', 'ses-1'), { TopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:other' }),
      { ...sns(sesEvent('Delivery', 'ses-1')), Signature: 'AAAA' },
      sns({ subscribe: true }, { Type: 'SubscriptionConfirmation', Subject: undefined, SubscribeURL: 'https://sns.ap-northeast-2.amazonaws.com/confirm?x=1' }),
    ]) {
      await expect(setup().events.ses(JSON.stringify(bad), {} as never)).rejects.toBeInstanceOf(ProviderWebhookError);
    }
    const good = setup();
    insertDelivery(good.store);
    const ok = await good.events.ses(JSON.stringify(sns(sesEvent('Delivery', 'ses-1'), { MessageId: 'sns-delivery-1' })), {} as never);
    expect(ok).toEqual({ accepted: true, kind: 'DELIVERY' });
    expect(good.store.providerEvents).toHaveLength(1);
  });

  test('N-T29 ② Solapi는 맞는 서명만 200이고 틀린 서명·5분 밖 시각·다른 이벤트 이름은 4xx다', async () => {
    const raw = smsPayload([{ statusCode: '4000', messageId: 'sms-1', type: 'SMS', dateProcessed: '2026-12-24 09:59:00' }]);
    const good = setup();
    insertDelivery(good.store, { dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK', providerMessageId: 'sms-1', channel: 'SMS', requestedChannel: 'ALIMTALK' });
    await expect(good.events.sms(Buffer.from(raw), smsHeaders(raw))).resolves.toEqual({ accepted: true, kind: 'SMS_DELIVERED' });

    const wrongSig = smsHeaders(raw, { 'x-solapi-signature': `t=${Math.floor(NOW / 1000)},v1=${'0'.repeat(64)}` });
    await expect(setup().events.sms(Buffer.from(raw), wrongSig)).rejects.toMatchObject({ code: 'SIGNATURE' });
    const stale = smsHeaders(raw, { 'x-solapi-signature': solapiSignature(raw, String(Math.floor((NOW - 10 * 60_000) / 1000))) });
    await expect(setup().events.sms(Buffer.from(raw), stale)).rejects.toMatchObject({ code: 'STALE' });
    await expect(setup().events.sms(Buffer.from(raw), smsHeaders(raw, { 'x-solapi-event-name': 'GROUP-REPORT' }))).rejects.toMatchObject({ code: 'MALFORMED' });
    await expect(setup().events.sms(Buffer.from('x'.repeat(32 * 1024 + 1)), smsHeaders(new Array(32769).join('x')))).rejects.toMatchObject({ code: 'TOO_LARGE' });
  });

  test('N-T29 ③ 같은 사건을 두 번 보내도 200이고 이벤트 표·원장이 늘지 않는다', async () => {
    const t = setup();
    insertDelivery(t.store);
    const m = sns(sesEvent('Delivery', 'ses-1'), { MessageId: 'sns-same-1' });
    await t.events.ses(JSON.stringify(m), {} as never);
    const first = await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL');
    await t.events.ses(JSON.stringify(m), {} as never);
    const second = await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL');
    expect(t.store.providerEvents).toHaveLength(1);
    expect(second!.providerUpdatedAt?.getTime()).toBe(first!.providerUpdatedAt?.getTime());
  });

  test('N-T29 ④ SES Delivery·Bounce·Complaint·Reject·DeliveryDelay가 provider_status로 바뀌고 영구 반송·스팸은 CS 건을 연다', async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['Delivery', { delivery: { timestamp: new Date(NOW).toISOString() } }, 'DELIVERED'],
      ['Bounce', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW).toISOString() } }, 'BOUNCED'],
      ['Complaint', { complaint: { complaintFeedbackType: 'abuse', timestamp: new Date(NOW).toISOString() } }, 'COMPLAINED'],
      ['Reject', { reject: { reason: 'Bad content' } }, 'REJECTED'],
      ['DeliveryDelay', { deliveryDelay: { delayType: 'MailboxFull', timestamp: new Date(NOW).toISOString() } }, 'DELAYED'],
    ];
    for (const [type, extra, status] of cases) {
      const t = setup();
      insertDelivery(t.store);
      const r = await t.events.ses(JSON.stringify(sns(sesEvent(type, 'ses-1', extra), { MessageId: `sns-${type}` })), {} as never);
      expect(r.accepted).toBe(true);
      const d = await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL');
      expect(d!.providerStatus, type).toBe(status);
      if (type === 'Bounce' || type === 'Complaint') expect(t.cases.map((c) => c.reason)).toEqual([type === 'Complaint' ? 'COMPLAINED' : 'BOUNCED']);
      else expect(t.cases).toHaveLength(0);
    }
    // 일시 반송은 CS 건을 열지 않는다
    const transient = setup();
    insertDelivery(transient.store);
    await transient.events.ses(JSON.stringify(sns(sesEvent('Bounce', 'ses-1', { bounce: { bounceType: 'Transient', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-transient' })), {} as never);
    expect(transient.cases).toHaveLength(0);
  });

  test('N-T29 신청 알림에 스팸 신고가 오면 그 신청만 지우고, 거래 알림의 신고와 반송은 신청을 지우지 않는다', async () => {
    const accountId = '0190f3a1-7c2e-7c00-8000-0000000000a1';
    const eventId = '0190f3a1-7c2e-7c00-8000-0000000000e1';
    const at = new Date(NOW - 60_000);
    const seeded = () => {
      const t = setup();
      for (const kind of ['OPEN', 'CANCELLATION'] as const) {
        t.store.subscriptions.set(`${accountId}:${eventId}:${kind}`, { id: `s-${kind}`, accountId, eventId, kind, nightPush: false, sentCount: 1, status: 'ACTIVE', endReason: null, createdAt: at, updatedAt: at });
      }
      return t;
    };
    const left = (t: ReturnType<typeof setup>) => [...t.store.subscriptions.values()].map((s) => s.kind).sort();
    const complaint = sesEvent('Complaint', 'ses-1', { complaint: { complaintFeedbackType: 'abuse', timestamp: new Date(NOW).toISOString() } });
    const alert = { kind: 'CANCELLATION_ALERT', targetId: eventId, accountId, dedupKey: `CANCELLATION_ALERT:${eventId}:v1:${accountId}:EMAIL` };

    const spam = seeded();
    insertDelivery(spam.store, alert);
    await spam.events.ses(JSON.stringify(sns(complaint, { MessageId: 'sns-spam' })), {} as never);
    expect(left(spam)).toEqual(['OPEN']);

    const bounce = seeded();
    insertDelivery(bounce.store, alert);
    await bounce.events.ses(JSON.stringify(sns(sesEvent('Bounce', 'ses-1', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-b' })), {} as never);
    expect(left(bounce)).toEqual(['CANCELLATION', 'OPEN']);

    const trade = seeded();
    insertDelivery(trade.store, { targetId: eventId });
    await trade.events.ses(JSON.stringify(sns(complaint, { MessageId: 'sns-t' })), {} as never);
    expect(left(trade)).toEqual(['CANCELLATION', 'OPEN']);
  });

  test('N-T29 ⑤ Solapi 4000·3xxx·1xxx는 DELIVERED·FAILED·REJECTED이고 접수 코드 2000·3000만 확정되지 않아 버린다(나머지 2xxx는 REJECTED)', async () => {
    const rows: [string, string][] = [
      ['4000', 'DELIVERED'],
      ['3001', 'FAILED'],
      ['1062', 'REJECTED'],
      ['2230', 'REJECTED'],
      ['3104', 'FAILED'],
    ];
    for (const [code, status] of rows) {
      const t = setup();
      insertDelivery(t.store, { dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK', providerMessageId: `sms-${code}`, channel: 'SMS', requestedChannel: 'ALIMTALK' });
      const raw = smsPayload([{ statusCode: code, messageId: `sms-${code}`, type: 'SMS', dateProcessed: '2026-12-24 09:59:00' }]);
      await t.events.sms(Buffer.from(raw), smsHeaders(raw));
      const d = await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK');
      expect(d!.providerStatus, code).toBe(status);
      expect(d!.providerResultCode).toBe(code);
    }
    for (const code of ['2000', '3000']) {
      const t = setup();
      insertDelivery(t.store, { dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK', providerMessageId: `sms-${code}`, channel: 'SMS', requestedChannel: 'ALIMTALK' });
      const raw = smsPayload([{ statusCode: code, messageId: `sms-${code}`, type: 'SMS' }]);
      await t.events.sms(Buffer.from(raw), smsHeaders(raw));
      expect(t.store.providerEvents, code).toHaveLength(0);
      expect((await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK'))!.providerStatus, code).toBeUndefined();
    }
  });

  test('N-T29 ⑥ 알림톡이 문자로 대체된 보고는 channel=SMS·requested_channel=ALIMTALK·dedup_key 채널 자리를 지킨다', async () => {
    const t = setup();
    insertDelivery(t.store, { dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK', providerMessageId: 'sms-fallback-1', channel: 'SMS', requestedChannel: 'ALIMTALK' });
    const raw = smsPayload([{ statusCode: '4000', messageId: 'sms-fallback-1', type: 'SMS', dateProcessed: '2026-12-24 09:59:00' }]);
    await t.events.sms(Buffer.from(raw), smsHeaders(raw));
    const d = await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK');
    expect(d).toMatchObject({ channel: 'SMS', requestedChannel: 'ALIMTALK', providerStatus: 'DELIVERED', dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:ALIMTALK' });
  });

  test('N-T29 ⑦ 원장에 없는 메시지의 늦은 사건은 이벤트 표에만 적고 고아 지표를 올린다', async () => {
    const t = setup();
    const raw = smsPayload([{ statusCode: '4000', messageId: 'missing-1', type: 'SMS', dateProcessed: '2026-12-24 09:59:00' }]);
    await t.events.sms(Buffer.from(raw), smsHeaders(raw));
    expect(t.store.providerEvents).toHaveLength(1);
    expect(t.store.providerEvents[0]).toMatchObject({ provider: 'solapi', appliedAt: null, providerMessageId: 'missing-1' });
    expect(t.orphan).toEqual(['solapi']);
  });

  test('N-T29 이벤트 표에는 본문·이메일·전화번호가 없고 늦은 사건은 새 occurred_at일 때만 반영한다', async () => {
    const t = setup();
    insertDelivery(t.store);
    const newer = sesEvent('Delivery', 'ses-1', { delivery: { timestamp: new Date(NOW).toISOString() } }, NOW);
    await t.events.ses(JSON.stringify(sns(newer, { MessageId: 'sns-newer' })), {} as never);
    const old = sesEvent('Bounce', 'ses-1', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW - 5_000).toISOString() } }, NOW - 5_000);
    await t.events.ses(JSON.stringify(sns(old, { MessageId: 'sns-older' })), {} as never);
    const d = await t.store.findDelivery('BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL');
    expect(d!.providerStatus).toBe('DELIVERED');
    expect(JSON.stringify(t.store.providerEvents)).not.toContain('fan@example.com');
    expect(JSON.stringify(t.store.providerEvents)).not.toContain('01012345678');
    expect(JSON.stringify(t.store.providerEvents)).not.toContain('겨울 콘서트');
  });

  test('N-T29 공개 HTTP 입구는 200, 서명 실패는 401이고 내부 입구는 기존처럼 202다', async () => {
    const store = new MemoryFanNotifyStore();
    const svc = await publicService(store);
    try {
      insertDelivery(store);
      const good = await svc.http.inject({ method: 'POST', url: '/v1/notify-webhooks/ses', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(sns(sesEvent('Delivery', 'ses-1'), { MessageId: 'http-ses-1' })) });
      expect(good.statusCode).toBe(200);
      const bad = await svc.http.inject({ method: 'POST', url: '/v1/notify-webhooks/ses', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ ...sns(sesEvent('Delivery', 'ses-1')), Signature: 'AAAA' }) });
      expect(bad.statusCode).toBe(401);
      const raw = smsPayload([{ statusCode: '4000', messageId: 'sms-1', type: 'SMS', dateProcessed: '2026-12-24 09:59:00' }]);
      const solapi = await svc.http.inject({ method: 'POST', url: '/v1/notify-webhooks/solapi', headers: { 'content-type': 'application/json', ...smsHeaders(raw) }, payload: raw });
      expect(solapi.statusCode).toBe(200);
      const internal = await svc.http.inject({ method: 'POST', url: '/internal/v1/notify/provider-events/ses', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(sns(sesEvent('Delivery', 'ses-1'), { MessageId: 'http-ses-2' })) });
      expect(internal.statusCode).toBe(202);
    } finally {
      await svc.close();
    }
  }, 30_000);

  test('N-T29 공개 HTTP 입구 본문 상한은 SNS 262,144바이트·Solapi 32,768바이트이고 넘으면 해석 전에 413이다(소유자 결정 2026-12-03)', async () => {
    const store = new MemoryFanNotifyStore();
    const svc = await publicService(store);
    try {
      insertDelivery(store);
      insertDelivery(store, { dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:SMS', deliveryId: '0190f3a1-7c2e-7c00-8000-0000000000d2', channel: 'SMS', requestedChannel: 'SMS', providerMessageId: 'sms-big' });
      // 서명이 맞는 본문 뒤에 JSON 공백을 채워 크기를 맞춘다(SNS 서명은 봉투 칸으로 계산해 공백과 무관하고, Solapi 서명은 채운 원문 그대로에 건다)
      const padTo = (text: string, size: number): string => text + ' '.repeat(size - Buffer.byteLength(text, 'utf8'));
      const snsAt = (size: number, id: string) => padTo(JSON.stringify(sns(sesEvent('Delivery', 'ses-1'), { MessageId: id })), size);
      const solapiAt = (size: number) => padTo(smsPayload([{ statusCode: '4000', messageId: 'sms-big', type: 'SMS', dateProcessed: '2026-12-24 09:59:00' }]), size);
      const post = (path: string, payload: string, extra: Record<string, string> = {}) =>
        svc.http.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json', ...extra }, payload });

      const snsEdge = await post('/v1/notify-webhooks/ses', snsAt(256 * 1024, 'big-ses-1'));
      expect(snsEdge.statusCode, snsEdge.payload).toBe(200);
      const snsOver = await post('/v1/notify-webhooks/ses', snsAt(256 * 1024 + 1, 'big-ses-2'));
      expect(snsOver.statusCode, snsOver.payload).toBe(413);
      expect(snsOver.headers['content-type']).toMatch(/^application\/problem\+json/);

      const smsEdge = solapiAt(32 * 1024);
      expect((await post('/v1/notify-webhooks/solapi', smsEdge, smsHeaders(smsEdge))).statusCode).toBe(200);
      const smsOver = solapiAt(32 * 1024 + 1);
      const over = await post('/v1/notify-webhooks/solapi', smsOver, smsHeaders(smsOver));
      expect(over.statusCode, over.payload).toBe(413);
      expect(over.headers['content-type']).toMatch(/^application\/problem\+json/);
    } finally {
      await svc.close();
    }
  }, 30_000);
});

/** 공개 웹훅 입구가 붙은 core-svc(메모리 저장소, 가짜 SNS 인증서·Solapi 비밀) */
function publicService(store: MemoryFanNotifyStore) {
  return createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      notify: {
        fanNotify: {
          store,
          mail: new FakeMailTransport(),
          push: new FakePushTransport(),
          recipients: new MemoryRecipientDirectory(),
          optOutKey: Buffer.alloc(32, 1).toString('base64url'),
          vapid: vapidKeys() as VapidConfig,
          providerEvents: {
            ses: { allowedTopicArn: TOPIC, certHost: 'sns.ap-northeast-2.amazonaws.com', certResolver: async () => PEM, now: () => NOW },
            sms: { secret: SIGNING_KEY, now: () => NOW },
          },
        },
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
}
