// core-svc relay 프로세스의 설정 읽기 조립(F-07-16-g3 G-3-T7, 계획 docs/review/plans/F-07-16-g3.md §2 AC-G3-08·§3.3, ADR-0445 결정 5·6, ADR-0103 결정 3).
// 정본 값(단언은 여기서 적는다. 코드 상수를 가져오지 않는다):
// - relay는 control.settings만 읽는다(종료 세션 토픽 control.sessions-terminated는 읽지 않는다, sessions:false)
// - 적용한 판 번호 지표 control_settings_applied_version{service="core-svc",key}(ADR-0143 결정 2, ADR-0445 결정 5·6)
// - 멈춤 대상 메시지 키 PLATFORM:FEATURE_FLAG:kopis-report, {enabled:false}면 멈춤(ADR-0445 결정 1·3)
// - 브로커 주소가 없는 local·ci는 읽기를 만들지 않는다(경고 한 줄, ADR-0445 결정 5)
// 가짜 경계: Kafka 방송형 읽기 포트(BroadcastSource)만 메모리 대역이다(packages/platform/test/control.test.ts의 FakeBroker 꼴).
// 그 위의 platform startControlSync·SettingsStore·controlEventCodec, kopis SettingsKopisPause는 진짜다. Docker·Kafka 없음.
// 기다림은 약속(firstRead, 설정 저장소 onChange)을 직접 기다린다. 고정 대기 없음.
import { createPlatformLogger, fakeClock, PlatformMetrics, type BroadcastRecord, type BroadcastSource, type SettingEntry, type SettingsStore } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { SettingsKopisPause } from '../src/modules/kopis/index.js';
import { startRelayControlSync, type RelayControlSync } from '../src/relay-control-sync.js';
import { kst, RecordingLog } from './kopis-doubles.js';

const SETTINGS_TOPIC = 'control.settings';
const SESSIONS_TOPIC = 'control.sessions-terminated';
const PAUSE_KEY = 'PLATFORM:FEATURE_FLAG:kopis-report';
const REVIEWS_KEY = 'PLATFORM:FEATURE_FLAG:reviews';
const NOW = kst('2026-12-02T10:00');
const MIN = 60_000;
/** 대역 원천을 줄 때의 env: 브로커 주소가 있는 환경(원천을 주면 Kafka를 싣지 않는다, 계획 §3.3) */
const WITH_BROKERS = { PEAKET_ENV: 'ci', PEAKET_KAFKA_BROKERS: '127.0.0.1:9092' } as const;

/** 파티션 하나짜리 방송형 토픽 대역. 처음 읽기는 gate가 풀릴 때까지 레코드를 주지 않는다. 만진 토픽과 닫은 수를 남긴다 */
class MemoryBroadcast implements BroadcastSource {
  readonly topics = new Map<string, BroadcastRecord[]>();
  readonly touched: string[] = [];
  closed = 0;
  #gate: Promise<void> = Promise.resolve();
  #wake: (() => void)[] = [];

  /** 첫 읽기를 붙잡는다. 돌려준 함수를 부르면 풀린다 */
  hold(): () => void {
    let release!: () => void;
    this.#gate = new Promise<void>((r) => (release = r));
    return release;
  }

  append(topic: string, key: string, value: unknown, timestamp: number): void {
    const list = this.topics.get(topic) ?? [];
    list.push({ topic, partition: 0, offset: BigInt(list.length), key, value: value === null ? null : Buffer.from(JSON.stringify(value)), headers: {}, timestamp });
    this.topics.set(topic, list);
    for (const w of this.#wake.splice(0)) w();
  }

  async watermarks(topic: string): Promise<Map<number, { low: bigint; high: bigint }>> {
    this.touched.push(topic);
    return new Map([[0, { low: 0n, high: BigInt(this.topics.get(topic)?.length ?? 0) }]]);
  }

  async offsetsAt(topic: string, at: number): Promise<Map<number, bigint>> {
    this.touched.push(topic);
    const list = this.topics.get(topic) ?? [];
    const i = list.findIndex((r) => r.timestamp >= at);
    return new Map([[0, BigInt(i < 0 ? list.length : i)]]);
  }

  async read(topic: string, from: Map<number, bigint>, onRecord: (r: BroadcastRecord) => Promise<void> | void, signal: AbortSignal): Promise<void> {
    this.touched.push(topic);
    await this.#gate;
    let next = Number(from.get(0) ?? 0n);
    while (!signal.aborted) {
      const list = this.topics.get(topic) ?? [];
      while (next < list.length) await onRecord(list[next++]!);
      await new Promise<void>((r) => {
        this.#wake.push(r);
        signal.addEventListener('abort', () => r(), { once: true });
      });
    }
  }

  async close(): Promise<void> {
    this.closed++;
  }
}

/** control.settings 사건 JSON(asyncapi SettingChanged, 운영 해독기 controlEventCodec이 읽는 모양) */
function flagEvent(enabled: boolean, occurredAt: number) {
  return {
    commandId: `00000000-0000-4000-8000-${String(occurredAt).padStart(12, '0').slice(-12)}`,
    key: 'FEATURE_FLAG',
    scope: 'PLATFORM',
    value: { enabled },
    expiresAt: null,
    actor: '00000000-0000-4000-8000-0000000000aa',
    occurredAt,
    eventKey: `00000000-0000-4000-8000-${String(occurredAt + 7).padStart(12, '0').slice(-12)}`,
  };
}

/** 진짜 platform 로거의 출력 목적지만 시험의 배열로 받는다 */
function capturedLogger() {
  const lines: Record<string, unknown>[] = [];
  const logger = createPlatformLogger({
    service: 'core-svc',
    env: 'ci',
    version: 'test',
    clock: fakeClock({ now: NOW }),
    level: 'info',
    destination: { write: (s: string) => void lines.push(JSON.parse(s) as Record<string, unknown>) },
  });
  return { logger, lines };
}

/** 그 키의 다음 변경을 기다린다(설정 저장소 onChange) */
function nextChange(settings: SettingsStore, key: string): Promise<SettingEntry | undefined> {
  return new Promise((resolve) => {
    const off = settings.onChange((k, e) => {
      if (k !== key) return;
      off();
      resolve(e);
    });
  });
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  void p.then(
    () => (done = true),
    () => (done = true),
  );
  await flush();
  return done;
}

const opened: RelayControlSync[] = [];
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
});

async function start(broadcast: MemoryBroadcast) {
  const registry = new PlatformMetrics('core-svc').registry;
  const { logger, lines } = capturedLogger();
  const control = await startRelayControlSync(WITH_BROKERS, { service: 'core-svc', registry, logger, clock: fakeClock({ now: NOW }), source: broadcast });
  if (control === undefined) throw new Error('대역 원천을 줬는데 설정 읽기를 만들지 않았다');
  opened.push(control);
  return { control, registry, lines };
}

describe('F-07-16-g3 G-3-T7 relay 설정 읽기 조립(ADR-0445 결정 5·6, AC-G3-08)', () => {
  test('F-07-16-g3 G-3-T7 ① control.settings만 읽고(종료 세션 토픽을 읽지 않음) 토픽을 끝까지 읽은 뒤에 firstRead가 풀린다', async () => {
    const broadcast = new MemoryBroadcast();
    broadcast.append(SETTINGS_TOPIC, REVIEWS_KEY, flagEvent(false, NOW - 9 * MIN), NOW - 9 * MIN);
    broadcast.append(SETTINGS_TOPIC, PAUSE_KEY, flagEvent(false, NOW - 5 * MIN), NOW - 5 * MIN);
    broadcast.append(SESSIONS_TOPIC, 'acc', { sessionId: 's-1', accountId: 'acc', reason: 'LOGOUT', terminatedAt: NOW - MIN }, NOW - MIN);
    const release = broadcast.hold();
    const { control } = await start(broadcast);

    // 레코드를 주기 전에는 첫 읽기가 끝나지 않는다
    expect(await settled(control.firstRead)).toBe(false);
    expect(control.settings.get(PAUSE_KEY)).toBeUndefined();

    release();
    await control.firstRead;
    expect(control.settings.get(REVIEWS_KEY)?.value).toEqual({ enabled: false });
    expect(control.settings.get(PAUSE_KEY)?.value).toEqual({ enabled: false });
    expect([...new Set(broadcast.touched)]).toEqual([SETTINGS_TOPIC]);
  });

  test('F-07-16-g3 G-3-T7 ② 원천의 kopis-report {enabled:false} 사건이 그 설정을 붙인 SettingsKopisPause를 멈춤으로, 뒤이은 {enabled:true}가 실행으로 바꾼다', async () => {
    const broadcast = new MemoryBroadcast();
    broadcast.append(SETTINGS_TOPIC, PAUSE_KEY, flagEvent(false, NOW - 5 * MIN), NOW - 5 * MIN);
    const { control } = await start(broadcast);
    const pause = new SettingsKopisPause({ log: new RecordingLog(), firstReadTimeoutMs: 60_000 });
    pause.attach(control);

    expect(await pause.paused()).toBe(true);

    const changed = nextChange(control.settings, PAUSE_KEY);
    broadcast.append(SETTINGS_TOPIC, PAUSE_KEY, flagEvent(true, NOW - MIN), NOW - MIN);
    expect((await changed)?.value).toEqual({ enabled: true });
    expect(await pause.paused()).toBe(false);
  });

  test('F-07-16-g3 G-3-T7 ③ 넘긴 레지스트리에 control_settings_applied_version{service="core-svc",key="PLATFORM:FEATURE_FLAG:kopis-report"}가 그 판 번호로 생긴다', async () => {
    const broadcast = new MemoryBroadcast();
    const version = NOW - 4 * MIN;
    broadcast.append(SETTINGS_TOPIC, PAUSE_KEY, flagEvent(false, version), version);
    const { control, registry } = await start(broadcast);
    await control.firstRead;

    const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === 'control_settings_applied_version');
    const values = (metric?.values ?? []).map((v) => ({ labels: v.labels, value: v.value }));
    expect(values).toEqual([{ labels: { service: 'core-svc', key: PAUSE_KEY }, value: version }]);
  });

  test('F-07-16-g3 G-3-T7 ④ PEAKET_KAFKA_BROKERS가 없는 local·ci는 설정 읽기를 만들지 않고(undefined) 경고 한 줄이다', async () => {
    for (const env of ['local', 'ci'] as const) {
      const { logger, lines } = capturedLogger();
      const registry = new PlatformMetrics('core-svc').registry;
      const control = await startRelayControlSync({ PEAKET_ENV: env }, { service: 'core-svc', registry, logger, clock: fakeClock({ now: NOW }) });
      expect(control, env).toBeUndefined();
      expect(
        lines.filter((l) => l.level === 'warn'),
        env,
      ).toHaveLength(1);
      expect((await registry.getMetricsAsJSON()).find((m) => m.name === 'control_settings_applied_version'), env).toBeUndefined();
    }
  });

  test('F-07-16-g3 G-3-T7 ⑤ close()는 읽기를 멈추고 원천의 close를 부른다', async () => {
    const broadcast = new MemoryBroadcast();
    const { control } = await start(broadcast);
    await control.firstRead;
    opened.splice(opened.indexOf(control), 1);

    await control.close();
    expect(broadcast.closed).toBe(1);
    // 닫은 뒤 온 사건은 적용하지 않는다
    broadcast.append(SETTINGS_TOPIC, PAUSE_KEY, flagEvent(false, NOW - MIN), NOW - MIN);
    await flush();
    expect(control.settings.get(PAUSE_KEY)).toBeUndefined();
  });
});
