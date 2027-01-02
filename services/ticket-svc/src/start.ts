// ticket-svc 조립(BUILD_ORDER HOT-160). main.ts와 서비스 묶음(services/bundle)이 같은 함수를 부른다.
// gRPC 포트는 서비스 안에서 따로 열고, health/management HTTP는 플랫폼 createService가 연다.
// 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 제어 토픽(설정·종료 세션) 소비를 켜고, 서비스를 닫은 뒤 끈다.
// 실행: node --import @peaket/platform/telemetry/register dist/main.js. 정본: docs/architecture.md §3.1·§3.2, docs/features/offline-gate.md.
import 'reflect-metadata';
import type { Writable } from 'node:stream';
import { type AdminAuthzPort, type Clock, Counter, createDatabase, type Database, FunnelStageSignals, SCANNER_AUTH_REJECTIONS, type ScannerAuthRejection, createExternalHttpClient, createHotRedis, createService, Gauge, errorSummary, internalGrpcTokenFromEnv, loadPlatformConfig, MemoryDpopReplayStore, outboxHealth, REDIS_GENERAL_DEADLINE_MS, reauthJtiStoreFromEnv, type ScannerSessionCheck, retentionHoldHandlers, systemClock } from '@peaket/platform';
import { AppModule } from './app.module.js';
import { GrpcAdminAuthz } from './adapters/identity-admin-authz.js';
import { loadTicketServiceConfig, TICKET_DB_POOL_MAX } from './config.js';
import { type GrpcServiceBinding, startGrpcServer } from './grpc-server.js';
import { DrizzleDeviceKeyStore } from './modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleAdmissionDeviceStore } from './modules/ticket/adapters/db/drizzle-admission-device-store.js';
import { AdmissionDevices } from './modules/ticket/application/admission-devices.js';
import { DrizzleBoothStore } from './modules/ticket/adapters/db/drizzle-booth-store.js';
import { MemoryBoothAttemptLimiter } from './modules/ticket/adapters/memory-booth-attempt-limiter.js';
import { RedisBoothAttemptLimiter } from './modules/ticket/adapters/redis-booth-attempt-limiter.js';
import { GrpcBoothReverificationVerifier } from './modules/ticket/adapters/grpc-booth-reverification.js';
import { TicketBooth } from './modules/ticket/application/booth.js';
import { PaperTicketKeys } from './modules/ticket/adapters/paper-ticket-keys.js';
import { DrizzleTicketStore } from './modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleEntryTimeStore } from './modules/ticket/adapters/db/event-entry-time.js';
import { DrizzleTransferStore } from './modules/ticket/adapters/db/drizzle-transfer-store.js';
import { EntryTimes } from './modules/ticket/application/entry-times.js';
import { GrpcMemberCodeDirectory } from './modules/ticket/adapters/identity-member-codes.js';
import { DrizzleFanTicketReads } from './modules/ticket/adapters/db/drizzle-fan-ticket-reads.js';
import { AccountMergeCheck, accountMergeCheckHandlers, DrizzleAccountMergeReads, DrizzleOrderTransferReads, DrizzlePaperExchangeStore, DrizzleWalletReminderCandidateRepository, FanTicketQuery, fanTicketQueryHandlers, GetOrderTransfers, ListWalletReminderCandidates, PaperExchange, paperExchangeHandlers, paperExchangeServiceDefinition } from './modules/ticket/index.js';
import { JwksFanReauthGate } from './modules/ticket/adapters/jwks-fan-reauth-gate.js';
import { Transfers, type TransferReauthGate } from './modules/ticket/application/transfers.js';
import { TransferWithdrawal } from './modules/ticket/application/account-withdrawal.js';
import { TRANSFER_WITHDRAWAL_RUN_PURGE_EVERY_MS, TRANSFER_WITHDRAWAL_RUN_RETENTION_MS } from './modules/ticket/domain/transfer-ports.js';
import { TRANSFER_NOTICE_EVERY_MS, TransferNoticeSender } from './modules/ticket/application/transfer-notices.js';
import { HttpTransferNoticeSink } from './modules/ticket/adapters/http-transfer-notice-sink.js';
import { createAvroEncoder, readSchemaIdsFile } from '@peaket/platform/avro';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { ticketEventCodec } from './modules/ticket/adapters/ticket-event-codec.js';
import { transferEventWithdrawalHandlers, transferWithdrawalHandlers } from './modules/ticket/inbound/transfer-withdrawal.grpc.js';
import { startFraudLockSweep } from './fraud-lock-sweep.js';
import { DeviceKeys, type DeviceKeysDeps } from './modules/ticket/application/device-keys.js';
import { DEVICE_KEY_NOTICE_EVERY_MS, DeviceKeyNoticeSender } from './modules/ticket/application/device-key-notices.js';
import { HttpDeviceKeyNoticeSink } from './modules/ticket/adapters/http-key-notice-sink.js';
import type { DeviceKeyNoticeStore, DeviceKeyStore } from './modules/ticket/domain/ports.js';
import { TicketService } from './modules/ticket/application/ticket-service.js';
import { ticketPackage, ticketServiceHandlers, transferLockHandlers } from './modules/ticket/inbound/ticket.grpc.js';
import { scannerDeviceHandlers } from './modules/scanner/inbound/scanner-device.grpc.js';
import { scannerDeviceLookupHandlers } from './modules/scanner/inbound/scanner-device-lookup.grpc.js';
import { gateFlagReviewHandlers, ticketGateFlagReviewPackage } from './modules/scanner/inbound/gate-flag-review.grpc.js';
import { PartnerGate } from './modules/scanner/application/partner-gate.js';
import { gateStatusHandlers, ticketGateStatusPackage } from './modules/scanner/inbound/gate-status.grpc.js';
import { partnerTodoQueryHandlers, ticketPartnerTodoPackage } from './modules/scanner/inbound/partner-todo.grpc.js';
import {
  DrizzleEntryCloseStore,
  DrizzleScannerDeviceCommandStore,
  DrizzleScannerDeviceStore,
  DrizzleScannerGateStore,
  DrizzleScannerShiftStore,
  EntryCloseTick,
  GATE_FLAG_CASES_EVERY_MS,
  GateFlagCases,
  ENTRY_CLOSE_EVERY_MS,
  GrpcScannerSessionCheck,
  GrpcSignedInDevices,
  HttpCoreEntryClose,
  HttpCoreEventPolicy,
  HttpOpsAlertSink,
  HttpOpsCaseSink,
  MemoryEnrollmentAttemptLimiter,
  MemoryPackageRateLimiter,
  MemoryEnrollmentCodeStore,
  RedisDpopReplayStore,
  RedisEnrollmentAttemptLimiter,
  RedisPackageRateLimiter,
  RedisEnrollmentCodeStore,
  ScannerDevices,
  ScannerFreshness,
  SCANNER_FRESHNESS_ALERT_MS,
  DuplicateSurge,
  DrizzleEntryRecordHolds,
  RETENTION_TARGET_KINDS,
  retentionHoldServiceDefinition,
  UNREADABLE_PAPER_REASONS,
  type PaperScan,
} from './modules/scanner/index.js';

const SERVICE = 'ticket-svc';

type PlatformService = Awaited<ReturnType<typeof createService>>;
type Logger = PlatformService['logger'];
type Registry = PlatformService['metrics']['registry'];

/** core-svc 알림 내부 입구 한 번의 시간 상한 2초 [가정](docs/review/plans/F-05-1.md §4, ADR-0363 결정 4) */
export const DEVICE_KEY_NOTICE_TIMEOUT_MS = 2_000;

export interface DeviceKeyAssemblyOptions {
  /** 기기 키 저장소이자 알림 보낼 표(DrizzleDeviceKeyStore, 시험은 MemoryDeviceKeyStore) */
  readonly store: DeviceKeyStore & DeviceKeyNoticeStore;
  /** 팬 재인증 확인기. 양도·돌려주기와 같은 인스턴스를 넘긴다(ADR-0363 결정 1) */
  readonly reauth: NonNullable<DeviceKeysDeps['reauth']>;
  readonly clock: Clock;
  /** core-svc 내부 HTTP 주소(PEAKET_CORE_HTTP_URL). 없으면 보내기 반복을 만들지 않는다(행만 쌓인다) */
  readonly coreHttpUrl?: string;
  /** x-peaket-internal-token(PEAKET_INTERNAL_TOKEN) */
  readonly internalToken?: string;
  /** 시험이 core 내부 입구 대역에 닿게 바꾸는 fetch */
  readonly fetch?: typeof fetch;
  readonly observe?: DeviceKeysDeps['observe'];
  readonly observeNotice?: (result: 'sent' | 'retry') => void;
}

/**
 * 기기 키 등록 유스케이스와 입장 키 알림 보내기를 조립한다(ADR-0363 결정 1·4). start()와 연결 시험이 같은 함수를 부른다.
 * 재인증 확인기를 꽂지 않으면 재발급·입장 시작 뒤 첫 등록이 늘 403이므로(맥락 1) reauth는 필수다
 */
export function assembleDeviceKeys(o: DeviceKeyAssemblyOptions): { deviceKeys: DeviceKeys; notices?: DeviceKeyNoticeSender } {
  const deviceKeys = new DeviceKeys({ store: o.store, clock: o.clock, reauth: o.reauth, ...(o.observe ? { observe: o.observe } : {}) });
  if (!o.coreHttpUrl) return { deviceKeys };
  const client = createExternalHttpClient({
    provider: 'core-svc',
    baseUrl: o.coreHttpUrl,
    timeoutCapMs: DEVICE_KEY_NOTICE_TIMEOUT_MS,
    clock: o.clock,
    ...(o.fetch ? { fetch: o.fetch } : {}),
  });
  const notices = new DeviceKeyNoticeSender({
    store: o.store,
    sink: new HttpDeviceKeyNoticeSink(client, o.internalToken),
    clock: o.clock,
    ...(o.observeNotice ? { observe: o.observeNotice } : {}),
  });
  return { deviceKeys, notices };
}

export interface StartOptions {
  env: Record<string, string | undefined>;
  logDestination?: Writable;
  /** 입장 기록 마감 판단 주기(기본 ENTRY_CLOSE_EVERY_MS). 시험이 줄인다 */
  entryCloseEveryMs?: number;
  /** 현장 확인 건 보내기 주기(시험만 줄인다, 기본 1분 [가정], GAT-310) */
  gateFlagCasesEveryMs?: number;
}

export interface StartedService {
  close(): Promise<void>;
  ports: { appPort: number; managementPort: number; grpcPort: number };
}

export async function start(o: StartOptions): Promise<StartedService> {
  const { env } = o;
  const config = loadTicketServiceConfig(env);
  const internalGrpcToken = internalGrpcTokenFromEnv(env);
  // 매표소 종이 표의 서명 키(ADR-0648). 없으면 매표소 표만 발권하지 못한다. 값이 틀리면 시작하지 않는다
  const paperKeys = PaperTicketKeys.fromEnv(env);
  // ticket-svc는 핫패스가 아니라 일반 API다(architecture §5 '시간 초과 기본값'): DB 연결 대기 1초, Redis 마감 500ms
  const database = createDatabase({ url: config.databaseUrl, profile: 'general', max: TICKET_DB_POOL_MAX, applicationName: SERVICE });
  const lbProfile = loadPlatformConfig(env).grpcLbProfile;
  let redis: Awaited<ReturnType<typeof createHotRedis>> | undefined;
  let adminAuthz: (AdminAuthzPort & { close?(): void }) | undefined;
  let scannerSessions: (ScannerSessionCheck & { terminateByDevice(i: { deviceId: string; reason: 'DEVICE_REVOKED'; atMs: number }): Promise<number>; close?(): void }) | undefined;
  let signedInDevices: GrpcSignedInDevices | undefined;
  let service: PlatformService | undefined;
  let grpc: Awaited<ReturnType<typeof startGrpcServer>> | undefined;
  let alert: ((message: string, fields: Record<string, unknown>) => void) | undefined;
  let freshnessTimer: ReturnType<typeof setInterval> | undefined;
  let expireTimer: ReturnType<typeof setInterval> | undefined;
  let entryTimesTimer: ReturnType<typeof setInterval> | undefined;
  let noticeTimer: ReturnType<typeof setInterval> | undefined;
  let transferNoticeTimer: ReturnType<typeof setInterval> | undefined;
  let transferMetricsTimer: ReturnType<typeof setInterval> | undefined;
  let transferNoticeMetric: ((o: { readonly type: string; readonly result: 'sent' | 'retry' }) => void) | undefined;
  let entryCloseTimer: ReturnType<typeof setInterval> | undefined;
  let flagCaseTimer: ReturnType<typeof setInterval> | undefined;
  let fraudLockSweep: ReturnType<typeof startFraudLockSweep> | undefined;
  let memberCodes: GrpcMemberCodeDirectory | undefined;
  let controlSync: { close(): Promise<void> } | undefined;
  // 스캐너 가드 거절 이유 지표(O-T37 ⑨). 서비스 지표 묶음은 createService 뒤에 생기므로 그때 잇는다
  let scannerRejections: Counter<'service' | 'reason'> | undefined;
  try {
    // trade.tickets Outbox 값은 Confluent Avro다(ADR-0357). local·ci·demo는 계약의 고정 스키마 ID, 그 밖은 ConfigMap이 필수다
    const localEnv = env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci' || env.PEAKET_ENV === 'demo';
    const schemaIds = localEnv ? localSchemaIds : readSchemaIdsFile(env);
    const transferEventCodec = ticketEventCodec(
      createAvroEncoder({ schemaIds, schemas: avroSchemas, produces: [{ topic: 'trade.tickets', record: 'peaket.trade.TicketEvent' }] }),
    );
    const gateStore = new DrizzleScannerGateStore(database, { outboxCodec: transferEventCodec, clock: systemClock });
    const shiftStore = new DrizzleScannerShiftStore(database);
    const entryCloseStore = new DrizzleEntryCloseStore(database, { outboxCodec: transferEventCodec, clock: systemClock });
    const boothStore = new DrizzleBoothStore({ database });
    const deviceKeyStore = new DrizzleDeviceKeyStore({ database, changes: gateStore, booth: boothStore });
    const admissionDeviceStore = new DrizzleAdmissionDeviceStore({ database, changes: gateStore });
    const admissionDevices = new AdmissionDevices({ store: admissionDeviceStore, clock: systemClock });
    const store = new DrizzleTicketStore({ database, changes: gateStore, deviceKeys: deviceKeyStore, clock: systemClock, outboxCodec: transferEventCodec });
    // 퍼널 단계 issued(처리량 급감 경보의 원천, OPS-140). 서비스 지표 묶음은 createService 뒤에 생기므로 그때 붙인다
    const funnel = new FunnelStageSignals({ stages: ['issued'] });
    const ticket = new TicketService({ store, clock: systemClock, funnel, ...(paperKeys.signer ? { paperSigner: paperKeys.signer } : {}) });
    const paperExchange = new PaperExchange({ store: new DrizzlePaperExchangeStore({ database, changes: gateStore, deviceKeys: deviceKeyStore, clock: systemClock, outboxCodec: transferEventCodec }), clock: systemClock, ...(paperKeys.signer ? { signer: paperKeys.signer } : {}) });
    const scannerStore = new DrizzleScannerDeviceStore(database);
    const scannerCommands = new DrizzleScannerDeviceCommandStore(database);
    redis = config.redisUrl ? await createHotRedis({ url: config.redisUrl, deadlineMs: REDIS_GENERAL_DEADLINE_MS }) : undefined;
    // 양도·돌려주기(GAT-050·055): 행 잠금 저장소, 재인증 확인기, 회원 코드 찾기.
    // 팬 공개키 묶음 주소가 없으면 local·ci만 닫힌 대역(늘 403)이고, 그 밖 환경은 설정이 시작을 막는다
    const transferStore = new DrizzleTransferStore({ database, deviceKeys: deviceKeyStore, clock: systemClock, outboxCodec: transferEventCodec });
    const jti = reauthJtiStoreFromEnv(env, redis);
    const reauth: TransferReauthGate = config.identityFanJwksUrl
      ? new JwksFanReauthGate({ jwksUrl: config.identityFanJwksUrl, issuer: config.identityIssuer ?? 'https://identity.peaket.example', jti, clock: systemClock })
      : { verify: async () => false };
    // 기기 키 등록(GAT-020, ADR-0363 결정 1·4): 양도와 같은 재인증 확인기를 꽂고, 알림 보내기 반복을 core-svc 내부 입구에 잇는다.
    // 지표는 서비스를 만든 뒤 잇는다(registrationMetric·noticeMetric)
    let registrationMetric: DeviceKeysDeps['observe'];
    let noticeMetric: ((result: 'sent' | 'retry') => void) | undefined;
    // 스캔 판정·POLICY 지표(offline-gate §10.2). 서비스 지표 묶음은 createService 뒤에 생기므로 그때 잇는다
    let scanStored: ((result: 'PASS' | 'REJECT' | 'CHECK' | 'duplicate') => void) | undefined;
    let paperScanStored: ((scan: PaperScan) => void) | undefined;
    let policyChanged: ((i: { eventId: string; reentryAllowed: boolean; seq: number }) => void) | undefined;
    let queueReported: ((result: 'empty' | 'pending' | 'no_placement') => void) | undefined;
    const { deviceKeys, notices } = assembleDeviceKeys({
      store: deviceKeyStore,
      reauth,
      clock: systemClock,
      ...(config.coreHttpUrl ? { coreHttpUrl: config.coreHttpUrl } : {}),
      ...(config.internalToken ? { internalToken: config.internalToken } : {}),
      observe: (r) => registrationMetric?.(r),
      observeNotice: (r) => noticeMetric?.(r),
    });
    const boothRequestMetric = new Counter({ name: 'ticket_booth_requests_total', help: '부스 재발급 요청(result: created·before_entry·mismatch·limit·not_found)', labelNames: ['result'] as const, registers: [] });
    const boothAuthorizeMetric = new Counter({ name: 'ticket_booth_authorizations_total', help: '부스 코드 허용(result: authorized·not_found·expired·event_mismatch)', labelNames: ['result'] as const, registers: [] });
    const boothRegisterMetric = new Counter({ name: 'ticket_booth_registrations_total', help: 'BOOTH 기기 키 등록(result: registered·not_authorized·expired·reused)', labelNames: ['result'] as const, registers: [] });
    memberCodes = config.identityGrpcUrl ? new GrpcMemberCodeDirectory(config.identityGrpcUrl, lbProfile, { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }) : undefined;
    // 팬 조회(SCR-066, F-06-5): ops-svc만 부르는 티켓·양도 읽기. 닉네임 가림은 identity 조회 결과로 한다
    const fanTickets = new FanTicketQuery({ reads: new DrizzleFanTicketReads(database), ...(memberCodes ? { directory: memberCodes } : {}) });
    // 월렛 열기 안내 후보(core-svc만, ADR-0438 결정 8): 회차의 현재 보유자·ISSUED/ACTIVE·유효 키 유무를 읽는다
    const walletReminderCandidates = new ListWalletReminderCandidates(new DrizzleWalletReminderCandidateRepository(database));
    // 계정 병합 확인(identity-svc만, I-T31): 흡수 계정 티켓·입장 중 회차를 읽기만 한다
    const accountMergeCheck = new AccountMergeCheck({ reads: new DrizzleAccountMergeReads(database), clock: systemClock });
    const transfers = new Transfers({
      store: transferStore,
      reauth,
      recipientRefSecret: config.transferRefSecret,
      clock: systemClock,
      directory: recipientDirectoryOf(memberCodes),
    });
    const transferWithdrawal = new TransferWithdrawal({ transfers, store: transferStore, clock: systemClock });
    const transferNotices = config.coreHttpUrl
      ? new TransferNoticeSender({
          store: transferStore,
          sink: new HttpTransferNoticeSink(
            createExternalHttpClient({ provider: 'core-svc', baseUrl: config.coreHttpUrl, timeoutCapMs: DEVICE_KEY_NOTICE_TIMEOUT_MS, clock: systemClock }),
            config.internalToken,
          ),
          clock: systemClock,
          observe: (o) => transferNoticeMetric?.(o),
        })
      : undefined;
    const codes = redis ? new RedisEnrollmentCodeStore(redis) : new MemoryEnrollmentCodeStore(systemClock);
    const replay = redis ? new RedisDpopReplayStore(redis) : new MemoryDpopReplayStore(systemClock);
    const limiter = redis ? new RedisEnrollmentAttemptLimiter(redis) : new MemoryEnrollmentAttemptLimiter(() => systemClock.now());
    const policy = config.coreHttpUrl
      ? new HttpCoreEventPolicy({
          client: createExternalHttpClient({ provider: 'core-svc', baseUrl: config.coreHttpUrl, timeoutCapMs: 300, clock: systemClock }),
          clock: systemClock,
          ...(config.internalToken ? { internalToken: config.internalToken } : {}),
        })
      : undefined;
    // IR-11: 부스 코드 실패 제한을 파드 사이에서 함께 센다(Redis). 로컬·시험은 프로세스 메모리다
    const boothAttempts = redis ? new RedisBoothAttemptLimiter(redis) : new MemoryBoothAttemptLimiter();
    const booth = new TicketBooth({
      store: boothStore,
      verifications: config.identityGrpcUrl ? new GrpcBoothReverificationVerifier(config.identityGrpcUrl, lbProfile) : { verify: async () => false },
      clock: systemClock,
      attempts: boothAttempts,
      // 부스 요청의 '입장 시작'은 회차 시각(event_entry_time)이고, 아직 비었으면 이 정책의 entry_opens_at이다(offline-gate §9.1, ADR-0543)
      ...(policy ? { policy } : {}),
      onRequest: (result) => boothRequestMetric.inc({ result }),
      onAuthorize: (result) => boothAuthorizeMetric.inc({ result }),
      onRegister: (result) => boothRegisterMetric.inc({ result }),
    });
    const opsAlertSink = config.opsHttpUrl
      ? new HttpOpsAlertSink(createExternalHttpClient({ provider: 'ops-svc', baseUrl: config.opsHttpUrl, timeoutCapMs: 2_000, clock: systemClock }), config.internalToken)
      : undefined;
    // 변경분 응답의 현장 책임자 신선도 알림(O-T20)은 알림 발송과 무관하게 같은 원천을 읽는다.
    // sink는 staleDevices 계산에 쓰지 않지만 ScannerFreshness 생성자가 요구하므로 빈 입구를 준다.
    const freshnessForGate = new ScannerFreshness({
      devices: scannerStore,
      shifts: shiftStore,
      ...(policy ? { policy } : {}),
      sink: { open: async () => undefined, resolve: async () => undefined },
      clock: systemClock,
    });
    // identity 주소가 없으면 스캐너 세션 확인은 503, 관제 역할 판정은 401로 닫는다(대역으로 통과시키지 않는다)
    adminAuthz = config.identityGrpcUrl ? new GrpcAdminAuthz(config.identityGrpcUrl, lbProfile) : { getAdminAuthz: async () => ({ valid: false, role: '' }) };
    scannerSessions = config.identityGrpcUrl
      ? new GrpcScannerSessionCheck(config.identityGrpcUrl, lbProfile)
      : {
          check: async () => {
            throw new Error('PEAKET_IDENTITY_GRPC_URL이 없어 스캐너 세션을 확인하지 못한다');
          },
          terminateByDevice: async () => {
            throw new Error('PEAKET_IDENTITY_GRPC_URL이 없어 스캐너 세션을 끝내지 못한다');
          },
        };
    signedInDevices = config.identityGrpcUrl ? new GrpcSignedInDevices(config.identityGrpcUrl, lbProfile) : undefined;
    service = await createService({
      name: SERVICE,
      env,
      // 파트너 테넌트당 600회/분 공용 가드(BAT-173, D-T50 ⑦). ticket-svc의 Redis는 세션·캐시 클러스터다(architecture §3.1)
      ...(redis ? { tenantRateLimit: { redis } } : {}),
      module: AppModule.register({
        scanner: {
          store: scannerStore,
          codes,
          replay,
          gate: gateStore,
          shift: shiftStore,
          ...(policy ? { policy } : {}),
          limiter,
          packageLimiter: redis ? new RedisPackageRateLimiter(redis, { alert: (message, fields) => alert?.(message, fields) }) : new MemoryPackageRateLimiter(),
          freshness: freshnessForGate,
          sessions: scannerSessions,
          sessionLookup: scannerSessions,
          ...(signedInDevices ? { signedInDevices } : {}),
          commands: scannerCommands,
          ...(config.scannerMtlsSecret ? { mtlsSecret: config.scannerMtlsSecret } : {}),
          alert: (message, fields) => alert?.(message, fields),
          ...(opsAlertSink ? { opsAlert: opsAlertSink } : {}),
          maxOfflineMs: config.scannerMaxOfflineMs,
          minAppVersion: config.scannerMinAppVersion,
          paperKeys: paperKeys.publicKeys,
          scannerPwaOrigin: config.scannerPwaOrigin,
          onScanStored: (result) => scanStored?.(result),
          onPaperScanStored: (scan) => paperScanStored?.(scan),
          onPolicyChanged: (i) => policyChanged?.(i),
          onQueueReport: (result) => queueReported?.(result),
          entryClose: entryCloseStore,
          booth,
        },
        ticket: { deviceKeys, admissionDevices, tickets: ticket, transfers, booth },
      }),
      adminAuthz,
      scanner: {
        devices: scannerStore,
        sessions: scannerSessions,
        replay,
        ...(config.scannerMtlsSecret ? { mtls: { secret: config.scannerMtlsSecret } } : {}),
        ...(config.publicOrigin ? { publicOrigin: config.publicOrigin } : {}),
        onRejected: (reason: ScannerAuthRejection) => scannerRejections?.inc({ service: SERVICE, reason }),
      },
      ...(o.logDestination ? { logDestination: o.logDestination } : {}),
    });
    funnel.register(service.metrics.registry);
    scannerRejections = new Counter({
      name: 'scanner_auth_rejections_total',
      help: '스캐너 기기 증명·세션 판정에서 거절하거나 닫은 요청 수(O-T37 ⑨, reason은 offline-gate §6.1 이름표)',
      labelNames: ['service', 'reason'],
      registers: [service.metrics.registry],
    });
    for (const reason of SCANNER_AUTH_REJECTIONS) scannerRejections.inc({ service: SERVICE, reason }, 0);
    alert = (message, fields) => service!.logger.warn(fields, message);
    // 양도 요청 만료 정비(RV-01): 1분 [가정]마다 기한 지난 OFFERED를 EXPIRED로 바꾸고 표시를 푼다.
    // 새 요청을 만들 때도 저장소가 먼저 만료시키므로 이 고리가 늦어도 막히지 않는다. 파드가 여럿이면 행 잠금으로 겹쳐도 한 번만 바뀐다
    const expire = offerExpiryTick(transfers, service.logger);
    expireTimer = setInterval(expire, 60_000);
    expireTimer.unref?.();
    expire();
    // 회차 시각 채우기(ADR-0543): 1분 [가정]마다 core-svc 판매 설정에서 공연·입장 시작을 읽는다. 처음 보는 회차도 이 바퀴에서 채워진다
    if (policy) {
      const entryTimes = new EntryTimes({ store: new DrizzleEntryTimeStore(database), core: policy, clock: systemClock });
      const refreshEntryTimes = (): void => {
        void entryTimes.refresh().catch((err: unknown) => service!.logger.warn({ err }, '회차 시각을 채우지 못했다(다음 틱에 다시 한다)'));
      };
      entryTimesTimer = setInterval(refreshEntryTimes, 60_000);
      entryTimesTimer.unref?.();
      refreshEntryTimes();
    }
    // 양도 알림·Outbox 지표(정본 §13). 계정·티켓 ID는 싣지 않는다
    const transferNoticeCounter = new Counter({
      name: 'ticket_transfer_notices_total',
      help: '양도 알림 보내기 결과(type, result)',
      labelNames: ['service', 'type', 'result'],
      registers: [service.metrics.registry],
    });
    transferNoticeMetric = (o) => transferNoticeCounter.inc({ service: SERVICE, type: o.type, result: o.result });
    // Outbox 지연·탈퇴 PENDING 지표는 core-svc 주소 유무와 상관없이 돈다(IR-03). 5초 [가정]마다 잰다
    const updateTransferMetrics = transferMetricsTick({ database, transferStore, registry: service.metrics.registry, logger: service.logger });
    transferMetricsTimer = setInterval(updateTransferMetrics, TRANSFER_NOTICE_EVERY_MS);
    transferMetricsTimer.unref?.();
    updateTransferMetrics();
    // 양도 알림 보내기 반복(docs/features/notify.md §4.13): 5초 [가정]마다 transfer_notice의 보낼 때가 된 행을 core-svc로 보낸다
    if (transferNotices) {
      const sendTransferNotices = transferNoticeTick(transferNotices, service.logger);
      transferNoticeTimer = setInterval(sendTransferNotices, TRANSFER_NOTICE_EVERY_MS);
      transferNoticeTimer.unref?.();
      sendTransferNotices();
    } else {
      service.logger.warn({}, 'PEAKET_CORE_HTTP_URL이 없어 양도 알림을 보내지 않는다(transfer_notice 행만 쌓인다)');
    }
    // 부정 예매 양도 잠금 만료 정비(1분 [가정], F-04-13). 일부러 expireTimer와 따로 두어 한쪽 실패가 다른 쪽을 멈추지 않게 한다
    fraudLockSweep = startFraudLockSweep({ transfers, intervalMs: 60_000 });
    // 기기 키 등록 지표·로그 줄(docs/features/offline-gate.md §10.1). 계정·keyId는 싣지 않는다
    service.metrics.registry.registerMetric(boothRequestMetric);
    service.metrics.registry.registerMetric(boothAuthorizeMetric);
    service.metrics.registry.registerMetric(boothRegisterMetric);
    const { registrations, scansReceived, paperScans, policyChanges, queueReports, entryCloses, coreSyncFailures, unreportedTotal, caseSendFailures, entryCloseSkipped, unsyncedOldest, unsentCaseOldest } = entryCountersOf(service.metrics.registry);
    registrationMetric = ({ reason, result }) => {
      registrations.inc({ service: SERVICE, reason, result });
      if (result !== 'registered' && result !== 'unchanged') service!.logger.info({ kind: 'device-key.rejected', reason, result }, 'device-key.rejected');
    };
    // 스캔 판정·중복·POLICY 변경 지표(offline-gate §10.2). 티켓·기기·계정 ID는 이름표에 싣지 않는다
    scanStored = (result) => scansReceived.inc({ service: SERVICE, result });
    paperScanStored = ({ result, reason = '', listing }) => paperScans.inc({ service: SERVICE, result, reason, listing });
    policyChanged = ({ eventId, reentryAllowed, seq }) => {
      policyChanges.inc({ service: SERVICE });
      service!.logger.info({ kind: 'scanner.policy-changed', eventId, reentryAllowed, seq }, 'scanner.policy-changed');
    };
    // 큐 비움 보고·입장 기록 마감 지표(offline-gate §7.4). 회차·기기 ID는 이름표에 싣지 않는다
    queueReported = (result) => queueReports.inc({ service: SERVICE, result });
    const opsClient = config.opsHttpUrl ? createExternalHttpClient({ provider: 'ops-svc', baseUrl: config.opsHttpUrl, timeoutCapMs: 2_000, clock: systemClock }) : undefined;
    // 현장 확인 '부정 의심'·'판단 불가'와 마감한 회차의 예외 통과를 CS 처리함으로 보낸다(GAT-310, ADR-0532 결정 1). ops 주소가 없으면 행만 남고 주소가 생기면 보낸다
    if (opsClient) {
      const flagCases = new GateFlagCases({
        store: gateStore,
        cases: new HttpOpsCaseSink(opsClient, config.internalToken),
        clock: systemClock,
        log: service.logger,
        sendFailed: (kind) => caseSendFailures.inc({ service: SERVICE, kind }),
      });
      const sendFlagCases = singleFlight(() =>
        flagCases.run().catch((err: unknown) => service!.logger.warn({ err: errorSummary(err) }, '현장 확인 건 보내기가 실패했다(다음 차례에 다시 한다)')),
      );
      flagCaseTimer = setInterval(sendFlagCases, o.gateFlagCasesEveryMs ?? GATE_FLAG_CASES_EVERY_MS);
      flagCaseTimer.unref?.();
      sendFlagCases();
    } else {
      service.logger.warn({}, 'PEAKET_OPS_HTTP_URL이 없어 현장 확인 건을 CS 처리함에 보내지 않는다(gate_flag 행만 남는다)');
    }
    if (config.coreHttpUrl && policy) {
      const coreClient = createExternalHttpClient({ provider: 'core-svc', baseUrl: config.coreHttpUrl, timeoutCapMs: 2_000, clock: systemClock });
      const closeTick = new EntryCloseTick({
        store: entryCloseStore,
        policy,
        core: new HttpCoreEntryClose(coreClient, config.internalToken),
        // ops 주소가 없으면 건 행을 보내지 않고 남긴다(주소가 생기면 다음 판단이 보낸다)
        ...(opsClient ? { cases: new HttpOpsCaseSink(opsClient, config.internalToken) } : {}),
        clock: systemClock,
        log: service.logger,
        metrics: {
          closed: (reason) => entryCloses.inc({ service: SERVICE, reason }),
          coreSyncFailure: () => coreSyncFailures.inc({ service: SERVICE }),
          unreported: (count) => unreportedTotal.inc({ service: SERVICE }, count),
          caseSendFailure: (kind) => caseSendFailures.inc({ service: SERVICE, kind }),
          skipped: (reason) => entryCloseSkipped.inc({ service: SERVICE, reason }),
          oldestPending: ({ coreSyncSeconds, caseSeconds }) => {
            unsyncedOldest.set({ service: SERVICE }, coreSyncSeconds);
            unsentCaseOldest.set({ service: SERVICE }, caseSeconds);
          },
        },
      });
      const runClose = singleFlight(() =>
        closeTick.run().catch((err: unknown) => service!.logger.warn({ err: err instanceof Error ? err.message : String(err) }, '입장 기록 마감 판단이 실패했다(다음 틱에 다시 한다)')),
      );
      entryCloseTimer = setInterval(runClose, o.entryCloseEveryMs ?? ENTRY_CLOSE_EVERY_MS);
      entryCloseTimer.unref?.();
      runClose();
      service.logger.info({ everyMs: o.entryCloseEveryMs ?? ENTRY_CLOSE_EVERY_MS }, '입장 기록 마감 판단을 켰다(GAT-180)');
    } else {
      service.logger.warn({}, 'PEAKET_CORE_HTTP_URL이 없어 입장 기록 마감 판단을 켜지 않는다');
    }
    // 입장 키 알림 보내기 반복(ADR-0363 결정 4). core-svc 주소가 없으면 돌지 않고 행만 쌓인다
    const noticeSent = new Counter({
      name: 'ticket_device_key_notice_sent_total',
      help: '입장 키 알림 보내기 결과 수(result=sent·retry, offline-gate §10.1)',
      labelNames: ['service', 'result'],
      registers: [service.metrics.registry],
    });
    noticeMetric = (result) => noticeSent.inc({ service: SERVICE, result });
    const noticeBacklog = new Gauge({ name: 'ticket_device_key_notice_backlog', help: '보내지 않은 입장 키 알림 행 수(offline-gate §10.1)', labelNames: ['service'], registers: [service.metrics.registry] });
    const noticeOldest = new Gauge({
      name: 'ticket_device_key_notice_oldest_seconds',
      help: '가장 오래된 보내지 않은 입장 키 알림 행의 나이(초, offline-gate §10.1)',
      labelNames: ['service'],
      registers: [service.metrics.registry],
    });
    if (notices) {
      const sendNotices = singleFlight(() =>
        notices
          .runOnce()
          .then(() => notices.backlog())
          .then((b) => {
            noticeBacklog.set({ service: SERVICE }, b.count);
            noticeOldest.set({ service: SERVICE }, b.oldestSeconds);
          })
          .catch((err: unknown) => service!.logger.warn({ err: err instanceof Error ? err.message : String(err) }, '입장 키 알림 보내기가 실패했다(다음 틱에 다시 한다)')),
      );
      noticeTimer = setInterval(sendNotices, DEVICE_KEY_NOTICE_EVERY_MS);
      noticeTimer.unref?.();
      sendNotices();
      if (!config.internalToken) service.logger.warn({}, 'PEAKET_INTERNAL_TOKEN이 없어 입장 키 알림이 core-svc에서 401로 거절될 수 있다');
    } else {
      service.logger.warn({}, 'PEAKET_CORE_HTTP_URL이 없어 입장 키 알림을 보내지 않는다(device_key_notice 행만 쌓인다)');
    }
    // O-T20: 입장 시간대에 2분 넘게 변경분을 받지 못한 스캐너를 ops-svc SEV2 경보로 넘긴다(기존 ops_alert 경로).
    if (config.opsHttpUrl) {
      const tick = scannerWatchTick({
        gateStore,
        scannerStore,
        shiftStore,
        ...(policy ? { policy } : {}),
        sink: opsAlertSink!,
        registry: service.metrics.registry,
        logger: service.logger,
      });
      freshnessTimer = setInterval(tick, 30_000);
      freshnessTimer.unref?.();
      tick();
      if (!config.internalToken) service.logger.warn({}, 'PEAKET_INTERNAL_TOKEN이 없어 스캐너 신선도 경보가 ops-svc에서 401로 거절될 수 있다');
      service.logger.info({ thresholdMs: SCANNER_FRESHNESS_ALERT_MS, everyMs: 30_000 }, '스캐너 변경분 신선도 감시를 켰다(O-T20)');
    } else {
      service.logger.warn({}, 'PEAKET_OPS_HTTP_URL이 없어 스캐너 신선도 경보(O-T20)를 내지 않는다');
    }
    service.readiness.register('grpc');
    // 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 두 제어 토픽을 읽기 시작한다(다 읽어야 /ready 200). 브로커가 없으면 local·ci만 경고로 끄고 그 밖은 여기서 시작에 실패한다.
    // Kafka 클라이언트(네이티브 모듈)는 이 시작 함수를 부를 때 싣는다
    const { startServiceControlSync } = await import('@peaket/platform/stream-worker');
    controlSync = startServiceControlSync(service, env);
    const httpPorts = await service.listen();
    grpc = await startGrpcServer({
      host: config.grpcHost,
      // 포트는 ticket-svc 설정(기본 50052)이다. 부하 분산 프로필·호출 지표는 공용 설정·지표 묶음을 쓴다(BUILD_ORDER BAS-080)
      port: config.grpcPort,
      profile: service.config.grpcLbProfile,
      metrics: service.metrics,
      services: ticketGrpcServices({
        database,
        logger: service.logger,
        ...(internalGrpcToken ? { internalGrpcToken } : {}),
        ticket,
        walletReminderCandidates,
        paperExchange,
        orderTransfers: new GetOrderTransfers(new DrizzleOrderTransferReads(database)),
        scannerStore,
        scannerDevices: service.app.get(ScannerDevices),
        transfers,
        transferWithdrawal,
        fanTickets,
        gateStore,
        partnerGate: service.app.get(PartnerGate),
        accountMergeCheck,
      }),
      internal: {
        ...(internalGrpcToken ? { token: internalGrpcToken } : {}),
        services: ['peaket.ticket.v1.ScannerDeviceService', 'peaket.ticket.v1.WithdrawalParticipantService', 'peaket.ticket.v1.FanTicketQueryService', 'peaket.ticket.v1.AccountMergeCheckService', 'peaket.ticket.v1.RetentionHoldService'],
      },
    });
    service.readiness.complete('grpc');
    service.logger.info({ port: grpc.port }, '업무 gRPC 포트를 열었다');

    const started = service;
    const startedGrpc = grpc;
    const startedSync = controlSync;
    const ports = { appPort: httpPorts.port, managementPort: httpPorts.managementPort, grpcPort: grpc.port };
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => {
      started.readiness.register('shutting-down');
      if (freshnessTimer) clearInterval(freshnessTimer);
      if (expireTimer) clearInterval(expireTimer);
      if (entryTimesTimer) clearInterval(entryTimesTimer);
      if (noticeTimer) clearInterval(noticeTimer);
      if (transferNoticeTimer) clearInterval(transferNoticeTimer);
      if (transferMetricsTimer) clearInterval(transferMetricsTimer);
      if (entryCloseTimer) clearInterval(entryCloseTimer);
      if (flagCaseTimer) clearInterval(flagCaseTimer);
      fraudLockSweep?.stop();
      return (closing ??= (async () => {
        try {
          await startedGrpc.close();
          await started.close();
        } finally {
          // 종료 세션 목록 소비는 서비스를 닫은 뒤(처리 중인 요청이 끝난 뒤) 끈다
          await startedSync?.close();
          adminAuthz?.close?.();
          scannerSessions?.close?.();
          signedInDevices?.close();
          memberCodes?.close();
          await redis?.close().catch(() => {});
          await database.close();
        }
      })());
    };
    return { close, ports };
  } catch (err) {
    if (freshnessTimer) clearInterval(freshnessTimer);
    if (expireTimer) clearInterval(expireTimer);
    if (entryTimesTimer) clearInterval(entryTimesTimer);
    if (noticeTimer) clearInterval(noticeTimer);
    if (transferNoticeTimer) clearInterval(transferNoticeTimer);
    if (transferMetricsTimer) clearInterval(transferMetricsTimer);
    if (entryCloseTimer) clearInterval(entryCloseTimer);
    if (flagCaseTimer) clearInterval(flagCaseTimer);
    fraudLockSweep?.stop();
    await grpc?.close().catch(() => {});
    await service?.close().catch(() => {});
    await controlSync?.close();
    adminAuthz?.close?.();
    scannerSessions?.close?.();
    signedInDevices?.close();
    memberCodes?.close();
    await redis?.close().catch(() => {});
    await database.close().catch(() => {});
    throw err;
  }
}

// ---- start()가 쓰는 조립 조각. 타이머 시작·멈춤은 start()가 갖는다 ----

/** 앞 바퀴가 끝나기 전에는 새 바퀴를 시작하지 않는다. run은 실패를 스스로 처리한다 */
function singleFlight(run: () => Promise<unknown>): () => void {
  let running = false;
  return () => {
    if (running) return;
    running = true;
    void run().finally(() => {
      running = false;
    });
  };
}

/** 받는 사람 찾기 입구. identity 주소가 없으면 부를 때 던진다(대역으로 통과시키지 않는다) */
function recipientDirectoryOf(memberCodes: GrpcMemberCodeDirectory | undefined): ConstructorParameters<typeof Transfers>[0]['directory'] {
  return {
    resolveMemberCode: async (code: string) => {
      if (!memberCodes) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없어 회원 코드를 찾지 못한다');
      return memberCodes.resolveMemberCode(code);
    },
    resolvePhone: async (digits: string) => {
      if (!memberCodes) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없어 휴대폰 번호를 찾지 못한다');
      return memberCodes.resolvePhone!(digits);
    },
    resolveNicknames: async (ids: readonly string[]) => {
      if (!memberCodes) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없어 닉네임을 찾지 못한다');
      return memberCodes.resolveNicknames!(ids);
    },
  };
}

/** 기한 지난 양도 요청을 만료시키는 한 바퀴. 실패는 로그로만 남긴다 */
function offerExpiryTick(transfers: Transfers, logger: Logger): () => void {
  return () => {
    void transfers
      .expireOffers()
      .then((n) => {
        if (n > 0) logger.info({ expired: n }, '기한 지난 양도 요청을 만료시켰다');
      })
      .catch((err: unknown) => logger.warn({ err }, '양도 요청 만료 정비가 실패했다(다음 틱에 다시 한다)'));
  };
}

/** Outbox 지연·탈퇴 PENDING 지표를 만들고, 그 값을 재고 지난 탈퇴 호출 기록을 지우는 한 바퀴를 돌려준다 */
function transferMetricsTick(d: { database: Database; transferStore: DrizzleTransferStore; registry: Registry; logger: Logger }): () => void {
  const { database, transferStore, registry, logger } = d;
  const transferOutboxLag = new Gauge({
    name: 'ticket_transfer_outbox_lag_seconds',
    help: '보내지 않은 trade.tickets Outbox 행의 가장 오래된 나이(초)',
    labelNames: ['service'],
    registers: [registry],
  });
  const transferWithdrawalPending = new Gauge({
    name: 'ticket_transfer_withdrawal_pending_seconds',
    help: '탈퇴 참여자가 PENDING으로 남긴 가장 오래된 나이(초). 지금은 0으로 두고 참여자 응답 로그로 본다',
    labelNames: ['service'],
    registers: [registry],
  });
  transferOutboxLag.set({ service: SERVICE }, 0);
  transferWithdrawalPending.set({ service: SERVICE }, 0);
  let lastWithdrawalRunPurgeMs = 0;
  return () => {
    void outboxHealth(database, systemClock)
      .then((h) => {
        transferOutboxLag.set({ service: SERVICE }, h.lagSeconds);
        if (h.lagSeconds >= 300) logger.warn({ lagSeconds: h.lagSeconds }, 'trade.tickets Outbox 지연이 5분을 넘었다(SEV3)');
      })
      .catch(() => undefined);
    void transferStore
      .pendingWithdrawalSeconds?.(systemClock.now())
      .then((seconds) => {
        const v = seconds ?? 0;
        transferWithdrawalPending.set({ service: SERVICE }, v);
        if (v >= 86_400) logger.error({ pendingSeconds: v }, '탈퇴 참여자 PENDING이 24시간을 넘었다(SEV2)');
      })
      .catch(() => undefined);
    // 탈퇴 호출 기록 정리(IR-03 남은 위험): 5초 틱마다 지우지 않고 1시간 [가정]마다 30일 [가정]이 지난 행을 지운다.
    // 계정마다 마지막 행은 남기므로 오래 멈춘 PENDING의 나이 지표는 사라지지 않는다(저장소가 지킨다)
    const nowMs = systemClock.now();
    if (nowMs - lastWithdrawalRunPurgeMs >= TRANSFER_WITHDRAWAL_RUN_PURGE_EVERY_MS) {
      lastWithdrawalRunPurgeMs = nowMs;
      void transferStore
        .purgeWithdrawalRuns?.(nowMs - TRANSFER_WITHDRAWAL_RUN_RETENTION_MS)
        .then((purged) => {
          if (purged > 0) logger.info({ purged }, '보존 기간이 지난 탈퇴 참여자 호출 기록을 지웠다');
        })
        .catch((err: unknown) => logger.warn({ err }, '탈퇴 참여자 호출 기록 정리가 실패했다(다음 정리 주기에 다시 한다)'));
    }
  };
}

/** 양도 알림을 보내고 밀린 양을 살피는 한 바퀴. 앞 바퀴가 임대(60초)보다 오래 걸려도 같은 행을 다시 잡지 않는다 */
function transferNoticeTick(transferNotices: TransferNoticeSender, logger: Logger): () => void {
  return singleFlight(() => {
    const sent = transferNotices
      .runOnce()
      .then((r) => {
        if (r.sent > 0 || r.retried > 0) logger.info({ sent: r.sent, retried: r.retried, purged: r.purged }, '양도 알림을 보냈다');
      })
      .catch((err: unknown) => logger.warn({ err }, '양도 알림 보내기가 실패했다(다음 틱에 다시 한다)'));
    void transferNotices
      .backlog()
      .then((b) => {
        if (b.count > 0 && b.oldestSeconds >= 3_600) logger.warn({ count: b.count, oldestSeconds: b.oldestSeconds }, '보내지 못한 양도 알림이 1시간을 넘었다(SEV3)');
      })
      .catch(() => undefined);
    return sent;
  });
}

/** 기기 키 등록·스캔·입장 기록 마감 지표(offline-gate §7.4·§10.1·§10.2). 만드는 차례가 /metrics에 보이는 차례다 */
function entryCountersOf(registry: Registry) {
  const registrations = new Counter({
    name: 'ticket_device_key_registrations_total',
    help: '입장용 기기 키 등록 수(reason, result, offline-gate §10.1)',
    labelNames: ['service', 'reason', 'result'],
    registers: [registry],
  });
  const scansReceived = new Counter({
    name: 'scanner_scans_received_total',
    help: '스캔 기록 수(result: 처음 저장한 PASS·REJECT·CHECK, duplicate는 이미 있던 클라이언트 ID, offline-gate §10.2)',
    labelNames: ['service', 'result'],
    registers: [registry],
  });
  const paperScans = new Counter({
    name: 'scanner_paper_scans_total',
    help: '처음 저장한 종이 표 기록 수(result, 거절·확인의 reason, listing: 찍을 때 기기 목록에 있었으면 LISTED, 없었으면 UNLISTED. docs/features/box-office.md §10)',
    labelNames: ['service', 'result', 'reason', 'listing'],
    registers: [registry],
  });
  // 첫 거절부터 증가량으로 세어지게 0에서 시작한다(경보 box_office_paper_unreadable)
  for (const reason of UNREADABLE_PAPER_REASONS) for (const listing of ['LISTED', 'UNLISTED']) paperScans.inc({ service: SERVICE, result: 'REJECT', reason, listing }, 0);
  const policyChanges = new Counter({
    name: 'scanner_policy_changes_total',
    help: '스캐너 입장 정책 사본이 바뀌어 POLICY 변경분을 적은 수(offline-gate §10.2)',
    labelNames: ['service'],
    registers: [registry],
  });
  const queueReports = new Counter({
    name: 'ticket_scanner_queue_reports_total',
    help: '스캐너 큐 비움 보고 수(result: empty·pending·no_placement, offline-gate §7.4)',
    labelNames: ['service', 'result'],
    registers: [registry],
  });
  const entryCloses = new Counter({
    name: 'ticket_entry_closes_total',
    help: '입장 기록 마감 수(reason: ALL_REPORTED·TIMEOUT, offline-gate §7.4)',
    labelNames: ['service', 'reason'],
    registers: [registry],
  });
  const coreSyncFailures = new Counter({
    name: 'ticket_entry_close_core_sync_failures_total',
    help: 'core-svc에 마감 시각을 알리지 못한 수(offline-gate §7.4)',
    labelNames: ['service'],
    registers: [registry],
  });
  const unreportedTotal = new Counter({
    name: 'ticket_scanner_unreported_total',
    help: 'TIMEOUT 마감에서 만든 미보고 스캐너 건 수(offline-gate §7.4)',
    labelNames: ['service'],
    registers: [registry],
  });
  const caseSendFailures = new Counter({
    name: 'ticket_cs_case_send_failures_total',
    help: 'ops-svc CS 처리함에 보내지 못한 수(kind: SCANNER_UNREPORTED·FLAGGED, offline-gate §7.4)',
    labelNames: ['service', 'kind'],
    registers: [registry],
  });
  const entryCloseSkipped = new Counter({
    name: 'ticket_entry_close_skipped_total',
    help: '마감 판단에서 건너뛴 회차 수(reason: ends_unknown, offline-gate §7.4)',
    labelNames: ['service', 'reason'],
    registers: [registry],
  });
  const unsyncedOldest = new Gauge({
    name: 'ticket_entry_close_unsynced_oldest_seconds',
    help: 'core-svc에 알리지 못한 마감 가운데 가장 오래된 것의 나이(초). 없으면 0(offline-gate §7.4)',
    labelNames: ['service'],
    registers: [registry],
  });
  const unsentCaseOldest = new Gauge({
    name: 'ticket_scanner_unreported_case_oldest_seconds',
    help: 'CS 처리함에 보내지 못한 미보고 스캐너 건 가운데 가장 오래된 것의 나이(초). 없으면 0(offline-gate §7.4)',
    labelNames: ['service'],
    registers: [registry],
  });
  return { registrations, scansReceived, paperScans, policyChanges, queueReports, entryCloses, coreSyncFailures, unreportedTotal, caseSendFailures, entryCloseSkipped, unsyncedOldest, unsentCaseOldest };
}

/** 스캐너 신선도(O-T20)와 중복 입장 급증을 이어서 보는 한 바퀴 */
function scannerWatchTick(d: {
  gateStore: DrizzleScannerGateStore;
  scannerStore: DrizzleScannerDeviceStore;
  shiftStore: DrizzleScannerShiftStore;
  policy?: HttpCoreEventPolicy;
  sink: HttpOpsAlertSink;
  registry: Registry;
  logger: Logger;
}): () => void {
  const { gateStore, scannerStore, shiftStore, policy, sink, registry, logger } = d;
  const freshnessAlerts = new Counter({
    name: 'scanner_freshness_alerts_total',
    help: '스캐너 변경분 신선도 경보 수(O-T20, result=open·resolve·error)',
    labelNames: ['service', 'result'],
    registers: [registry],
  });
  const freshnessOpen = new Gauge({
    name: 'scanner_freshness_open_alerts',
    help: '지금 열려 있는 스캐너 변경분 신선도 경보 수(O-T20)',
    labelNames: ['service'],
    registers: [registry],
  });
  const freshness = new ScannerFreshness({
    devices: scannerStore,
    shifts: shiftStore,
    ...(policy ? { policy } : {}),
    sink,
    clock: systemClock,
    log: logger,
    metric: (result) => freshnessAlerts.inc({ service: SERVICE, result }),
  });
  const surge = new DuplicateSurge({
    gate: gateStore,
    shifts: shiftStore,
    ...(policy ? { policy } : {}),
    sink,
    clock: systemClock,
    log: logger,
  });
  return () => {
    void freshness
      .run()
      .then(() => surge.run())
      .then(() => freshnessOpen.set({ service: SERVICE }, freshness.openAlerts()))
      .catch((err: unknown) => logger.warn({ err: err instanceof Error ? err.message : String(err) }, '스캐너 신선도·중복 입장 감시가 실패했다'));
  };
}

/** 업무 gRPC 포트에 싣는 서비스 묶음. 부를 수 있는 호출자는 처리기마다 다르다(각 항목의 설명) */
function ticketGrpcServices(d: {
  database: Database;
  logger: Logger;
  internalGrpcToken?: string;
  ticket: TicketService;
  walletReminderCandidates: ListWalletReminderCandidates;
  orderTransfers: GetOrderTransfers;
  scannerStore: DrizzleScannerDeviceStore;
  scannerDevices: ScannerDevices;
  transfers: Transfers;
  transferWithdrawal: TransferWithdrawal;
  fanTickets: FanTicketQuery;
  gateStore: DrizzleScannerGateStore;
  partnerGate: PartnerGate;
  accountMergeCheck: AccountMergeCheck;
  paperExchange: PaperExchange;
}): GrpcServiceBinding[] {
  const { database, logger, internalGrpcToken, ticket, walletReminderCandidates, orderTransfers, scannerStore, scannerDevices, transfers, transferWithdrawal, fanTickets, gateStore, partnerGate, accountMergeCheck, paperExchange } = d;
  return [
    {
      definition: ticketPackage().TicketService.service,
      handlers: ticketServiceHandlers(
        { ticket, walletReminderCandidates, orderTransfers, nowMs: () => systemClock.now() },
        (method, err, orderId) => {
          logger.error({ method, ...(orderId ? { orderId } : {}), err }, 'TicketService 처리 실패');
        },
        // 운영자 취소·회차 취소 표 끝내기·입장 기록 대조는 내부 토큰 + 호출자 purchase-svc만 받는다(리뷰 B6, BAT-420 리뷰 D4)
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 온라인 표를 종이 표로 바꾸기(purchase-svc만, ADR-0708)
      definition: paperExchangeServiceDefinition(),
      handlers: paperExchangeHandlers(
        paperExchange,
        (method, err) => {
          logger.error({ method, err: errorSummary(err) }, 'PaperExchangeService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      definition: ticketPackage().ScannerDeviceLookupService.service,
      handlers: scannerDeviceLookupHandlers({ store: scannerStore, gate: gateStore }, (method, err) => {
        logger.error({ method, err }, 'ScannerDeviceLookupService 처리 실패');
      }),
    },
    {
      definition: ticketPackage().ScannerDeviceService.service,
      handlers: scannerDeviceHandlers(scannerDevices, (method, err) => {
        logger.error({ method, err }, 'ScannerDeviceService 처리 실패');
      }),
    },
    {
      // 부정 예매 양도 잠금(ops-svc만, GAT-055). 내부 토큰·호출자 검사는 처리기가 한다
      definition: ticketPackage().TransferLockService.service,
      handlers: transferLockHandlers({ setTransferLock: (i) => transfers.setTransferLock(i) }, (method, err) => {
        logger.error({ method, err }, 'TransferLockService 처리 실패');
      }, { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }),
    },
    {
      // 탈퇴 참여자(identity-svc만, I-T43 ①)
      definition: ticketPackage().WithdrawalParticipantService.service,
      handlers: transferWithdrawalHandlers(
        {
          process: (i) =>
            transferWithdrawal.run({ accountId: i.accountId, ...(i.deadlineAtMs > 0 ? { deadlineAtMs: i.deadlineAtMs } : {}) }).then((r) => {
              if (r.state === 'PENDING') {
                logger.warn(
                  { pendingReceivedTickets: r.pendingReceivedTickets, pendingSentOffers: r.pendingSentOffers, pendingReceivedOffers: r.pendingReceivedOffers },
                  '탈퇴 참여자가 PENDING이다(입장 동결·입장 기록·쓰기 실패. 마감 뒤 고리가 다시 부른다, SEV3 후보)',
                );
              }
              return r;
            }),
        },
        (method, err) => {
          logger.error({ method, err }, 'WithdrawalParticipantService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 연기 철회(purchase-svc만, R-T25 ③)
      definition: ticketPackage().TicketTransferService.service,
      handlers: transferEventWithdrawalHandlers(
        { withdrawForEvent: (i) => transfers.withdrawForEvent(i) },
        (method, err) => {
          logger.error({ method, err }, 'TicketTransferService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 팬 조회의 티켓·양도 목록(ops-svc만, SCR-066·F-06-5). 부르는 쪽·토큰은 처리기가 본다
      definition: ticketPackage().FanTicketQueryService.service,
      handlers: fanTicketQueryHandlers(
        { query: fanTickets },
        (method, err) => {
          logger.error({ method, err }, 'FanTicketQueryService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 파트너 홈 할 일 카드의 미처리 이상 표시 개수(core-svc만, ADR-0506 결정 1·2, F-07-12-todo). 처리기가 토큰·호출자를 늘 본다
      // (토큰이 틀리면 UNAUTHENTICATED, 호출자가 틀리면 PERMISSION_DENIED이고 둘 다 저장소를 읽지 않는다)
      definition: ticketPartnerTodoPackage().PartnerTodoQueryService.service,
      handlers: partnerTodoQueryHandlers(
        { store: gateStore },
        (method, err) => {
          logger.error({ method, err: errorSummary(err) }, 'PartnerTodoQueryService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 현장 확인·사후 검토 건의 대조 자료와 사후 검토 결과(ops-svc만, GAT-310, ADR-0532 결정 2). 처리기가 토큰·호출자를 늘 본다
      definition: ticketGateFlagReviewPackage().GateFlagReviewService.service,
      handlers: gateFlagReviewHandlers(
        { store: gateStore, clock: systemClock },
        (method, err) => {
          logger.error({ method, err: errorSummary(err) }, 'GateFlagReviewService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 관제 입장 탭의 회차 입장 현황(ops-svc만, SCR-029). 테넌트 확인이 없는 읽기라 처리기가 토큰·호출자를 늘 본다
      definition: ticketGateStatusPackage().GateStatusService.service,
      handlers: gateStatusHandlers(
        { gate: partnerGate },
        (method, err) => {
          logger.error({ method, err: errorSummary(err) }, 'GateStatusService 처리 실패');
        },
        { ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) },
      ),
    },
    {
      // 분쟁·수사가 끝날 때까지 회차의 입장 기록을 지우지 않는 표시(ops-svc만, ADR-0586)
      definition: retentionHoldServiceDefinition(),
      handlers: retentionHoldHandlers(RETENTION_TARGET_KINDS, new DrizzleEntryRecordHolds(database, systemClock), (method, err) => {
        logger.error({ method, err: errorSummary(err) }, 'RetentionHoldService 처리 실패');
      }),
    },
    {
      // 계정 병합 확인(identity-svc만, I-T31). 내부 토큰은 서버 가로채기(start()의 internal.services)가 보고 호출자는 보지 않는다(계획 D-2).
      // 드라이버 오류는 쿼리 매개변수(계정 ID)를 실을 수 있어 errorSummary로 줄여 싣는다
      definition: ticketPackage().AccountMergeCheckService.service,
      handlers: accountMergeCheckHandlers({ check: (i) => accountMergeCheck.check(i) }, (method, err) => {
        logger.error({ method, err: errorSummary(err) }, 'AccountMergeCheckService 처리 실패');
      }),
    },
  ];
}
