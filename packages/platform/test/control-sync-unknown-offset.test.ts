// 막 뜬 브로커가 위치를 모를 때(-1)의 제어 토픽 소비(docs/features/identity.md §12 I-T48 ③, ADR-0103 결정 2의 보충 2026-12-15,
// 계획 docs/review/plans/FIX-control-sync-offset-2026-12-15.md). Kafka 관리 클라이언트(@confluentinc/kafka-javascript 1.11.0)는 파티션 오류를
// 던지지 않고 offset·low·high를 -1로 돌려준다(실제 브로커를 멈췄다 되살리며 본 값). 소비자에게 -1은 '끝부터'라 그대로 쓰면 지난 사건을 건너뛴다.
// 클라이언트만 메모리 대역으로 바꾸고(허용 목록 '장애 주입') 도우미 startServiceControlSync부터 HTTP 401까지는 진짜를 탄다.
import 'reflect-metadata';
import { createRequire } from 'node:module';
import { Controller, Get, Module } from '@nestjs/common';
import type { KafkaJS } from '@confluentinc/kafka-javascript';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CONTROL_TOPICS, Roles, createService, type PlatformService } from '../src/index.js';
import { startServiceControlSync, type ServiceControlSync, type ServiceControlSyncOptions } from '../src/stream-worker.js';
import { collector, sample } from './fixture.js';

const SERVICE = 'offset-svc';
const SETTING_KEY = 'PLATFORM:FEATURE_FLAG:offset-test';
const ASSIGN = -175;
const TOPICS = [CONTROL_TOPICS.sessionsTerminated, CONTROL_TOPICS.settings];
const PARTITIONS = 3;

@Controller('v1/offset')
class FanController {
  @Get('me')
  @Roles(['fan'])
  me() {
    return { ok: true };
  }
}

@Module({ controllers: [FanController] })
class OffsetModule {}

type Rec = { key: string; value: Buffer; timestamp: number };
type Part = 'low' | 'high' | 'byTime';

/** Kafka 클라이언트의 관리·소비 대역. 위치 -1(모름)의 뜻은 진짜와 같다: 관리 답에서는 '모름', 소비 시작 위치에서는 '끝부터' */
class FakeKafka {
  readonly logs = new Map<string, Rec[][]>(TOPICS.map((t) => [t, Array.from({ length: PARTITIONS }, () => [])]));
  /** 이 답을 -1로 준다 */
  unknown: (topic: string, partition: number, part: Part) => boolean = () => false;
  /** 시각으로 찾은 뒤, 클라이언트가 안에서 끝을 다시 재기 전에 부른다 */
  duringByTime: (topic: string) => void = () => undefined;
  /** 소비자에게 사건을 넘기지 않고 붙잡아 둔다 */
  hold = false;
  /** 토픽마다 끝 위치를 물은 수 */
  readonly asked = new Map<string, number>();
  /** 소비자가 받은 시작 위치(토픽·파티션·위치) */
  readonly starts: { topic: string; partition: number; offset: number }[] = [];
  readonly #readers = new Set<{ topic: string; next: number[]; each: (p: { topic: string; partition: number; message: unknown }) => Promise<void> }>();

  append(topic: string, partition: number, r: Rec): void {
    this.logs.get(topic)![partition]!.push(r);
    void this.deliver();
  }

  async deliver(): Promise<void> {
    if (this.hold) return;
    for (const r of this.#readers)
      for (let p = 0; p < PARTITIONS; p++) {
        const log = this.logs.get(r.topic)![p]!;
        while (r.next[p]! < log.length) {
          const offset = r.next[p]!++;
          const m = log[offset]!;
          await r.each({ topic: r.topic, partition: p, message: { offset: String(offset), key: Buffer.from(m.key), value: m.value, headers: {}, timestamp: String(m.timestamp) } });
        }
      }
  }

  admin() {
    const end = (topic: string, p: number) => (this.unknown(topic, p, 'high') ? -1 : this.logs.get(topic)![p]!.length);
    const each = Array.from({ length: PARTITIONS }, (_, p) => p);
    return {
      connect: async () => undefined,
      disconnect: async () => undefined,
      fetchTopicOffsets: async (topic: string) => {
        this.asked.set(topic, (this.asked.get(topic) ?? 0) + 1);
        return each.map((partition) => {
          const high = String(end(topic, partition));
          return { partition, offset: high, high, low: this.unknown(topic, partition, 'low') ? '-1' : '0' };
        });
      },
      // 진짜처럼 그 시각 뒤 사건이 없으면 '나중에 잰 끝'으로 바꿔 준다. byTime은 시각으로 찾기와 그 안의 끝 재기가 함께 실패한 때다
      // (찾기만 실패하면 진짜는 -1이 아니라 끝을 준다. 이 관리 조회로는 '사건 없음'과 가르지 못한다, 계획 '남는 위험')
      fetchTopicOffsetsByTimestamp: async (topic: string, at: number) => {
        const found = each.map((p) => (this.unknown(topic, p, 'byTime') ? -1 : this.logs.get(topic)![p]!.findIndex((r) => r.timestamp >= at)));
        this.duringByTime(topic);
        return each.map((partition) => ({ partition, offset: String(found[partition]! < 0 ? (this.unknown(topic, partition, 'byTime') ? -1 : end(topic, partition)) : found[partition]!) }));
      },
    };
  }

  consumer(config: { rebalance_cb: (e: { code: number }, a: { topic: string; partition: number }[]) => { topic: string; partition: number; offset: number }[] | undefined }) {
    let topic = '';
    let reader: (typeof this.starts)[number] | undefined | object;
    return {
      connect: async () => undefined,
      subscribe: async (s: { topics: string[] }) => void (topic = s.topics[0]!),
      run: async (o: { eachMessage: (p: { topic: string; partition: number; message: unknown }) => Promise<void> }) => {
        const assigned = config.rebalance_cb({ code: ASSIGN }, Array.from({ length: PARTITIONS }, (_, partition) => ({ topic, partition })))!;
        this.starts.push(...assigned);
        const r = { topic, next: assigned.map((a) => (a.offset === -1 ? this.logs.get(topic)![a.partition]!.length : a.offset)), each: o.eachMessage };
        reader = r;
        this.#readers.add(r);
        void this.deliver();
      },
      disconnect: async () => void this.#readers.delete(reader as never),
    };
  }
}

let kafka: FakeKafka;
let svc: PlatformService;
let sync: ServiceControlSync | undefined;
let seq = 0;

beforeEach(() => {
  kafka = new FakeKafka();
  const { KafkaJS: K } = createRequire(import.meta.url)('@confluentinc/kafka-javascript') as { KafkaJS: typeof KafkaJS };
  vi.spyOn(K, 'Kafka').mockImplementation(function () {
    return { admin: () => kafka.admin(), consumer: (c: never) => kafka.consumer(c) } as never;
  } as never);
});
afterEach(async () => {
  await sync?.close();
  sync = undefined;
  await svc?.close();
  vi.restoreAllMocks();
});

const terminated = (sessionId: string): Rec => {
  const timestamp = Date.now();
  const accountId = `acc-${(seq += 1)}`;
  return { key: accountId, timestamp, value: Buffer.from(JSON.stringify({ accountId, sessionId, reason: 'LOGOUT', terminatedAt: new Date(timestamp).toISOString() })) };
};
const setting = (): Rec => {
  const timestamp = Date.now();
  return {
    key: SETTING_KEY,
    timestamp,
    value: Buffer.from(JSON.stringify({ commandId: `cmd-${(seq += 1)}`, key: 'FEATURE_FLAG', scope: 'PLATFORM', value: { on: true }, expiresAt: null, actor: 'ops-1', occurredAt: new Date(timestamp).toISOString(), eventKey: `ek-${seq}` })),
  };
};

// real-time: 다시 재는 간격(5ms)과 준비 한도를 실제 시계로 돈다. 판정은 조건을 기다리고, 물은 횟수로 '다시 쟀다'를 본다
async function start(o: ServiceControlSyncOptions = {}): Promise<void> {
  const env = { PEAKET_ENV: 'ci', PEAKET_KAFKA_BROKERS: '127.0.0.1:1', PEAKET_POD: 'pod-offset', PEAKET_LOG_LEVEL: 'fatal' };
  svc = await createService({ name: SERVICE, module: OffsetModule, env, logDestination: collector().stream });
  sync = startServiceControlSync(svc, env, { degradeAfterMs: 60_000, retryMs: 5, measureMs: 10, ...o });
}
const status = async (sid: string) => (await svc.http.inject({ method: 'GET', url: '/v1/offset/me', headers: { 'x-user-id': 'acc-1', 'x-session-id': sid, 'x-user-aud': 'fan' } })).statusCode;
const ready = async () => {
  const r = await svc.management.inject({ method: 'GET', url: '/ready' });
  return { status: r.statusCode, pending: [...((JSON.parse(r.payload) as { pending?: string[] }).pending ?? [])].sort() };
};
const lagging = async (kind: string) => sample((await svc.management.inject({ method: 'GET', url: '/metrics' })).payload, 'control_sync_lagging', { service: SERVICE, kind });
/** 두 토픽 모두 지금부터 n번 더 물을 때까지 */
const askedMore = async (n: number, topics = TOPICS) => {
  const from = topics.map((t) => kafka.asked.get(t) ?? 0);
  await vi.waitFor(() => topics.forEach((t, i) => expect(kafka.asked.get(t) ?? 0).toBeGreaterThanOrEqual(from[i]! + n)), 5_000);
};
const seed = () => {
  for (let p = 0; p < PARTITIONS; p++) kafka.append(CONTROL_TOPICS.sessionsTerminated, p, terminated(`s-old-${p}`));
  kafka.append(CONTROL_TOPICS.settings, 1, setting());
};
const expectCaughtUp = async () => {
  await vi.waitFor(async () => expect(await ready()).toEqual({ status: 200, pending: [] }), 5_000);
  await vi.waitFor(async () => {
    for (let p = 0; p < PARTITIONS; p++) expect(await status(`s-old-${p}`), `파티션 ${p}`).toBe(401);
    expect(sync!.sync.settings.get(SETTING_KEY)?.value).toEqual({ on: true });
  }, 5_000);
  expect(await status('s-live')).toBe(200);
  for (const s of kafka.starts) expect(s.offset, `${s.topic} 파티션 ${s.partition} 시작 위치`).toBeGreaterThanOrEqual(0);
};

describe('I-T48 ③ 브로커가 위치를 모를 때(-1)', () => {
  test.each<[string, FakeKafka['unknown']]>([
    ['모든 위치(막 뜬 브로커에서 본 모양)', () => true],
    ['끝 위치만', (_t, _p, part) => part === 'high'],
    ['처음 위치만', (_t, _p, part) => part === 'low'],
    ['파티션 하나만', (_t, p) => p === 1],
  ])('[ASVS v5.0.0-16.5.2] [ASVS v5.0.0-7.4.1] I-T48 ③-5 %s 모르면 종료 세션도 제어 설정도 다 읽은 것으로 치지 않고 다시 재며, 알게 되면 지난 사건을 처음부터 빠짐없이 적용한다', async (_name, unknown) => {
    seed();
    kafka.unknown = unknown;
    await start();
    await askedMore(3);
    expect(await ready()).toEqual({ status: 503, pending: ['sessions', 'settings'] });
    kafka.unknown = () => false;
    await expectCaughtUp();
  });

  test('[ASVS v5.0.0-16.5.2] [ASVS v5.0.0-7.4.1] I-T48 ③-5 시각으로 찾은 위치(와 그 안에서 잰 끝)만 모르면 종료 세션을 다 읽은 것으로 치지 않고 다시 잰다', async () => {
    seed();
    kafka.unknown = (_t, _p, part) => part === 'byTime';
    await start();
    await askedMore(3, [CONTROL_TOPICS.sessionsTerminated]);
    expect((await ready()).pending).toContain('sessions');
    kafka.unknown = () => false;
    await expectCaughtUp();
  });

  test('[ASVS v5.0.0-16.5.2] [ASVS v5.0.0-7.4.1] I-T48 ③-5 끝을 한 번 잰 바로 뒤 시작 위치를 재는 때에만 끝을 몰라도 지난 종료 사건을 건너뛰지 않는다', async () => {
    seed();
    const topic = CONTROL_TOPICS.sessionsTerminated;
    let hit = false;
    kafka.unknown = (t, _p, part) => {
      const now = t === topic && part === 'high' && kafka.asked.get(topic) === 2;
      hit ||= now;
      return now;
    };
    await start();
    await expectCaughtUp();
    expect(hit).toBe(true);
  });

  test('[ASVS v5.0.0-16.5.2] I-T48 ③-6 계속 모르면 준비 한도 뒤에 정한 대로 준비되지만 두 control_sync_lagging이 1로 남고 다시 재기를 멈추지 않으며, 알게 되면 막고 0이 된다', async () => {
    seed();
    kafka.unknown = () => true;
    await start({ degradeAfterMs: 50 });
    await vi.waitFor(async () => expect((await ready()).status).toBe(200), 5_000);
    await askedMore(5);
    for (const kind of ['sessions', 'settings']) expect(await lagging(kind), kind).toBe(1);
    // 목록이 비어 있다(정본이 정한 남는 한계). 그래서 게이지가 1이어야 한다
    expect(await status('s-old-0')).toBe(200);
    kafka.unknown = () => false;
    await expectCaughtUp();
    for (const kind of ['sessions', 'settings']) await vi.waitFor(async () => expect(await lagging(kind), kind).toBe(0), 5_000);
  });

  test('[ASVS v5.0.0-7.4.1] I-T48 ③-7 읽는 동안 끝 위치를 다시 재다 모르게 돼도 다 읽은 것으로 치지 않는다', async () => {
    seed();
    kafka.hold = true;
    await start();
    await vi.waitFor(() => expect(kafka.starts).toHaveLength(TOPICS.length * PARTITIONS), 5_000);
    kafka.unknown = () => true;
    await askedMore(3);
    expect(await ready()).toEqual({ status: 503, pending: ['sessions', 'settings'] });
    kafka.unknown = () => false;
    kafka.hold = false;
    await kafka.deliver();
    await expectCaughtUp();
  });

  test('[ASVS v5.0.0-7.4.1] I-T48 ③-8 시작 위치를 재는 사이에 온 종료 사건을 건너뛰지 않는다', async () => {
    let sent = false;
    kafka.duringByTime = (topic) => {
      if (sent) return;
      sent = true;
      kafka.append(topic, 2, terminated('s-between'));
    };
    await start();
    await vi.waitFor(async () => expect((await ready()).status).toBe(200), 5_000);
    expect(sent).toBe(true);
    await vi.waitFor(async () => expect(await status('s-between')).toBe(401), 2_000);
  });

  test('I-T48 ③-9 지난 15분에 사건이 없으면 옛 사건을 다시 읽지 않고 끝에서 시작하며 바로 준비된다', async () => {
    const old = terminated('s-ancient');
    kafka.append(CONTROL_TOPICS.sessionsTerminated, 0, { ...old, timestamp: Date.now() - 16 * 60_000 });
    await start();
    await vi.waitFor(async () => expect((await ready()).status).toBe(200), 5_000);
    await vi.waitFor(() => expect(kafka.starts.find((s) => s.topic === CONTROL_TOPICS.sessionsTerminated && s.partition === 0)?.offset).toBe(1), 5_000);
  });
});
