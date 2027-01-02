// @peaket/platform: 서비스(NestJS·Fastify)가 함께 쓰는 공용 코드의 뿌리 내보내기(barrel)다(docs/architecture.md §10, openspec 변경 add-service-template).
// 이 파일에는 로직을 두지 않고, 각 모듈의 구현 파일에서 필요한 것만 다시 내보낸다(서비스는 @peaket/platform 하나로 가져온다).
// 서비스가 늘 쓰지는 않는 모듈은 package.json의 하위 경로(@peaket/platform/stream-worker·/avro·/telemetry 등)로 나눠,
// 쓰지 않는 서비스가 그 의존(Kafka 클라이언트, avsc 등)을 싣지 않게 한다(docs/devops.md §4.4).
export { CLOCK, fakeClock, systemClock, type Clock, type FakeClock } from './clock.js';
export { CONTROL_SYNC_OPTIONAL_ENVS, DEBUG_ERRORS_ALLOWED, DEFAULT_GRPC_PORT, GRPC_PORT_ZERO_ALLOWED, HEADLESS_ROUND_ROBIN_ALLOWED, LOG_LEVELS, PEAKET_ENVS, PRODUCTION_PEAKET_ENVS, PlatformConfigError, controlSyncRequired, isProductionLikeEnv, loadPlatformConfig, type LogLevelName, type PeaketEnv, type PlatformConfig } from './config.js';
export { currentDeadline, currentScannerDevice, requestContext, runInRequestContext, type RequestContext } from './context.js';
export { ADMIN_AUTHZ_CACHE_MS, admitBeforeBody, COOKIE_CHALLENGE, CurrentPrincipal, IDENTITY_EXPIRED_SCOPE, INTERNAL_TOKEN, INTERNAL_TOKEN_REQUIRED, InternalTokenGuard, PASSWORD_CHANGE_SCOPE, ROLE_VALUES, ROUTE_ROLES_KEY, Roles, ScannerGuard, TERMINATED_SESSION_TTL_MS, currentPrincipal, type AdminAuthz, type AdminAuthzPort, type Audience, type Principal, type RoleValue, type RolesOptions } from './auth.js';
export { constantTimeEqual } from './secret-compare.js';
export { isPlaceholderHost, needsRealAddress, publicAddressFromEnv, publicHostFromEnv } from './public-address.js';
export { PUBLIC_ORIGIN_ENV, publicOriginFromEnv, requestUrlOf } from './request-url.js';
export { assertInternalGrpcToken, INTERNAL_GRPC_ACTOR_HEADER, INTERNAL_GRPC_ACTOR_PROOF_HEADER, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, internalGrpcActorProof, internalGrpcServerInterceptor, internalGrpcTokenFromEnv, verifyInternalGrpcActor } from './internal-grpc.js';
export { MemoryReauthJtiStore, REAUTH_JTI_TTL_MS, RedisReauthJtiStore, type ReauthJtiStore, reauthJtiStoreFromEnv, UnavailableReauthJtiStore } from './reauth-jti.js';
export {
  DpopRejected,
  MemoryDpopReplayStore,
  SCANNER_AUTH_METADATA,
  SCANNER_AUTH_REJECTIONS,
  SCANNER_DPOP_IAT_WINDOW_MS,
  SCANNER_DPOP_JTI_TTL_MS,
  SCANNER_PWA_ORIGIN_ENV,
  SCANNER_SESSION_CACHE_MS,
  SCANNER_SESSION_CHECK_TIMEOUT_MS,
  ScannerAuth,
  ScannerAuthState,
  assertScannerOrigin,
  athOf,
  scannerAuthUnavailable,
  scannerPwaOriginFromEnv,
  verifyDpopProof,
  type DpopRejectReason,
  type DpopReplayStore,
  type ScannerAuthOptions,
  type ScannerAuthRejection,
  type ScannerAuthWiring,
  type ScannerDeviceLookup,
  type ScannerDeviceRecord,
  type ScannerDeviceStatus,
  type ScannerSessionAnswer,
  type ScannerSessionCheck,
  type ScannerStaffRole,
  type VerifiedDpopProof,
} from './scanner-auth.js';
export { AcceptFormUrlEncoded, AcceptMultipart, AcceptTextPlain, BodyLimit, Bulkhead, DEFAULT_BODY_LIMIT_BYTES, type RouteBulkhead, ContractBody, ContractHeaders, ContractParams, ContractQuery, ContractRouteSchema, RequestValidationError, contractRouteSchema, parseRequestPart, type AcceptMultipartOptions, type ContractRouteSchemaInput } from './request-checks.js';
export { DEADLINE_HEADER, DEFAULT_MAX_DEADLINE_MS, Deadline, ROUTE_DEADLINE_KEY, RouteDeadline } from './deadline.js';
export { HOT_PATH_METRICS, HotPathMetrics, timeHotPath, timeHotPathSync, type HotPathOutcome, type HotPathStage } from './hot-path.js';
export { measureDependency, type MeasuredDependency } from './dependency-metrics.js';
export { DB_POOL_METRICS, DEPENDENCY_METRICS, LATENCY_BUCKETS_SECONDS, METRICS_REGISTRY, PlatformMetrics, TIMEOUT_METRICS } from './metrics.js';
export { FUNNEL_SERIES_EXPIRE_MS, FUNNEL_STAGES, FunnelStageSignals, type FunnelStage, type FunnelStageSignalsOptions } from './funnel.js';
export { describeMetricViolations, isForbiddenMetricLabel, validateMetricRegistry, type MetricRuleViolation } from './metric-rules.js';
export { MTLS_CONFIRMATION_CLAIM, MTLS_POC_BLOCKERS, mtlsConfirmationOf, mtlsPocBlockers, verifyMtlsConfirmation, type MtlsConfirmationDecision, type MtlsPocBlocker } from './mtls.js';
export { SCANNER_MTLS_AUTH_HEADER, SCANNER_MTLS_CERT_HEADER, SCANNER_MTLS_CNF_HEADER, type ScannerMtlsOptions } from './scanner-auth.js';
// 서비스가 자기 지표를 만들 때 쓰는 클래스(서비스마다 지표 라이브러리를 따로 들이지 않게 플랫폼이 다시 내보낸다, ADR-0182)
export { Counter, Gauge, Histogram, type Registry } from '@prometheus-io/client';
export { contractSchema, emitOpenApi, type EmitOpenApiOptions } from './openapi.js';
export { namelessProblem, PROBLEM_CONTENT_TYPE, ProblemError, deadlineExceeded, serverBusy, type ProblemInit } from './problem.js';
export { isProblemType, NamedProblem, PROBLEM_TYPE_BASE, PROBLEM_TYPES, type ProblemDetails, type ProblemType, problemDetailOf, problemTypeOf } from './named-problem.js';
export type { RequestPart, RequestViolation, ViolationCode } from './request-violations.js';
export { DATABASE, POOL_DEFAULTS, createDatabase, databaseModule, keepPoolWarm, startPoolWarming, type Database, type DatabaseOptions, type DatabaseProfile, type DbTransaction, type PoolWarmingOptions, type TransactionOptions } from './database.js';
export { ProblemFilter } from './problem-filter.js';
export { ERROR_LINE_REPEAT_MS, ERROR_REPORTING_FLUSH_MS, SENTRY_DSN_ENV, createReportingLogger, flushErrorReporting, lockEvent, startErrorReporting, type ErrorReportContext, type ErrorReporting } from './error-reporting.js';
export { isSentryDsn } from './sentry-dsn.js';
export { PII_TEXT_LIMIT, PII_TEXT_PASSES, PII_TEXT_PATTERNS, maskLongPiiText, maskPiiText, type PiiTextPattern } from './pii-text.js';
export { rebuildBrowserEvent, type BrowserEventRules } from './browser-event.js';
export { createService, type CreateServiceOptions, type DiagnoseOptions, type PlatformService } from './service.js';
export {
  TENANT_RATE_LIMIT_PER_MINUTE,
  TENANT_RATE_LIMIT_REDIS_URL_ENV,
  TENANT_RATE_LIMIT_TIMEOUT_MS,
  TENANT_RATE_LIMIT_WINDOW_MS,
  redisTenantRateLimiter,
  tenantRateLimitKey,
  tenantRateLimitRedisUrlFromEnv,
  type RedisTenantRateLimiterOptions,
  type TenantRateLimitAnswer,
  type TenantRateLimitPort,
  type TenantRateLimitRedisUrlOptions,
  type TenantRateLimitResult,
} from './tenant-rate-limit.js';
export { browserFamily, type BrowserFamily, clientFamily } from './client-family.js';
export { LOG_PSEUDONYM_KEY_ENV, LogPseudonymizer, ipPrefix, loadLogPseudonymizer } from './pseudonym.js';
export { sampleKeep, sampleThreshold } from './sampling.js';
export { APP_HEADER, APPS } from './http-hooks.js';
export { NestPinoLogger, PLATFORM_LOGGER, REDACTED_KEYS, createPlatformLogger, kstIso, type PlatformLogger, type PlatformLoggerOptions } from './log.js';
export { LogPolicy, requestLog, type QueuePhase, type RequestLog, type RequestLogFields, type RouteLogPolicy } from './request-log.js';
export { asnTableGauge, asnTableStoreFromEnv, fileAsnTableStore, s3AsnTableStore, type AsnTableStore } from './asn-table-store.js';
export { parseAsnTable, ReloadingAsnTable, type AsnClassifier, type AsnTableData, type NetClass } from './asn-table.js';
export { INV_REF_KEY_TTL_MS, INV_REF_RETRY_DELAYS_MS, InvRefKeyRing, invRef, invRefEnvPrefix, invRefKeyInfoGauge, invRefSourcesFromEnv, KMS_ENDPOINT_ENV, labelKeyMessage, type LabelMacClient, type LabelSource, type MissingReason } from './inv-ref.js';
export { kafkaTelemetrySend, TELEMETRY_BATCH_SIZE, TELEMETRY_BUFFER_CAPACITY, TELEMETRY_CONNECT_TIMEOUT_MS, TELEMETRY_LINGER_MS, TELEMETRY_RETRY_AFTER_MS, TELEMETRY_SEND_TIMEOUT_MS, telemetryDroppedCounter, telemetryKafkaFromEnv, TelemetrySink, type KafkaTelemetrySender, type KafkaTelemetrySendOptions, type TelemetryDropped, type TelemetryKafkaConfig, type TelemetryMessage, type TelemetryProducer, type TelemetrySend, type TelemetrySinkOptions } from './telemetry-sink.js';
export { TRACE_PROPAGATION_HEADERS, createExternalHttpClient, type ExternalHttpClient, type ExternalHttpClientOptions, type ExternalRequest } from './http-client.js';
export { RUNBOOK_BUNDLE_VALID_MS, RUNBOOK_CLOCK_SKEW_MS, RUNBOOK_REASON_MAX, RUNBOOK_REPLAY_KEEP_MS, RUNBOOK_SERVICES, canonicalizeRunbook, parseRunbookControl, runbookApprovalOf, verifyRunbookControl, type RunbookControlBundle, type RunbookControlRequest, type RunbookOperatorKey, type RunbookOperatorRole, type RunbookRejectReason, type RunbookService, type RunbookSignature, type RunbookVerification } from './runbook-bundle.js';
export { MemoryRunbookReplayGuard, type RunbookReplayGuard, type RunbookReplayVerdict } from './runbook-replay.js';
export { RUNBOOK_ALREADY_EXISTS_CODE, RUNBOOK_REJECTED_CODE, RUNBOOK_UNAVAILABLE_CODE, withRunbookControl, type RunbookGateConfig, type RunbookProtoBundle, type RunbookProtoSignature, type RunbookSecurityEvent } from './runbook-control.js';
export { RUNBOOK_KEYS_ENV, runbookGateConfigFromProcess, runbookOperatorKeysFromEnv } from './runbook-keys.js';
export { BoundaryPropagator, BoundarySpanProcessor, withoutTracePropagation, type InboundTrust } from './trace-boundary.js';
export { rawBodyOf } from './raw-body.js';
export {
  IDEMPOTENCY_RECORD_TABLE,
  IDEMPOTENCY_RETENTION_MS,
  IDEMPOTENCY_WAIT_MS,
  IdempotencyRequest,
  IdempotencyStore,
  Idempotent,
  deleteExpiredIdempotencyRecords,
  idempotencyKeyInvalid,
  idempotentResultSuperseded,
  idempotencyKeyReused,
  idempotencyRecordTable,
  idempotencyRequestInProgress,
  parseIdempotencyKey,
  requestFingerprint,
  type IdempotencyStoreOptions,
  type IdempotentOptions,
  type IdempotentSteps,
} from './idempotency.js';
export { uuidLowerBound, uuidv7, uuidv7Time } from './uuid.js';
export {
  CONTROL_TOPICS,
  MAINTENANCE_WINDOW_KST,
  OUTBOX_PARTITION_DEFAULTS,
  OUTBOX_TABLE,
  dropExpiredOutboxPartitions,
  ensureOutboxPartitions,
  ensureOutboxPartitionsOnClient,
  inMaintenanceWindow,
  kstDayStart,
  outboxHealth,
  outboxPartitionOf,
  writeOutbox,
  type OutboxHealth,
  type OutboxMessage,
} from './outbox.js';
export { describeDropFailures, type DropResult, recordDropFailure } from './partition-functions.js';
export { OUTBOX_RELAY_DEFAULTS, OutboxRelay, OutboxRelayMetrics, type LeaderState, type OutboxPublisher, type OutboxRecord, type OutboxRelayOptions } from './outbox-relay.js';
export { LEASE_DEFAULTS, LeaseElector, inClusterLeaseApi, kubernetesLeaseApi, memoryLeaseApi, type KubernetesLeaseApiOptions, type LeaseApi, type LeaseElectorOptions, type LeaseRecord, type LeaseSpec } from './lease.js';
export {
  RELAY_PROCESS_DEFAULTS,
  loadOutboxRelayProcessConfig,
  startOutboxRelayProcess,
  type LeaderLoop,
  type LeaderLoopContext,
  type OutboxRelayProcess,
  type OutboxRelayProcessConfig,
  type OutboxRelayProcessOptions,
} from './relay-process.js';
export { KAFKA_AUTH_LOCKED, KAFKA_CONSUMER_LOCKED, KAFKA_PRODUCER_LOCKED, KAFKA_REQUIRED, kafkaAdminConfig, kafkaConsumerConfig, kafkaProducerConfig, type KafkaClientBase, type KafkaClientConfig, type KafkaProducerKind } from './kafka-config.js';
export { assertStartupSchema, assertTopicsConfigured, checkStartupSchema, CONFLUENT_MAGIC_BYTE, decodeConfluent, encodeConfluent, MAX_SCHEMA_ID, parseSchemaIds, type StartupSchemaStatus } from './avro.js';
export { kafkaAuthFromEnv, mskIamTokenProvider, mskSessionName, type KafkaAuth, type KafkaMskIamAuth, type MskIamOptions, type OAuthBearerProvider, type OAuthBearerToken } from './msk-iam.js';
export {
  KEYED_CONSUMER_DEFAULTS,
  KeyedConsumerMetrics,
  KeyedPartition,
  PauseGate,
  TransientError,
  errorSummary,
  isTransientError,
  type ConsumedMessage,
  type HeldEventInput,
  type HeldEventStore,
  type KeyedHandler,
  type KeyedPartitionOptions,
} from './keyed-consumer.js';
export {
  BATCH_WORKER_DEFAULTS,
  BatchPartition,
  BatchWorkerMetrics,
  dedupToken,
  retryDelayMs,
  type BatchPartitionOptions,
  type BatchRecord,
  type BatchSink,
  type ClosedBatch,
  type RejectReason,
  type RejectedPosition,
} from './batch-consumer.js';
export { HELD_EVENT_KEEP_DAYS, HELD_EVENT_TABLE, deleteReprocessedHeldEvents, drizzleHeldEventStore, heldEventCounts, heldEventTable, reprocessHeldEvents, type ReprocessResult } from './held-events.js';
export { type SesClientLike, sesClientOf, type SesSdk, type SesSendInput } from './ses-mail.js';
export { announceDisabledFeatures, type DisabledFeature } from './disabled-features.js';
export { READINESS, READINESS_DIAGNOSING, READINESS_SHUTTING_DOWN, Readiness } from './readiness.js';
export { retentionHoldHandlers, type RetentionHoldReason, type RetentionHolds, type RetentionTarget, type RetentionTargetState } from './retention-hold-grpc.js';
export { GRPC_SERVER_DEFAULTS, RPC_UNKNOWN_METHOD, startGrpcServer, type GrpcServiceBinding, type StartedGrpcServer, type StartGrpcServerOptions } from './grpc-server.js';
export { onSigterm, shutdownInOrder, type ShutdownSteps } from './shutdown.js';
export {
  DIAGNOSE_ANNOTATION,
  DIAGNOSE_DEFAULTS,
  DIAGNOSE_ENV,
  DIAGNOSE_HANDLED_FILE,
  DIAGNOSE_RESULTS,
  DIAGNOSE_STORE_OPTIONAL,
  diagnoseAnnotationOf,
  diagnoseConfigFromEnv,
  parseDiagnoseRequest,
  startDiagnose,
  type DiagnoseEnvConfig,
  type DiagnoseHeap,
  type DiagnoseLogger,
  type DiagnoseRequest,
  type DiagnoseResult,
  type StartDiagnoseOptions,
} from './diagnose.js';
export { isBackgroundWorkPaused } from './background-pause.js';
export { startRelayControlSync, type RelayControlSync, type RelayControlSyncOptions } from './relay-control-sync.js';
export { EVIDENCE_RETENTION_TAG, EVIDENCE_S3_RETRY, s3EvidenceStore, type EvidenceBytesStore, type EvidenceStore, type S3EvidenceStoreOptions } from './evidence-store.js';
export {
  CONTROL_SYNC_DEFAULTS,
  ControlState,
  ControlSyncMetrics,
  SettingsStore,
  startControlSync,
  type BroadcastRecord,
  type BroadcastSource,
  type ControlCodec,
  type ControlEntry,
  type ControlStateSource,
  type ControlSync,
  type ControlSyncHost,
  type ControlSyncOptions,
  type SessionTerminated,
  type SettingChanged,
  type SettingEntry,
} from './control.js';
export { controlEventCodec, logSamplingValue } from './control-codec.js';
export {
  MONTHLY_PARTITION_DEFAULTS,
  addKstMonths,
  analyzeTable,
  dropMonthlyPartitions,
  ensureMonthlyPartitions,
  ensureMonthlyPartitionsOnClient,
  kstMonthStart,
  monthlyPartitionOf,
  monthlyPartitionsAhead,
  type MonthlyPartition,
  type MonthlyPartitionSpec,
} from './partitions.js';
export { STAT_SNAPSHOT_KEEP_DAYS, STAT_SNAPSHOT_TABLE, statSnapshotTable, takeStatSnapshot } from './stat-snapshot.js';
export * from './erasure.js';
export { REINDEX_DEFAULTS, RETENTION_DEFAULTS, deleteExpiredRows, deleteInBatches, reindexBloatedIndexes, retentionBoundary, retentionOverdueSeconds, type BatchDeleteOptions, type ReindexResult, type RetentionResult, type RetentionSpec } from './retention.js';
export { STREAM_KEY_TTL_AFTER_SALE_MS, ackAndTrimStream, compareStreamIds, expireStreamAfterSale, nextStreamId, type RedisCommander } from './redis-stream.js';
export { REDIS_CALL_DEADLINE_MS, REDIS_COMMAND_TIMEOUT_MS, REDIS_GENERAL_DEADLINE_MS, RedisConnectError, RedisDeadlineError, createHotRedis, hotRedisOver, isRedisOutOfMemory, isRedisTimeout, isRedisUnavailable, redisClusterOptions, redisScript, type CallOptions, type HotRedis, type HotRedisOptions, type RawRedis, type RedisScript } from './redis.js';
export {
  MAINTENANCE_DEFAULTS,
  MaintenanceRunner,
  maintenanceMetrics,
  monthlyPartitionTasks,
  platformMaintenanceTasks,
  reindexTask,
  retentionTask,
  type MaintenanceMetrics,
  type MaintenanceRunnerOptions,
  type MaintenanceTask,
} from './maintenance.js';
export {
  CIRCUIT_BREAKER_DEFAULTS,
  CircuitBreaker,
  CircuitBreakerMetrics,
  createCircuitBreaker,
  dependencyUnavailable,
  isBreakerFailure,
  type CircuitBreakerOptions,
  type CircuitState,
} from './circuit-breaker.js';
export {
  CurrentPurchaseSession,
  PURCHASE_KEY_BYTES,
  PURCHASE_KEY_INFO,
  PURCHASE_MAC_HEADER,
  PURCHASE_SEQ_HEADER,
  PurchaseSigned,
  parsePurchaseMac,
  parsePurchaseSeq,
  purchaseMac,
  purchaseMacInput,
  purchaseRequestKey,
  verifyPurchaseRequest,
  type PurchaseRejection,
  type PurchaseSession,
  type PurchaseSessionPort,
} from './purchase-auth.js';
export {
  GRPC_CHANNEL_LOCKED,
  GRPC_HEADLESS_MAX_CONNECTION_AGE_MS,
  GRPC_LB_PROFILES,
  createGrpcClient,
  grpcChannelOptions,
  grpcServerOptions,
  grpcTarget,
  peaketGrpcInterceptor,
  type GrpcClientOptions,
  type GrpcInterceptorOptions,
  type GrpcLbProfile,
} from './grpc-channel.js';
export { ADMISSION_IAT_SKEW_MS, ADMISSION_TOKEN_MAX_CHARS, AdmissionTokenRejected, MAX_ADMISSION_LISTS, parseAdmissionJwks, verifyAdmissionToken, type AdmissionClaims, type AdmissionKeys, type AdmissionRejectReason } from './admission-token.js';
export { JWKS_CACHE_MS, JWKS_REFETCH_COOLDOWN_MS, KEY_SET_AUDIENCES, TOKEN_KEY_SETS, TokenKeysUnavailable, TokenRejected, TokenVerifier, type TokenKeySet, type TokenRejectReason, type TokenVerifierOptions, type VerifiedAccess, type VerifiedReauth } from './token-verify.js';
export { MIGRATION_LOCK_CLASS, MIGRATION_LOCK_OBJECT, NO_TRANSACTION_MARKER, MigrationError, assertDirectDatabaseUrl, planMigrations, readMigrationFiles, roleStatements, runMigrations, type AppliedMigration, type MigrationClient, type MigrationErrorCode, type MigrationFile, type MigrationQueryResult, type RoleSpec, type RunMigrationsOptions, type RunMigrationsResult } from './migrations.js';
export { FlagError, createReleaseFlags, parseFlagDefinitions, type CreateReleaseFlagsOptions, type FlagDefinition, type FlagDefinitions, type FlagErrorCode, type ReleaseFlags, type ReleaseFlagsContext, type ReleaseFlagsProvider } from './flags.js';

export { PublicObjectStoreError, queueFilesStoreFromEnv, s3PublicObjectStore, type PublicObjectFailure, type PublicObjectPut, type PublicObjectStore, type PublicObjectStoreLimits, type S3PublicObjectStoreOptions } from './public-object-store.js';
export { CloudFrontInvalidation, CloudFrontInvalidationError, type CloudFrontCredentials, type CloudFrontFetch, type CloudFrontFetchResponse, type CloudFrontInvalidationErrorCode, type CloudFrontInvalidationOptions } from './cloudfront-invalidation.js';
export { SecretRotationError, connectWithSecretRetry, pairedUsername, parseScramVerifier, rotateDbSecret, scramSha256Verifier, upsertUserlistLine, type ConnectWithSecretRetryOptions, type ParsedScramVerifier, type RotateDbSecretOptions, type RotateDbSecretResult, type RotationPorts, type RotationSecret, type SecretRotationErrorCode, type SecretStage } from './secret-rotation.js';
export { pdfTableWriter, type PdfColumn, type PdfTable, type PdfTableWriter } from './pdf-table.js';
