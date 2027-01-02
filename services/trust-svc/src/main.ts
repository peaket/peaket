// trust-svc 시작. 실행 명령: node --import @peaket/platform/telemetry/register dist/main.js
// (OTel SDK가 node:http보다 먼저 서야 한다, docs/devops.md §4.4)
// 앱 포트·관리 포트(/metrics, /ready)는 서비스 뼈대가, 업무 gRPC 포트(TrustService.ScoreRisk, TrustLabelService.ApplyLabel, TrustEvidenceService.GetVerdictEvidence)는 이 파일이 연다.
// 비공개 규칙 설정을 읽어야 준비 상태가 된다(docs/features/bot-defense.md §4.4). 기준값·가중치는 파일로만 받고 저장소에 두지 않는다(POL-006).
import 'reflect-metadata';
import { asnTableGauge, asnTableStoreFromEnv, CircuitBreaker, controlSyncRequired, createHotRedis, createService, internalGrpcTokenFromEnv, invRefKeyInfoGauge, kafkaTelemetrySend, type KafkaTelemetrySender, ReloadingAsnTable, SettingsStore, systemClock, telemetryDroppedCounter, telemetryKafkaFromEnv, TelemetrySink } from '@peaket/platform';
import { checkProducerSchemas, createAvroEncoder, readSchemaIdsFile, type AvroEncoder } from '@peaket/platform/avro';
import { avroSchemas } from '@peaket/contracts/avro';
import { AppModule } from './app.module.js';
import { startGrpcServer } from './grpc-server.js';
import {
  ApplyLabel,
  BotLevelReassessMode,
  ConsumeTrustCandidate,
  deviceRefsFromEnv,
  GetVerdictEvidence,
  AvroTelemetryRecorder,
  BEHAVIOR_SIGNAL_RECORD,
  BEHAVIOR_TOPIC,
  GrpcWaitingIsolation,
  PromReassessSignals,
  RedisCandidateDedupe,
  startTrustCandidateConsumer,
  TRUST_VERDICT_RECORD,
  TRUST_VERDICTS_TOPIC,
  trustCandidateSchemaSource,
  kmsMacClient,
  LogBlockListChange,
  LogVerdictRecorder,
  PromTrustSignals,
  RecordHoneypot,
  RedisFeatureStore,
  RedisLabelStore,
  RuleBook,
  ScoreRisk,
  startRuleRefresh,
  TURNSTILE_BREAKER,
  trustEvidenceServiceHandlers,
  trustLabelServiceHandlers,
  trustPackage,
  trustServiceHandlers,
  turnstileFromEnv,
} from './modules/scoring/index.js';
import { bindBotLevelSetting } from './modules/scoring/index.js';

const SERVICE = 'trust-svc';
const RULES_READY_TASK = 'trust-rules';
/** 종료 때 남은 텔레메트리를 보내는 시간 [가정] */
const TELEMETRY_CLOSE_MS = 2_000;

const env = process.env;
const internalGrpcToken = internalGrpcTokenFromEnv(env);

// 판정 피처 Redis(세션·캐시 클러스터, docs/data.md §3): 로컬·CI는 단일 노드 주소, 운영은 클러스터 시작 노드 주소들(쉼표)
const clusterUrls = (env.PEAKET_TRUST_REDIS_CLUSTER_URLS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const redisUrl = env.PEAKET_TRUST_REDIS_URL;
if (!redisUrl && clusterUrls.length === 0) throw new Error('PEAKET_TRUST_REDIS_URL이나 PEAKET_TRUST_REDIS_CLUSTER_URLS가 없다(비밀 관리에서 넣는다)');
const rulesFile = env.PEAKET_TRUST_RULES_FILE;
if (!rulesFile) throw new Error('PEAKET_TRUST_RULES_FILE이 없다(비공개 규칙 설정 파일 경로, 비밀 관리에서 넣는다)');
// 기기 라벨 키: 운영은 KMS GenerateMac, local·ci·demo는 설정값. identity-svc와 같은 키여야 같은 기기 가명이 나온다(§4.9, B-T16).
// 키 회전의 이음 기간에는 옛 판(PEAKET_INV_REF_DEVICE_PREVIOUS_*)과 이음 끝(PEAKET_INV_REF_DEVICE_BRIDGE_UNTIL)도 같은 이름으로 읽는다(§4.10)
const devices = deviceRefsFromEnv(env, systemClock, (endpoint) => kmsMacClient({ region: env.AWS_REGION ?? 'ap-northeast-2', ...(endpoint ? { endpoint } : {}) }));
const asnStore = asnTableStoreFromEnv(env);
// 판정 기록·행동 신호(텔레메트리 클러스터, ADR-0249 결정 4). 없거나 틀리면 경고하고 그 기능만 끈다(값 있음은 배포 검사가 막는다)
const telemetryKafka = telemetryKafkaFromEnv(SERVICE, env);
// 재평가 후보 소비(F-04-21-consume): queue-svc IsolateWaiting 주소가 필요하다. Kafka가 켜진 운영에서 없으면 시작 실패,
// local·ci·demo는 소비자만 끄고 경고한다(계획 §2 #9, §3.5)
const serviceEnv = env.PEAKET_ENV || 'prod';
const queueGrpcUrl = env.PEAKET_QUEUE_GRPC_URL;
if (telemetryKafka.enabled && !queueGrpcUrl && !['local', 'ci', 'demo'].includes(serviceEnv)) {
  throw new Error('PEAKET_QUEUE_GRPC_URL이 없다(queue-svc host:port)');
}
// 판정 기록·행동 신호의 값은 공용 Avro 인코더로 만든다(ADR-0357 결정 1·4·9). 텔레메트리 Kafka가 켜졌을 때만 설정 파일(PEAKET_SCHEMA_IDS_FILE)을 읽는다(없거나 주제가 없으면 시작하지 않는다)
const avroEncoder: AvroEncoder | undefined = telemetryKafka.enabled
  ? createAvroEncoder({
      schemaIds: readSchemaIdsFile(env),
      schemas: avroSchemas,
      produces: [
        { topic: TRUST_VERDICTS_TOPIC, record: TRUST_VERDICT_RECORD },
        { topic: BEHAVIOR_TOPIC, record: BEHAVIOR_SIGNAL_RECORD },
      ],
    })
  : undefined;

const redis = await createHotRedis(clusterUrls.length > 0 ? { clusterUrls } : { url: redisUrl });
const features = new RedisFeatureStore(redis);
const signals = new PromTrustSignals();
const reassessSignals = new PromReassessSignals();
const pending = new Set<Promise<void>>();
const after = (work: () => Promise<void>): void => {
  const p = work().finally(() => pending.delete(p));
  pending.add(p);
};
// 앱 포트의 허니팟 처리기가 쓰므로 뼈대보다 먼저 만들고, 내보내는 쪽은 뼈대의 지표 레지스트리가 생긴 뒤 잇는다
let telemetry: AvroTelemetryRecorder | undefined;
const honeypot = new RecordHoneypot({ features, recorder: { honeypot: (r) => telemetry?.honeypot(r) }, signals, clock: systemClock, after });
const service = await createService({ name: SERVICE, module: AppModule.register({ honeypot }) });
signals.register(service.metrics.registry);
reassessSignals.register(service.metrics.registry);
// 꺼져 있어도 낼 기록은 버린 수로 센다(지표로 드러난다)
const dropped = telemetryDroppedCounter(service.metrics.registry);
let sink: TelemetrySink | undefined;
let telemetrySender: KafkaTelemetrySender | undefined;
const telemetryOff = (warning: string): void => {
  // 꺼져 있으면 인코더 없이 만들어 내지 않고 버린 수만 센다
  telemetry = new AvroTelemetryRecorder({ offer: (record) => dropped(record, 1), dropped: (record) => dropped(record, 1) });
  service.logger.warn({ dep: 'telemetry-kafka' }, warning);
};
if (telemetryKafka.enabled) {
  try {
    // 네이티브 모듈은 켤 때만 싣는다(시험과 Kafka 없는 환경은 모듈 없이 돈다). 싣지 못해도 시작은 막지 않는다
    const { createKafkaProducer } = await import('@peaket/platform/stream-worker');
    const pod = (env.PEAKET_POD ?? env.HOSTNAME ?? 'local').slice(0, 64);
    // 연결은 보낼 때 맺고, 실패하면 새 생산자로 다시 잇는다: 브로커가 멈춰도 파드는 뜨고 판정은 이어진다
    const { brokers, auth, env: kafkaEnv } = telemetryKafka;
    const sender = kafkaTelemetrySend(() => createKafkaProducer({ kind: 'default', brokers, clientId: `${SERVICE}-${kafkaEnv}-${pod}`, auth }));
    telemetrySender = sender;
    const telemetrySink = new TelemetrySink({ send: sender, onDropped: dropped });
    sink = telemetrySink;
    telemetry = new AvroTelemetryRecorder({ offer: (record, topic, m) => telemetrySink.offer(record, topic, m), dropped: (record) => dropped(record, 1) }, avroEncoder, service.logger);
  } catch {
    telemetryOff('Kafka 클라이언트를 싣지 못해 판정 기록·행동 신호를 Kafka로 보내지 않는다');
  }
} else {
  telemetryOff(telemetryKafka.warning);
}
for (const w of devices.warnings) service.logger.warn({ dep: 'inv-ref-key-device' }, w);
devices.ring.onMissing((label, reason) => signals.invRefMissing(label, reason));
devices.ring.onRefreshError((label, reason, err) => service.logger.warn({ dep: 'inv-ref-key-device', label, reason, err }, '조사용 가명 라벨 키를 다시 받지 못했다(§4.9)'));
// 라벨 키의 지문(키 값이 아니다): identity-svc의 device 지문과 같아야 한다(B-T16, ADR-0251 배포 조건)
const invRefKeyInfo = invRefKeyInfoGauge(service.metrics.registry, SERVICE);
devices.ring.onFingerprint((label, version, fingerprint) => {
  invRefKeyInfo(label, version, fingerprint);
  service.logger.info({ dep: 'inv-ref-key-device', label, version, fingerprint }, '조사용 가명 라벨 키 지문');
});
// 뜰 때 2초 [가정]까지 먼저 받아 본다. 받지 못해도 시작은 막지 않는다(기기 칸이 비고 degraded로 드러난다)
const deviceKeys = devices.ring.start();
await deviceKeys.ready;

const breaker = new CircuitBreaker({ service: SERVICE, dependency: 'turnstile', registry: service.metrics.registry, logger: service.logger, ...TURNSTILE_BREAKER });
const rules = new RuleBook(rulesFile, { warn: (m) => service.logger.warn({ dep: 'trust-rules' }, m) });
const asn = new ReloadingAsnTable({
  load: asnStore ? () => asnStore.read() : async () => undefined,
  clock: systemClock,
  onError: (reason) => service.logger.warn({ dep: 'asn-table', reason }, 'ASN 분류표를 읽지 못해 마지막 판을 쓴다'),
});
if (asnStore) asnTableGauge(asn, service.metrics.registry, SERVICE);
else service.logger.warn({ dep: 'asn-table' }, 'PEAKET_ASN_TABLE_BUCKET도 PEAKET_ASN_TABLE_FILE도 없어 ASN을 모두 그 밖으로 본다');
asn.start();
const logRecorder = new LogVerdictRecorder(service.logger);
const score = new ScoreRisk({
  rules,
  human: turnstileFromEnv(env, breaker),
  features,
  devices: devices.refs,
  asn,
  recorder: {
    record: (r) => {
      logRecorder.record(r);
      telemetry?.record(r);
    },
  },
  behaviors: { behavior: (r) => telemetry?.behavior(r) },
  signals,
  clock: systemClock,
  after,
});

// 라벨 반영(§9 '첫 구현'): 차단 기기 목록을 바꾸는 유일한 길이다. 부르는 쪽을 ops-svc로 줄이는 것은 메시 L7 허용 목록이다
const applyLabel = new ApplyLabel({
  store: new RedisLabelStore(redis),
  recorder: { label: (r) => telemetry?.label(r) },
  // 처리자는 서비스 뼈대의 로그 가명(정규 로그 줄의 accountRef와 같은 키)으로만 남긴다
  log: new LogBlockListChange(service.logger, service.pseudonymizer),
  signals,
  devices: devices.refs,
  clock: systemClock,
});

// 판정 근거 조회(§12 '판정에 쓰는 자료'): 이의 심사가 판정 근거 키와 그 기기의 이력을 읽기만 한다. 부르는 쪽을 ops-svc로 줄이는 것은 메시 L7 허용 목록이다(B-T15 ②)
const verdictEvidence = new GetVerdictEvidence({ store: features, clock: systemClock });

// 설정을 읽어야 준비 상태가 된다(§4.4). 처음에 못 읽었으면 5초마다, 읽은 뒤에는 5분마다 다시 읽는다(실패하면 마지막 판을 쓴다)
const rulesLoop = startRuleRefresh({ rules, readiness: service.readiness, task: RULES_READY_TASK });
await rulesLoop.first;

// 제어 설정 토픽(로그 레벨·온세일 로그 표본, ADR-0334 결정 2): 듣기 전에 control.settings를 읽기 시작한다(다 읽어야 /ready 200).
// 신원 처리기가 없어(공개 미끼 경로만) 종료 세션 토픽은 읽지 않는다(ADR-0333 결정 1, docs/features/identity.md §3 '서비스에 잇기').
// 브로커가 없으면 local·ci만 경고로 끄고 그 밖은 여기서 시작에 실패한다. 이 도우미가 Kafka 클라이언트(네이티브 모듈)를 싣는다. 서비스를 닫은 뒤 끈다.
// 모듈을 싣지 못하면 소비가 꼭 있어야 할 때(controlSyncRequired)만 시작을 멈추고, local·ci에 브로커가 없으면 경고만 남기고 뜬다(위 텔레메트리와 같은 꼴, ADR-0249 결정 4)
const { startServiceControlSync } = await import('@peaket/platform/stream-worker').catch((err: unknown): Pick<typeof import('@peaket/platform/stream-worker'), 'startServiceControlSync'> => {
  if (controlSyncRequired(env)) throw err;
  service.logger.warn({ dep: 'kafka', kind: 'control-sync', err }, 'Kafka 클라이언트를 싣지 못해 제어 설정 토픽 소비를 켜지 않았다: 로그 레벨·로그 표본 설정을 이 서비스가 받지 않는다(local·ci, 브로커 없음)');
  return { startServiceControlSync: () => undefined };
});
const controlSync = startServiceControlSync(service, env, { sessions: false });
// 명령 5 강도(F-02-5, ADR-0365 결정 19): 설정 저장소의 PLATFORM:BOT_LEVEL: 바뀜을 규칙 묶음에 잇는다
const fallbackRuleSettings = new SettingsStore(systemClock);
bindBotLevelSetting(controlSync?.sync.settings ?? fallbackRuleSettings, rules, { warn: (o, m) => service.logger.warn(o, m) });

// 재평가 후보 소비자(F-04-21-consume): 텔레메트리 Kafka가 켜졌고 queue-svc 주소가 있을 때만 켠다.
// 모드는 제어 설정의 PLATFORM:BOT_LEVEL: reassessMode를 후보마다 읽는다. 시작은 gRPC 포트를 연 뒤에 한다(계획 §3.5).
let queueIsolation: GrpcWaitingIsolation | undefined;
let reassessConsumer: ReturnType<typeof startTrustCandidateConsumer> | undefined;
if (telemetryKafka.enabled && queueGrpcUrl) {
  queueIsolation = new GrpcWaitingIsolation(queueGrpcUrl, service.config.grpcLbProfile);
  const consume = new ConsumeTrustCandidate({
    mode: new BotLevelReassessMode(controlSync?.sync.settings ?? fallbackRuleSettings),
    dedupe: new RedisCandidateDedupe(redis),
    isolation: queueIsolation,
    verdicts: { record: (v) => telemetry?.reassess(v) },
    signals: reassessSignals,
    clock: systemClock,
    logger: service.logger,
  });
  const pod = (env.PEAKET_POD ?? env.HOSTNAME ?? 'local').slice(0, 64);
  const schemas = trustCandidateSchemaSource(serviceEnv, env.PEAKET_SCHEMA_REGISTRY_URL);
  try {
    reassessConsumer = startTrustCandidateConsumer({
      env: serviceEnv,
      pod,
      brokers: telemetryKafka.brokers,
      ...(telemetryKafka.auth ? { auth: telemetryKafka.auth } : {}),
      schemas,
      readerSchemas: [avroSchemas['peaket.telemetry.TrustCandidate']],
      handler: consume,
      registry: service.metrics.registry,
      logger: service.logger,
    });
  } catch (err) {
    // Kafka 클라이언트(네이티브 모듈)를 싣지 못하면 소비만 끄고 시작은 막지 않는다(위 텔레메트리와 같은 꼴, ADR-0249 결정 4)
    queueIsolation.close();
    queueIsolation = undefined;
    service.logger.warn({ dep: 'kafka', kind: 'trust-svc-reassess', err }, 'Kafka 클라이언트를 싣지 못해 재평가 후보 소비를 켜지 않았다');
  }
} else if (telemetryKafka.enabled) {
  service.logger.warn({ dep: 'queue-svc' }, 'PEAKET_QUEUE_GRPC_URL이 없어 재평가 후보 소비를 켜지 않는다(local·ci·demo)');
}

// 생산자 시작 확인(ADR-0357 결정 5): 텔레메트리 Kafka가 켜졌을 때만, 듣기 전에 한 번. 다름·404·주소 없음(local·ci 밖)은 시작 실패, 닿지 못하면 경고와 게이지로 계속한다
if (avroEncoder) {
  await checkProducerSchemas({
    env,
    encoder: avroEncoder,
    schemas: avroSchemas,
    metrics: service.metrics.registry,
    logger: { info: (x) => service.logger.info(x, '레지스트리 시작 확인을 건너뛴다(주소 없음, local·ci)'), warn: (x) => service.logger.warn(x, '레지스트리에 닿지 못해 설정의 스키마 ID로 계속한다') },
  });
}

await service.listen();
// 업무 gRPC 포트(PEAKET_GRPC_PORT, 기본 50051 [가정])와 부하 분산 프로필은 공용 설정이 읽는다(BUILD_ORDER BAS-080)
const grpc = await startGrpcServer({
  host: env.PEAKET_GRPC_HOST ?? '0.0.0.0',
  port: service.config.grpcPort,
  profile: service.config.grpcLbProfile,
  metrics: service.metrics,
  services: [
    { definition: trustPackage().TrustService.service, handlers: trustServiceHandlers(score, (method, err) => service.logger.error({ err, method }, 'TrustService 처리 실패')) },
    { definition: trustPackage().TrustLabelService.service, handlers: trustLabelServiceHandlers(applyLabel, (method, err) => service.logger.error({ err, method }, 'TrustLabelService 처리 실패'), internalGrpcToken) },
    { definition: trustPackage().TrustEvidenceService.service, handlers: trustEvidenceServiceHandlers(verdictEvidence, (method, err) => service.logger.error({ err, method }, 'TrustEvidenceService 처리 실패')) },
  ],
  internal: { ...(internalGrpcToken ? { token: internalGrpcToken } : {}), services: ['peaket.trust.v1.TrustLabelService'] },
});
service.logger.info({ port: grpc.port }, '업무 gRPC 포트를 열었다');
// 후보 소비자는 gRPC 업무 포트를 연 뒤 시작한다. 시작이 거부되면 오류 한 줄을 남기고 서비스를 닫은 뒤 종료 코드 1로 나간다(계획 §3.5)
reassessConsumer?.started.catch((err: unknown) => {
  service.logger.error({ dep: 'kafka', kind: 'trust-svc-reassess', err }, '재평가 후보 소비자를 켜지 못해 trust-svc를 끝낸다');
  void grpc
    .close()
    .then(() => service.close())
    .then(() => controlSync?.close())
    .catch(() => undefined)
    .finally(() => {
      queueIsolation?.close();
      process.exit(1);
    });
});

process.once('SIGTERM', () => {
  rulesLoop.stop();
  asn.stop();
  deviceKeys.stop();
  // 받는 호출을 먼저 닫고, 처리 중인 일과 응답 뒤로 미룬 쓰기가 끝나면 연결을 닫는다.
  // 후보 소비자는 받기를 먼저 멈추고 처리 중인 묶음을 마친 뒤(성공한 묶음만 커밋) gRPC·서비스를 닫는다(계획 §3.5)
  void Promise.resolve(reassessConsumer?.stop())
    .catch((err: unknown) => service.logger.warn({ dep: 'kafka', kind: 'trust-svc-reassess', err }, '재평가 후보 소비자를 멈추지 못했다'))
    .then(() => grpc.close())
    .then(() => Promise.all(pending))
    .then(() => service.close())
    .then(() => controlSync?.close())
    .catch((err: unknown) => service.logger.error({ err }, 'trust-svc 종료 실패'))
    .finally(async () => {
      breaker.shutdown();
      queueIsolation?.close();
      // 남은 기록은 짧게 보내 보고 넘기지 못한 것은 센다. 텔레메트리라 종료를 붙들지 않는다
      await sink?.close(TELEMETRY_CLOSE_MS);
      await telemetrySender?.disconnect(TELEMETRY_CLOSE_MS);
      return redis.close();
    });
});
