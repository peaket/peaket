// 알림 규칙(docs/features/notify.md §7.3·§10·§12, 시험 N-T3·N-T4·N-T7·N-T13·N-T14)을 발송 워커에서 확인한다.
// 가짜는 시계·메일·푸시 서비스·받는 사람 조회뿐이고 인테이크·워커·저장소 규칙은 진짜다. 외부로 보내지 않는다.
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { HttpsPushTransport } from '../src/modules/notify/adapters/https-push-transport.js';
import {
  FanNotificationWorker,
  MailTransportError,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationIntake,
  PromNotifySignals,
  type FanNoticeKind,
  type MailTransport,
  type PushSendInput,
  type PushSendResult,
  type PushTransport,
  type Vars,
} from '../src/modules/notify/index.js';
import { OPTOUT_KEY, pushKeyPair, vapidKeys } from './fan-notify-support.js';

const kst = (iso: string): number => Date.parse(`${iso}+09:00`);
const EMAIL = 'fan@example.com';

class RecordingMail implements MailTransport {
  readonly sent: Parameters<MailTransport['send']>[0][] = [];
  readonly answers: Error[] = [];
  onSend?: () => void;
  calls = 0;
  async send(input: Parameters<MailTransport['send']>[0]) {
    this.calls += 1;
    this.onSend?.();
    const e = this.answers.shift();
    if (e) throw e;
    this.sent.push(input);
    return { providerMessageId: `ses-${this.sent.length}` };
  }
}

/** 푸시 서비스 흉내: 정한 응답을 차례로 준다. 다 쓰면 201이다 */
class ScriptedPush implements PushTransport {
  readonly sent: PushSendInput[] = [];
  readonly answers: (PushSendResult | Error)[] = [];
  async send(input: PushSendInput): Promise<PushSendResult> {
    this.sent.push(input);
    const a = this.answers.shift() ?? { status: 201 };
    if (a instanceof Error) throw a;
    return a;
  }
}

function harness(nowMs: number) {
  const clock = fakeClock({ now: nowMs });
  const store = new MemoryFanNotifyStore();
  const mail = new RecordingMail();
  const push = new ScriptedPush();
  const recipients = new MemoryRecipientDirectory();
  const logs: Record<string, unknown>[] = [];
  const { registry } = new PlatformMetrics('core-svc');
  const signals = new PromNotifySignals();
  signals.register(registry);
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY });
  const worker = new FanNotificationWorker({ store, mail, push, recipients, clock, optOutKey: OPTOUT_KEY, vapid: vapidKeys(), signals, log: (l) => logs.push(l) });
  const fan = (o: { push?: boolean } = {}): string => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: EMAIL, adConsent: true });
    if (o.push !== false) {
      const { p256dh, auth } = pushKeyPair();
      const id = randomUUID();
      store.push.set(id, { id, accountId, endpoint: `https://fcm.googleapis.com/send/${id}`, endpointHash: id.replaceAll('-', '').padEnd(43, 'x'), service: 'FCM', p256dh, auth, expiresAt: null, boundAt: new Date(nowMs), createdAt: new Date(nowMs) });
    }
    return accountId;
  };
  const subscribe = (accountId: string, eventId: string, nightPush: boolean) =>
    store.insertSubscription({ id: randomUUID(), accountId, eventId, kind: 'CANCELLATION', nightPush, sentCount: 0, status: 'ACTIVE', endReason: null, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) });
  const notice = (kind: FanNoticeKind, accountId: string, channel: 'EMAIL' | 'WEB_PUSH', vars: Vars, targetId: string = randomUUID()) =>
    intake.notice({ kind, targetId, accountId, channel, vars });
  const metric = async (name: string) => (await registry.getSingleMetric(name)!.get()).values.reduce((n, v) => n + v.value, 0);
  return { clock, store, mail, push, recipients, logs, intake, worker, fan, subscribe, notice, metric };
}

const ALERT: Vars = { title: '취소표가 나왔습니다', body: '좌석이 돌아왔습니다.' };
const AD: Vars = { title: '(광고) 겨울 콘서트', body: '새 회차가 열렸습니다.', sender: '피켓', contactEmail: 'help@peaket.example', contactPhone: '02-0000-0000', contactAddress: '서울특별시 시험구 시험로 1', unsubscribeUrl: 'https://peaket.example/settings/notifications' };

describe('N-T3·N-T4 밤 규칙', () => {
  test('N-T3 22:10 KST 취소표 알림은 밤 웹 푸시를 켠 신청자에게 웹 푸시와 이메일, 끈 신청자에게 이메일만 간다', async () => {
    const t = harness(kst('2026-11-05T22:10:00'));
    const eventId = randomUUID();
    const on = t.fan();
    const off = t.fan();
    await t.subscribe(on, eventId, true);
    await t.subscribe(off, eventId, false);
    for (const accountId of [on, off]) for (const channel of ['EMAIL', 'WEB_PUSH'] as const) await t.notice('CANCELLATION_ALERT', accountId, channel, ALERT, eventId);

    expect(await t.worker.processRound(new Date(t.clock.now()))).toMatchObject({ sent: 3, suppressed: 1 });
    expect(t.store.deliveries.map((d) => [d.accountId === on ? 'on' : 'off', d.channel, d.status]).sort()).toEqual([
      ['off', 'EMAIL', 'SENT'],
      ['on', 'EMAIL', 'SENT'],
      ['on', 'WEB_PUSH', 'SENT'],
    ]);
    expect(t.mail.sent).toHaveLength(2);
    expect(t.push.sent).toHaveLength(1);
  });

  test('N-T3 20:59:59에 시작한 바퀴가 21:00:00을 넘기면 그 뒤 웹 푸시는 밤으로 판정한다', async () => {
    const t = harness(kst('2026-11-05T20:59:59'));
    const eventId = randomUUID();
    const off = t.fan();
    await t.subscribe(off, eventId, false);
    await t.notice('CANCELLATION_ALERT', off, 'WEB_PUSH', ALERT, eventId);
    const startedAt = new Date(t.clock.now());
    t.clock.advance(1_000);
    expect(await t.worker.processDue(startedAt)).toMatchObject({ sent: 0, suppressed: 1 });
    expect(t.push.sent).toHaveLength(0);
  });

  test('N-T4 광고는 20:59에 나가고 21:00에는 이메일·웹 푸시 모두 나가지 않으며, 바퀴가 21:00을 넘겨도 막고 밤 광고 수는 0이다', async () => {
    for (const channel of ['EMAIL', 'WEB_PUSH'] as const) {
      const evening = harness(kst('2026-11-05T20:59:00'));
      await evening.notice('AD', evening.fan(), channel, AD);
      expect(await evening.worker.processDue(new Date(evening.clock.now())), channel).toMatchObject({ sent: 1 });
      expect(await evening.metric('notify_ad_sent_quiet_hours_total')).toBe(0);

      const night = harness(kst('2026-11-05T21:00:00'));
      await night.notice('AD', night.fan(), channel, AD);
      expect(await night.worker.processDue(new Date(night.clock.now())), channel).toMatchObject({ sent: 0, suppressed: 1 });

      const crossing = harness(kst('2026-11-05T20:59:59'));
      await crossing.notice('AD', crossing.fan(), channel, AD);
      const startedAt = new Date(crossing.clock.now());
      crossing.clock.advance(1_000);
      expect(await crossing.worker.processDue(startedAt), channel).toMatchObject({ sent: 0, suppressed: 1 });

      for (const t of [night, crossing]) {
        expect(t.mail.calls + t.push.sent.length, channel).toBe(0);
        expect(t.store.jobs.size).toBe(0);
        expect(await t.metric('notify_ad_sent_quiet_hours_total')).toBe(0);
      }
    }
    // 세는 장치 자체가 살아 있는지: 보내는 사이 21:00을 넘긴 광고는 1로 드러난다
    const late = harness(kst('2026-11-05T20:59:59'));
    await late.notice('AD', late.fan(), 'EMAIL', AD);
    late.mail.onSend = () => late.clock.advance(1_000);
    await late.worker.processDue(new Date(late.clock.now()));
    expect(await late.metric('notify_ad_sent_quiet_hours_total')).toBe(1);
  });
});

describe('N-T21 푸시 서비스 응답 처리(낱건)', () => {
  const NOW = kst('2026-11-05T12:00:00');
  const one = async (...answers: (PushSendResult | Error)[]) => {
    const t = harness(NOW);
    const accountId = t.fan();
    await t.notice('TRANSFER_ACCEPTED', accountId, 'WEB_PUSH', { party: 'SENDER' });
    t.push.answers.push(...answers);
    const first = await t.worker.processDue(new Date(NOW));
    return { t, first, job: [...t.store.jobs.values()][0] };
  };

  test('N-T21 ⑨ 413·400과 리디렉션은 다시 보내지 않고 DEAD로 끝내며, 구독 주소 없이 오류 로그를 남긴다 [ASVS v5.0.0-16.3.4]', async () => {
    for (const status of [413, 400, 301]) {
      const { t, first } = await one({ status });
      expect(first, String(status)).toMatchObject({ dead: 1, retrying: 0 });
      await t.worker.processDue(new Date(NOW + 60 * 60 * 1000));
      expect(t.push.sent, String(status)).toHaveLength(1);
      expect(t.store.push.size, '구독은 남는다').toBe(1);
      expect(t.logs).toContainEqual({ level: 'error', kind: 'notify-push-rejected', service: 'FCM', status, noticeKind: 'TRANSFER_ACCEPTED' });
      expect(JSON.stringify(t.logs)).not.toContain('fcm.googleapis.com');
    }
  });

  test('N-T21 ⑩ 500과 시간 초과는 1초·4초·15초 뒤 세 번까지만 다시 보내고, 쓸모 기한을 넘기면 보내지 않는다 [ASVS v5.0.0-13.1.3] [ASVS v5.0.0-13.2.6]', async () => {
    const { t, first } = await one({ status: 500 }, new DOMException('timeout', 'TimeoutError'), { status: 503 }, { status: 500 });
    expect(first).toMatchObject({ retrying: 1 });
    const at = [NOW];
    for (const wait of [1_000, 4_000, 15_000]) {
      const due = at.at(-1)! + wait;
      expect(await t.worker.processDue(new Date(due - 1))).toMatchObject({ attempted: 0 });
      await t.worker.processDue(new Date(due));
      at.push(due);
    }
    expect(t.push.sent).toHaveLength(4);
    expect(t.store.deliveries.map((d) => d.status)).toEqual(['DEAD']);

    const late = harness(NOW);
    await late.intake.notice({ kind: 'TRANSFER_ACCEPTED', targetId: randomUUID(), accountId: late.fan(), channel: 'WEB_PUSH', vars: { party: 'SENDER' }, expiresAt: new Date(NOW + 1_000) });
    late.push.answers.push({ status: 503 });
    expect(await late.worker.processDue(new Date(NOW))).toMatchObject({ expired: 1 });
    expect(late.push.sent).toHaveLength(1);
  });

  test('N-T21 ⑪ 429는 Retry-After보다 먼저 다시 보내지 않는다. 전송기가 그 머리를 읽고 리디렉션을 따라가지 않는다 [ASVS v5.0.0-15.3.2]', async () => {
    const { t, job } = await one({ status: 429, retryAfterMs: 600_000 });
    expect(job).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(job!.nextAttemptAt.getTime()).toBe(NOW + 600_000);
    expect(await t.worker.processDue(new Date(NOW + 600_000))).toMatchObject({ sent: 1 });

    const calls: { url: string; redirect: string | undefined }[] = [];
    const answer = (status: number, headers: Record<string, string>) =>
      new HttpsPushTransport({
        lookup: async () => [{ address: '142.250.196.110', family: 4 }],
        fetch: (async (url: URL | string, init?: RequestInit) => {
          calls.push({ url: String(url), redirect: init?.redirect });
          return new Response(null, { status, headers });
        }) as typeof fetch,
      });
    const input: PushSendInput = { endpoint: 'https://fcm.googleapis.com/send/x', headers: { ttl: '60' }, body: Buffer.from('x'), subscriptionKey: 'k', service: 'FCM' } as PushSendInput;
    expect(await answer(429, { 'retry-after': '30' }).send(input)).toEqual({ status: 429, retryAfterMs: 30_000 });
    expect(await answer(302, { location: 'https://evil.example/' }).send(input)).toEqual({ status: 302 });
    expect(calls).toEqual([1, 2].map(() => ({ url: 'https://fcm.googleapis.com/send/x', redirect: 'manual' })));
  });

  test('N-T21 ⑫ 등록 뒤 사설 IP로 풀리게 바뀐 주소에는 보낼 때도 연결하지 않는다 [ASVS v5.0.0-1.3.6]', async () => {
    let fetched = 0;
    for (const address of ['10.0.0.8', '127.0.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.8']) {
      const t = new HttpsPushTransport({
        lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 }],
        fetch: (async () => {
          fetched += 1;
          return new Response(null, { status: 201 });
        }) as typeof fetch,
      });
      await expect(t.send({ endpoint: 'https://fcm.googleapis.com/send/x', headers: {}, body: Buffer.from('x'), subscriptionKey: 'k', service: 'FCM' } as PushSendInput), address).rejects.toThrow('공인 주소');
    }
    expect(fetched).toBe(0);
  });
});

describe('N-T13 이메일 대행 응답', () => {
  const NOW = kst('2026-11-05T12:00:00');

  test('N-T13 429·5xx는 쓸모 기한 안에서 다시 보내고, 결과 모름에 신청 알림은 다시 보내지 않으며, 환급 완료는 한 번만 더 간다 [ASVS v5.0.0-13.1.3]', async () => {
    const money = harness(NOW);
    await money.notice('REFUNDED', money.fan({ push: false }), 'EMAIL', { refundAmount: 110_000 });
    money.mail.answers.push(new MailTransportError('RETRYABLE', '429', 429, 120_000), new MailTransportError('RETRYABLE', '503', 503), new MailTransportError('UNKNOWN', 'timeout'), new MailTransportError('UNKNOWN', 'timeout'));
    for (let ms = NOW; ms <= NOW + 24 * 60 * 60 * 1000; ms += 60_000) await money.worker.processDue(new Date(ms));
    expect(money.mail.calls, '확실히 안 간 것 둘 + 모르는 것 둘').toBe(4);
    expect(money.store.deliveries.map((d) => d.status)).toEqual(['DEAD']);

    const alert = harness(NOW);
    const eventId = randomUUID();
    const accountId = alert.fan({ push: false });
    await alert.subscribe(accountId, eventId, false);
    await alert.notice('CANCELLATION_ALERT', accountId, 'EMAIL', ALERT, eventId);
    alert.mail.answers.push(new MailTransportError('UNKNOWN', 'timeout'));
    for (let ms = NOW; ms <= NOW + 60 * 60 * 1000; ms += 60_000) await alert.worker.processDue(new Date(ms));
    expect(alert.mail.calls).toBe(1);
    expect(alert.store.deliveries.map((d) => d.status)).toEqual(['FAILED']);
  });

  test('N-T13 쓸모 기한이 지난 작업은 대행사를 부르지 않고 EXPIRED다', async () => {
    const t = harness(NOW);
    await t.intake.notice({ kind: 'REFUNDED', targetId: randomUUID(), accountId: t.fan({ push: false }), channel: 'EMAIL', vars: { refundAmount: 1 }, expiresAt: new Date(NOW + 1_000) });
    expect(await t.worker.processDue(new Date(NOW + 1_000))).toMatchObject({ expired: 1 });
    expect(t.mail.calls).toBe(0);
    expect(t.store.deliveries.map((d) => d.status)).toEqual(['EXPIRED']);
  });
});

describe('N-T14 알림 문구 변수', () => {
  test('N-T14 이메일·전화번호 꼴 값과 허용 목록 밖 키는 작업을 만들지 않고, 보낸 뒤 표 어디에도 받는 주소·전화번호·본문이 없다 [ASVS v5.0.0-14.1.2]', async () => {
    const t = harness(kst('2026-11-05T12:00:00'));
    const accountId = t.fan();
    const eventId = randomUUID();
    await t.subscribe(accountId, eventId, true);
    const bad: [FanNoticeKind, Vars][] = [
      ['CANCELLATION_ALERT', { body: `${EMAIL}로 보냈습니다` }],
      ['CANCELLATION_ALERT', { body: '010-1234-5678로 연락하세요' }],
      ['CANCELLATION_ALERT', { title: '+82 10 1234 5678' }],
      ['CANCELLATION_ALERT', { seatNumber: 'A-1' }],
      ['REFUNDED', { refundAmount: 1, email: EMAIL }],
      ['REFUNDED', { memo: '메모' }],
    ];
    for (const [kind, vars] of bad) await expect(t.notice(kind, accountId, 'EMAIL', vars, eventId), JSON.stringify(vars)).rejects.toMatchObject({ code: 'INVALID' });
    expect(t.store.jobs.size).toBe(0);

    await t.notice('REFUNDED', accountId, 'EMAIL', { refundAmount: 110_000 });
    await t.notice('CANCELLATION_ALERT', accountId, 'WEB_PUSH', ALERT, eventId);
    const tables = () => JSON.stringify([[...t.store.jobs.values()], t.store.deliveries]);
    const before = tables();
    expect(await t.worker.processDue(new Date(t.clock.now()))).toMatchObject({ sent: 2 });
    const body = t.mail.sent[0]!.body;
    for (const text of [before, tables()]) for (const secret of [EMAIL, body, 'fcm.googleapis.com']) expect(text).not.toContain(secret);
  });
});
