// admission-ctrl 조립(BUILD_ORDER PRF-215, ADR-0262 결정 4). 서비스 시작 파일 main.ts와 한 프로세스 합본(services/bundle)이 같은 함수를 부른다.
// 환경 값은 인자로만 받는다(process.env를 읽지 않는다. 합본은 서비스마다 다른 환경 값을 넘긴다). 조립과 종료 차례는 나누기 전의 main.ts 그대로다.
// 관리 포트(/metrics, /ready)는 서비스 뼈대가 연다. 리더 하나만 200ms 루프를 돈다(쿠버네티스 Lease, ADR-0056·0182).
import 'reflect-metadata';
import type { Writable } from 'node:stream';
import { createHotRedis, createService, inClusterLeaseApi, LeaseElector, type LeaseApi, memoryLeaseApi, runbookGateConfigFromProcess, systemClock } from '@peaket/platform';
import { plainFifoFromEnv } from '@peaket/shuffle';
import { AppModule } from './app.module.js';
import { CommittedSeedSource, kmsSeedClient, minReplicasOf, type RootDisclosure, RedisBatchStore, RedisShuffleRecords, resultFilesFromEnv, shuffleRuntimeFromEnv, ThreadOrderMaker, ThreadRootCalculator } from './modules/batch/index.js';
import { AdmissionLeader, ApplyLeaderControl, AutoActionEvents, type AutoActionProducer, LEADER_STORE, LeaderCycleSnapshots, LeaderMetrics, LeaderPodMark, PreviewLeader, type LeaderStore, PrometheusControlInputs } from './modules/leader/index.js';
import { startAdmissionControlServer } from './control/control-server.js';
import { ApplyRb35, commanderKeysFromProcess, RedisRb35Store, Rb35Worker, SignedMarkAuth } from './modules/rb35/index.js';

const SERVICE = 'admission-ctrl';
/** 종료 때 남은 자동 감축 기록을 더 보내 보는 시간 [가정] */
const AUTO_ACTION_CLOSE_MS = 3_000;

type Env = Record<string, string | undefined>;

export interface StartOptions {
  /** 이 서비스의 환경 값(시작 파일은 process.env, 합본은 공통 값과 이 서비스의 환경 파일을 합친 값) */
  env: Env;
  /** 로그 목적지(기본 표준 출력, 시험에서 바꿔 끼운다) */
  logDestination?: Writable;
}

export interface StartedService {
  /** 제어 gRPC를 연 실제 포트(환경 값이 없어 끄면 없다). 포트 0은 OS가 고른 값을 돌려준다 */
  controlPort?: number;
  /** 종료 차례대로 닫는다. 여러 번 불러도 한 번만 닫고 같은 약속을 돌려준다 */
  close(): Promise<void>;
}

/** 시작 조립의 갈래. 그림자(`PEAKET_ADMISSION_SHADOW=1`)는 선출·리더·제어 gRPC·RB-35·묶음 결과 폴더를 켜지 않는다 */
export interface StartPlan {
  elector: boolean;
  leader: boolean;
  control: boolean;
  rb35: boolean;
  batch: boolean;
  shadow: boolean;
}

/** 환경 값으로 시작 갈래를 고른다. 그림자는 Lease 선출·리더 루프·제어 gRPC·RB-35·묶음 게시를 켜지 않고 목표 계산만 한다 */
export function startPlanOf(env: Record<string, string | undefined>): StartPlan {
  if (env.PEAKET_ADMISSION_SHADOW === '1') return { elector: false, leader: false, control: false, rb35: false, batch: false, shadow: true };
  return { elector: true, leader: true, control: true, rb35: true, batch: true, shadow: false };
}

/** 자동 감축 기록의 생산자(제어 설정 읽기와 같은 거래·제어 클러스터 주소와 인증). 브로커 주소가 없으면 없다. Kafka 클라이언트(네이티브 모듈)는 켤 때만 싣는다 */
async function commandEventsProducer(env: Record<string, string | undefined>): Promise<(() => AutoActionProducer) | undefined> {
  if (!env.PEAKET_KAFKA_BROKERS?.trim()) return undefined;
  const { controlSyncConfigFromEnv, createKafkaProducer } = await import('@peaket/platform/stream-worker');
  const kafka = controlSyncConfigFromEnv(SERVICE, env, { sessions: false });
  if (!kafka.enabled) return undefined;
  return () => createKafkaProducer({ kind: 'default', brokers: kafka.brokers, clientId: `${SERVICE}-${kafka.env}-${kafka.pod}`, ...(kafka.auth ? { auth: kafka.auth } : {}) });
}

/** 대기열 Redis 연결 주소: 로컬·CI는 단일 노드 주소, 운영은 클러스터 시작 노드 주소들(쉼표) */
function queueRedisOf(env: Env): { clusterUrls: string[]; options: { clusterUrls: string[] } | { url: string | undefined } } {
  const clusterUrls = (env.PEAKET_QUEUE_REDIS_CLUSTER_URLS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const url = env.PEAKET_QUEUE_REDIS_URL;
  if (!url && clusterUrls.length === 0) throw new Error('PEAKET_QUEUE_REDIS_URL이나 PEAKET_QUEUE_REDIS_CLUSTER_URLS가 없다(비밀 관리에서 넣는다)');
  return { clusterUrls, options: clusterUrls.length > 0 ? { clusterUrls } : { url } };
}

/** 리더 선출과 리더 파드 표시. Lease 호출 실패는 지표로 센다 */
function leaderElectionOf(env: Env, metrics: LeaderMetrics): { elector: LeaseElector; podMark: LeaderPodMark } {
  // 파드 안이면 쿠버네티스 Lease, 밖(로컬)이면 이 프로세스 하나만 리더다
  const baseApi: LeaseApi = env.KUBERNETES_SERVICE_HOST ? inClusterLeaseApi(SERVICE, env) : memoryLeaseApi();
  const counted = <T>(p: Promise<T>): Promise<T> => p.catch((err: unknown) => (metrics.leaseFailure(), Promise.reject(err)));
  const leaseApi: LeaseApi = { get: () => counted(baseApi.get()), create: (s) => counted(baseApi.create(s)), update: (s, v) => counted(baseApi.update(s, v)) };
  // 리더 파드 표시(F-02-8, ADR-0131): PEAKET_LEADER_POD_MARK=1일 때만 리더가 자기 파드에 role=leader·pod-deletion-cost를 단다.
  // 리더 전용 헤드리스 Service가 이 라벨을 고르므로, 리더를 놓을 때 지우기를 elector.stop() 뒤에 기다린다
  const podMark = new LeaderPodMark({ env });
  // Lease 15초·갱신 시도 5초(docs/infra.md), 갱신 한도 10초 [가정](ADR-0182 결정 1)
  const elector = new LeaseElector({
    api: leaseApi,
    identity: env.HOSTNAME ?? `${SERVICE}-local`,
    clock: systemClock,
    leaseDurationMs: 15_000,
    renewDeadlineMs: 10_000,
    retryPeriodMs: 5_000,
    ...(podMark.enabled
      ? {
          onChange: (leader: boolean) => {
            // 표시는 5초마다 다시 시도하고 stop()이 기다린다. 실패해도 리더 루프를 막지 않는다
            void podMark.leaderChanged(leader).catch(() => undefined);
          },
        }
      : {}),
  });
  return { elector, podMark };
}

/** 그림자의 묶음 설정: 셔플 게시·시드 공개를 하지 않는다. 쓰이지 않는 자리만 채운다 */
function shadowBatchOf(records: RedisShuffleRecords, files: ReturnType<typeof resultFilesFromEnv>) {
  return {
    seeds: new CommittedSeedSource(records, {
      open: async () => {
        throw new Error('그림자는 셔플 시드를 풀지 않는다');
      },
    }),
    beacon: (() => {
      throw new Error('그림자는 셔플 비콘을 쓰지 않는다');
    }) as never,
    files,
    minReplicas: 0,
  };
}

/** 제어 gRPC 포트. 값이 없거나 빈 글자, 0 이상 정수가 아니면 켜지 않고(undefined), 0이면 OS가 빈 포트를 고른다 */
function controlPortOf(env: Env): number | undefined {
  const configured = env.PEAKET_ADMISSION_CONTROL_GRPC_PORT;
  if (configured === undefined || configured.trim() === '') return undefined;
  const port = Number(configured);
  return Number.isInteger(port) && port >= 0 ? port : undefined;
}

/** 로그에 싣는 오류 꼴 */
const errorFields = (err: unknown): { type: string; message: string } | string => (err instanceof Error ? { type: err.name, message: err.message } : String(err));

export async function start(o: StartOptions): Promise<StartedService> {
  const { env } = o;
  // 순수 선착순 시험 값(ADR-0459 결정 7): local·ci가 아니면 이름이 있기만 해도 여기서 던진다. 다른 설정이나 Redis보다 먼저 본다
  const plainFifo = plainFifoFromEnv(env);
  const plan = startPlanOf(env);
  const { clusterUrls, options: redisOptions } = queueRedisOf(env);
  // 게시 전 복제 확인의 최소 복제본 수(운영 1, 로컬·CI 0 [가정], ADR-0182 결정 7)
  const minReplicas = minReplicasOf(env.PEAKET_QUEUE_REDIS_MIN_REPLICAS, clusterUrls.length > 0);
  // 시드·비콘(ADR-0239 결정 5): 운영은 KMS Decrypt와 drand 비콘(BLS 검증)이고 설정이 없으면 시작하지 않는다. local·ci·demo는 시험 값이다.
  // 시드는 queue-svc 공시 일꾼이 쓴 봉인을 풀어 받는다(ADR-0231 결정 6). 그림자는 셔플을 하지 않아 만들지 않는다
  const shuffleRuntime = plan.batch ? shuffleRuntimeFromEnv(env, { kms: (endpoint, region) => kmsSeedClient({ region, ...(endpoint ? { endpoint } : {}) }), clock: systemClock }) : undefined;
  // RB-35 commander 공개키(ADR-0239 결정 7): 운영은 없으면 시작하지 않는다. local·ci·demo는 없으면 RB-35 일꾼을 켜지 않는다
  const commanderKeys = commanderKeysFromProcess(env);
  // 묶음 결과 파일을 쓸 곳(ADR-0456 결정 9): 운영은 대기열 공개 파일 버킷, local·ci·demo는 폴더다. 환경 값이 틀리면 Redis에 잇기 전에 던진다.
  // 로거가 아직 없어 경고는 모아 두었다가 서비스가 생긴 뒤 남긴다
  const resultFileWarnings: string[] = [];
  const resultFiles = resultFilesFromEnv(env, (message) => void resultFileWarnings.push(message));

  // 자동 제어 입력(클러스터 안 Prometheus, ADR-0226 결정 13). 운영에서 빠지면 조용히 자동 제어가 꺼지지 않게 시작을 실패시키고, 로컬·CI는 꺼진 채 돈다. 주소가 http(s)가 아니거나 사용자 정보가 있으면 여기서 던져 시작이 실패한다
  const promUrl = env.PEAKET_PROMETHEUS_URL;
  if (!promUrl && clusterUrls.length > 0) throw new Error('PEAKET_PROMETHEUS_URL이 없다(자동 제어 입력을 읽을 클러스터 Prometheus 주소)');
  const controlInputs = promUrl ? new PrometheusControlInputs({ baseUrl: promUrl }) : undefined;

  const redis = await createHotRedis(redisOptions);
  // WAIT는 그 연결을 막으므로 복제 확인(묶음 게시 전, RB-05 뒤 ADR-0186)은 따로 연결한다. 단일 노드에서 최소 복제본 수가 0이면 기다리지 않아 필요 없다
  const waitRedis = minReplicas > 0 || clusterUrls.length > 0 ? await createHotRedis(redisOptions) : undefined;
  const metrics = new LeaderMetrics();
  const shuffleRecords = new RedisShuffleRecords(redis);
  const { elector, podMark } = leaderElectionOf(env, metrics);

  const batch = plan.batch
    ? {
        seeds: new CommittedSeedSource(shuffleRecords, shuffleRuntime!.opener),
        beacon: shuffleRuntime!.beacon(shuffleRecords),
        files: resultFiles,
        roots: new ThreadRootCalculator(),
        orders: new ThreadOrderMaker({ onFallback: (f) => service.logger.warn({ event: 'shuffle_order_fallback', ...f }, '참가자 정렬이나 셔플 순번을 주 스레드가 했다(워커 스레드가 실패했다)') }),
        rootSignals: {
          disclosed: (d: RootDisclosure) => {
            metrics.rootDisclosed(d.sinceFixMs);
            // 주 스레드로 물러나면 그동안 이벤트 루프가 멈춰 다른 회차의 호출도 늦는다. 까닭(fallbackReason)과 함께 경고로 남긴다
            const line = { event: 'shuffle_root_disclosed', ...d };
            if (d.fallback) service.logger.warn(line, '머클 루트를 공시했다(작업 스레드가 실패해 주 스레드가 셌다)');
            else service.logger.info(line, '머클 루트를 공시했다');
          },
        },
        ...(commanderKeys ? { runbookAuth: new SignedMarkAuth(commanderKeys) } : {}),
        minReplicas,
        ...(waitRedis ? { waitRedis } : {}),
      }
    : shadowBatchOf(shuffleRecords, resultFiles);

  // 자동 감축의 운영 명령 기록(ops.command-events, 거래·제어 클러스터, ADR-0572). 리더만 보낸다. 브로커가 없으면(local·ci만 허락, 아래 제어 설정 읽기가 가른다)
  // 보내지 못한 것으로 세기만 한다. 감축 자체는 이 길과 상관없이 돈다
  const autoActionLog: { warn?: (err: unknown, waiting: number) => void } = {};
  const makeProducer = plan.leader ? await commandEventsProducer(env) : undefined;
  const autoActions = plan.leader
    ? new AutoActionEvents({
        ...(makeProducer ? { make: makeProducer } : {}),
        onResult: (result) => metrics.autoActionRecord(result),
        onError: (err, waiting) => autoActionLog.warn?.(err, waiting),
      })
    : undefined;

  // 사전 모의가 읽을 리더 주기 값(F-02-5, ADR-0365 결정 11·16). 리더와 제어 서버가 같은 객체를 본다
  const snapshots = new LeaderCycleSnapshots();
  const service = await createService({
    name: SERVICE,
    env,
    ...(o.logDestination ? { logDestination: o.logDestination } : {}),
    module: AppModule.register({ redis, elector, metrics, snapshots, plainFifo, ...(controlInputs ? { controlInputs } : {}), ...(autoActions ? { autoActions } : {}), batch }),
  });
  autoActionLog.warn = (err, waiting) => service.logger.warn({ dep: 'kafka', waiting, err: errorFields(err) }, '자동 감축 기록을 운영 명령 토픽에 보내지 못했다(감축은 이미 적용됐다, 다시 보낸다)');
  metrics.register(service.metrics.registry);
  for (const message of resultFileWarnings) service.logger.warn({ dep: 'queue-files' }, message);
  if (plainFifo) service.logger.warn({}, '순수 선착순 시험 값이 켜져 있다(운영 구성이 아니다, ADR-0459)');
  if (!controlInputs) service.logger.warn({}, '자동 제어 입력이 없어(PEAKET_PROMETHEUS_URL) AIMD를 끈 채 돈다(로컬·CI)');
  // 제어 설정 토픽(로그 레벨·온세일 로그 표본, ADR-0334 결정 2): 듣기 전에 control.settings를 읽기 시작한다(다 읽어야 /ready 200).
  // 신원 처리기가 없어 종료 세션 토픽은 읽지 않는다(ADR-0333 결정 1, docs/features/identity.md §3 '서비스에 잇기'). 브로커가 없으면 local·ci만 경고로 끄고
  // 그 밖은 여기서 시작에 실패한다(합본은 브로커 주소를 지운다). 이 도우미가 Kafka 클라이언트(네이티브 모듈)를 싣는다. 서비스를 닫은 뒤 끈다
  const { startServiceControlSync } = await import('@peaket/platform/stream-worker');
  const controlSync = startServiceControlSync(service, env, { sessions: false });
  await service.listen();
  const leader = service.app.get(AdmissionLeader);
  if (plan.elector) elector.start();
  if (plan.leader) leader.start();
  else leader.startShadow();
  // 제어 gRPC 받는 쪽(F-02-1 OPS-300, ADR-0365 결정 5): 제어 전용 포트가 있을 때만 연다. 리더만 쓰고(아니면 UNAVAILABLE not-leader), 세대 확인 Lua로 쓴다.
  // 포트 0이면 OS가 고른 실제 포트를 controlPort로 돌려준다(시험 병렬 실행의 포트 경쟁 회피)
  const controlPort = controlPortOf(env);
  const control =
    plan.control && controlPort !== undefined
      ? await startAdmissionControlServer({
          host: env.PEAKET_CONTROL_GRPC_HOST ?? '0.0.0.0',
          port: controlPort,
          profile: service.config.grpcLbProfile,
          metrics: service.metrics,
          deps: {
            apply: new ApplyLeaderControl(service.app.get(LEADER_STORE) as LeaderStore, elector, leader),
            podName: (env.PEAKET_POD ?? env.HOSTNAME ?? `${SERVICE}-local`).slice(0, 64),
            nowMs: () => systemClock.now(),
            runbook: runbookGateConfigFromProcess(env, 'admission-ctrl', (e) => service.logger.warn({ runbookSecurity: e }, '런북 묶음을 거부했다')),
            preview: new PreviewLeader({ elector: { isLeader: () => elector.generation() !== undefined && !leader.isFenced(elector.generation()!) }, snapshots }),
            onError: (method, err) => service.logger.error({ method, err: errorFields(err) }, 'ControlReceiver 처리 실패'),
          },
        })
      : undefined;
  if (control) service.logger.info({ port: control.port }, '제어 gRPC 포트를 열었다');
  // RB-35 일꾼(ADR-0239 결정 8): 리더만 전달된 묶음을 검증해 적용한다
  const rb35Worker = plan.rb35 && commanderKeys
    ? new Rb35Worker({
        store: new RedisRb35Store(redis, new RedisBatchStore(redis)),
        apply: new ApplyRb35(new RedisRb35Store(redis, new RedisBatchStore(redis)), commanderKeys, systemClock, {
          applied: (c) => {
            metrics.rb35(c.command, 'applied');
            service.logger.info({ audit: 'rb35_command_applied', ...c }, 'RB-35 명령을 적용했다');
          },
          rejected: (command, reason) => metrics.rb35(command, 'rejected', reason),
        }),
        isLeader: () => elector.generation() !== undefined,
        listEvents: (now) => (service.app.get(LEADER_STORE) as LeaderStore).activeEvents(now),
        clock: systemClock,
        logger: service.logger,
      })
    : undefined;
  rb35Worker?.start();
  if (!rb35Worker) service.logger.warn({}, 'RB-35 commander 공개키가 없어 런북 일꾼을 켜지 않는다(로컬·CI)');

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    // 쓰기를 멈춘 뒤 Lease를 놓고(ADR-0056 결정 3), 서비스와 연결을 닫는다
    closing ??= (() => {
      rb35Worker?.stop();
      // 제어 포트를 먼저 닫아 새 제어 쓰기를 받지 않는다(처리 중인 호출은 마감까지 기다린다)
      return (control?.close() ?? Promise.resolve())
        .then(() => leader.stop())
        // 리더가 멈춘 뒤라 새 감축이 없다. 남은 기록을 잠깐 더 보내 본다
        .then(() => autoActions?.close(AUTO_ACTION_CLOSE_MS))
        .then(() => elector.stop())
        .then(() => podMark.stop())
        .then(() => service.close())
        .then(() => controlSync?.close())
        .catch((err: unknown) => service.logger.error({ err }, 'admission-ctrl 종료 실패'))
        .finally(() => {
          // 리더가 쓰던 결과 파일까지 끝난 뒤다. 먼저 닫으면 게시가 끊긴다
          resultFiles.close();
          return Promise.all([redis.close(), waitRedis?.close()]);
        })
        .then(() => undefined);
    })();
    return closing;
  };
  return control ? { controlPort: control.port, close } : { close };
}
