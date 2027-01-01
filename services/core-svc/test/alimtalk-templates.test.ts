// 관제에서 '사용 중'으로 바꾼 알림톡 템플릿을 발송기가 쓴다(SCR-073, ADR-0394, ADR-0660, notify §4.12.4).
// ops-svc 응답의 모양은 ops-svc test/notification-template-mappings.http.test.ts가 고정한다. 여기서는 그 응답을 돌려주는 fetch만 바꾼다.
import { createExternalHttpClient, fakeClock, PlatformMetrics } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  AlimtalkTemplates,
  FakeMailTransport,
  FakePushTransport,
  FanNotificationWorker,
  HttpTemplateLedger,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotifyModule,
  PromNotifySignals,
  SolapiSmsTransport,
  smsProviderConfigFromEnv,
  type BookingNoticeReader,
  type BookingNoticeView,
  type NotificationJob,
} from '../src/modules/notify/index.js';
import { chooseFromLedger } from '../src/modules/notify/domain/alimtalk-template.js';
import { FAN_NOTICE_KINDS } from '../src/modules/notify/domain/fan-notify.js';
import type { SmsTransport } from '../src/modules/notify/domain/fan-notify-ports.js';
import { FAN_NOTIFY_SMS } from '../src/modules/notify/notify.module.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const KIND = 'BOOKING_CONFIRMED';
const iso = (ms: number) => new Date(ms).toISOString();

type Item = { kind: string; locale: string; version: number; providerTemplateId: string; status: 'ACTIVE' | 'RETIRED'; retiredAt: string | null };
const active = (version: number, id: string, kind = KIND): Item => ({ kind, locale: 'ko', version, providerTemplateId: id, status: 'ACTIVE', retiredAt: null });
const retired = (version: number, id: string, atMs: number): Item => ({ kind: KIND, locale: 'ko', version, providerTemplateId: id, status: 'RETIRED', retiredAt: iso(atMs) });
const ledger = (items: Item[], managed = [{ kind: KIND, locale: 'ko' }]) => ({ items, managed });

/** 진짜 발송기(워커·전송기·장부 읽기)에 바깥 응답 둘(ops-svc, Solapi)만 바꿔 끼운다 */
function setup(o: { defaults?: Record<string, string> } = {}) {
  const clock = fakeClock({ now: NOW });
  const ops: { answer: unknown; status: number; down: boolean; requests: { path: string; token: string | null }[] } = { answer: ledger([]), status: 200, down: false, requests: [] };
  const metrics = new PlatformMetrics('core-svc');
  const signals = new PromNotifySignals().register(metrics.registry);
  const logs: Record<string, unknown>[] = [];
  const client = createExternalHttpClient({
    provider: 'ops-svc',
    baseUrl: 'http://ops-svc.test',
    timeoutCapMs: 2_000,
    fetch: async (url, init) => {
      ops.requests.push({ path: new URL(String(url)).pathname, token: new Headers(init?.headers).get('x-peaket-internal-token') });
      if (ops.down) throw new Error('connect ECONNREFUSED');
      return new Response(JSON.stringify(ops.answer), { status: ops.status, headers: { 'content-type': 'application/json' } });
    },
  });
  const defaults = o.defaults ?? {};
  const chooser = new AlimtalkTemplates({ ledger: new HttpTemplateLedger(client, 'internal-token'), defaults, clock, signals, log: (line) => logs.push(line) });
  const messages: { to: string; text?: string; kakaoOptions?: { templateId: string } }[] = [];
  const sms = new SolapiSmsTransport({
    apiKey: 'k',
    apiSecret: 's',
    senderNumber: '0212345678',
    clock: () => clock.now(),
    alimtalk: { pfId: 'pf', templates: defaults, chooser },
    fetch: async (_url, init) => {
      const [message] = (JSON.parse(init.body) as { messages: typeof messages }).messages;
      messages.push(message!);
      return { status: 200, text: async () => JSON.stringify({ messageList: [{ messageId: `m-${messages.length}`, statusCode: '2000', type: message!.kakaoOptions ? 'ATA' : 'SMS' }] }) };
    },
  });
  const store = new MemoryFanNotifyStore();
  const notice: BookingNoticeView = { bookingNo: '2026123000001', status: 'CONFIRMED', noticeAllowed: true, phoneE164: '+821012345678', eventId: randomUUID(), tierIds: ['R'], amount: 154_000, items: [{ tierId: 'R', count: 1 }] };
  const noticeReader: BookingNoticeReader = { get: async () => notice };
  const worker = new FanNotificationWorker({ store, mail: new FakeMailTransport(), push: new FakePushTransport(), sms, recipients: new MemoryRecipientDirectory(), clock, optOutKey: OPTOUT_KEY, noticeReader, signals });

  /** 예매 확정 알림톡 작업 하나를 createdAtMs에 만들어진 것으로 넣는다 */
  const enqueue = async (createdAtMs = clock.now()) => {
    const orderId = randomUUID();
    const accountId = randomUUID();
    const job: NotificationJob = {
      dedupKey: `${KIND}:${orderId}:CONFIRMED:${accountId}:ALIMTALK`,
      kind: KIND,
      targetId: orderId,
      accountId,
      channel: 'ALIMTALK',
      requestedChannel: 'ALIMTALK',
      vars: { productionName: '겨울 콘서트', eventStartsAt: '2026-12-31T19:30:00+09:00', venueName: '피켓홀', seatSummary: 'R석 1매', amount: 154_000, bookingNoLast4: '0001', orderId },
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: new Date(createdAtMs),
      leaseUntil: null,
      // 이메일 문안의 판이다. 알림톡 장부의 판과 다른 값이라 장부에서 템플릿을 고르는 데 쓰면 안 된다
      templateVersion: 'v2',
      createdAt: new Date(createdAtMs),
      expiresAt: new Date(createdAtMs + 24 * HOUR),
    };
    await store.enqueue(job, new Date(createdAtMs));
    return job.dedupKey;
  };
  const send = async (createdAtMs?: number) => {
    const key = await enqueue(createdAtMs);
    await worker.processDue(new Date(clock.now()));
    return key;
  };
  const sentTemplates = () => messages.map((m) => m.kakaoOptions?.templateId ?? 'SMS');
  const deliveryOf = (key: string) => store.deliveries.find((d) => d.dedupKey === key);
  const metric = async (name: string) => (await metrics.registry.metrics()).split('\n').filter((l) => l.startsWith(`${name}{`) && !l.endsWith(' 0'));
  return { clock, ops, logs, worker, enqueue, send, sentTemplates, deliveryOf, metric };
}

describe('알림톡 템플릿을 관제 장부에서 고른다', () => {
  test('N-T36 ㉖ 사용 중 버전을 바꾸면 1분 안에 새 발송이 그 템플릿 번호로 나가고 발송 기록에 그 버전이 남는다', async () => {
    const t = setup();
    t.ops.answer = ledger([active(1, 'tpl-1')]);
    const first = await t.send();
    expect(t.ops.requests).toEqual([{ path: '/internal/v1/notification-template-mappings', token: 'internal-token' }]);

    t.clock.advance(59_000);
    t.ops.answer = ledger([retired(1, 'tpl-1', NOW + 59_000), active(3, 'tpl-3')]);
    await t.send();
    expect(t.sentTemplates()).toEqual(['tpl-1', 'tpl-1']);
    expect(t.ops.requests).toHaveLength(1);

    t.clock.advance(1_000);
    const third = await t.send();
    expect(t.sentTemplates()).toEqual(['tpl-1', 'tpl-1', 'tpl-3']);
    expect(t.ops.requests).toHaveLength(2);
    expect([t.deliveryOf(first)?.templateVersion, t.deliveryOf(third)?.templateVersion]).toEqual(['v1', 'v3']);
  });

  test('N-T36 ㉗ 바꾸기 전에 만들어진 작업은 그때 쓰던 번호로 나간다', async () => {
    const t = setup();
    t.ops.answer = ledger([retired(1, 'tpl-1', NOW - 2 * HOUR), retired(2, 'tpl-2', NOW - HOUR), active(3, 'tpl-3')]);
    await t.send(NOW - 3 * HOUR);
    await t.send(NOW - 90 * MIN);
    await t.send(NOW - 30 * MIN);
    expect(t.sentTemplates()).toEqual(['tpl-1', 'tpl-2', 'tpl-3']);
  });

  test('N-T36 ㉘ 장부에서 멈춘 종류는 서버 설정에 번호가 남아 있어도 알림톡을 보내지 않고 문자로 간다', async () => {
    const t = setup({ defaults: { [`${KIND}:ko:v2`]: 'tpl-env' } });
    t.ops.answer = ledger([]);
    const key = await t.send();
    expect(t.sentTemplates()).toEqual([]);
    expect(t.deliveryOf(key)?.status).toBe('DEAD');
    expect(await t.metric('notify_template_fallback_total')).toEqual([expect.stringMatching(/reason="no_active"[^}]*\} 1$/)]);

    await t.worker.processDue(new Date(t.clock.now()));
    expect(t.sentTemplates()).toEqual(['SMS']);
    expect(await t.metric('notify_template_mapping_mismatch_total')).toEqual([expect.stringMatching(/kind="BOOKING_CONFIRMED",locale="ko",reason="stopped"[^}]*\} 1$/)]);
  });

  test('N-T36 ㉙ 장부가 이 종류를 활성한 적이 없으면 서버 설정의 번호를 쓴다', async () => {
    const t = setup({ defaults: { [`${KIND}:ko:v2`]: 'tpl-env' } });
    t.ops.answer = ledger([active(1, 'tpl-cancel', 'EVENT_CANCELLATION_CONFIRMED')], [{ kind: 'EVENT_CANCELLATION_CONFIRMED', locale: 'ko' }]);
    const key = await t.send();
    expect(t.sentTemplates()).toEqual(['tpl-env']);
    expect(t.deliveryOf(key)?.templateVersion).toBe('v2');
  });

  test('N-T36 ㉚ 장부와 서버 설정의 번호가 다르면 장부가 이기고 불일치를 한 번만 센다', async () => {
    const t = setup({ defaults: { [`${KIND}:ko:v2`]: 'tpl-env' } });
    t.ops.answer = ledger([active(1, 'tpl-1')]);
    await t.send();
    await t.send();
    expect(t.sentTemplates()).toEqual(['tpl-1', 'tpl-1']);
    expect(await t.metric('notify_template_mapping_mismatch_total')).toEqual([expect.stringMatching(/kind="BOOKING_CONFIRMED",locale="ko",reason="different"[^}]*\} 1$/)]);
  });
});

describe('알림톡 템플릿 장부를 읽지 못할 때', () => {
  test('N-T36 ㉛ 앞서 읽은 값으로 계속 보내고 10초 뒤 다시 읽는다. 로그는 끊길 때와 돌아올 때만 남긴다', async () => {
    const t = setup({ defaults: { [`${KIND}:ko:v2`]: 'tpl-env' } });
    t.ops.answer = ledger([active(1, 'tpl-1')]);
    await t.send();
    t.ops.down = true;
    t.clock.advance(MIN);
    await t.send();
    t.clock.advance(9_999);
    await t.send();
    expect(t.ops.requests).toHaveLength(2);
    t.clock.advance(1);
    await t.send();
    expect(t.ops.requests).toHaveLength(3);
    expect(t.sentTemplates()).toEqual(['tpl-1', 'tpl-1', 'tpl-1', 'tpl-1']);

    t.ops.down = false;
    t.ops.answer = ledger([active(3, 'tpl-3')]);
    t.clock.advance(10_000);
    await t.send();
    expect(t.sentTemplates().at(-1)).toBe('tpl-3');
    expect(t.logs.map((l) => [l.level, l.kind])).toEqual([
      ['warn', 'notify-template-ledger-unreadable'],
      ['info', 'notify-template-ledger-recovered'],
    ]);
  });

  test('N-T36 ㉛-b 앞서 읽은 값이라도 내려온 지 24시간이 지난 번호는 고르지 않는다', () => {
    const at = NOW - 24 * HOUR;
    const read = { items: [{ kind: KIND, locale: 'ko', version: 1, providerTemplateId: 'tpl-1', status: 'RETIRED' as const, retiredAtMs: at }], managed: [{ kind: KIND, locale: 'ko' }] };
    const request = { kind: KIND, locale: 'ko', queuedAtMs: at - MIN };
    expect(chooseFromLedger(read, request, NOW - 1)).toMatchObject({ from: 'retired', mapping: { providerTemplateId: 'tpl-1' } });
    expect(chooseFromLedger(read, request, NOW)).toEqual({ from: 'stopped' });
  });

  test.each([
    ['연결 실패', { down: true }],
    ['503', { status: 503 }],
    ['403', { status: 403 }],
    ['칸이 빠진 답', { answer: { items: [{ kind: KIND }], managed: [] } }],
  ])('N-T36 ㉜ 한 번도 읽지 못했으면 서버 설정의 번호로 보낸다: %s', async (_name, failure) => {
    const t = setup({ defaults: { [`${KIND}:ko:v2`]: 'tpl-env' } });
    Object.assign(t.ops, failure);
    await t.send();
    expect(t.sentTemplates()).toEqual(['tpl-env']);
  });

  test('N-T36 ㉝ 읽지도 못했고 서버 설정도 없으면 문자로 보낸다', async () => {
    const t = setup();
    t.ops.down = true;
    await t.send();
    await t.worker.processDue(new Date(t.clock.now()));
    expect(t.sentTemplates()).toEqual(['SMS']);
    expect(await t.metric('notify_template_fallback_total')).toEqual([expect.stringMatching(/reason="no_active"[^}]*\} 1$/)]);
  });

  test('N-T36 ㉞ 한꺼번에 몰린 발송은 장부를 한 번만 읽는다', async () => {
    const t = setup();
    t.ops.answer = ledger([active(1, 'tpl-1')]);
    for (let i = 0; i < 5; i += 1) await t.enqueue();
    await t.worker.processDue(new Date(t.clock.now()));
    expect(t.sentTemplates()).toEqual(Array.from({ length: 5 }, () => 'tpl-1'));
    expect(t.ops.requests).toHaveLength(1);
  });
});

describe('알림톡 템플릿 설정과 이름', () => {
  afterEach(() => vi.unstubAllGlobals());
  const SOLAPI = {
    PEAKET_NOTIFY_SMS_PROVIDER: 'solapi',
    PEAKET_SOLAPI_API_KEY: 'k',
    PEAKET_SOLAPI_API_SECRET: 's',
    PEAKET_SOLAPI_SENDER_NUMBER: '0212345678',
    PEAKET_NOTIFY_SMS_RATE_PER_SEC: '5',
    PEAKET_NOTIFY_SMS_WEBHOOK_SECRET: 'a'.repeat(40),
    PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'solapi',
    PEAKET_SOLAPI_CHANNEL_ID: 'pf',
  };

  test('N-T36 ㉟ 관제 장부를 읽을 주소와 토큰이 있으면 서버 설정의 번호는 없어도 된다', () => {
    const wired = { ...SOLAPI, PEAKET_OPS_HTTP_URL: 'http://ops-svc.test', PEAKET_INTERNAL_TOKEN: 't' };
    expect(smsProviderConfigFromEnv(wired)).toMatchObject({ alimtalk: { pfId: 'pf', templates: {} } });
    expect(() => smsProviderConfigFromEnv({ ...wired, PEAKET_INTERNAL_TOKEN: '' })).toThrow(/템플릿/);
  });

  test('N-T36 ㊱ 서비스가 뜰 때 만든 전송기도 관제 장부의 번호로 보낸다', async () => {
    const bodies: { messages: { kakaoOptions?: { templateId: string } }[] }[] = [];
    vi.stubGlobal('fetch', async (url: URL | string, init?: RequestInit) => {
      if (new URL(String(url)).host === 'ops-svc.test') return Response.json(ledger([active(4, 'tpl-4')]));
      bodies.push(JSON.parse(String(init?.body)) as (typeof bodies)[number]);
      return Response.json({ messageList: [{ messageId: 'm-1', statusCode: '2000', type: 'ATA' }] });
    });
    const env = {
      ...SOLAPI,
      PEAKET_ENV: 'ci',
      PEAKET_NOTIFY_TEST_ALLOWLIST: '01012345678',
      PEAKET_SOLAPI_BASE_URL: 'http://solapi.test/messages/v4/send-many/detail',
      PEAKET_SOLAPI_TEMPLATE_IDS: `${KIND}:ko:v2=tpl-env`,
      PEAKET_OPS_HTTP_URL: 'http://ops-svc.test',
      PEAKET_INTERNAL_TOKEN: 't',
    };
    const providers = NotifyModule.register({ storage: 'memory', env }).providers ?? [];
    const provider = providers.find((p): p is { provide: symbol; useValue: SmsTransport } => typeof p === 'object' && 'useValue' in p && p.provide === FAN_NOTIFY_SMS);
    const sent = await provider!.useValue.send({ to: '+821012345678', body: '본문', messageKey: 'k', kind: KIND, templateVersion: 'v2', locale: 'ko', queuedAtMs: NOW });
    expect(sent).toEqual({ providerMessageId: 'm-1', channel: 'ALIMTALK', templateVersion: 'v4' });
    expect(bodies.map((b) => b.messages[0]?.kakaoOptions?.templateId)).toEqual(['tpl-4']);
  });

  test('N-T35 ⑩ 장부에 등록할 수 있는 종류(ops-svc 카탈로그)는 모두 발송기가 아는 이름이다', () => {
    expect(FAN_NOTICE_KINDS).toEqual(expect.arrayContaining(['BOOKING_CONFIRMED', 'EVENT_CANCELLATION_CONFIRMED', 'TICKET_EXCHANGED_TO_PAPER']));
  });
});
