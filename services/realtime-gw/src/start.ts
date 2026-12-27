// realtime-gw 조립(docs/features/seat-hold.md §7 'realtime-gw의 첫 구현', ADR-0296, BUILD_ORDER HOT-090). main.ts와 시험이 같은 함수를 부른다.
// 서비스 템플릿(createService: 앱 포트·관리 포트·로그·지표·준비 확인)에 ws 업그레이드를 붙인다. 업무 규칙과 저장소가 없어 도메인 층을 두지 않는다.
// 좌석 Redis에 시작 마감 안에 붙지 못하면 시작하지 않는다(docs/api/guidelines.md §8 이 행). 박자(100ms)는 실제 타이머 하나다.
// 전파 Degraded 자동 전환(ADR-0298, HOT-091)은 허브가 그 박자 안에서 판정하고, 여기서는 게이지 둘과 로그 줄만 잇는다.
import 'reflect-metadata';
import type { Writable } from 'node:stream';
import { type Clock, Counter, createExternalHttpClient, createService, Gauge, Histogram, systemClock } from '@peaket/platform';
import { AppModule } from './app.module.js';
import { loadRealtimeGwConfig } from './config.js';
import { BATCH_INTERVAL_MS, createStreamHub, LAYOUT_REFRESH_MS, LayoutSectionsFile, purchaseSections, RedisChannelSubscriber, StreamGateway } from './modules/stream/index.js';

const SERVICE = 'realtime-gw';
/** 내리기 전체 마감(ms, [가정], ADR-0297 결정 5). 넘으면 close()가 거절되고 main.ts가 종료 코드 1로 끝낸다 */
export const SHUTDOWN_DEADLINE_MS = 10_000;

/** 보낸 maxWaitMs의 히스토그램 경계(ms). 경보는 p99 150ms [가정]이다(seat-hold §7 운영 확인 표) */
const BATCH_WAIT_BUCKETS_MS = [5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 1_000, 5_000, 65_535];
/** 박자 늦음(박자 시작 − 예정 시각)의 히스토그램 경계(ms). 판정 기준 25·50ms를 경계에 둔다(ADR-0298 결정 1·7) */
const TICK_LAG_BUCKETS_MS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1_000, 5_000];
/** 좌석 Redis에서 받기까지의 퍼짐(받은 벽시각 − changedAtMs)의 히스토그램 경계(ms, 판정에는 쓰지 않는다) */
const PUBSUB_LAG_BUCKETS_MS = [1, 5, 10, 25, 50, 100, 250, 500, 1_000, 5_000, 60_000];

/** closes_total{code}에 그대로 싣는 닫힘 코드(서버가 보내는 다섯과 흔한 표준 코드). 상대가 보낸 그 밖의 코드는 other다(라벨 값이 늘지 않게) */
const CLOSE_CODES = new Set([1000, 1001, 1002, 1003, 1005, 1006, 1007, 1009, 1011, 1012, 1013, 4401, 4403, 4429]);
export const closeCodeLabel = (code: number): string => (CLOSE_CODES.has(code) ? String(code) : 'other');

export interface StartOptions {
  env: Record<string, string | undefined>;
  /** 로그 목적지. 기본 표준 출력 */
  logDestination?: Writable;
  /** 기본 시스템 시계 */
  clock?: Clock;
}

/** 띄운 서비스의 앱·관리 포트와 내리기 함수 */
export interface StartedService {
  ports: { app: number; management: number };
  close(): Promise<void>;
}

/** 허브가 부르는 지표 이름 → 받는 곳 */
type MetricSinks = Map<string, (labels: Record<string, string>, value: number) => void>;
type MetricsRegistry = Awaited<ReturnType<typeof createService>>['metrics']['registry'];

/** realtime-gw 지표를 등록한다. initial은 서비스를 만들기 전에 이미 난 좌석 Redis 상태다 */
function createGatewayMetrics(registry: MetricsRegistry, initial: { redisUp: boolean; mismatch: number }) {
  const registers = [registry];
  const connections = new Gauge({ name: 'realtime_gw_connections', help: '맺은 좌석 델타 WebSocket 연결 수', registers });
  connections.set(0);
  const rejects = new Counter({ name: 'realtime_gw_handshake_rejects_total', help: '거절한 핸드셰이크 수(상태 코드별)', labelNames: ['status'], registers });
  const closes = new Counter({ name: 'realtime_gw_closes_total', help: '닫힌 연결 수(닫힘 코드별. 서버가 닫았으면 보낸 코드)', labelNames: ['code'], registers });
  const batches = new Counter({ name: 'realtime_gw_batches_total', help: '보낸 SeatDeltaBatch 수', registers });
  const batchBytes = new Counter({ name: 'realtime_gw_batch_bytes_total', help: '보낸 SeatDeltaBatch 바이트 합', registers });
  const batchWait = new Histogram({ name: 'realtime_gw_batch_wait_ms', help: '보낸 묶음의 maxWaitMs(ms)', buckets: BATCH_WAIT_BUCKETS_MS, registers });
  const messages = new Counter({ name: 'realtime_gw_pubsub_messages_total', help: '받은 좌석 채널 메시지 수(ok·bad·unrouted)', labelNames: ['result'], registers });
  for (const result of ['ok', 'bad', 'unrouted']) messages.inc({ result }, 0);
  const redisUpGauge = new Gauge({ name: 'realtime_gw_redis_up', help: '좌석 Redis 구독 연결이 붙어 있으면 1', registers });
  redisUpGauge.set(initial.redisUp ? 1 : 0);
  const mismatchGauge = new Gauge({ name: 'realtime_gw_subscribe_mismatch', help: '원하는 구독 상태와 실제가 어긋난 좌석 채널 수(ADR-0297 결정 1)', registers });
  mismatchGauge.set(initial.mismatch);
  // 전파 Degraded 게이지 둘(시작 때 0, 허브가 바뀔 때 값을 준다, ADR-0298 결정 7)
  const degraded = new Gauge({ name: 'realtime_gw_degraded', help: '파드의 좌석 전파가 Degraded(1초 묶음)면 1(ADR-0298)', registers });
  degraded.set(0);
  const bufferSlow = new Gauge({ name: 'realtime_gw_buffer_slow_connections', help: '보내기 버퍼로 1초 묶음 간격이 된 연결 수(ADR-0298)', registers });
  bufferSlow.set(0);
  const sinks: MetricSinks = new Map();
  sinks.set('realtime_gw_degraded', (_l, v) => degraded.set(v));
  const tickLag = new Histogram({ name: 'realtime_gw_tick_lag_ms', help: '박자마다 시작 시각 − 예정 시각(지난 박자 시작 + 100ms)(ms, ADR-0298)', buckets: TICK_LAG_BUCKETS_MS, registers });
  const pubsubLag = new Histogram({ name: 'realtime_gw_pubsub_lag_ms', help: '좌석 채널 메시지를 받은 벽시각 − changedAtMs(ms, 시계 차이가 든다, ADR-0298)', buckets: PUBSUB_LAG_BUCKETS_MS, registers });
  sinks.set('realtime_gw_tick_lag_ms', (_l, v) => tickLag.observe(v));
  sinks.set('realtime_gw_pubsub_lag_ms', (_l, v) => pubsubLag.observe(v));
  sinks.set('realtime_gw_buffer_slow_connections', (_l, v) => bufferSlow.set(v));
  sinks.set('realtime_gw_batches_total', (_l, v) => batches.inc(v));
  sinks.set('realtime_gw_batch_bytes_total', (_l, v) => batchBytes.inc(v));
  sinks.set('realtime_gw_batch_wait_ms', (_l, v) => batchWait.observe(v));
  sinks.set('realtime_gw_pubsub_messages_total', (l, v) => {
    const result = l.result;
    if (result === 'ok' || result === 'bad' || result === 'unrouted') messages.inc({ result }, v);
  });
  return { connections, rejects, closes, redisUpGauge, mismatchGauge, sinks };
}

/**
 * 서비스를 조립해 띄운다. 돌려주는 close()는 내리기 전체를 10초 마감 안에 끝내거나 거절한다.
 * 시작에 실패하면 만든 것들을 이 함수 안에서 닫고 오류를 그대로 던진다.
 */
export async function start(o: StartOptions): Promise<StartedService> {
  const { env } = o;
  const config = loadRealtimeGwConfig(env);
  const clock = o.clock ?? systemClock;
  // 지표·로거는 서비스를 만든 뒤에 생긴다. 그 전에 난 일(시작 때 Redis 붙음)은 값만 들고 있다가 옮긴다
  let redisUp = false;
  let redisUpGauge: Gauge | undefined;
  let mismatch = 0;
  let mismatchGauge: Gauge | undefined;
  let warn: (obj: object, msg: string) => void = () => {};
  let service: Awaited<ReturnType<typeof createService>> | undefined;
  let subscriber: RedisChannelSubscriber | undefined;
  let controlSync: { close(): Promise<void> } | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  try {
    const layout = new LayoutSectionsFile({
      ...(config.seatMapDir !== undefined ? { dir: config.seatMapDir } : {}),
      ...(config.purchaseHttpUrl !== undefined ? { remote: purchaseSections(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: config.purchaseHttpUrl, timeoutCapMs: 1_000, clock }), config.internalToken) } : {}),
      clock, logger: { warn: (obj, msg) => warn(obj, msg) },
    });
    subscriber = await RedisChannelSubscriber.connect({
      ...(config.seatRedisUrl ? { url: config.seatRedisUrl } : { clusterUrls: config.seatRedisClusterUrls }),
      onUp: (up) => {
        redisUp = up;
        redisUpGauge?.set(up ? 1 : 0);
      },
      onMismatch: (n) => {
        mismatch = n;
        mismatchGauge?.set(n);
      },
      // 채널마다 물러서기 단계가 바뀔 때만 온다(ADR-0297 결정 1)
      onError: (e) => warn({ channel: e.channel, err: e.error }, '좌석 채널 구독·해제가 실패해 물러선 뒤 다시 보낸다'),
    });

    // 지표 받는 곳(서비스를 만든 뒤 채운다)
    let sinks: MetricSinks = new Map();
    let canonical: { info(obj: object, msg: string): void } | undefined;
    const hub = createStreamHub({
      clock,
      subscriber,
      sectionCount: (eventId) => layout.count(eventId),
      onMetric: (name, labels, value) => sinks.get(name)?.(labels, value),
      // 파드가 바뀔 때 정규 로그 줄 하나(바뀐 쪽, 마지막 창의 n·a·b와 박자 수, ADR-0298 결정 7). 연결마다의 바뀜은 남기지 않는다
      onDegradedChange: (e) =>
        canonical?.info(
          { event: 'realtime_gw_degraded', degraded: e.degraded, batches: e.batches, overEnter: e.overEnter, overExit: e.overExit, ticks: e.ticks },
          e.degraded ? '좌석 전파를 Degraded(1초 묶음)로 바꿨다' : '좌석 전파를 평시(100ms 묶음)로 되돌렸다',
        ),
    });

    let connections: Gauge | undefined;
    let rejects: Counter<'status'> | undefined;
    let closes: Counter<'code'> | undefined;
    let accountRef: (accountId: string) => string = () => '';
    const gateway = new StreamGateway({
      hub,
      clock,
      admission: { keys: config.admissionKeys, issuer: config.admissionIssuer },
      webOrigin: config.webOrigin,
      maxConnections: config.maxConnections,
      layout,
      onRejected: (e) => {
        rejects?.inc({ status: String(e.status) });
        canonical?.info({ event: 'ws_rejected', status: e.status, reason: e.reason }, '좌석 델타 핸드셰이크를 거절했다');
      },
      onOpened: () => connections?.inc(),
      onClosed: (e) => {
        connections?.dec();
        closes?.inc({ code: closeCodeLabel(e.code) });
        canonical?.info({ event: 'ws_closed', eventId: e.eventId, code: e.code, connectedMs: e.connectedMs, accountRef: accountRef(e.accountId) }, '좌석 델타 연결이 닫혔다');
      },
    });

    service = await createService({
      name: SERVICE,
      env,
      clock,
      module: AppModule.register({ gateway }),
      // 로그 시각은 플랫폼 기본(KST 오프셋 ISO 8601)이다(docs/observability.md §7 정규 로그 줄의 ts, ASVS v5.0.0-16.2.2)
      ...(o.logDestination ? { logDestination: o.logDestination } : {}),
    });
    const started = service;
    const logger = started.logger;
    warn = (obj, msg) => logger.warn(obj, msg);
    // 정규 로그 줄은 서비스 로그 수준과 관계없이 info부터 낸다
    canonical = logger.child({}, { level: 'info' });
    accountRef = (accountId) => started.pseudonymizer.ref(accountId);

    ({ connections, rejects, closes, redisUpGauge, mismatchGauge, sinks } = createGatewayMetrics(started.metrics.registry, { redisUp, mismatch }));

    // 제어 설정 토픽(로그 레벨·온세일 로그 표본, ADR-0334 결정 2): 듣기 전에 control.settings를 읽기 시작한다(다 읽어야 /ready 200).
    // 입장 토큰만 받고 sid가 없어 종료 세션 토픽은 읽지 않는다(ADR-0333 결정 1, docs/features/identity.md §3 '서비스에 잇기'). 브로커가 없으면 local·ci만
    // 경고로 끄고 그 밖은 여기서 시작에 실패한다. 이 도우미가 Kafka 클라이언트(네이티브 모듈)를 싣는다. 서비스를 닫은 뒤 끈다
    const { startServiceControlSync } = await import('@peaket/platform/stream-worker');
    controlSync = startServiceControlSync(started, env, { sessions: false });
    const startedControlSync = controlSync;
    const listened = await started.listen();
    tickTimer = setInterval(() => hub.tick(), BATCH_INTERVAL_MS);
    refreshTimer = setInterval(() => void layout.refresh(), LAYOUT_REFRESH_MS);
    refreshTimer.unref();
    logger.info({ event: 'realtime_gw_started', port: listened.port, managementPort: listened.managementPort }, 'realtime-gw를 띄웠다');

    const startedSubscriber = subscriber;
    let closing: Promise<void> | undefined;
    /** 연결 → 서버 → 제어 동기화 → 구독기 순서로 닫는다(연결을 닫을 때 구독 해제를 보내므로 구독기가 마지막이다) */
    const shutdown = async (): Promise<void> => {
      started.readiness.register('shutting-down');
      if (refreshTimer) clearInterval(refreshTimer);
      try {
        // 새 핸드셰이크를 503으로 거절하고 모든 연결을 1012로 닫은 뒤(구독 해제 응답은 1초까지) 서버를 닫는다
        await gateway.shutdown();
        if (tickTimer) clearInterval(tickTimer);
        await started.close();
      } finally {
        if (tickTimer) clearInterval(tickTimer);
        await startedControlSync?.close();
        await startedSubscriber.close();
      }
    };
    // 전체는 10초 안에 끝낸다. 넘으면 로그 한 줄을 남기고 거절한다(main.ts가 종료 코드 1로 끝낸다, ADR-0297 결정 5)
    const close = (): Promise<void> =>
      (closing ??= (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<'late'>((r) => {
          timer = setTimeout(() => r('late'), SHUTDOWN_DEADLINE_MS);
          timer.unref?.();
        });
        const result = await Promise.race([shutdown().then(() => 'done' as const), late]);
        clearTimeout(timer);
        if (result === 'late') {
          logger.error({ event: 'realtime_gw_shutdown_late', deadlineMs: SHUTDOWN_DEADLINE_MS }, '내리기 마감을 넘겼다');
          throw new Error(`realtime-gw 내리기가 ${SHUTDOWN_DEADLINE_MS}ms 마감을 넘겼다`);
        }
      })());
    return { ports: { app: listened.port, management: listened.managementPort }, close };
  } catch (err) {
    if (tickTimer) clearInterval(tickTimer);
    if (refreshTimer) clearInterval(refreshTimer);
    await service?.close().catch(() => {});
    await controlSync?.close().catch(() => {});
    await subscriber?.close().catch(() => {});
    throw err;
  }
}
