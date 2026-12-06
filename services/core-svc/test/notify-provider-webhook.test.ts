// F-06-6 GAT-250 C1~C7: SES(SNS)·Solapi 결과 웹훅의 서명 검증·HTTP 경로·사건 분류·지표.
// 실제 인증서·대행사에 닿지 않는다. SNS 인증서 해석기와 개인키는 이 파일이 그 자리에서 만든다.
// 정본: docs/features/notify.md §4.4·§10·§11, docs/review/plans/F-06-6.md §3.4.
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PlatformMetrics, createService } from '@peaket/platform';
import { describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  FakeMailTransport,
  FakePushTransport,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  ProviderEvents,
  ProviderEventsMetrics,
} from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';
import { vapidKeys } from './fan-notify-support.js';

const webhookUrl = new URL('../src/modules/notify/domain/provider-webhook.ts', import.meta.url).href;
const controllerUrl = new URL('../src/modules/notify/inbound/provider-events.controller.ts', import.meta.url).href;
const webhookPath = fileURLToPath(webhookUrl);
const controllerPath = fileURLToPath(controllerUrl);

type SnsMessage = {
  Type: string;
  MessageId: string;
  TopicArn: string;
  Subject?: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: '1' | '2';
  SigningCertURL: string;
  Signature: string;
  SubscribeURL?: string;
};
type SnsDeps = {
  allowedTopicArn: string;
  certHost: string;
  nowMs: number;
  maxAgeMs?: number;
  maxBytes?: number;
  certResolver: (url: string) => Promise<string>;
};
type ProviderEvent = { kind: string; providerMessageId: string | null };
type WebhookModule = {
  verifySnsNotification?: (rawBody: string, o: SnsDeps) => Promise<{ topicArn: string; message: unknown }>;
  sesEventOf?: (message: unknown) => ProviderEvent | null;
  verifyProviderWebhook?: (input: { rawBody: Buffer; signature: string | undefined; eventName?: string }, o: { secret: string; nowMs: number; toleranceMs?: number }) => void;
  solapiEventsOf?: (payload: unknown) => ProviderEvent[];
  PROVIDER_EVENTS_METRIC?: string;
  PROVIDER_EVENTS_LABELS?: readonly string[];
  PROVIDER_REJECTED_METRIC?: string;
  PROVIDER_REJECTED_LABELS?: readonly string[];
};
const load = async (): Promise<WebhookModule> => (await import(/* @vite-ignore */ webhookUrl)) as WebhookModule;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pub = publicKey.export({ format: 'pem', type: 'spki' }).toString();
const TOPIC = 'arn:aws:sns:ap-northeast-2:123456789012:peaket-notify-events';
const NOW = Date.parse('2026-11-28T05:01:00.000Z');
const WEBHOOK_SECRET = Buffer.alloc(32, 3).toString('base64url');
const WEBHOOK_SIGNING_KEY = createHash('sha1').update(WEBHOOK_SECRET, 'utf8').digest('hex');

const eventBody = {
  eventType: 'Complaint',
  mail: { messageId: 'ses-1', destination: ['fan@example.com'] },
  complaint: { complaintFeedbackType: 'abuse' },
};

const sns = (over: Partial<SnsMessage> = {}): SnsMessage => ({
  Type: 'Notification',
  MessageId: 'm-1',
  TopicArn: TOPIC,
  Subject: 'Amazon SES Email Event Notification',
  Message: JSON.stringify(eventBody),
  Timestamp: '2026-11-28T05:00:00.000Z',
  SignatureVersion: '2',
  SigningCertURL: 'https://sns.ap-northeast-2.amazonaws.com/SimpleNotificationService-test.pem',
  Signature: '',
  ...over,
});
const canonical = (m: SnsMessage): string => {
  const parts = ['Message', m.Message, 'MessageId', m.MessageId];
  if (m.Type === 'SubscriptionConfirmation') parts.push('SubscribeURL', m.SubscribeURL ?? '');
  else if (m.Subject !== undefined) parts.push('Subject', m.Subject);
  parts.push('Timestamp', m.Timestamp, 'TopicArn', m.TopicArn, 'Type', m.Type);
  return `${parts.join('\n')}\n`;
};
const signed = (over: Partial<SnsMessage> = {}): SnsMessage => {
  const m = sns(over);
  const algo = m.SignatureVersion === '1' ? 'RSA-SHA1' : 'RSA-SHA256';
  return { ...m, Signature: sign(algo, Buffer.from(canonical(m), 'utf8'), privateKey).toString('base64') };
};
const deps = (over: Partial<SnsDeps> = {}): SnsDeps => ({
  allowedTopicArn: TOPIC,
  certHost: 'sns.ap-northeast-2.amazonaws.com',
  nowMs: NOW,
  certResolver: async () => pub,
  ...over,
});
const codeOf = async (fn: () => Promise<unknown>): Promise<string> => {
  try {
    await fn();
    return 'none';
  } catch (e) {
    return e instanceof Error && 'code' in e && typeof e.code === 'string' ? e.code : e instanceof Error ? e.name : 'unknown';
  }
};
const solapiSignature = (raw: string, ts: string): string =>
  `t=${ts},v1=${createHmac('sha256', WEBHOOK_SIGNING_KEY).update(`${ts}.`).update(Buffer.from(raw, 'utf8')).digest('hex')}`;

describe('GAT-250 C 대행사 결과 웹훅', () => {
  test('GAT-250 C1 SNS 유효 서명을 await로 통과하고 HTTP ses·sms 경로가 맞으면 202, 틀린 서명은 401이다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    expect(existsSync(controllerPath)).toBe(true);
    if (!existsSync(webhookPath) || !existsSync(controllerPath)) return;
    const mod = await load();
    expect(typeof mod.verifySnsNotification).toBe('function');
    if (!mod.verifySnsNotification) return;

    const m = signed();
    const r = await mod.verifySnsNotification(JSON.stringify(m), deps());
    expect(r.topicArn).toBe(TOPIC);
    expect(r.message).toMatchObject({ eventType: 'Complaint', mail: { messageId: 'ses-1' } });

    const svc = await createService({
      name: 'core-svc',
      module: AppModule.register({
        memory: true,
        notify: {
          fanNotify: {
            store: new MemoryFanNotifyStore(),
            mail: new FakeMailTransport(),
            push: new FakePushTransport(),
            recipients: new MemoryRecipientDirectory(),
            optOutKey: Buffer.alloc(32, 1).toString('base64url'),
            vapid: vapidKeys(),
            providerEvents: {
              ses: { allowedTopicArn: TOPIC, certHost: 'sns.ap-northeast-2.amazonaws.com', certResolver: async () => pub, now: () => NOW },
              sms: { secret: WEBHOOK_SIGNING_KEY, now: () => NOW },
            },
          },
        },
      }),
      env: { PEAKET_ENV: 'ci' },
      logDestination: quiet(),
      adminAuthz: new FakeIdentity(),
    });
    try {
      const ses = await svc.http.inject({ method: 'POST', url: '/internal/v1/notify/provider-events/ses', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(signed()) });
      expect(ses.statusCode).toBe(202);
      const bad = await svc.http.inject({ method: 'POST', url: '/internal/v1/notify/provider-events/ses', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ ...signed(), Signature: 'AAAA' }) });
      expect(bad.statusCode).toBe(401);
      const raw = JSON.stringify([{ statusCode: '4000', messageId: 'sms-1' }]);
      const ts = String(Math.floor(NOW / 1000));
      const sms = await svc.http.inject({
        method: 'POST',
        url: '/internal/v1/notify/provider-events/sms',
        headers: { 'content-type': 'application/json', 'x-solapi-signature': solapiSignature(raw, ts), 'x-solapi-event-name': 'SINGLE-REPORT' },
        payload: raw,
      });
      expect(sms.statusCode).toBe(202);
    } finally {
      await svc.close();
    }
  }, 20_000);

  test('GAT-250 C2 서명·토픽·인증서 호스트·오래된/미래 시각을 거절하고 SHA-1도 받으며 나쁜 호스트는 해석기를 부르지 않는다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    if (!existsSync(webhookPath)) return;
    const mod = await load();
    if (!mod.verifySnsNotification) return;

    const valid = signed();
    const badSig = { ...valid, Signature: `${valid.Signature.slice(0, -4)}AAAA` };
    expect(await codeOf(() => mod.verifySnsNotification!(JSON.stringify(badSig), deps()))).toBe('SIGNATURE');

    const wrongTopic = signed({ TopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:other' });
    expect(await codeOf(() => mod.verifySnsNotification!(JSON.stringify(wrongTopic), deps()))).toBe('TOPIC');

    for (const url of [
      'http://sns.ap-northeast-2.amazonaws.com/SimpleNotificationService-test.pem',
      'https://evil.example/SimpleNotificationService-test.pem',
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-test.pem',
      'https://sns.ap-northeast-2.amazonaws.com/other.pem',
    ]) {
      const m = signed({ SigningCertURL: url });
      let resolverCalls = 0;
      const code = await codeOf(() =>
        mod.verifySnsNotification!(JSON.stringify(m), deps({ certResolver: async () => { resolverCalls += 1; return pub; } })),
      );
      expect(code, url).toBe('CERT_HOST');
      expect(resolverCalls, url).toBe(0);
    }

    const old = signed({ Timestamp: '2026-11-28T03:00:00.000Z' });
    expect(await codeOf(() => mod.verifySnsNotification!(JSON.stringify(old), deps()))).toBe('STALE');
    const future = signed({ Timestamp: '2026-11-28T05:10:00.000Z' });
    expect(await codeOf(() => mod.verifySnsNotification!(JSON.stringify(future), deps()))).toBe('STALE');

    const v1 = signed({ SignatureVersion: '1' });
    await expect(mod.verifySnsNotification(JSON.stringify(v1), deps())).resolves.toMatchObject({ topicArn: TOPIC });
  });

  test('GAT-250 C3 SNS 구독 확인은 종류별 canonical로 서명해도 자동 승인하지 않고 SubscribeURL을 부르지 않는다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    if (!existsSync(webhookPath)) return;
    const mod = await load();
    if (!mod.verifySnsNotification) return;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('fetch not allowed'); });
    try {
      const m = signed({ Type: 'SubscriptionConfirmation', Subject: undefined, SubscribeURL: 'https://sns.ap-northeast-2.amazonaws.com/confirm?x=1' });
      expect(await codeOf(() => mod.verifySnsNotification!(JSON.stringify(m), deps()))).toBe('SUBSCRIPTION_CONFIRMATION');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('GAT-250 C4 SES 사건은 eventType·notificationType을 읽고 받는 사람 주소를 남기지 않는다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    if (!existsSync(webhookPath)) return;
    const mod = await load();
    expect(typeof mod.sesEventOf).toBe('function');
    if (!mod.sesEventOf) return;

    expect(mod.sesEventOf(eventBody)).toEqual({ kind: 'COMPLAINT', providerMessageId: 'ses-1' });
    expect(mod.sesEventOf({ eventType: 'Bounce', mail: { messageId: 'ses-2', destination: ['fan@example.com'] } })).toMatchObject({ kind: 'BOUNCE', providerMessageId: 'ses-2' });
    expect(mod.sesEventOf({ eventType: 'Delivery', mail: { messageId: 'ses-3' } })).toMatchObject({ kind: 'DELIVERY' });
    expect(mod.sesEventOf({ notificationType: 'Complaint', mail: { messageId: 'ses-4' } })).toMatchObject({ kind: 'COMPLAINT' });
    expect(mod.sesEventOf({ eventType: 'Other', mail: { messageId: 'ses-5' } })).toBeNull();
    expect(JSON.stringify(mod.sesEventOf(eventBody))).not.toContain('fan@example.com');
  });

  test('GAT-250 C5 Solapi X-Solapi-Signature를 SHA1(secret) 키와 원문 본문으로 검증하고 변조·오래된 시각·모양 오류를 거절한다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    if (!existsSync(webhookPath)) return;
    const mod = await load();
    expect(typeof mod.verifyProviderWebhook).toBe('function');
    if (!mod.verifyProviderWebhook) return;

    const raw = JSON.stringify([{ statusCode: '4000', messageId: 'sms-1' }]);
    const ts = String(Math.floor(NOW / 1000));
    const good = solapiSignature(raw, ts);
    expect(() =>
      mod.verifyProviderWebhook!({ rawBody: Buffer.from(raw, 'utf8'), signature: good, eventName: 'SINGLE-REPORT' }, { secret: WEBHOOK_SIGNING_KEY, nowMs: NOW }),
    ).not.toThrow();
    const err = (() => {
      try {
        mod.verifyProviderWebhook!({ rawBody: Buffer.from(`${raw} `, 'utf8'), signature: good, eventName: 'SINGLE-REPORT' }, { secret: WEBHOOK_SIGNING_KEY, nowMs: NOW });
        return null;
      } catch (e) {
        return e;
      }
    })();
    expect(err).not.toBeNull();
    expect(String(err)).not.toContain(WEBHOOK_SECRET);
    expect(String(err)).not.toContain(WEBHOOK_SIGNING_KEY);
    expect(
      await codeOf(async () =>
        mod.verifyProviderWebhook!({ rawBody: Buffer.from(raw, 'utf8'), signature: good, eventName: 'SINGLE-REPORT' }, { secret: WEBHOOK_SIGNING_KEY, nowMs: NOW + 600_000 }),
      ),
    ).not.toBe('none');
    expect(
      await codeOf(async () => mod.verifyProviderWebhook!({ rawBody: Buffer.from(raw, 'utf8'), signature: undefined, eventName: 'SINGLE-REPORT' }, { secret: WEBHOOK_SIGNING_KEY, nowMs: NOW })),
    ).not.toBe('none');
    expect(
      await codeOf(async () =>
        mod.verifyProviderWebhook!({ rawBody: Buffer.from(raw, 'utf8'), signature: `t=${ts},v1=nope`, eventName: 'SINGLE-REPORT' }, { secret: WEBHOOK_SIGNING_KEY, nowMs: NOW }),
      ),
    ).not.toBe('none');
    expect(
      await codeOf(async () =>
        mod.verifyProviderWebhook!({ rawBody: Buffer.from(raw, 'utf8'), signature: good, eventName: 'GROUP-REPORT' }, { secret: WEBHOOK_SIGNING_KEY, nowMs: NOW }),
      ),
    ).toBe('MALFORMED');
  });

  test('W4CI5 ① 웹훅 검증이 저장 키를 그대로 HMAC-SHA256 키로 쓴다', async () => {
    const mod = await load();
    expect(typeof mod.verifyProviderWebhook).toBe('function');
    if (!mod.verifyProviderWebhook) return;
    // Solapi 규격(제공자 쪽): 원래 비밀 → SHA1 hex → HMAC-SHA256. 이 서명 만들기는 제공자 흉내라 sha1을 쓴다
    const original = randomBytes(32).toString('base64url');
    const stored = createHash('sha1').update(original, 'utf8').digest('hex');
    const raw = JSON.stringify([{ statusCode: '4000', messageId: 'sms-w4ci5' }]);
    const ts = String(Math.floor(NOW / 1000));
    const v1 = createHmac('sha256', stored).update(`${ts}.`).update(Buffer.from(raw, 'utf8')).digest('hex');
    const input = { rawBody: Buffer.from(raw, 'utf8'), signature: `t=${ts},v1=${v1}`, eventName: 'SINGLE-REPORT' };
    // 저장 값(SHA1 hex)을 주면 통과한다
    expect(await codeOf(async () => mod.verifyProviderWebhook!(input, { secret: stored, nowMs: NOW }))).toBe('none');
    // 원래 비밀을 주면 SIGNATURE 실패(검증기가 한 번 더 풀어 쓰지 않는다)
    expect(await codeOf(async () => mod.verifyProviderWebhook!(input, { secret: original, nowMs: NOW }))).toBe('SIGNATURE');
  });

  test('GAT-250 C6 Solapi SINGLE-REPORT 배열은 4000·5000만 분류하고 전화번호를 남기지 않는다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    if (!existsSync(webhookPath)) return;
    const mod = await load();
    expect(typeof mod.solapiEventsOf).toBe('function');
    if (!mod.solapiEventsOf) return;

    expect(mod.solapiEventsOf([{ statusCode: '4000', messageId: 'sms-1', to: '01099998888' }])).toEqual([{ kind: 'SMS_DELIVERED', providerMessageId: 'sms-1' }]);
    expect(mod.solapiEventsOf([{ statusCode: '5000', messageId: 'sms-2', to: '01099998888' }])).toEqual([{ kind: 'SMS_FAILED', providerMessageId: 'sms-2' }]);
    expect(mod.solapiEventsOf([{ statusCode: '3000', messageId: 'sms-3' }])).toEqual([]);
    expect(mod.solapiEventsOf({ statusCode: '4000', messageId: 'sms-4' })).toEqual([]);
    expect(JSON.stringify(mod.solapiEventsOf([{ statusCode: '4000', messageId: 'sms-1', to: '01099998888' }]))).not.toContain('01099998888');
  });

  test('GAT-250 C7 256KiB 경계·모양 오류를 거절하고 지표 이름·라벨에 개인정보가 없다', async () => {
    expect(existsSync(webhookPath)).toBe(true);
    if (!existsSync(webhookPath)) return;
    const mod = await load();
    if (!mod.verifySnsNotification) return;

    const over = signed({ Message: 'x'.repeat(256 * 1024 + 1) });
    let resolverCalls = 0;
    const code = await codeOf(() =>
      mod.verifySnsNotification!(JSON.stringify(over), deps({ certResolver: async () => { resolverCalls += 1; return pub; } })),
    );
    expect(code).toBe('TOO_LARGE');
    expect(resolverCalls).toBe(0);
    expect(await codeOf(() => mod.verifySnsNotification!('not-json', deps()))).toBe('MALFORMED');

    expect(mod.PROVIDER_EVENTS_METRIC).toBe('notify_provider_events_total');
    expect(mod.PROVIDER_EVENTS_LABELS).toEqual(['provider', 'kind', 'result']);
    expect(mod.PROVIDER_REJECTED_METRIC).toBe('notify_provider_webhook_rejected_total');
    expect(mod.PROVIDER_REJECTED_LABELS).toEqual(['provider', 'reason']);
    const labels = [...(mod.PROVIDER_EVENTS_LABELS ?? []), ...(mod.PROVIDER_REJECTED_LABELS ?? [])].join(',');
    for (const pii of ['account', 'email', 'phone', 'messageId', 'address']) expect(labels).not.toContain(pii);
  });

  test('N-T29 ⑦ 제공자 웹훅 사건 지표는 provider·kind·result만 달고 같은 사건을 다시 받아도 늘지 않는다', async () => {
    const registry = new PlatformMetrics('core-svc').registry;
    const metrics = new ProviderEventsMetrics();
    metrics.register(registry);
    const store = new MemoryFanNotifyStore();
    const events = new ProviderEvents({
      wiring: {
        ses: { allowedTopicArn: TOPIC, certHost: 'sns.ap-northeast-2.amazonaws.com', certResolver: async () => pub, now: () => NOW },
      },
      store,
      signals: metrics,
      clock: () => NOW,
    });

    const raw = JSON.stringify(signed());
    expect((await events.ses(raw, {})).accepted).toBe(true);
    // 같은 SNS MessageId다. 사건 표가 멱등이라 accepted는 한 번, duplicate가 한 번이다
    expect((await events.ses(raw, {})).accepted).toBe(true);
    const bad = JSON.stringify({ ...signed(), Signature: 'AAAA' });
    await expect(events.ses(bad, {})).rejects.toBeDefined();

    const json = await registry.getMetricsAsJSON();
    const eventRows = json.find((m) => m.name === 'notify_provider_events_total')?.values ?? [];
    expect(eventRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ labels: { provider: 'ses', kind: 'COMPLAINT', result: 'accepted' }, value: 1 }),
        expect.objectContaining({ labels: { provider: 'ses', kind: 'COMPLAINT', result: 'duplicate' }, value: 1 }),
      ]),
    );
    expect(eventRows).toHaveLength(2);
    expect(json.find((m) => m.name === 'notify_provider_event_orphan_total')?.values[0]?.value, '원장에 없는 첫 사건만 고아다').toBe(1);
    expect(
      json.find((m) => m.name === 'notify_provider_webhook_rejected_total')?.values,
      '틀린 서명은 거절 지표로 한 번 센다',
    ).toEqual([expect.objectContaining({ labels: { provider: 'ses', reason: 'SIGNATURE' }, value: 1 })]);
    expect(store.providerEvents).toHaveLength(1);

    // 라벨 이름·값에 계정·주소·번호·메시지 ID가 없다
    for (const m of json.filter((x) => x.name.startsWith('notify_provider_'))) {
      for (const row of m.values) {
        const labels = row.labels as Record<string, string>;
        for (const key of Object.keys(labels)) {
          for (const pii of ['account', 'email', 'phone', 'messageid', 'address']) expect(key.toLowerCase()).not.toContain(pii);
        }
        const text = JSON.stringify(row.labels);
        expect(text).not.toContain('fan@example.com');
        expect(text).not.toContain('010');
      }
    }
    expect(JSON.stringify(store.providerEvents)).not.toContain('fan@example.com');
  });
});
