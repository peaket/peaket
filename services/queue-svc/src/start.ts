// queue-svc 조립(BUILD_ORDER PRF-215, ADR-0262 결정 4). 서비스 시작 파일 main.ts와 한 프로세스 합본(services/bundle)이 같은 함수를 부른다.
// 환경 값은 인자로만 받는다(process.env를 읽지 않는다. 합본은 서비스마다 다른 환경 값을 넘긴다). 조립과 종료 차례는 나누기 전의 main.ts 그대로다.
// 앱 포트(REST: 사전 검증 POST /v1/queues/{eventId}/pre-verifications, 진입 POST …/entries, 대기 상태 파일 GET …/segment-states/{segment}.json, 입장 확정 POST …/admission,
// 추가 검증 POST·GET …/verification)·관리 포트(/metrics, /ready)는 서비스 뼈대가 연다. 업무 gRPC 포트(VerificationAppealService, BOT-090)는 이 함수가 연다.
// 듣기 전에 제어 토픽(설정·종료 세션) 소비를 켜고(ADR-0333 결정 2), 듣기 시작한 뒤 Kafka 소비자(구매 세션·탈퇴·회차 판매 상태, ADR-0214)를 켠다.
import 'reflect-metadata';
import type { Writable } from 'node:stream';
import { asnTableGauge, asnTableStoreFromEnv, CircuitBreaker, Counter, createExternalHttpClient, createHotRedis, createService, errorSummary, FunnelStageSignals, Gauge, HotPathMetrics, loadPlatformConfig, type PlatformService, queueFilesStoreFromEnv, ReloadingAsnTable, runbookGateConfigFromProcess, systemClock, publicAddressFromEnv } from '@peaket/platform';
import { startServiceControlSync } from '@peaket/platform/stream-worker';
import { plainFifoFromEnv } from '@peaket/shuffle';
import { AppModule } from './app.module.js';
import { kafkaConsumersFromEnv } from './consumers/index.js';
import { queueAggregateWiring } from './queue-aggregate-wiring.js';
import { QueueEntryRecorder, RedisQueueEntryLedger } from './modules/entry-record/index.js';
import { entryLedgerFailureSignal } from './queue-entry-record.js';
import { LobbyEntryCounter } from './lobby-entry-counter.js';
import { QueueEntrySweeper } from './queue-entry-sweeper.js';
import { type QueueConsumers, startQueueConsumers } from './consumers/start.js';
import { startGrpcServer } from './grpc-server.js';
import { startQueueControlServer } from './control/control-server.js';
import { BOOKING_RESTRICTIONS, Es256AdmissionTokens, GrpcPurchaseQuotas, priorityGrantHandlers, bookingRestrictionHandlers, PromAdmissionSignals, PurchaseSessionHandler, PurchaseSessionSlots, SetPriorityGrant } from './modules/admission/index.js';
import { AccountWithdrawnHandler, GrpcTrustRisk, kmsSealClient, MemoryDegradedLimits, PreviewWaiting, PromRiskSignals, RedisQueueWaitingReader, seedSealerFromEnv, HmacArrivalCookies, HmacFirstVisitCookies, HmacQueueTokens, PromArrivalSignals, PromEligibilitySignals, PromFirstVisitSignals, PromLeaveSignals, PromLobbySignals, PurgeWithdrawnKeys, RedisEventSchedules, RedisLobbyMarks, RedisWithdrawnKeys, ShuffleCommits, ShuffleCommitWorker, TRUST_BREAKER, unavailableRisk } from './modules/entry/index.js';
import { ApplySaleChange, type EdgeFlagSync, edgeSaleFlagsFromEnv, edgeSyncPausedFromEnv, EventSaleChangedHandler, PromEdgeWriterSignals, RedisQueueNotices, RedisSaleStates, seatsEventReaderFromEnv, SetQueueNotice, SetSaleSuspensionCopy } from './modules/sale/index.js';
import { MIRROR_KEY, PromStateMirrorSignals, RedisStateSnapshots, DEFAULT_WEB_ORIGIN } from './modules/state/index.js';
import { IsolateWaiting, isolateWaitingHandlers, PromReassessSignals } from './modules/reassess/index.js';
import { type CaseRequestPublisher, GetVerificationAppeal, GrpcReverification, KafkaCaseRequests, LocalCaseRequests, PromVerificationSignals, queuePackage, ResolveVerificationAppeal, verificationAppealHandlers } from './modules/verification/index.js';
import { GrpcTurnAlertSender, PromTurnAlertSignals, RedisTurnAlertStore, TurnAlertWorker } from './modules/turn-alert/index.js';
import { FAN_QUEUE_HISTORY, fanQueueQueryHandlers } from './modules/fan-read/index.js';

const SERVICE = 'queue-svc';
/** 업무 gRPC 포트 기본값 [가정]. 공용 설정(PEAKET_GRPC_PORT, packages/platform config)의 값이다(BUILD_ORDER BAS-080) */
export { DEFAULT_GRPC_PORT } from '@peaket/platform';

export interface StartOptions {
  /** 이 서비스의 환경 값(시작 파일은 process.env, 합본은 공통 값과 이 서비스의 환경 파일을 합친 값) */
  env: Record<string, string | undefined>;
  /** 로그 목적지(기본 표준 출력, 시험에서 바꿔 끼운다) */
  logDestination?: Writable;
  /** 듣기 시작한 뒤의 치명적 실패(Kafka 소비자를 켜지 못함). 서비스는 이미 종료 차례를 시작했다. 시작 파일은 종료 코드 1을 둔다 */
  onFatal?: (err: unknown) => void;
}

export interface StartedService {
  /** 종료 차례대로 닫는다. 여러 번 불러도 한 번만 닫고 같은 약속을 돌려준다 */
  close(): Promise<void>;
}

/** 사본 PUT 하나의 마감 [가정]. 다시 시도하지 않는다: 옛 초의 파일이 늦게 가서 새 파일을 덮지 않게 하고, 다음 주기가 새로 쓴다(ADR-0456 결정 9) */
const MIRROR_PUT_DEADLINE_MS = 2_000;

type Env = StartOptions['env'];

/** 이 파드의 이름(지표·원장·Kafka 클라이언트 이름에 쓴다) */
const podNameOf = (env: Env): string => (env.PEAKET_POD ?? env.HOSTNAME ?? 'local').slice(0, 64);

/** 대기열 Redis 클러스터 시작 노드 주소들(쉼표로 나눔, 없으면 빈 배열) */
const clusterUrlsOf = (env: Env): string[] =>
  (env.PEAKET_QUEUE_REDIS_CLUSTER_URLS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** 서비스 지표 저장소가 생긴 뒤 차단기를 다는 자리 */
interface BreakerHolder {
  b?: CircuitBreaker;
}
/** 차단기를 달았으면 그것을 거쳐, 아직 없으면 바로 부른다 */
const throughBreaker = (holder: BreakerHolder): Pick<CircuitBreaker, 'run'> => ({ run: (a) => (holder.b ? holder.b.run(a) : a()) });

/** 서비스 로거가 생긴 뒤 다는 로그 함수 */
interface CaseLog {
  warn?: (fields: Record<string, unknown>, message: string) => void;
}

/**
 * 이의 건 요청(support.cases-requested, 거래·제어 클러스터 = 소비자와 같은 PEAKET_KAFKA_BROKERS, ADR-0259 결정 6). queue-svc의 첫 Kafka 생산자다.
 * 브로커가 없으면(local·ci만 허락) 이의만 503이다. Kafka를 띄우지 못하는 PC의 화면 연결은 '발행 성공' 대역(PEAKET_CASE_REQUESTS_STUB=accept, local·ci 전용)을 쓴다
 */
async function casePublisherOf(env: Env, serviceEnv: string, kafka: ReturnType<typeof kafkaConsumersFromEnv>, caseLog: CaseLog): Promise<{ cases: CaseRequestPublisher | undefined; kafkaCases: KafkaCaseRequests | undefined; caseWarnings: string[] }> {
  const caseStub = env.PEAKET_CASE_REQUESTS_STUB;
  if (caseStub !== undefined && (caseStub !== 'accept' || !['local', 'ci'].includes(serviceEnv))) throw new Error('PEAKET_CASE_REQUESTS_STUB는 local·ci에서 accept만 쓴다');
  const caseWarnings: string[] = [];
  let kafkaCases: KafkaCaseRequests | undefined;
  let cases: CaseRequestPublisher | undefined;
  if (kafka.enabled) {
    try {
      // 네이티브 모듈은 켤 때만 싣는다(시험과 Kafka 없는 환경은 모듈 없이 돈다). 싣지 못해도 시작은 막지 않는다(이의만 503)
      const { createKafkaProducer, withTraceHeaders } = await import('@peaket/platform/stream-worker');
      const pod = podNameOf(env);
      const { brokers, auth, env: kafkaEnv } = kafka;
      kafkaCases = new KafkaCaseRequests(() => createKafkaProducer({ kind: 'default', brokers, clientId: `queue-svc-${kafkaEnv}-${pod}`, auth }), () => withTraceHeaders());
      cases = kafkaCases;
    } catch {
      caseWarnings.push('Kafka 클라이언트를 싣지 못해 이의 접수가 503이다');
    }
  } else if (caseStub === 'accept') {
    cases = new LocalCaseRequests((c) => caseLog.warn?.({ dep: 'kafka', appealId: c.sourceId, eventKey: c.eventKey }, '건 요청 발행 대역(local·ci): 내지 않고 받은 것으로 친다'));
    caseWarnings.push('이의 건 요청이 발행 대역이다(PEAKET_CASE_REQUESTS_STUB=accept, local·ci 전용)');
  } else {
    caseWarnings.push('PEAKET_KAFKA_BROKERS가 없어 이의 접수가 503이다(추가 검증 제출은 그대로다)');
  }
  return { cases, kafkaCases, caseWarnings };
}

/** 업무 gRPC 포트가 받는 서비스들. 처리 실패는 서비스 로그에 남긴다 */
function businessGrpcServices(service: PlatformService, env: Env, reassessSignals: PromReassessSignals): Parameters<typeof startGrpcServer>[0]['services'] {
  return [
    {
      definition: queuePackage().VerificationAppealService.service,
      handlers: verificationAppealHandlers({ get: service.app.get(GetVerificationAppeal), resolve: service.app.get(ResolveVerificationAppeal) }, (method, err) =>
        service.logger.error({ err: errorSummary(err), method }, 'VerificationAppealService 처리 실패'),
      ),
    },
    {
      definition: queuePackage().PriorityGrantService.service,
      handlers: priorityGrantHandlers({ run: (i) => service.app.get(SetPriorityGrant).run(i) }, (method, err) =>
        service.logger.error({ err: errorSummary(err), method }, 'PriorityGrantService 처리 실패'),
      ),
    },
    {
      definition: queuePackage().BookingRestrictionService.service,
      handlers: bookingRestrictionHandlers(
        { apply: (i) => service.app.get(BOOKING_RESTRICTIONS).apply(i) },
        (method, err) => service.logger.error({ err: errorSummary(err), method }, 'BookingRestrictionService 처리 실패'),
        { ...(env.PEAKET_INTERNAL_GRPC_TOKEN ? { internalToken: env.PEAKET_INTERNAL_GRPC_TOKEN } : {}) },
      ),
    },
    {
      // 팬 조회의 대기 참여 이력(ops-svc만, SCR-066·F-06-5). 부르는 쪽·토큰은 처리기가 본다
      definition: queuePackage().FanQueueQueryService.service,
      handlers: fanQueueQueryHandlers(
        { history: service.app.get(FAN_QUEUE_HISTORY) },
        (method, err) => service.logger.error({ err: errorSummary(err), method }, 'FanQueueQueryService 처리 실패'),
        { ...(env.PEAKET_INTERNAL_GRPC_TOKEN ? { internalToken: env.PEAKET_INTERNAL_GRPC_TOKEN } : {}) },
      ),
    },
    {
      // 재평가 대기 격리(trust-svc만, F-04-21-consume). 결과를 지표로 세고 상한 도달은 보안 로그로 남긴다
      definition: queuePackage().QueueService.service,
      handlers: isolateWaitingHandlers(
        {
          run: async (i) => {
            const out = await service.app.get(IsolateWaiting).run(i);
            reassessSignals.isolation(out.result);
            if (out.result === 'CAP_REACHED') {
              service.logger.warn({ kind: 'security', event: 'queue_reassess_cap_reached', eventId: i.eventId, pattern: i.pattern }, '재평가 격리 상한에 닿아 격리하지 않았다');
            }
            return out;
          },
        },
        (message) => service.logger.error({ method: 'QueueService.IsolateWaiting', reason: message }, 'QueueService 처리 실패'),
      ),
    },
  ];
}

/** 엣지 매진 표시 지표(docs/observability.md §5)를 만들어 붙인다 */
function edgeFlagSignalsOn(registry: PlatformService['metrics']['registry']) {
  const registers = [registry];
  const edgeFailed = new Counter({ name: 'queue_edge_flag_failures_total', help: '엣지 매진 표시(키 값 저장소 sale:{회차}) 쓰기 실패', registers });
  const edgeUnsynced = new Gauge({ name: 'queue_edge_flag_unsynced_events', help: '마지막 쓰기가 실패해 notice와 맞추지 못한 회차 수(want: 바라는 값 on·off)', labelNames: ['want'] as const, registers });
  const edgeAhead = new Gauge({ name: 'queue_edge_flag_ahead_events', help: 'notice보다 큰 판의 엣지 매진 표시가 있어 바꾸지 못한 회차 수(꾸민 값이거나 notice를 잃었다)', registers });
  return { failed: () => edgeFailed.inc(), unsynced: (want: 'on' | 'off', n: number) => edgeUnsynced.set({ want }, n), ahead: (n: number) => edgeAhead.set(n) };
}

export async function start(o: StartOptions): Promise<StartedService> {
  const { env } = o;
  // 순수 선착순 시험 값(ADR-0459 결정 7): local·ci가 아니면 이름이 있기만 해도 여기서 던진다. 일정을 읽는 모든 자리에 같은 값을 넘긴다(하나라도 빠지면 진입은 되는데 상태 파일은 404다)
  const plainFifo = plainFifoFromEnv(env);
  // 대기열 Redis: 로컬·CI는 단일 노드 주소, 운영은 클러스터 시작 노드 주소들(쉼표)
  const clusterUrls = clusterUrlsOf(env);
  const url = env.PEAKET_QUEUE_REDIS_URL;
  if (!url && clusterUrls.length === 0) throw new Error('PEAKET_QUEUE_REDIS_URL이나 PEAKET_QUEUE_REDIS_CLUSTER_URLS가 없다(비밀 관리에서 넣는다)');

  const tokens = HmacQueueTokens.fromEnv(env);
  // 입장 토큰 서명 키(개인 JWK)와 발급자: 비밀 관리에서 시작 때 메모리로 읽는다(OPEN[10] 추천 적용, docs/security/secrets-and-keys.md)
  const signer = Es256AdmissionTokens.fromEnv(env);
  const signals = new PromAdmissionSignals();
  // 엣지 매진 표시를 쓰는 함수(ADR-0456)와 대기 상태 파일 사본의 버킷. 환경 값이 없으면 둘 다 없이 돈다. 틀린 값은 Redis에 잇기 전에 던진다
  const edgeWriterSignals = new PromEdgeWriterSignals();
  const edge = edgeSaleFlagsFromEnv(env, { onResult: (r) => edgeWriterSignals.called(r) });
  const mirrorSignals = new PromStateMirrorSignals();
  const mirrorStore = queueFilesStoreFromEnv(env, { keyPattern: MIRROR_KEY, deadlineMs: MIRROR_PUT_DEADLINE_MS, maxAttempts: 1 });
  const redis = await createHotRedis(clusterUrls.length > 0 ? { clusterUrls } : { url });
  // RB-05 복제 확인(WAIT)은 그 연결을 막으므로 클러스터에서는 따로 연결한다(ADR-0186). 단일 노드(로컬·CI)는 복제본이 없어 기다리지 않는다
  const waitRedis = clusterUrls.length > 0 ? await createHotRedis({ clusterUrls }) : undefined;
  // 위험 판정(BOT-050): trust-svc ScoreRisk. 주소가 없으면 local·ci·demo만 늘 축소 운영(사람 확인 보류)으로 시작하고, 그 밖은 시작하지 않는다(운영에서 조용히 판정을 잃지 않게).
  // 차단기는 서비스 지표 저장소가 생긴 뒤 진짜를 단다(그 전에는 요청을 받지 않아 부르지 않는다). 판정을 못 받을 때의 파드 메모리 한도(§11.2)에는 ASN 분류표 사본을 쓴다
  const SERVICE_ENV = env.PEAKET_ENV || 'prod';
  const trustGrpc = env.PEAKET_TRUST_GRPC_URL;
  /** 이웃 서비스 주소 없이 시작해도 되는 환경인가 */
  const canRunAlone = ['local', 'ci', 'demo'].includes(SERVICE_ENV);
  if (!trustGrpc && !canRunAlone) throw new Error('PEAKET_TRUST_GRPC_URL이 없다(trust-svc host:port)');
  const trustBreakerHolder: BreakerHolder = {};
  const riskSignals = new PromRiskSignals();
  const trustRisk = trustGrpc
    ? new GrpcTrustRisk(trustGrpc, loadPlatformConfig(env).grpcLbProfile, throughBreaker(trustBreakerHolder), riskSignals)
    : undefined;
  const asnStore = asnTableStoreFromEnv(env);
  const asnLog: { warn?: (reason: string) => void } = {};
  const asnTable = new ReloadingAsnTable({ load: asnStore ? () => asnStore.read() : async () => undefined, clock: systemClock, onError: (reason) => asnLog.warn?.(reason) });
  const degradedLimits = new MemoryDegradedLimits(systemClock, asnTable);
  // 추가 검증 제출의 본인확인 재통과(BOT-090, identity.proto CheckReverification). 주소가 없으면 local·ci·demo만 늘 503으로 시작하고, 그 밖은 시작하지 않는다(trust-svc 주소와 같은 규칙)
  const identityGrpc = env.PEAKET_IDENTITY_GRPC_URL;
  if (!identityGrpc && !canRunAlone) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없다(identity-svc host:port)');
  const identityBreakerHolder: BreakerHolder = {};
  const reverification = identityGrpc ? new GrpcReverification(identityGrpc, loadPlatformConfig(env).grpcLbProfile, throughBreaker(identityBreakerHolder)) : undefined;
  // 입장 확정 전 1인 한도 확인(purchase-svc PurchaseQuotaService). 주소가 없으면 로컬·CI는 사전 검사를 끄고,
  // 운영은 경고만 남기고 fail-open한다(좌석 홀드·판매 확정이 최종 방어선을 지킨다)
  const purchaseGrpc = env.PEAKET_PURCHASE_GRPC_ADDR;
  const purchaseQuotas = purchaseGrpc
    ? new GrpcPurchaseQuotas(purchaseGrpc, loadPlatformConfig(env).grpcLbProfile, { ...(env.PEAKET_INTERNAL_GRPC_TOKEN ? { internalToken: env.PEAKET_INTERNAL_GRPC_TOKEN } : {}) })
    : undefined;
  const purchaseQuotaMissing = !purchaseGrpc && !canRunAlone;
  const verificationSignals = new PromVerificationSignals();
  const reassessSignals = new PromReassessSignals();
  // 대기열 파일의 교차 출처 허용: 소비자 웹 하나(환경마다 주소가 다르다, 없으면 운영 주소)
  const webOrigin = publicAddressFromEnv(env, 'PEAKET_WEB_ORIGIN', DEFAULT_WEB_ORIGIN);
  // Kafka 소비자 설정은 듣기 전에 읽는다(브로커 주소가 없으면 local·ci만 경고로 끄고 그 밖은 여기서 시작에 실패한다)
  const kafka = kafkaConsumersFromEnv(env);
  // 회차 판매 상태(trade.seats) 읽개도 듣기 전에 만든다(레지스트리 주소가 없으면 local·ci만 고정 번호로 읽고 그 밖은 여기서 시작에 실패한다, ADR-0645)
  const seatsReader = kafka.enabled ? seatsEventReaderFromEnv(env) : undefined;
  /** 발행 대역의 로그는 서비스 로거가 생긴 뒤 단다 */
  const caseLog: CaseLog = {};
  const { cases, kafkaCases, caseWarnings } = await casePublisherOf(env, SERVICE_ENV, kafka, caseLog);
  // 도착 시각 쿠키 키(ADR-0223): 없으면 쿠키를 읽지 않는다(그 환경은 쿠키 없는 일반 진입뿐이다, 시작에는 실패하지 않는다)
  const arrivals = HmacArrivalCookies.fromEnv(env);
  const arrivalSignals = new PromArrivalSignals();
  // 최초 방문 쿠키 키(ADR-0249): 없거나 틀리면 경고하고 쿠키를 읽지 않는다(시작은 막지 않는다. 값 있음은 배포 검사가 막는다)
  const firstVisitWarnings: string[] = [];
  const firstVisit = HmacFirstVisitCookies.fromEnv(env, (m) => firstVisitWarnings.push(m));
  const firstVisitSignals = new PromFirstVisitSignals();
  // 시드 봉인(ADR-0239 결정 5): 운영은 KMS Encrypt이고 키가 없으면 시작하지 않는다. local·ci·demo는 시험 봉인(admission-ctrl과 같은 PEAKET_TEST_BATCH_RANDOMNESS)이고, 값이 없으면 봉인 없이 시작해 로비 참가와 공시는 503이다
  const sealer = seedSealerFromEnv(env, (endpoint, region) => kmsSealClient({ region, ...(endpoint ? { endpoint } : {}) }));
  const lobbySignals = new PromLobbySignals();
  const leaveSignals = new PromLeaveSignals();
  const eligibilitySignals = new PromEligibilitySignals();
  // 핫패스 구간 진단(BAT-027): 레지스트리는 createService 뒤에 생기므로 지표 객체만 먼저 만들고, 듣기 전에 붙인다
  const hotPath = new HotPathMetrics(SERVICE);
  // 셔플 커밋 공시를 ops 감사 체인의 SYSTEM 기록으로 보낸다(BAT-355, ADR-0341 결정 7, queue-admission §2 '공시 감사 기록'). 한 번 2초 [가정].
  // 주소가 없으면 지금처럼 정규 로그 줄만 남긴다(공시는 막지 않는다)
  const opsHttpUrl = env.PEAKET_OPS_HTTP_URL;
  const opsAudit = opsHttpUrl
    ? { ops: createExternalHttpClient({ provider: 'ops-svc', baseUrl: opsHttpUrl, timeoutCapMs: 2_000 }), ...(env.PEAKET_INTERNAL_TOKEN ? { internalToken: env.PEAKET_INTERNAL_TOKEN } : {}) }
    : undefined;
  // 관제 1초 대기 집계(F-04-20): 세기 객체는 앱 모듈 전에, Kafka 버퍼는 서비스가 생긴 뒤 붙인다
  const podName = podNameOf(env);
  const queueAggregate = queueAggregateWiring(SERVICE, env, podName);
  // OPS-190 사람별 대기 원장·기록기(ADR-0398). Kafka 버퍼는 queueAggregate.attach가 연 뒤에 쓴다
  const entryLedger = new RedisQueueEntryLedger(redis, podName);
  const entryRecorder = new QueueEntryRecorder({
    ledger: entryLedger,
    sink: queueAggregate.entryRecord,
    clock: systemClock,
    onDropped: queueAggregate.entryDropped,
    onWaitEnded: (eventId) => queueAggregate.counts.removed(eventId),
  });
  // 차례 임박 웹 푸시(ADR-0533): core-svc 알림으로 넘긴다. 주소가 없으면 신청은 503이고 일꾼을 띄우지 않는다(화면은 탭 안 알림만 쓴다)
  const coreGrpc = env.PEAKET_CORE_GRPC_URL;
  const internalGrpcToken = env.PEAKET_INTERNAL_GRPC_TOKEN ?? env.PEAKET_INTERNAL_TOKEN;
  const turnAlertSender = coreGrpc ? new GrpcTurnAlertSender(coreGrpc, loadPlatformConfig(env).grpcLbProfile, internalGrpcToken ? { internalToken: internalGrpcToken } : {}) : undefined;
  const turnAlertStore = new RedisTurnAlertStore(redis, podName);
  const turnAlertSignals = new PromTurnAlertSignals();
  const turnAlertSchedules = new RedisEventSchedules(redis, systemClock, { plainFifo });
  // 퍼널 단계 admitted(처리량 급감 경보의 분모, OPS-140). 레지스트리는 createService 뒤에 생기므로 듣기 전에 붙인다
  const funnel = new FunnelStageSignals({ stages: ['admitted'] });
  const service = await createService({
    name: SERVICE,
    env,
    hotPath,
    ...(o.logDestination ? { logDestination: o.logDestination } : {}),
    module: AppModule.register({
      redis,
      plainFifo,
      ...(waitRedis ? { waitRedis } : {}),
      tokens,
      risk: trustRisk ?? unavailableRisk,
      degradedLimits,
      hotPath,
      ...(sealer ? { sealer } : {}),
      lobbySignals,
      leaveSignals,
      eligibilitySignals,
      state: { webOrigin, ...(env.PEAKET_BATCH_RESULT_DIR ? { resultDir: env.PEAKET_BATCH_RESULT_DIR } : {}), ...(mirrorStore ? { mirrorStore } : {}), mirrorSignals },
      admission: { signer, signals, funnel, ...(purchaseQuotas ? { purchaseQuotas } : {}) },
      ...(arrivals ? { arrivals } : {}),
      arrivalSignals,
      ...(firstVisit ? { firstVisit } : {}),
      firstVisitSignals,
      // trust-svc 클라이언트 하나가 진입 판정과 추가 검증(VERIFICATION)을 함께 맡는다(같은 차단기: 서킷이 열리면 제출도 503, B-T6 ④)
      verification: { ...(reverification ? { reverification } : {}), ...(trustRisk ? { risk: trustRisk } : {}), ...(cases ? { cases } : {}), signals: verificationSignals },
      ...(opsAudit ? { opsAudit } : {}),
      queueCounts: queueAggregate.counts,
      entryRecord: { ledger: entryLedger, recorder: entryRecorder },
      ...(turnAlertSender ? { turnAlerts: { store: turnAlertStore, schedules: turnAlertSchedules } } : {}),
    }),
  });
  await queueAggregate.attach(service);
  if (purchaseQuotaMissing) service.logger.warn({ dep: 'purchase-svc' }, 'PEAKET_PURCHASE_GRPC_ADDR이 없어 입장 확정의 1인 한도 사전 확인을 켜지 않는다(좌석 홀드·판매 확정이 계속 막는다)');
  const entryLedgerFailures = new Counter({
    name: 'queue_entry_record_ledger_failures_total',
    help: '진입 기록 뒤 사람별 대기 원장 쓰기가 실패한 수(진입은 성공한다)',
    labelNames: ['service'],
    registers: [service.metrics.registry],
  });
  entryLedgerFailureSignal.onFailure = () => entryLedgerFailures.inc({ service: SERVICE });
  entryRecorder.start();
  const entrySweeper = new QueueEntrySweeper({
    ledger: entryLedger,
    recorder: entryRecorder,
    events: new RedisWithdrawnKeys(redis),
    schedules: new RedisEventSchedules(redis, systemClock, { plainFifo }),
    sales: new RedisSaleStates(redis),
    clock: systemClock,
    logger: service.logger,
  });
  entrySweeper.start();
  const lobbyEntries = new LobbyEntryCounter({
    events: new RedisWithdrawnKeys(redis),
    schedules: new RedisEventSchedules(redis, systemClock, { plainFifo }),
    marks: new RedisLobbyMarks(redis),
    report: (i) => queueAggregate.counts.lobbyNumbered(i),
    clock: systemClock,
    logger: service.logger,
  });
  lobbyEntries.start();
  turnAlertSignals.register(service.metrics.registry);
  const turnAlertWorker = turnAlertSender
    ? new TurnAlertWorker({ store: turnAlertStore, sender: turnAlertSender, snapshots: new RedisStateSnapshots(redis), schedules: turnAlertSchedules, events: new RedisWithdrawnKeys(redis), clock: systemClock, signals: turnAlertSignals, logger: service.logger })
    : undefined;
  if (!turnAlertWorker) service.logger.warn({ dep: 'core-svc' }, 'PEAKET_CORE_GRPC_URL이 없어 차례 임박 웹 푸시 신청이 늘 503이다(화면은 탭 안 알림만 쓴다)');
  turnAlertWorker?.start();
  arrivalSignals.register(service.metrics.registry);
  funnel.register(service.metrics.registry);
  hotPath.register(service.metrics.registry);
  firstVisitSignals.register(service.metrics.registry);
  riskSignals.register(service.metrics.registry);
  trustBreakerHolder.b = new CircuitBreaker({ service: SERVICE, dependency: 'trust-svc', registry: service.metrics.registry, logger: service.logger, ...TRUST_BREAKER });
  identityBreakerHolder.b = new CircuitBreaker({ service: SERVICE, dependency: 'identity-svc', registry: service.metrics.registry, logger: service.logger });
  verificationSignals.register(service.metrics.registry);
  reassessSignals.register(service.metrics.registry);
  caseLog.warn = (fields, message) => service.logger.warn(fields, message);
  if (!reverification) service.logger.warn({ dep: 'identity-svc' }, 'PEAKET_IDENTITY_GRPC_URL이 없어 추가 검증 제출이 늘 503이다(local·ci·demo)');
  for (const w of caseWarnings) service.logger.warn({ dep: 'kafka' }, w);
  kafkaCases?.warm();
  if (!trustRisk) service.logger.warn({ dep: 'trust-svc' }, 'PEAKET_TRUST_GRPC_URL이 없어 위험 판정이 늘 축소 운영이다(local·ci·demo)');
  if (plainFifo) service.logger.warn({}, '순수 선착순 시험 값이 켜져 있다(운영 구성이 아니다, ADR-0459)');
  if (asnStore) asnTableGauge(asnTable, service.metrics.registry, SERVICE);
  else service.logger.warn({ dep: 'asn-table' }, 'PEAKET_ASN_TABLE_BUCKET도 PEAKET_ASN_TABLE_FILE도 없어 축소 운영의 IP 한도를 걸지 않는다');
  if (!opsAudit) service.logger.warn({ dep: 'ops-svc' }, 'PEAKET_OPS_HTTP_URL이 없어 셔플 커밋 공시를 ops 감사 체인에 보내지 않고 정규 로그 줄만 남긴다');
  asnLog.warn = (reason) => service.logger.warn({ dep: 'asn-table', reason }, 'ASN 분류표를 읽지 못해 마지막 판을 쓴다');
  // 경고 함수를 단 뒤에 읽기 시작한다(첫 읽기 실패 경고를 잃지 않게). 파드가 요청을 받기 전이라 그 사이 축소 운영은 IP 한도 없이 간다
  asnTable.start();
  if (!arrivals) service.logger.warn({ dep: 'edge-arrival-key' }, '도착 시각 쿠키 키(PEAKET_ARRIVAL_COOKIE_KEY)가 없어 진입 Degraded의 쿠키를 읽지 않는다');
  for (const w of firstVisitWarnings) service.logger.warn({ dep: 'edge-first-visit-key' }, w);
  signals.register(service.metrics.registry);
  lobbySignals.register(service.metrics.registry);
  leaveSignals.register(service.metrics.registry);
  eligibilitySignals.register(service.metrics.registry);
  edgeWriterSignals.register(service.metrics.registry);
  mirrorSignals.register(service.metrics.registry);
  // 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 두 제어 토픽을 읽기 시작한다(다 읽어야 /ready 200). 브로커가 없으면 local·ci만 경고로 끄고 그 밖은 여기서 시작에 실패한다
  let controlSync: ReturnType<typeof startServiceControlSync>;
  /** 시작하다 실패하면 이미 연 것을 닫는다(부른 쪽이 그 오류를 던진다) */
  const closeAfterFailedStart = async (): Promise<void> => {
    asnTable.stop();
    entrySweeper.stop();
    lobbyEntries.stop();
    entryRecorder.stop();
    await service.close().catch(() => undefined);
    await queueAggregate.close().catch(() => undefined);
    await controlSync?.close();
    trustBreakerHolder.b?.shutdown();
    identityBreakerHolder.b?.shutdown();
    trustRisk?.close();
    reverification?.close();
    purchaseQuotas?.close();
    await turnAlertWorker?.stop();
    turnAlertSender?.close();
    edge?.close();
    mirrorStore?.close();
    await Promise.allSettled([redis.close(), waitRedis?.close(), kafkaCases?.close()]);
  };
  try {
    controlSync = startServiceControlSync(service, env);
    await service.listen();
  } catch (err) {
    await closeAfterFailedStart();
    throw err;
  }

  // 업무 gRPC 포트(VerificationAppealService): 부르는 쪽을 ops-svc로 줄이는 것은 메시 L7 허용 목록이다(HOT-400).
  // 열지 못하면(포트 겹침 등) 이미 연 서비스를 닫고 던진다(시작 실패, 합본도 같은 길로 끝난다)
  let grpc: Awaited<ReturnType<typeof startGrpcServer>>;
  try {
    // 포트(PEAKET_GRPC_PORT, 기본 50051 [가정])와 부하 분산 프로필은 공용 설정이 읽는다(BUILD_ORDER BAS-080)
    grpc = await startGrpcServer({
      host: env.PEAKET_GRPC_HOST ?? '0.0.0.0',
      port: service.config.grpcPort,
      profile: service.config.grpcLbProfile,
      metrics: service.metrics,
      services: businessGrpcServices(service, env, reassessSignals),
    });
  } catch (err) {
    await closeAfterFailedStart();
    throw err;
  }
  service.logger.info({ port: grpc.port }, '업무 gRPC 포트를 열었다');

  // 제어 전용 gRPC 포트(ControlReceiver.ApplyControl, ADR-0102). 주소가 있을 때만 연다(업무 포트와 다른 포트다).
  const controlPort = Number(env.PEAKET_QUEUE_CONTROL_GRPC_PORT ?? '');
  const control =
    Number.isInteger(controlPort) && controlPort > 0
      ? await startQueueControlServer({
          host: env.PEAKET_CONTROL_GRPC_HOST ?? '0.0.0.0',
          port: controlPort,
          deps: {
            setSuspension: service.app.get(SetSaleSuspensionCopy),
            // 명령 3·7(F-02-1 OPS-300, ADR-0365 결정 6): q:{event:E}:notice·q:{event:PLATFORM}:notice
            setNotice: new SetQueueNotice(new RedisQueueNotices(redis)),
            podName,
            nowMs: () => systemClock.now(),
            runbook: runbookGateConfigFromProcess(env, 'queue-svc', (e) => service.logger.warn({ runbookSecurity: e }, '런북 묶음을 거부했다')),
            preview: new PreviewWaiting({ reader: new RedisQueueWaitingReader(redis) }),
            onError: (method, err) => service.logger.error({ err: errorSummary(err), method }, 'ControlReceiver 처리 실패'),
          },
        }).catch(async (err: unknown) => {
          await grpc.close().catch(() => undefined);
          await closeAfterFailedStart();
          throw err;
        })
      : undefined;
  if (control) service.logger.info({ port: control.port }, '제어 gRPC 포트를 열었다');

  // 셔플 커밋 공시 일꾼(ADR-0231 결정 6): 봉인이 있으면 파드마다 돈다. 먼저 쓴 값 하나로 남는다
  const commitWorker = sealer ? new ShuffleCommitWorker(service.app.get(ShuffleCommits), new RedisEventSchedules(redis, systemClock, { plainFifo }), (now) => new RedisWithdrawnKeys(redis).activeEvents(now), systemClock, service.logger) : undefined;
  commitWorker?.start();
  if (!sealer) service.logger.warn({ dep: 'seed-sealer' }, '시드 봉인이 없어 로비 참가와 커밋 공시를 하지 않는다(로컬·CI)');

  // Kafka 소비자(ADR-0214 결정 1): 듣기 시작한 뒤 켠다. 연결·구독이 실패하면 오류 한 줄 뒤 SIGTERM과 같은 차례로 끝내고 종료 코드 1로 나간다(쿠버네티스가 다시 띄운다)
  let consumers: QueueConsumers | undefined;
  let edgeSync: EdgeFlagSync | undefined;
  if (!kafka.enabled) service.logger.warn({ dep: 'kafka' }, kafka.warning);
  else {
    // 엣지 매진 표시(ADR-0219): 쓰기 함수의 환경 값(PEAKET_EDGE_WRITER_FUNCTION)이 없으면 엣지 410 없이 원본 410만 낸다.
    // 지표는 늘 만들어 둔다(엣지 포트가 없으면 늘 0, docs/observability.md §5). 멈춤 스위치 PEAKET_EDGE_SYNC(off·false·0이면 멈춤)는 엣지를 손으로 바꾸는 런북이 쓴다(바꾸면 다시 시작)
    const edgeSyncOff = edgeSyncPausedFromEnv(env);
    if (!edge) service.logger.warn({ dep: 'edge-kvs', paused: edgeSyncOff }, '엣지 매진 표시 저장소가 없어 엣지 410을 켜지 않는다(PEAKET_EDGE_WRITER_FUNCTION 없음, 원본 410만)');
    const edgeSignals = edgeFlagSignalsOn(service.metrics.registry);
    const applySale = new ApplySaleChange(new RedisSaleStates(redis), new RedisEventSchedules(redis, systemClock, { plainFifo }), systemClock, {
      ...(edge ? { edge } : {}),
      logger: service.logger,
      signals: edgeSignals,
      entryRecord: entryRecorder,
      paused: () => edgeSyncOff,
      registry: service.metrics.registry,
    });
    // 엣지 포트가 있으면 파드 안 다시 맞추기(5초 [가정])를 돌린다
    edgeSync = applySale.edgeSync;
    edgeSync?.start();
    consumers = startQueueConsumers({
      env: kafka.env,
      brokers: kafka.brokers,
      clientId: `queue-svc-${kafka.env}-${podName}`,
      auth: kafka.auth,
      redis,
      handlers: {
        purchaseSessions: new PurchaseSessionHandler(service.app.get(PurchaseSessionSlots)),
        // 받자마자 만료를 당긴다. 탈퇴 전 토큰의 요청은 종료 세션 목록이 막는다(ADR-0333 결정 5)
        accountsWithdrawn: new AccountWithdrawnHandler(service.app.get(PurgeWithdrawnKeys)),
        saleChanged: new EventSaleChangedHandler(applySale, seatsReader!),
      },
      registry: service.metrics.registry,
      logger: service.logger,
    });
    consumers.started.catch((err: unknown) => {
      service.logger.error({ dep: 'kafka', err: errorSummary(err) }, 'Kafka 소비자를 켜지 못해 queue-svc를 끝낸다');
      void close();
      o.onFatal?.(err);
    });
  }

  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    // Kafka 소비자를 먼저 멈추고(받기를 멈추고 처리 중인 키를 마친 뒤 커밋), 서비스를 닫은 뒤 제어 토픽 소비와 연결을 닫는다. 어느 단계가 실패해도 연결은 닫는다
    closing ??= (() => {
      commitWorker?.stop();
      asnTable.stop();
      // 받는 gRPC 호출을 먼저 닫고(처리 중인 결과 반영은 마친다), Kafka 소비자를 멈춘다. 제어 포트도 함께 닫는다
      return Promise.all([grpc.close(), control?.close() ?? Promise.resolve()])
        .then(() => consumers?.stop())
        .then(() => edgeSync?.stop())
        .catch((err: unknown) => service.logger.error({ err: errorSummary(err) }, 'Kafka 소비자 멈추기 실패(나머지는 그대로 끝낸다)'))
        .then(() => {
          entrySweeper.stop();
          lobbyEntries.stop();
          entryRecorder.stop();
          return turnAlertWorker?.stop();
        })
        .then(() => service.close())
        .then(() => queueAggregate.close())
        .catch((err: unknown) => service.logger.error({ err }, 'queue-svc 종료 실패'))
        // 종료 세션 목록 소비는 처리 중인 요청이 끝난 뒤(서비스를 닫은 뒤) 끈다(ADR-0333 결정 2)
        .then(() => controlSync?.close())
        .finally(() => {
          trustBreakerHolder.b?.shutdown();
          identityBreakerHolder.b?.shutdown();
          trustRisk?.close();
          reverification?.close();
          purchaseQuotas?.close();
          turnAlertSender?.close();
          edge?.close();
          mirrorStore?.close();
          return Promise.all([redis.close(), waitRedis?.close(), kafkaCases?.close()]);
        })
        .then(() => undefined);
    })();
    return closing;
  }
  return { close };
}
