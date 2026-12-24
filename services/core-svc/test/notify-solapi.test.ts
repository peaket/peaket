// F-06-9 N-T26: 예매 확정 알림톡·문자(성공·카카오 미가입 대체·번호 조회 지연·번호 없음·중복).
// 대행사는 지역 HTTP 서버와 가짜 transport로만 흉내 낸다. 실제 Solapi·SMS를 부르지 않는다.
// 정본: docs/features/notify.md §4.8·§4.10.2, docs/review/plans/F-06-9.md 1~3.
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationIntake,
  NotifyBudgetGuard,
  PromNotifySignals,
  SmsTransportError,
  SolapiSmsTransport,
  bookingSmsBodyOf,
  bookingTemplateVariables,
  smsByteLength,
  solapiTemplateRejectCodesFromEnv,
  subscriptionKeyOf,
  type BookingNoticeCatalog,
  type BookingNoticeView,
  type NotificationJob,
  type NotifyUsageLedger,
  type NotifyUsageSnapshot,
  type Recipient,
  type VapidConfig,
} from '../src/modules/notify/index.js';
import { TemplateLinkCheck } from '../src/modules/notify/adapters/template-link-check.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const EVENT = '0190f3a1-7c2e-7c00-8000-0000000000c9';
const CATALOG: BookingNoticeCatalog = {
  productionName: '겨울 콘서트',
  venueName: '피켓홀',
  eventStartsAt: '2026-12-24T19:30:00+09:00',
  tierNames: { R: 'R석', S: 'S석' },
  seller: {
    legalName: '(주)겨울공연',
    representative: '김대표',
    address: '서울특별시 중구 세종대로 1',
    phone: '02-1234-5678',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
  },
};

function noticeOf(over: Partial<BookingNoticeView> = {}): BookingNoticeView {
  return {
    bookingNo: '2026122400001',
    status: 'CONFIRMED',
    noticeAllowed: true,
    phoneE164: '+821012345678',
    eventId: EVENT,
    tierIds: ['R', 'S'],
    amount: 308_000,
    items: [
      { tierId: 'R', count: 2 },
      { tierId: 'S', count: 1 },
    ],
    ...over,
  };
}

function setup(o: { phone?: string | null; getPhoneFails?: boolean; subscriptions?: number; budgetExhausted?: boolean; budgetGuard?: { budgetExhausted(): boolean } } = {}) {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const push = new FakePushTransport();
  const sms = new FakeSmsTransport();
  const recipients = new MemoryRecipientDirectory();
  const accountId = randomUUID();
  const orderId = randomUUID();
  const eventKey = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test' } satisfies Recipient);

  const fixed = noticeOf(o.phone === undefined ? {} : { phoneE164: o.phone });
  const noticeReader = {
    calls: [] as string[],
    async get(id: string) {
      this.calls.push(id);
      return fixed;
    },
    ...(o.getPhoneFails
      ? {
          async getPhone(): Promise<string | null> {
            throw new Error('purchase notice-view timeout');
          },
        }
      : {
          async getPhone(): Promise<string | null> {
            return o.phone === undefined ? fixed.phoneE164 : o.phone;
          },
        }),
  };
  const catalog = { calls: [] as { eventId: string; tierIds: readonly string[] }[], async getBookingNotice(eventId: string, tierIds: readonly string[]) { this.calls.push({ eventId, tierIds }); return CATALOG; } };
  const textSkipped: string[] = [];
  const templateFallbacks: string[] = [];
  const rejects: string[] = [];
  const signals = {
    suppressed: () => undefined,
    textSkipped: (r: string) => textSkipped.push(r),
    alimtalkResponse: () => undefined,
    smsFallback: () => undefined,
    templateFallback: (r: string) => templateFallbacks.push(r),
    cost: () => undefined,
    solapiReject: (kind: 'template' | 'ip' | 'balance') => rejects.push(kind),
    budgetExhausted: () => o.budgetGuard?.budgetExhausted() ?? o.budgetExhausted ?? false,
  };
  for (let i = 0; i < (o.subscriptions ?? 1); i += 1) {
    const kp = pushKeyPair();
    const id = randomUUID();
    const endpoint = `https://fcm.googleapis.com/send/${randomUUID()}`;
    store.push.set(id, { id, accountId, endpoint, endpointHash: subscriptionKeyOf(endpoint), service: 'FCM', p256dh: kp.p256dh, auth: kp.auth, expiresAt: null, boundAt: new Date(NOW), createdAt: new Date(NOW) });
  }
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY, noticeReader, catalog, signals } as never);
  const worker = new FanNotificationWorker({
    store,
    mail,
    push,
    sms,
    recipients,
    clock,
    optOutKey: OPTOUT_KEY,
    vapid: vapidKeys() as VapidConfig,
    noticeReader,
    catalog,
    signals,
    publicOrigin: 'https://peaket.example',
  } as never);
  const event = { type: 'CONFIRMED', eventKey, orderId, eventId: EVENT, accountId, occurredAtMs: NOW, amount: 308_000, items: [{ tierId: 'R' }, { tierId: 'R' }, { tierId: 'S' }] };
  return { clock, store, mail, push, sms, recipients, accountId, orderId, noticeReader, catalog, signals, textSkipped, templateFallbacks, rejects, intake, worker, event, fixed };
}

function alimtalkJob(store: MemoryFanNotifyStore, orderId: string, accountId: string): NotificationJob {
  const key = `BOOKING_CONFIRMED:${orderId}:CONFIRMED:${accountId}:ALIMTALK`;
  return store.jobs.get(key)!;
}

describe('F-06-9 N-T26 예매 확정 알림톡·문자', () => {
  test('N-T26 ① 알림톡 한 번, 문자 0건이고 템플릿 변수는 공연명·회차 일시뿐이다', async () => {
    const t = setup();
    expect(await t.intake.bookingConfirmed(t.event)).toEqual({ created: 3, duplicate: 0 });
    const job = alimtalkJob(t.store, t.orderId, t.accountId);
    expect(job.channel).toBe('ALIMTALK');
    expect(job.vars).not.toHaveProperty('phone');
    expect(Object.keys(job.vars).sort()).toEqual(['amount', 'bookingNoLast4', 'eventStartsAt', 'orderId', 'productionName', 'seatSummary', 'venueName']);

    const run = await t.worker.processDue(new Date(NOW + 1_000));
    expect(run).toMatchObject({ attempted: 3, sent: 3, failed: 0, dead: 0 });
    expect(t.sms.sent).toHaveLength(1);
    expect(t.sms.sent![0]).toMatchObject({ kind: 'BOOKING_CONFIRMED', templateVariables: { 공연명: '겨울 콘서트', 회차일시: '2026-12-24 19:30' } });
    const delivery = t.store.deliveries.find((d) => d.dedupKey.endsWith(':ALIMTALK'))!;
    expect(delivery).toMatchObject({ channel: 'ALIMTALK', requestedChannel: 'ALIMTALK', status: 'SENT' });
    expect(t.store.deliveries.filter((d) => d.channel === 'SMS' || d.channel === 'ALIMTALK')).toHaveLength(1);
  });

  test('N-T26 ② 카카오 미가입이면 같은 요청에서 문자 한 번으로 대체되고 알림톡·문자가 둘 다 가지 않는다', async () => {
    const t = setup();
    await t.intake.bookingConfirmed(t.event);
    t.sms.results!.push({ channel: 'SMS', providerMessageId: 'solapi-sms-1' });
    const run = await t.worker.processDue(new Date(NOW + 1_000));
    expect(run).toMatchObject({ attempted: 3, sent: 3 });
    expect(t.sms.sent).toHaveLength(1);
    const body = t.sms.sent![0]!.body;
    // 문자 대체 본문은 90바이트를 목표로 하고 넘으면 LMS다. 좌석·금액·예매번호·링크·개인정보가 없다
    expect(smsByteLength(body)).toBeGreaterThan(0);
    expect(smsByteLength(body)).toBeLessThanOrEqual(120);
    for (const forbidden of ['R석', '308,000', '2026122400001', '0001', 'http', '/my/', '01012345678']) expect(body).not.toContain(forbidden);
    expect(body).toContain('겨울 콘서트');
    const text = t.store.deliveries.filter((d) => d.dedupKey.endsWith(':ALIMTALK'));
    expect(text).toHaveLength(1);
    expect(text[0]).toMatchObject({ channel: 'SMS', requestedChannel: 'ALIMTALK' });
    expect(text[0]!.providerMessageId).toBe('solapi-sms-1');
    expect(t.store.deliveries.filter((d) => d.dedupKey.endsWith(':SMS'))).toHaveLength(0);
  });

  test('N-T36 ㉒ 활성 알림톡 판이 없으면 알림톡을 건너뛰고 notify_template_fallback_total{reason=no_active}·문자 대체로 간다', async () => {
    const t = setup();
    await t.intake.bookingConfirmed(t.event);
    // SolapiSmsTransport가 설정에 그 종류의 템플릿 ID가 없을 때 내는 오류와 같은 모양이다
    t.sms.fail!.push(new SmsTransportError('PERMANENT', 'template-missing: BOOKING_CONFIRMED', 400, undefined, 'template-missing'));
    const run = await t.worker.processDue(new Date(NOW + 1_000));
    expect(run).toMatchObject({ attempted: 3, sent: 2, dead: 1 });
    expect(t.templateFallbacks).toEqual(['no_active']);
    // 알림톡 판이 없어도 같은 예매의 문자 대체 작업이 하나 만들어져 다음 바퀴에 나간다
    expect([...t.store.jobs.keys()].some((k) => k.endsWith(':SMS'))).toBe(true);
    expect(t.store.deliveries.filter((d) => d.dedupKey.endsWith(':ALIMTALK'))).toHaveLength(1);
    expect(t.store.deliveries.find((d) => d.dedupKey.endsWith(':ALIMTALK'))?.status).toBe('DEAD');
  });

  test('N-T36 ㉒-b 대체 지표는 계정·번호 없이 reason 라벨만 쓴다', async () => {
    const registry = new PlatformMetrics('core-svc').registry;
    const signals = new PromNotifySignals();
    signals.register(registry);
    signals.templateFallback('no_active');
    const line = (await registry.metrics()).split('\n').find((l) => l.startsWith('notify_template_fallback_total{'));
    expect(line).toContain('notify_template_fallback_total{reason="no_active"} 1');
  });

  test('N-T26 ③ 번호 조회가 늦거나 실패하면 알림톡 작업만 다시 하고 이메일·웹 푸시는 그대로 간다', async () => {
    const t = setup({ getPhoneFails: true });
    await t.intake.bookingConfirmed(t.event);
    const first = await t.worker.processDue(new Date(NOW + 1_000));
    expect(t.mail.sent).toHaveLength(1);
    expect(t.push.sent).toHaveLength(1);
    expect(first).toMatchObject({ attempted: 3, sent: 2, retrying: 1 });
    expect(alimtalkJob(t.store, t.orderId, t.accountId)).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(t.store.deliveries.filter((d) => d.dedupKey.endsWith(':ALIMTALK'))).toHaveLength(0);

    // 다음 바퀴에는 번호가 다시 보인다
    (t.noticeReader as unknown as { getPhone: () => Promise<string | null> }).getPhone = async () => '+821012345678';
    const next = await t.worker.processDue(new Date(NOW + 61_000));
    expect(next.sent).toBe(1);
    expect(t.sms.sent).toHaveLength(1);
  });

  test('N-T26 ④ 번호가 비어 있으면 알림톡·문자만 건너뛰고 notify_text_skipped_total{reason=no_phone}을 센다', async () => {
    const t = setup({ phone: null });
    await t.intake.bookingConfirmed(t.event);
    const run = await t.worker.processDue(new Date(NOW + 1_000));
    expect(run).toMatchObject({ attempted: 3, sent: 2, suppressed: 1 });
    expect(t.mail.sent).toHaveLength(1);
    expect(t.push.sent).toHaveLength(1);
    expect(t.sms.sent).toHaveLength(0);
    expect(t.textSkipped).toEqual(['no_phone']);
    expect(t.store.jobs.has(`BOOKING_CONFIRMED:${t.orderId}:CONFIRMED:${t.accountId}:ALIMTALK`)).toBe(false);
  });

  test('N-T26 ⑤ 같은 CONFIRMED 사건을 두 번 넣어도 알림톡·문자·이메일·푸시가 채널마다 한 번이다', async () => {
    const t = setup({ subscriptions: 1 });
    expect(await t.intake.bookingConfirmed(t.event)).toEqual({ created: 3, duplicate: 0 });
    expect(await t.intake.bookingConfirmed({ ...t.event, eventKey: randomUUID() })).toEqual({ created: 0, duplicate: 3 });
    await t.worker.processDue(new Date(NOW + 1_000));
    expect(t.mail.sent).toHaveLength(1);
    expect(t.push.sent).toHaveLength(1);
    expect(t.sms.sent).toHaveLength(1);
    expect(t.store.deliveries.filter((d) => d.dedupKey.endsWith(':ALIMTALK'))).toHaveLength(1);
    expect(t.store.deliveries.filter((d) => d.dedupKey.endsWith(':EMAIL'))).toHaveLength(1);
    expect(t.store.deliveries.filter((d) => d.dedupKey.includes(':WEB_PUSH:'))).toHaveLength(1);
    // 작업·기록에 번호 원문이 없다
    expect(JSON.stringify([...t.store.jobs.values()])).not.toContain('01012345678');
    expect(JSON.stringify(t.store.deliveries)).not.toContain('01012345678');
  });

  test('N-T32 ⑥·⑦ 원장 예산이 100%면 예매 확인서 이메일·웹 푸시는 계속 가고 SMS 대체만 멈춘다', async () => {
    // 파드 메모리 누적이 아니라 알림 원장의 KST 이번 달 SENT 배송을 센다(notify §4.10.4)
    const snapshot: NotifyUsageSnapshot = {
      monthByChannel: { SMS: 1 },
      emailUtcDay: 0,
      email24h: 0,
      textKstDay: 1,
      sesBounce24h: 0,
      sesComplaint24h: 0,
    };
    const ledger: NotifyUsageLedger = { async read() { return snapshot; } };
    const registry = new PlatformMetrics('core-svc').registry;
    const notifySignals = new PromNotifySignals({ clock: () => NOW });
    notifySignals.register(registry);
    const guard = new NotifyBudgetGuard({ ledger, monthlyBudgetKrw: 10, clock: () => NOW, signals: notifySignals });
    await guard.refresh();
    expect(guard.budgetExhausted()).toBe(true);
    const ratio = (await registry.getMetricsAsJSON()).find((m) => m.name === 'notify_budget_ratio')?.values[0]?.value;
    expect(ratio).toBeGreaterThanOrEqual(1);

    const t = setup({ budgetGuard: guard });
    await t.intake.bookingConfirmed(t.event);
    // 알림톡 영구 실패에 예산이 바닥나면 같은 요청 대체도, 새 문자 작업도 만들지 않는다
    t.sms.fail!.push(new SmsTransportError('PERMANENT', 'kakao-not-joined'));
    const run = await t.worker.processDue(new Date(NOW + 1_000));
    expect(t.mail.sent).toHaveLength(1);
    expect(t.push.sent).toHaveLength(1);
    expect(t.sms.sent).toHaveLength(0);
    expect(run).toMatchObject({ attempted: 3, sent: 2, dead: 1 });
    expect([...t.store.jobs.keys()].some((k) => k.endsWith(':SMS'))).toBe(false);
    expect(t.rejects).toEqual([]);

    // 예산이 바닥난 뒤 남아 있던 문자 대체 작업은 보내지 않고 reason=budget으로 센다(계획 §4.3)
    const fallbackKey = `BOOKING_CONFIRMED:${t.orderId}:CONFIRMED:${t.accountId}:SMS`;
    expect(
      await t.store.enqueue(
        {
          dedupKey: fallbackKey,
          kind: 'BOOKING_CONFIRMED',
          targetId: t.orderId,
          accountId: t.accountId,
          channel: 'SMS',
          requestedChannel: 'SMS',
          vars: {},
          status: 'PENDING',
          attempts: 0,
          nextAttemptAt: new Date(NOW),
          leaseUntil: null,
          expiresAt: new Date(NOW + 24 * 60 * 60 * 1_000),
          createdAt: new Date(NOW),
        },
        new Date(NOW),
      ),
    ).toEqual({ created: true });
    expect(await t.worker.processDue(new Date(NOW + 2_000))).toMatchObject({ attempted: 1, suppressed: 1 });
    expect(t.textSkipped).toEqual(['budget']);
    expect(t.store.jobs.has(fallbackKey)).toBe(false);
  });

  test('N-T32 ⑨ Solapi 전송기는 403을 허용 IP 거절로, 표에 있는 실패 코드를 템플릿 반려로만 분류한다', async () => {
    const message = {
      to: '+821012345678',
      body: '피켓 알림',
      messageKey: 'BOOKING_CONFIRMED:o:a:ALIMTALK',
      kind: 'BOOKING_CONFIRMED',
      templateVersion: 'v1',
      locale: 'ko' as const,
    };
    const base = { apiKey: 'local-key', apiSecret: 'local-secret', senderNumber: '0215440000' } as const;
    const alimtalk = { pfId: 'pf-local', templates: { 'BOOKING_CONFIRMED:ko:v1': 'tpl-booking' } };

    const forbidden = await new SolapiSmsTransport({
      ...base,
      alimtalk,
      fetch: async () => ({ status: 403, headers: {}, text: async () => '' }),
    })
      .send(message)
      .catch((e: unknown) => e);
    expect(forbidden).toMatchObject({ status: 403, providerReject: 'ip' });

    const template = await new SolapiSmsTransport({
      ...base,
      alimtalk,
      templateRejectCodes: solapiTemplateRejectCodesFromEnv({ PEAKET_SOLAPI_TEMPLATE_REJECT_CODES: '1030' }),
      fetch: async () => ({ status: 200, headers: {}, text: async () => JSON.stringify({ messageList: [{ messageId: 'tpl-1', statusCode: '1030', type: 'ATA' }] }) }),
    })
      .send(message)
      .catch((e: unknown) => e);
    expect(template).toMatchObject({ providerReject: 'template' });

    const unknown = await new SolapiSmsTransport({
      ...base,
      alimtalk,
      templateRejectCodes: solapiTemplateRejectCodesFromEnv({ PEAKET_SOLAPI_TEMPLATE_REJECT_CODES: '1030' }),
      fetch: async () => ({ status: 200, headers: {}, text: async () => JSON.stringify({ messageList: [{ messageId: 'tpl-2', statusCode: '1999', type: 'ATA' }] }) }),
    })
      .send(message)
      .catch((e: unknown) => e);
    expect(unknown).toBeInstanceOf(SmsTransportError);
    expect((unknown as { providerReject?: string }).providerReject, '표에 없는 코드는 추측하지 않는다').toBeUndefined();
  });

  test('N-T26 ⑥ 잔액 부족이면 알림톡 작업 하나만 정한 간격으로 다시 보내고 문자 작업을 따로 만들지 않아 충전 뒤 한 번만 나간다', async () => {
    const t = setup();
    await t.intake.bookingConfirmed(t.event);
    const noBalance = () => new SmsTransportError('RETRYABLE', 'solapi-message-failed:1030', 200, undefined, undefined, 'balance');
    t.sms.fail!.push(noBalance(), noBalance());

    const first = new Date(NOW + 1_000);
    expect(await t.worker.processDue(first)).toMatchObject({ attempted: 3, sent: 2, retrying: 1, dead: 0 });
    expect(alimtalkJob(t.store, t.orderId, t.accountId)).toMatchObject({ status: 'RETRYING', attempts: 1, nextAttemptAt: new Date(first.getTime() + 60_000) });
    const second = new Date(first.getTime() + 60_000);
    expect(await t.worker.processDue(second)).toMatchObject({ attempted: 1, retrying: 1 });
    // 기다리는 동안은 보내지 않는다
    expect(await t.worker.processDue(new Date(second.getTime() + 299_000))).toMatchObject({ attempted: 0 });
    expect(await t.worker.processDue(new Date(second.getTime() + 300_000))).toMatchObject({ attempted: 1, sent: 1 });
    expect(await t.worker.processDue(new Date(second.getTime() + 24 * 60 * 60 * 1_000))).toMatchObject({ attempted: 0 });

    expect(t.sms.sent).toHaveLength(1);
    expect(t.store.deliveries.filter((d) => d.requestedChannel === 'ALIMTALK' || d.channel === 'SMS')).toHaveLength(1);
    expect(t.rejects).toEqual(['balance', 'balance']);
  });

  test('N-T32 ⑨-b 작업자는 잡은 제공자 거절을 시도마다 한 번 센다', async () => {
    for (const kind of ['template', 'ip'] as const) {
      const t = setup();
      await t.intake.bookingConfirmed(t.event);
      const error = new SmsTransportError('PERMANENT', `solapi-reject-${kind}`, 200);
      Object.defineProperty(error, 'providerReject', { value: kind });
      t.sms.fail!.push(error);
      const run = await t.worker.processDue(new Date(NOW + 1_000));
      expect(run.attempted).toBe(3);
      expect(t.rejects).toEqual([kind]);
    }
  });

  test('N-T26 ⑦ 알림톡 템플릿에 우리 팬 웹이 아닌 주소가 있으면 부르지 않고, 확인하지 못하면 다시 시도할 실패다', async () => {
    const calls: string[] = [];
    let links = ['https://www.peaket.site/my/tickets'];
    let down = true;
    const templates = {
      get: async (templateId: string) => {
        if (down) throw new Error('timeout');
        return { templateId, name: '', channelId: null, content: '', categoryCode: null, status: 'APPROVED' as const, comments: null, createdAtMs: null, links };
      },
    };
    const transportOf = () =>
      new SolapiSmsTransport({
        apiKey: 'local-key', apiSecret: 'local-secret', senderNumber: '0212345678',
        alimtalk: { pfId: 'pf-local', templates: { BOOKING_CONFIRMED: 'tpl-booking' } },
        templateLinks: new TemplateLinkCheck({ templates, publicOrigin: 'https://www.peaket.site' }),
        fetch: async (url) => {
          calls.push(url);
          return { status: 200, text: async () => JSON.stringify({ messageList: [{ messageId: 'm', statusCode: '2000' }] }) };
        },
      });
    const message = { to: '+821012345678', body: 'x', messageKey: 'k', kind: 'BOOKING_CONFIRMED' };
    const ours = transportOf();
    await expect(ours.send(message)).rejects.toMatchObject({ kind: 'RETRYABLE' });
    down = false;
    await expect(ours.send(message)).resolves.toMatchObject({ providerMessageId: 'm' });
    // 승인된 템플릿은 바뀌지 않으므로 다시 묻지 않는다
    down = true;
    await expect(ours.send(message)).resolves.toMatchObject({ providerMessageId: 'm' });
    expect(calls).toHaveLength(2);

    down = false;
    links = ['https://www.peaket.site/my/tickets', 'https://bit.ly/x'];
    await expect(transportOf().send(message)).rejects.toMatchObject({ kind: 'PERMANENT', message: 'template-link-foreign' });
    expect(calls).toHaveLength(2);
    // 공연 이름에 든 주소는 문자에도 알림톡 변수에도 싣지 않는다
    expect(bookingSmsBodyOf({ productionName: '겨울 https://bit.ly/x 콘서트' })).toContain('피켓: 겨울 콘서트 예매가');
    expect(bookingTemplateVariables({ productionName: 'www.evil.kr' })['공연명']).toBe('공연');
  });

  test('N-T26 Solapi 어댑터는 지역 HTTP 서버로 send-many/detail을 보내고 실제 채널을 돌려준다', async () => {
    let captured: { url: string; body: string } | undefined;
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        captured = { url: req.url ?? '', body: Buffer.concat(chunks).toString('utf8') };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ messageList: [{ messageId: 'local-1', statusCode: '4000', type: 'SMS' }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const transport = new SolapiSmsTransport({
        apiKey: 'local-key',
        apiSecret: 'local-secret',
        senderNumber: '0212345678',
        endpoint: `http://127.0.0.1:${port}/messages/v4/send-many/detail`,
        alimtalk: { pfId: 'pf-local', templates: { 'BOOKING_CONFIRMED:ko:v1': 'tpl-booking' } },
        fetch: async (url, init) => {
          const r = await fetch(url, init);
          return { status: r.status, headers: Object.fromEntries(r.headers.entries()), text: () => r.text() };
        },
      });
      const sent = await transport.send({
        to: '+821012345678',
        body: '피켓: 겨울 콘서트 예매가 확정되었습니다. 자세한 내용은 마이 티켓에서 확인하세요.',
        messageKey: 'BOOKING_CONFIRMED:o:a:ALIMTALK',
        kind: 'BOOKING_CONFIRMED',
        templateVersion: 'v1',
        locale: 'ko',
        templateVariables: { 공연명: '겨울 콘서트', 회차일시: '2026-12-24 19:30' },
      });
      expect(sent).toEqual({ providerMessageId: 'local-1', channel: 'SMS' });
      expect(captured!.body).toContain('"messages"');
      const body = JSON.parse(captured!.body) as { messages: Record<string, unknown>[] };
      const m = body.messages[0]!;
      expect(m).toMatchObject({ to: '01012345678', from: '0212345678', country: '82' });
      expect(m.kakaoOptions).toMatchObject({ pfId: 'pf-local', templateId: 'tpl-booking', disableSms: false, variables: { '#{공연명}': '겨울 콘서트', '#{회차일시}': '2026-12-24 19:30' } });
      expect(m).not.toHaveProperty('text');
      expect(body).toMatchObject({ showMessageList: true });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });
});
