// 릴레이 프로세스의 제어 설정 읽기(ADR-0445 결정 5·6, ADR-0103 결정 3). core-svc와 purchase-svc 릴레이가 쓴다.
// relay에는 PlatformService가 없어 startServiceControlSync를 쓰지 못한다. 대신 platform의 startControlSync를 직접 부르고
// control.settings만(sessions:false) 파드마다 읽는다. 명령 9 '배경 작업 멈춤'을 릴레이에서 도는 일이 보게 하려는 것이다.
// - 지표 control_settings_applied_version{service,key}는 relay 등록부에 service=<서비스>로 낸다(ops 적용 확인이 relay 파드도 센다)
// - 준비 표시는 이 읽기만 쓰는 것을 따로 둔다. relay /ready에 걸지 않는다(ADR-0070, ADR-0445 결정 5)
// - 브로커 주소가 없는 local·ci는 Kafka 모듈을 싣기 전에 판정해 경고 한 줄 뒤 undefined다
// - Kafka 인증은 relay 역할(세션 `<서비스>-outbox-relay-<환경>`, docs/streaming.md §2.6)이다
import type { Registry } from '@prometheus-io/client';
import type { Clock } from './clock.js';
import { controlSyncRequired } from './config.js';
import { controlEventCodec } from './control-codec.js';
import { type BroadcastSource, type SettingsStore, startControlSync } from './control.js';
import type { PlatformLogger } from './log.js';
import { kafkaAuthFromEnv } from './msk-iam.js';
import { Readiness } from './readiness.js';

export interface RelayControlSync {
  readonly settings: SettingsStore;
  /** 설정 토픽을 처음 끝까지 읽었거나 Kafka에 닿지 못해 넘김 처리되면 풀린다 */
  readonly firstRead: Promise<void>;
  /** 읽기를 멈추고 원천을 닫는다. 두 번 불러도 한 번만 한다 */
  close(): Promise<void>;
}

export interface RelayControlSyncOptions {
  service: string;
  registry: Registry;
  logger: PlatformLogger;
  clock: Clock;
  /** 시험이 주는 방송형 원천. 주면 Kafka를 싣지 않는다 */
  source?: BroadcastSource & { close(): Promise<void> };
  degradeAfterMs?: number;
}

/** 준비 표시가 처음 다 찼을 때 한 번 알린다(이 읽기 전용, relay /ready와 잇지 않는다) */
class FirstReadReadiness extends Readiness {
  readonly #onReady: () => void;

  constructor(onReady: () => void) {
    super();
    this.#onReady = onReady;
  }

  override complete(task: string): void {
    super.complete(task);
    if (this.isReady()) this.#onReady();
  }
}

/**
 * relay 프로세스가 control.settings만(sessions:false) 파드마다 읽는다. 브로커 주소가 없는 local·ci면 경고 한 줄 뒤 undefined.
 * source를 주면(시험) Kafka를 싣지 않는다. 주지 않으면 @peaket/platform/stream-worker를 동적으로 싣는다.
 * @throws PlatformConfigError 운영 쪽 환경에 브로커 주소·인증 설정이 틀리거나 없을 때(controlSyncConfigFromEnv·kafkaAuthFromEnv)
 */
export async function startRelayControlSync(env: Record<string, string | undefined>, o: RelayControlSyncOptions): Promise<RelayControlSync | undefined> {
  let source = o.source;
  if (!source) {
    if (!controlSyncRequired(env)) {
      o.logger.warn(
        { dep: 'kafka', kind: 'control-sync' },
        `PEAKET_KAFKA_BROKERS가 없어 relay의 제어 설정 토픽 소비를 켜지 않았다: 명령 9 배경 작업 멈춤을 이 relay가 받지 않는다(PEAKET_ENV=${env.PEAKET_ENV}에서만 허락한다)`,
      );
      return undefined;
    }
    const { controlSyncConfigFromEnv, kafkaBroadcastSource } = await import('./stream-worker.js');
    const cfg = controlSyncConfigFromEnv(o.service, env, { sessions: false });
    if (!cfg.enabled) {
      o.logger.warn({ dep: 'kafka', kind: 'control-sync' }, cfg.warning);
      return undefined;
    }
    const auth = kafkaAuthFromEnv(`${o.service}-outbox-relay`, env);
    source = kafkaBroadcastSource({ brokers: cfg.brokers, service: o.service, pod: cfg.pod, env: cfg.env, ...(auth ? { auth } : {}) });
  }

  let markRead!: () => void;
  const firstRead = new Promise<void>((resolve) => (markRead = resolve));
  let sampleOneIn = 1;
  const sync = startControlSync(
    {
      name: o.service,
      clock: o.clock,
      readiness: new FirstReadReadiness(() => markRead()),
      metrics: { registry: o.registry },
      logger: o.logger,
      config: { logLevel: o.logger.level, sampleOneIn },
      // 로그 표본은 relay가 적용하지 않는다(값만 기억해 같은 값으로 바꿀 때 로그를 되풀이하지 않게 한다)
      logs: {
        setSampleOneIn: (oneIn) => void (sampleOneIn = oneIn),
        get sampleOneIn() {
          return sampleOneIn;
        },
      },
      // 종료 세션 토픽을 읽지 않으므로 불리지 않는다
      auth: { terminateSession: () => undefined },
    },
    { source, codec: controlEventCodec, sessions: false, ...(o.degradeAfterMs !== undefined ? { degradeAfterMs: o.degradeAfterMs } : {}) },
  );
  const opened = source;
  let closing: Promise<void> | undefined;
  return {
    settings: sync.settings,
    firstRead,
    close() {
      closing ??= sync.stop().finally(() => opened.close());
      return closing;
    },
  };
}
