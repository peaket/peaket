// F-06-9 T2(연결): 영구 반송·스팸 신고·DEAD·EXPIRED가 ops-svc CS 건(NOTIFICATION_UNDELIVERED)을 한 번만 연다.
// ops-svc는 지역 HTTP 서버로만 흉내 낸다. 실제 SES·Solapi·ops-svc에 닿지 않고 유료 발송도 하지 않는다.
// 정본: docs/features/notify.md §4.10.1, ADR-0389, docs/review/plans/F-06-9.md '남은 T2(연결)'.
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotifyCsCaseUnavailable,
  ProviderEvents,
  SmsTransportError,
  notifyCsCaseEventKey,
  notifyCsCaseSinkFromEnv,
  type BookingNoticeCatalog,
  type BookingNoticeView,
  type NotificationDeliveryRecord,
  type NotificationJob,
  type Recipient,
} from '../src/modules/notify/index.js';

const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const TOPIC = 'arn:aws:sns:ap-northeast-2:123456789012:peaket-notify-events';
const SECRET = Buffer.alloc(32, 5).toString('base64url');
const TOKEN = 'internal-token-f069-t2';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = publicKey.export({ format: 'pem', type: 'spki' }).toString();

type Sns = { Type: string; MessageId: string; TopicArn: string; Subject?: string; Message: string; Timestamp: string; SignatureVersion: '1' | '2'; SigningCertURL: string; Signature: string };

const canonical = (m: Sns): string => {
  const parts = ['Message', m.Message, 'MessageId', m.MessageId];
  if (m.Subject !== undefined) parts.push('Subject', m.Subject);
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

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let text = '';
    req.on('data', (c: Buffer) => (text += c.toString('utf8')));
    req.on('end', () => resolve(text));
  });

/** ops-svc 내부 `POST /internal/v1/cs-cases` 대역. eventKey가 같으면 같은 건을 돌려준다(실제 ops의 멱등 규칙) */
class OpsStandIn {
  readonly requests: { token: string | undefined; body: Record<string, unknown> }[] = [];
  readonly cases = new Map<string, { caseId: string; body: Record<string, unknown> }>();
  /** 다음 요청부터 이만큼 503을 돌려준다 */
  failures = 0;
  readonly server: Server;
  baseUrl = '';

  constructor() {
    this.server = createServer((req, res) => {
      void (async () => {
        const raw = await readBody(req);
        if (req.method !== 'POST' || req.url !== '/internal/v1/cs-cases') {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end('{}');
          return;
        }
        const body = JSON.parse(raw) as Record<string, unknown>;
        this.requests.push({ token: req.headers['x-peaket-internal-token'] as string | undefined, body });
        if (this.failures > 0) {
          this.failures -= 1;
          res.writeHead(503, { 'content-type': 'application/problem+json' });
          res.end(JSON.stringify({ type: 'https://peaket.example/problems/cs-case-unavailable', status: 503, title: '대역 503' }));
          return;
        }
        const key = String(body.eventKey);
        const known = this.cases.get(key);
        const row = known ?? { caseId: randomUUID(), body };
        this.cases.set(key, row);
        res.writeHead(202, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ accepted: true, caseId: row.caseId }));
      })();
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve, reject) => this.server.close((e) => (e ? reject(e) : resolve())));
  }

  sink() {
    return notifyCsCaseSinkFromEnv({ PEAKET_OPS_HTTP_URL: this.baseUrl, PEAKET_INTERNAL_TOKEN: TOKEN });
  }
}

function insertDelivery(store: MemoryFanNotifyStore, over: Partial<NotificationDeliveryRecord> = {}): NotificationDeliveryRecord {
  const record: NotificationDeliveryRecord = {
    dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL',
    deliveryId: randomUUID(),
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

function providerEvents(store: MemoryFanNotifyStore, sink: ReturnType<OpsStandIn['sink']>, log: Record<string, unknown>[] = []) {
  return new ProviderEvents({
    wiring: {
      ses: { allowedTopicArn: TOPIC, certHost: 'sns.ap-northeast-2.amazonaws.com', certResolver: async () => PEM, now: () => NOW },
      sms: { secret: SECRET, now: () => NOW },
    },
    store,
    csCases: sink,
    signals: { event: () => undefined, rejected: () => undefined, orphan: () => undefined },
    clock: () => NOW,
    log: (line) => log.push(line),
  });
}

const CATALOG: BookingNoticeCatalog = {
  productionName: '겨울 콘서트',
  venueName: '피켓홀',
  eventStartsAt: '2026-12-24T19:30:00+09:00',
  tierNames: { R: 'R석' },
  seller: {
    legalName: '(주)겨울공연',
    representative: '김대표',
    address: '서울특별시 중구 세종대로 1',
    phone: '02-1234-5678',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
  },
};

const NOTICE: BookingNoticeView = { bookingNo: '2026122400001', status: 'CONFIRMED', noticeAllowed: true, phoneE164: '+821012345678', eventId: randomUUID(), tierIds: ['R'], amount: 100_000, items: [{ tierId: 'R', count: 1 }] };

function workerSetup(sink: ReturnType<OpsStandIn['sink']>) {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryFanNotifyStore();
  const mail = new FakeMailTransport();
  const sms = new FakeSmsTransport();
  const recipients = new MemoryRecipientDirectory();
  const accountId = randomUUID();
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: 'fan@example.test' } satisfies Recipient);
  const noticeReader = { async get() { return NOTICE; }, async getPhone() { return '+821012345678'; } };
  const catalog = { async getBookingNotice() { return CATALOG; } };
  const worker = new FanNotificationWorker({
    store,
    mail,
    sms,
    push: new FakePushTransport(),
    recipients,
    clock,
    optOutKey: Buffer.alloc(32, 1).toString('base64url'),
    noticeReader,
    catalog,
    csCases: sink,
    log: () => undefined,
  });
  return { clock, store, mail, sms, accountId, worker };
}

async function enqueueBookingEmail(t: ReturnType<typeof workerSetup>, o: { expiresAt?: Date; channel?: 'EMAIL' | 'SMS' } = {}): Promise<{ job: NotificationJob; orderId: string }> {
  const orderId = randomUUID();
  const channel = o.channel ?? 'EMAIL';
  const job: NotificationJob = {
    dedupKey: `BOOKING_CONFIRMED:${orderId}:CONFIRMED:${t.accountId}:${channel}`,
    kind: 'BOOKING_CONFIRMED',
    targetId: orderId,
    accountId: t.accountId,
    channel,
    requestedChannel: channel,
    vars: {
      productionName: '겨울 콘서트',
      eventStartsAt: '2026-12-24T10:30:00.000Z',
      venueName: '피켓홀',
      seatSummary: 'R석 1매',
      amount: 100_000,
      bookingNoLast4: '0001',
      orderId,
    },
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: new Date(NOW),
    leaseUntil: null,
    expiresAt: o.expiresAt ?? new Date(NOW + 3_600_000),
    createdAt: new Date(NOW),
  };
  await t.store.enqueue(job, new Date(NOW));
  return { job, orderId };
}

describe('F-06-9 T2 알림 미도달 CS 건 연결', () => {
  test('N-T29/T2 영구 반송·스팸 신고는 배송마다 한 건이고 대상은 원래 deliveryId다', async () => {
    const ops = new OpsStandIn();
    await ops.start();
    try {
      const store = new MemoryFanNotifyStore();
      const bounced = insertDelivery(store, { dedupKey: 'BOOKING_CONFIRMED:o1:CONFIRMED:a1:EMAIL', providerMessageId: 'ses-b' });
      const complained = insertDelivery(store, { dedupKey: 'BOOKING_CONFIRMED:o2:CONFIRMED:a1:EMAIL', providerMessageId: 'ses-c', targetId: randomUUID() });
      const events = providerEvents(store, ops.sink());

      await events.ses(JSON.stringify(sns(sesEvent('Bounce', 'ses-b', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-b' })), {} as never);
      await events.ses(JSON.stringify(sns(sesEvent('Complaint', 'ses-c', { complaint: { complaintFeedbackType: 'abuse', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-c' })), {} as never);

      expect(ops.cases.size).toBe(2);
      expect(ops.requests).toHaveLength(2);
      for (const [delivery, reason] of [[bounced, 'BOUNCED'], [complained, 'COMPLAINED']] as const) {
        const row = [...ops.cases.values()].find((c) => c.body.sourceId === delivery.deliveryId);
        expect(row?.body).toMatchObject({
          eventKey: notifyCsCaseEventKey(delivery.deliveryId!),
          kind: 'NOTIFICATION_UNDELIVERED',
          sourceId: delivery.deliveryId,
          category: reason,
        });
        expect(String(row?.body.detail)).not.toContain('fan@example.test');
      }
      expect(ops.requests.every((r) => r.token === TOKEN)).toBe(true);
    } finally {
      await ops.stop();
    }
  });

  test('N-T29/T2 같은 반송 사건을 두 번 보내도 CS 건은 하나다(웹훅 멱등·다른 SNS MessageId 포함)', async () => {
    const ops = new OpsStandIn();
    await ops.start();
    try {
      const store = new MemoryFanNotifyStore();
      const delivery = insertDelivery(store);
      const events = providerEvents(store, ops.sink());
      const message = sns(sesEvent('Bounce', 'ses-1', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-same' });

      await events.ses(JSON.stringify(message), {} as never);
      await events.ses(JSON.stringify(message), {} as never);
      // 다른 SNS 봉투(새 제공자 사건)로 같은 SES 메시지를 다시 보고
      await events.ses(JSON.stringify(sns(sesEvent('Bounce', 'ses-1', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-other' })), {} as never);

      expect(store.providerEvents).toHaveLength(2);
      expect(ops.cases.size).toBe(1);
      expect(ops.requests).toHaveLength(3);
      expect(new Set(ops.requests.map((r) => r.body.eventKey))).toEqual(new Set([notifyCsCaseEventKey(delivery.deliveryId!)]));
    } finally {
      await ops.stop();
    }
  });

  test('N-T29/T2 DEAD·EXPIRED는 예매 확정 이메일 배송마다 한 건이고 같은 배송 재처리는 중복 0이다', async () => {
    const ops = new OpsStandIn();
    await ops.start();
    try {
      const t = workerSetup(ops.sink());
      const first = await enqueueBookingEmail(t);
      t.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));
      const dead = await t.worker.processDue(new Date(NOW + 1_000));
      expect(dead).toMatchObject({ attempted: 1, dead: 1 });
      const deadDelivery = t.store.deliveries.find((d) => d.dedupKey === first.job.dedupKey)!;
      expect(deadDelivery.status).toBe('DEAD');
      // CS 건은 다음 바퀴에 보낸다(발송 원장과 분리)
      expect(ops.cases.size).toBe(0);
      await t.worker.processDue(new Date(NOW + 6_000));
      expect(ops.cases.size).toBe(1);
      expect([...ops.cases.values()][0]!.body).toMatchObject({ sourceId: deadDelivery.deliveryId, category: 'DEAD', eventKey: notifyCsCaseEventKey(deadDelivery.deliveryId!) });

      // 한 번 더 돌아도(작업·대기 건이 없다) 새 요청·새 건이 없다
      await t.worker.processDue(new Date(NOW + 61_000));
      expect(ops.requests).toHaveLength(1);
      expect(ops.cases.size).toBe(1);

      const second = await enqueueBookingEmail(t, { expiresAt: new Date(NOW) });
      const expired = await t.worker.processDue(new Date(NOW + 120_000));
      expect(expired).toMatchObject({ attempted: 1, expired: 1 });
      const expiredDelivery = t.store.deliveries.find((d) => d.dedupKey === second.job.dedupKey)!;
      expect(expiredDelivery.status).toBe('EXPIRED');
      await t.worker.processDue(new Date(NOW + 126_000));
      expect(ops.cases.size).toBe(2);
      expect([...ops.cases.values()].map((c) => c.body.category).sort()).toEqual(['DEAD', 'EXPIRED']);

      // 같은 예매의 문자만 DEAD면 CS 건을 새로 열지 않는다(이메일은 그대로 갔거나 따로 몫이다, notify §4.12.8)
      const text = await enqueueBookingEmail(t, { channel: 'SMS' });
      t.sms.fail!.push(new SmsTransportError('PERMANENT', 'solapi-permanent'));
      const deadText = await t.worker.processDue(new Date(NOW + 130_000));
      expect(deadText).toMatchObject({ attempted: 1, dead: 1 });
      expect(t.store.deliveries.find((d) => d.dedupKey === text.job.dedupKey)!.channel).toBe('SMS');
      await t.worker.processDue(new Date(NOW + 136_000));
      expect(ops.cases.size).toBe(2);
    } finally {
      await ops.stop();
    }
  });

  test('N-T29/T2 ops가 503이면 웹훅은 503(재전송)이고 다음 호출에 한 건을 연다', async () => {
    const ops = new OpsStandIn();
    await ops.start();
    try {
      ops.failures = 2; // sink가 한 번에 두 번 보내고 둘 다 503
      const store = new MemoryFanNotifyStore();
      const delivery = insertDelivery(store);
      const logs: Record<string, unknown>[] = [];
      const events = providerEvents(store, ops.sink(), logs);
      const message = sns(sesEvent('Bounce', 'ses-1', { bounce: { bounceType: 'Permanent', timestamp: new Date(NOW).toISOString() } }), { MessageId: 'sns-503' });

      await expect(events.ses(JSON.stringify(message), {} as never)).rejects.toBeInstanceOf(NotifyCsCaseUnavailable);
      expect(store.providerEvents).toHaveLength(1);
      expect((await store.findDelivery(delivery.dedupKey))!.providerStatus).toBe('BOUNCED');
      expect(ops.cases.size).toBe(0);
      expect(logs.some((l) => l.kind === 'notify-cs-case-unavailable')).toBe(true);

      // 제공자가 같은 사건을 다시 보낸다. 원장은 이미 BOUNCED라 표는 늘지 않고 CS 건만 다시 보장한다
      await expect(events.ses(JSON.stringify(message), {} as never)).resolves.toEqual({ accepted: true, kind: 'BOUNCE' });
      expect(store.providerEvents).toHaveLength(1);
      expect(ops.cases.size).toBe(1);
      expect(ops.requests).toHaveLength(3);
    } finally {
      await ops.stop();
    }
  });

  test('N-T29/T2 ops가 503이면 워커는 다음 바퀴에 CS 건을 다시 보낸다', async () => {
    const ops = new OpsStandIn();
    await ops.start();
    try {
      ops.failures = 2;
      const t = workerSetup(ops.sink());
      const { job } = await enqueueBookingEmail(t);
      t.mail.fail.push(new MailTransportError('PERMANENT', 'smtp-permanent'));

      const first = await t.worker.processDue(new Date(NOW + 1_000));
      expect(first.dead).toBe(1);
      expect(t.store.deliveries.find((d) => d.dedupKey === job.dedupKey)!.status).toBe('DEAD');
      expect(ops.requests).toHaveLength(0);

      // 다음 바퀴에 CS 건을 보내지만 ops가 503이다(한 번에 두 번 시도)
      const second = await t.worker.processDue(new Date(NOW + 6_000));
      expect(second.attempted).toBe(0);
      expect(ops.cases.size).toBe(0);
      expect(ops.requests).toHaveLength(2);

      // 30초 뒤 다시 보낸다(원장은 DEAD 그대로, 같은 사건 키)
      const third = await t.worker.processDue(new Date(NOW + 41_000));
      expect(third.attempted).toBe(0);
      expect(ops.cases.size).toBe(1);
      expect(ops.requests).toHaveLength(3);
      expect(ops.requests[2]!.body).toMatchObject({ kind: 'NOTIFICATION_UNDELIVERED', category: 'DEAD' });
    } finally {
      await ops.stop();
    }
  });

  test('N-T29/T2 ops 주소·토큰이 없으면 기존 경보 로그 sink로 닫고 실패하지 않는다', async () => {
    const lines: Record<string, unknown>[] = [];
    const sink = notifyCsCaseSinkFromEnv({ PEAKET_ENV: 'ci' }, { log: (line) => lines.push(line) });
    await sink.open({ deliveryId: randomUUID(), reason: 'COMPLAINED', provider: 'ses', resultCode: null, occurredAt: new Date(NOW) });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'warn', kind: 'notify-cs-case-open', caseKind: 'NOTIFICATION_UNDELIVERED', reason: 'COMPLAINED' });
    expect(JSON.stringify(lines)).not.toContain('fan@example.test');

    // 주소만 있고 토큰이 없으면 HTTP로 보내지 않는다(401을 반복하지 않는다)
    const tokenless: Record<string, unknown>[] = [];
    const logOnly = notifyCsCaseSinkFromEnv({ PEAKET_ENV: 'ci', PEAKET_OPS_HTTP_URL: 'http://127.0.0.1:9' }, { log: (line) => tokenless.push(line) });
    await logOnly.open({ deliveryId: randomUUID(), reason: 'DEAD', provider: null, resultCode: null, occurredAt: new Date(NOW) });
    expect(tokenless.some((l) => l.kind === 'notify-cs-case-wiring')).toBe(true);
    expect(tokenless.some((l) => l.kind === 'notify-cs-case-open')).toBe(true);
  });
});
