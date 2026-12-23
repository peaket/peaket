// F-06-9-load L0: 부하를 받는 워커 바퀴(N-T32 ⑰-a~⑰-d)와 우리 쪽 초당 한도 거절 미루기(N-T32 ⑱·⑱-b).
// 정본: docs/features/notify.md §4.1 '부하를 받는 워커 바퀴'(5초·50개씩·바퀴 4초·동시 8개·한도 거절 1초 [가정])·§4.6(재시도 1분·5분…)·§10,
//       docs/review/plans/F-06-9-load.md §4·§5.
// - 진짜 FanNotificationWorker·NotificationIntake·SesMailTransport(토큰 버킷 포함)를 돈다. 바꾸는 것은 저장소(src 메모리 어댑터를 상속해 임대만 센다),
//   메일 대행 SDK 클라이언트(SesClientLike 대역), 시계(fakeClock)뿐이다. 업무 로직은 대역으로 바꾸지 않는다.
// - 시험 먼저: 기준 트리에는 processRound와 바퀴 상수가 없다. 타입 검사를 깨지 않으려고 바퀴 메서드는 좁은 교집합 타입(RoundWorker)으로,
//   상수는 공개 면(index.ts)에서 이름으로 읽는다. 이름은 계획 §4가 정했다(NOTIFY_ROUND_INTERVAL_MS·NOTIFY_LEASE_BATCH·NOTIFY_ROUND_BUDGET_MS·NOTIFY_SEND_CONCURRENCY).
// - 단언 값(50·8·4초·1초·1분)은 정본 §4.1·§4.6에서 가져온다. 코드 상수는 '정본 값과 같은가'만 본다(⑰-d).
import { randomUUID } from 'node:crypto';
import { fakeClock, type FakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as notifyApi from '../src/modules/notify/index.js';
import {
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  MemoryFanNotifyStore,
  MemoryRecipientDirectory,
  NotificationIntake,
  SesMailTransport,
  type MailMessage,
  type MailSendResult,
  type MailTransport,
  type WorkerResult,
} from '../src/modules/notify/index.js';
import type { SesClientLike, SesSendInput } from '../src/modules/notify/adapters/ses-mail-transport.js';
import { OPTOUT_KEY, vapidKeys } from './fan-notify-support.js';

/** 2026-12-10 12:00 KST(밤·광고 규칙과 겹치지 않는 낮) */
const NOW = Date.parse('2026-12-10T12:00:00+09:00');
/** 정본 §4.1: 한 번에 집는 수 */
const CANON_LEASE_BATCH = 50;
/** 정본 §4.1: 한 묶음의 동시 보내기 수 [가정] */
const CANON_SEND_CONCURRENCY = 8;
/** 정본 §4.1: 바퀴 시간 [가정] */
const CANON_ROUND_BUDGET_MS = 4_000;
/** 정본 §4.1: 워커 바퀴 간격 [가정] */
const CANON_ROUND_INTERVAL_MS = 5_000;
/** 정본 §4.1: 우리 쪽 한도 거절 미룸 [가정] */
const CANON_LOCAL_LIMIT_DEFER_MS = 1_000;
/** 정본 §4.6·§10: 대행사 429의 첫 재시도 간격 */
const CANON_FIRST_RETRY_MS = 60_000;

/** 계획 §4의 새 공개 메서드. 기준 트리에는 없어서 부르면 TypeError다 */
type RoundWorker = FanNotificationWorker & { processRound(now: Date): Promise<WorkerResult> };
const roundOf = (w: FanNotificationWorker): RoundWorker => w as RoundWorker;

/** 공개 면의 바퀴 상수(계획 §4 이름). 없으면 undefined다 */
const exported = (name: string): unknown => Reflect.get(notifyApi, name);

/** src 메모리 저장소 그대로이고 임대 호출(넘긴 limit과 돌려준 수)만 센다(통과 감시) */
class CountingStore extends MemoryFanNotifyStore {
  readonly leases: { limit: number; got: number }[] = [];
  override async leaseDueJobs(now: Date, limit: number, leaseMs: number) {
    const got = await super.leaseDueJobs(now, limit, leaseMs);
    this.leases.push({ limit, got: got.length });
    return got;
  }
}

/** 보낼 때마다 시계를 앞당기는 메일 대역(바퀴 시간 예산을 쓰게 한다) */
class SlowMail implements MailTransport {
  readonly inner = new FakeMailTransport();
  constructor(
    private readonly clock: FakeClock,
    private readonly perSendMs: number,
  ) {}
  async send(input: MailMessage): Promise<MailSendResult> {
    this.clock.advance(this.perSendMs);
    return this.inner.send(input);
  }
}

/** 동시에 걸린 보내기 수의 최댓값을 세는 메일 대역. 매크로 작업 한 번을 양보해 같은 묶음의 보내기가 겹치게 한다(시간 대기 아님) */
class GatedMail implements MailTransport {
  readonly inner = new FakeMailTransport();
  inflight = 0;
  maxInflight = 0;
  async send(input: MailMessage): Promise<MailSendResult> {
    this.inflight += 1;
    this.maxInflight = Math.max(this.maxInflight, this.inflight);
    try {
      await new Promise<void>((r) => setImmediate(r));
      return await this.inner.send(input);
    } finally {
      this.inflight -= 1;
    }
  }
}

/** 실제 SesMailTransport 앞에 두고 워커가 전송기를 몇 번 불렀는지만 센다(통과 감시) */
class SpyMail implements MailTransport {
  calls = 0;
  constructor(private readonly inner: MailTransport) {}
  async send(input: MailMessage): Promise<MailSendResult> {
    this.calls += 1;
    return this.inner.send(input);
  }
}

/** SES v2 SDK 클라이언트 대역(SesClientLike). 받는 주소별로 정한 실패를 AWS SDK 오류 모양($metadata.httpStatusCode)으로 던진다 */
class SesClientDouble implements SesClientLike {
  readonly sent: SesSendInput[] = [];
  readonly throttled = new Set<string>();
  async send(input: SesSendInput): Promise<{ MessageId?: string }> {
    const to = input.Destination.ToAddresses[0] ?? '';
    if (this.throttled.has(to)) throw Object.assign(new Error('Maximum sending rate exceeded.'), { name: 'ThrottlingException', $metadata: { httpStatusCode: 429 } });
    this.sent.push(input);
    return { MessageId: `ses-${this.sent.length}` };
  }
}

const ses = (client: SesClientLike, clock: FakeClock, ratePerSec: number) =>
  new SesMailTransport({
    client,
    region: 'ap-northeast-2',
    snsTopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:peaket-notify-events',
    from: 'no-reply@notify.peaket.example',
    fromDomain: 'notify.peaket.example',
    configurationSet: 'peaket-notify',
    ratePerSec,
    clock: () => clock.now(),
  });

function harness(o: { mail?: (clock: FakeClock) => MailTransport; sms?: FakeSmsTransport } = {}) {
  const clock = fakeClock({ now: NOW });
  const store = new CountingStore();
  const recipients = new MemoryRecipientDirectory();
  const intake = new NotificationIntake({ store, clock, optOutKey: OPTOUT_KEY });
  const mail = o.mail?.(clock) ?? new FakeMailTransport();
  const sms = o.sms ?? new FakeSmsTransport();
  const worker = new FanNotificationWorker({ store, mail, push: new FakePushTransport(), sms, recipients, clock, optOutKey: OPTOUT_KEY, vapid: vapidKeys() });
  const account = (email: string) => {
    const accountId = randomUUID();
    recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email, phone: '+821055551234' });
    return accountId;
  };
  const fan = account('fan@example.test');
  /** 환급 완료 이메일 작업 n개(거래 알림, 이메일 한 채널) */
  const emails = async (n: number, accountId = fan) => {
    for (let i = 0; i < n; i += 1) {
      await intake.tradeEvent({ type: 'REFUNDED', orderId: randomUUID(), eventId: randomUUID(), accountId, occurredAtMs: clock.now(), refundAmount: 50_000 });
    }
  };
  /** 월렛 안내 문자 작업 n개(문자 채널) */
  const texts = async (n: number) => {
    for (let i = 0; i < n; i += 1) {
      await intake.notice({ kind: 'WALLET_OPEN_REMINDER', targetId: randomUUID(), accountId: fan, channel: 'SMS', vars: { title: '월렛을 열어 주세요', body: '공연 전날입니다.', url: '/my/tickets' } });
    }
  };
  return { clock, store, recipients, intake, mail, sms, worker, round: roundOf(worker), account, fan, emails, texts };
}

describe('F-06-9-load N-T32 ⑰ 부하를 받는 워커 바퀴(L0, 가짜 시계)', () => {
  test('N-T32 ⑰-a 한 바퀴는 보낼 때가 된 행이 50개 미만이 될 때까지 50개씩 이어 집는다', async () => {
    const t = harness();
    await t.emails(120);
    expect(t.store.jobs.size).toBe(120);

    const r = await t.round.processRound(new Date(t.clock.now()));
    // 120개 모두 한 바퀴에 시도하고 보낸다. 임대는 50·50·20 세 번이고 매번 정본의 50개를 청한다
    expect(r).toMatchObject({ attempted: 120, sent: 120, retrying: 0, dead: 0 });
    expect(t.store.leases).toEqual([
      { limit: CANON_LEASE_BATCH, got: 50 },
      { limit: CANON_LEASE_BATCH, got: 50 },
      { limit: CANON_LEASE_BATCH, got: 20 },
    ]);
    expect((t.mail as FakeMailTransport).sent).toHaveLength(120);
    expect(t.store.jobs.size).toBe(0);
    expect(t.store.deliveries.filter((d) => d.status === 'SENT')).toHaveLength(120);

    // 보낼 것이 없으면 한 번 집어 보고 끝낸다
    const empty = harness();
    expect(await roundOf(empty.worker).processRound(new Date(empty.clock.now()))).toMatchObject({ attempted: 0, sent: 0 });
    expect(empty.store.leases).toEqual([{ limit: CANON_LEASE_BATCH, got: 0 }]);
  });

  test('N-T32 ⑰-b 바퀴 시간 예산(4초)을 다 쓰면 남은 행을 임대 없이 다음 바퀴로 넘긴다', async () => {
    // 보낼 때마다 100ms가 지난다: 40통이면 정본 바퀴 시간 4초를 다 쓴다
    const t = harness({ mail: (clock) => new SlowMail(clock, 100) });
    await t.emails(120);
    const start = t.clock.now();

    const first = await t.round.processRound(new Date(start));
    // 예산을 다 쓴 뒤로는 새로 집지 않는다. 묶음 경계에서 멈추면 50, 동시 묶음 경계에서 멈추면 40 이상 50 이하다
    expect(first.sent).toBeGreaterThanOrEqual(CANON_ROUND_BUDGET_MS / 100);
    expect(first.sent).toBeLessThanOrEqual(CANON_LEASE_BATCH);
    expect(t.store.leases).toHaveLength(1);
    expect(t.clock.now() - start).toBeGreaterThanOrEqual(CANON_ROUND_BUDGET_MS);
    // 남은 행은 임대가 풀린 채 지금 보낼 수 있고 시도 수를 쓰지 않았다
    const left = [...t.store.jobs.values()];
    expect(left).toHaveLength(120 - first.sent);
    for (const j of left) {
      expect(j.leaseUntil, j.dedupKey).toBeNull();
      expect(j.attempts, j.dedupKey).toBe(0);
      expect(j.nextAttemptAt.getTime(), j.dedupKey).toBeLessThanOrEqual(t.clock.now());
    }

    // 다음 바퀴가 남은 행을 집는다
    const second = await t.round.processRound(new Date(t.clock.now()));
    expect(second.sent).toBeGreaterThanOrEqual(CANON_ROUND_BUDGET_MS / 100);
    expect(t.store.jobs.size).toBe(120 - first.sent - second.sent);
    expect((t.mail as SlowMail).inner.sent).toHaveLength(first.sent + second.sent);
  });

  test('N-T32 ⑰-c 한 묶음의 동시 보내기는 정본의 8개까지 겹치고 그것을 넘지 않는다', async () => {
    const t = harness({ mail: () => new GatedMail() });
    await t.emails(CANON_LEASE_BATCH);
    const r = await t.round.processRound(new Date(t.clock.now()));
    expect(r).toMatchObject({ attempted: CANON_LEASE_BATCH, sent: CANON_LEASE_BATCH });
    const gated = t.mail as GatedMail;
    // 직렬(1)이 아니고 정본 동시 수를 넘지 않는다. 50개면 그 수까지 실제로 겹친다
    expect(gated.maxInflight).toBe(CANON_SEND_CONCURRENCY);
    expect(gated.inner.sent).toHaveLength(CANON_LEASE_BATCH);
    expect(gated.inflight).toBe(0);
  });

  test('N-T32 ⑰-d 바퀴 상수는 공개 면에 있고 정본 §4.1 값(5초·50개·4초·8개)이며 processDue의 기본 집기도 50개다', async () => {
    expect({
      NOTIFY_ROUND_INTERVAL_MS: exported('NOTIFY_ROUND_INTERVAL_MS'),
      NOTIFY_LEASE_BATCH: exported('NOTIFY_LEASE_BATCH'),
      NOTIFY_ROUND_BUDGET_MS: exported('NOTIFY_ROUND_BUDGET_MS'),
      NOTIFY_SEND_CONCURRENCY: exported('NOTIFY_SEND_CONCURRENCY'),
    }).toEqual({
      NOTIFY_ROUND_INTERVAL_MS: CANON_ROUND_INTERVAL_MS,
      NOTIFY_LEASE_BATCH: CANON_LEASE_BATCH,
      NOTIFY_ROUND_BUDGET_MS: CANON_ROUND_BUDGET_MS,
      NOTIFY_SEND_CONCURRENCY: CANON_SEND_CONCURRENCY,
    });
    // 기존 processDue(now)도 limit 없이 부르면 정본의 50개를 청한다(계획 §4)
    const t = harness();
    await t.emails(60);
    await t.worker.processDue(new Date(t.clock.now()));
    expect(t.store.leases[0]).toEqual({ limit: CANON_LEASE_BATCH, got: CANON_LEASE_BATCH });
  });

  describe('운영 시작 경로(start)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    test('N-T32 ⑰-e 운영 경로 start()는 정본 간격(5초)마다 processRound 규칙으로 한 틱에 50개씩 이어 집어 다 보내고, stop() 뒤에는 돌지 않는다', async () => {
      // 운영 src/main.ts는 fanNotifyWorker.start()를 인자 없이 부른다. 바퀴 간격 타이머만 가짜로 바꾼다(시험 리뷰 RV-03)
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const t = harness();
      await t.emails(120);
      t.worker.start();
      try {
        // 간격 전에는 한 번도 집지 않는다
        await vi.advanceTimersByTimeAsync(CANON_ROUND_INTERVAL_MS - 1);
        expect(t.store.leases).toEqual([]);
        // 한 틱: 50·50·20을 이어 집어 120개를 모두 보낸다(기준 트리는 틱마다 processDue 20개 직렬)
        await vi.advanceTimersByTimeAsync(1);
        await expect.poll(() => t.store.leases, { timeout: 3_000 }).toEqual([
          { limit: CANON_LEASE_BATCH, got: 50 },
          { limit: CANON_LEASE_BATCH, got: 50 },
          { limit: CANON_LEASE_BATCH, got: 20 },
        ]);
        await expect.poll(() => t.store.jobs.size, { timeout: 3_000 }).toBe(0);
        expect((t.mail as FakeMailTransport).sent).toHaveLength(120);
      } finally {
        t.worker.stop();
      }
      // stop() 뒤에는 새 작업이 있어도 간격이 여러 번 지나도 집지 않는다
      const before = t.store.leases.length;
      await t.emails(10);
      await vi.advanceTimersByTimeAsync(3 * CANON_ROUND_INTERVAL_MS);
      expect(t.store.leases).toHaveLength(before);
      expect(t.store.jobs.size).toBe(10);
    }, 10_000);

    test('N-T32 ⑰-f 우리 쪽 초당 한도에 막혀 끝난 바퀴는 5초를 기다리지 않고 1초 뒤에 이어 돌아 한도만큼 계속 보낸다', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
      const client = new SesClientDouble();
      const t = harness({ mail: (clock) => ses(client, clock, 2) });
      await t.emails(9);
      const second = async () => {
        t.clock.advance(1_000);
        await vi.advanceTimersByTimeAsync(1_000);
        // 바퀴 안의 마이크로 작업이 다 끝날 때까지 둔다
        for (let i = 0; i < 50; i += 1) await new Promise<void>((r) => setImmediate(r));
      };
      t.worker.start();
      try {
        const sentAt: number[] = [];
        for (let s = 1; s <= 10; s += 1) {
          await second();
          sentAt.push(client.sent.length);
        }
        // 첫 바퀴는 5초에 돌고, 그 뒤로는 초마다 한도 2통씩 간다(전에는 10초에 4통이었다)
        expect(sentAt).toEqual([0, 0, 0, 0, 2, 4, 6, 8, 9, 9]);
        expect(t.store.jobs.size).toBe(0);

        // 막힌 것이 없으면 다시 5초 간격이다: 마지막 막힌 바퀴 뒤로 1초마다 집지 않는다
        const leases = t.store.leases.length;
        for (let s = 1; s <= 4; s += 1) await second();
        expect(t.store.leases).toHaveLength(leases);
        await second();
        expect(t.store.leases).toHaveLength(leases + 1);

        // 이어 돌기를 기다리는 중에 멈추면 더 돌지 않는다
        await t.emails(5);
        while (client.sent.length < 11) await second();
        t.worker.stop();
        const stopped = t.store.leases.length;
        for (let s = 1; s <= 10; s += 1) await second();
        expect(t.store.leases).toHaveLength(stopped);
        expect(t.store.jobs.size).toBe(3);
      } finally {
        t.worker.stop();
      }
    }, 10_000);
  });
});

describe('F-06-9-load N-T32 ⑱ 우리 쪽 초당 한도 거절 미루기(L0, 실제 SesMailTransport 토큰 버킷)', () => {
  test('N-T32 ⑱ 우리 쪽 초당 한도에 막힌 작업은 시도로 세지 않고 1초 안으로 미루며 그 바퀴에 그 채널을 더 부르지 않는다', async () => {
    const client = new SesClientDouble();
    let spy: SpyMail | undefined;
    const t = harness({
      mail: (clock) => {
        spy = new SpyMail(ses(client, clock, 2));
        return spy;
      },
    });
    await t.emails(20);
    await t.texts(5);
    const now = t.clock.now();

    await t.round.processRound(new Date(now));
    // 대행사(SDK)는 초당 한도 2통만 불렸다
    expect(client.sent).toHaveLength(2);
    // 다른 채널(문자)은 같은 바퀴에 그대로 간다
    expect(t.sms.sent).toHaveLength(5);
    // 한도에 막힌 뒤로 그 바퀴에서 이메일 작업을 전송기에 더 넘기지 않았다(20개 모두 넘기면 막힌 뒤에도 부른 것이다)
    expect(spy!.calls).toBeLessThan(20);
    // 남은 18개는 시도 수 그대로·임대 없음·1초 안의 다음 시각이고 원장에 기록이 없다
    const left = [...t.store.jobs.values()];
    expect(left).toHaveLength(18);
    for (const j of left) {
      expect(j.channel).toBe('EMAIL');
      expect(j.attempts, j.dedupKey).toBe(0);
      expect(j.leaseUntil, j.dedupKey).toBeNull();
      expect(j.nextAttemptAt.getTime() - now, j.dedupKey).toBeGreaterThan(0);
      expect(j.nextAttemptAt.getTime() - now, j.dedupKey).toBeLessThanOrEqual(CANON_LOCAL_LIMIT_DEFER_MS);
    }
    expect(t.store.deliveries.filter((d) => d.channel === 'EMAIL')).toHaveLength(2);

    // 1초 뒤 바퀴: 버킷이 다시 차 2통이 더 가고, 미룬 작업은 여전히 시도 수를 쓰지 않았다
    t.clock.advance(CANON_LOCAL_LIMIT_DEFER_MS);
    await t.round.processRound(new Date(t.clock.now()));
    expect(client.sent).toHaveLength(4);
    expect([...t.store.jobs.values()].every((j) => j.attempts === 0)).toBe(true);
    expect(t.store.jobs.size).toBe(16);
  });

  test('N-T32 ⑱-b 한 번 집기(processDue)에서도 우리 쪽 한도 거절은 시도 0·1초 안이고, 대행사가 실제로 준 429는 지금처럼 시도 1·1분 뒤다(대조군)', async () => {
    const client = new SesClientDouble();
    const t = harness({ mail: (clock) => ses(client, clock, 1) });
    // 첫 작업은 대행사가 429를 주는 주소, 다음 둘은 보통 주소다(같은 시각이면 집는 차례가 흔들리므로 1ms씩 띄운다)
    const throttledFan = t.account('throttled@example.test');
    client.throttled.add('throttled@example.test');
    await t.emails(1, throttledFan);
    t.clock.advance(1);
    await t.emails(2);
    t.clock.advance(1);
    const now = t.clock.now();

    await t.worker.processDue(new Date(now));
    // 토큰 하나는 429 주소가 썼다(대행사를 불렀다). 나머지 둘은 대행사를 부르지 않았다
    expect(client.sent).toHaveLength(0);
    const jobs = [...t.store.jobs.values()];
    expect(jobs).toHaveLength(3);
    const real429 = jobs.find((j) => j.accountId === throttledFan)!;
    // 대조군: 대행사 429는 §10대로 시도 1·정본 첫 간격 1분 뒤
    expect(real429).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(real429.nextAttemptAt.getTime() - now).toBe(CANON_FIRST_RETRY_MS);
    // 우리 쪽 한도 거절: 시도 0, 1초 안, 끝내지 않았다
    for (const j of jobs.filter((x) => x.accountId !== throttledFan)) {
      expect(j.attempts, '우리 쪽 한도 거절이 시도 수를 썼다(R2)').toBe(0);
      expect(j.nextAttemptAt.getTime() - now, '우리 쪽 한도 거절을 정본 재시도 간격으로 미뤘다(R2)').toBeLessThanOrEqual(CANON_LOCAL_LIMIT_DEFER_MS);
      expect(j.nextAttemptAt.getTime() - now).toBeGreaterThan(0);
      expect(j.leaseUntil).toBeNull();
    }
    expect(t.store.deliveries).toHaveLength(0);
  });
});
