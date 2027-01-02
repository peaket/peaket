// ops-svc 시작. 실행 명령: node --import @peaket/platform/telemetry/register dist/main.js
// 앱 포트(관제 HTTP /v1/ops/commands)와 관리 포트(/metrics, /ready)는 서비스 뼈대가 연다.
// 회차 취소 환불 gRPC(PEAKET_PURCHASE_GRPC_ADDR, BAT-425 GAT-130)와 판매 중지·재개 제어 gRPC(PEAKET_*_CONTROL_GRPC_ADDR, BAT-465 R-584)를 싣는다.
// 명령 요청·결과 사건은 Kafka(ops.command-events)로도 받는다(HTTP /internal/v1/ops/command-events와 같은 처리기).
// 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 제어 토픽(설정·종료 세션) 소비를 켜고, 서비스를 닫은 뒤 끈다.
// CS 처리함(F-06-2 GAT-280): 공휴일 파일(PEAKET_HOLIDAY_CALENDAR_FILE)로 영업일 달력을 만들고(staging·prod는 없거나 못 읽으면 시작하지 않는다),
// 건 요청은 Kafka support.cases-requested로도 받는다(내부 HTTP와 같은 처리기). 기한 알림 1분 배경 작업은 CasesModule 수명주기가 켠다.
// 추가 검증 이의(F-06-7): queue·trust·identity gRPC 포트(cs-appeal-wiring.ts)를 AppModule에 넘기고 보낼 호출 배경 작업(10초)도 CasesModule이 켠다.
// staging·prod는 PEAKET_QUEUE_GRPC_URL·PEAKET_TRUST_GRPC_URL이 없으면 서비스를 만들기 전에 시작하지 않는다.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { assertInternalGrpcToken, createDatabase, createExternalHttpClient, createHotRedis, createService, internalGrpcTokenFromEnv, loadLogPseudonymizer, reauthJtiStoreFromEnv, systemClock, tenantRateLimitRedisUrlFromEnv } from '@peaket/platform';
import { startServiceControlSync } from '@peaket/platform/stream-worker';
import { AppModule } from './app.module.js';
import { GrpcControlTransport } from './adapters/grpc-control-sender.js';
import { controlTargetsFromEnv } from './adapters/control-targets.js';
import { GrpcEventRefunds } from './adapters/grpc-event-refunds.js';
import { GrpcAdminAuthz } from './adapters/identity-admin-authz.js';
import { GrpcIdentityAdminAccounts } from './modules/admin-accounts/adapters/grpc-identity-admin-accounts.js';
import { HttpCommandExecutor } from './adapters/http-command-executor.js';
import { HttpCorePgAssignment } from './adapters/http-core-pg-assignment.js';
import { HttpSaleReopen } from './adapters/http-sale-reopen.js';
import { HttpCorePromoterDirectory, UnavailablePromoterDirectory } from './adapters/http-core-promoters.js';
import { assertOpsPartnerRole } from './adapters/db/database-role.js';
import { reauthWiring } from './reauth-wiring.js';
import { PARTNER_NOTICE_ROUND_MS, partnerNoticeDepsFromEnv } from './partner-notice-wiring.js';
import { PartnerNotices, PromPartnerNoticeSignals } from './modules/partner-notices/index.js';
import { eventCancellationDepsFromEnv, partnerDatabaseUrlFromEnv, partnerRoleCheckRequired, requireCoreEventStatusUrl } from './event-cancellation-wiring.js';
import { erasureCopiesFromEnv } from './modules/erasure/index.js';
import { kafkaConsumersFromEnv, type OpsConsumers, startOpsConsumers } from './consumers/index.js';
import { AuditSignals, DrizzleAdminDataAccessStore, DrizzleAuditChain, auditEnvName } from './modules/audit/index.js';
import { CORE_APPLY_RETRY_MS, EventCancellations, PromEventCancellationSignals } from './modules/event-cancellations/index.js';
import { AwsWafIpSets, entryModeFromEnv, ControlFanout, ControlPreviewDryRunSource, DrizzleApplyChecks, DrizzleControlDeliveries, GrpcPgAssignmentCheck, GrpcPgSwitchResolver, HttpCoreSaleStart, HttpOnsaleScheduleSource, MemoryCdnEdgeSettings, MemoryEntryMode, MemoryWafBlocks, PrometheusCommandMetrics, PROMETHEUS_URL_ENV, PromCommandSignals, settingsProbeFromEnv, wafIpSetsConfigFromEnv, type HandleCommandEvent } from './modules/commands/index.js';
import { ALERT_SYNC_INTERVAL_MS, DrizzleAlertRecordStore, DrizzleOpsAlertStore, PromAlertSignals, ReceiveAlertmanagerWebhook, alertmanagerFromEnv, startAlertWebhookListener } from './modules/alerts/index.js';
import { NotificationTemplates, PromNotificationTemplateSignals } from './modules/notice-templates/index.js';
import { NotificationTemplateReconcileJob } from './jobs/notification-template-reconcile.js';
import { GrpcPurchasePriorityGrants, HttpPurchasePriorityGrants, HttpQueuePriorityGrantCopies } from './modules/priority/index.js';
import { GrpcTicketScannerDevices } from './modules/scanner-devices/index.js';
import { complianceExtractionFromEnv, ComplianceDocuments, complianceScannerFromEnv, evidenceCaptureScannerFromEnv, DataRequests, DrizzleComplianceRecords, HttpCoreCompliance, PromDataRequestSignals, PromIncidentSignals } from './modules/compliance/index.js';
import { ComplianceDocumentScanJob } from './jobs/compliance-document-scan.js';
import { RetentionHoldSyncJob } from './jobs/retention-hold-sync.js';
import { GrpcOrderTrails } from './modules/order-trails/index.js';
import { GrpcRetentionTargets, RetentionHolds } from './modules/retention-holds/index.js';
import { DataRequestExtractRetryJob } from './jobs/data-request-extract-retry.js';
import { DrizzleExpiryLedger, HttpPayoutPaymentClient, JwksApprovalVerifier, PromPayoutExpirySignals } from './modules/payouts/index.js';
import { ApprovalLifecycle, GrpcReclaimNotices, HttpApprovalLifecyclePorts, HttpPartnerNoticeNotifier, HttpPaymentToolsClient, HttpRefundOpsClient, LogApprovalNotifier, OpsAlertEscalations, TicketReclaimClient } from './modules/approvals/index.js';
import { ApprovalTickJob } from './jobs/approval-tick.js';
import { AccessReviewSweepJob } from './jobs/access-review.js';
import { DrizzleAccessReviewStore, IdentityAccessReviewers, PromAccessReviewSignals, accessReviewPolicyFromEnv, accessReviewRunnerFromEnv } from './modules/access-review/index.js';
import { FraudEventRetentionJob } from './jobs/fraud-event-retention.js';
import { RestrictionResendJob } from './jobs/restriction-resend.js';
import { RestrictionDispatchJob } from './jobs/restriction-dispatch.js';
import { DemandForecastJob } from './jobs/demand-forecast.js';
import { EventReportGenerateJob } from './jobs/event-report-generate.js';
import { DemandForecasts, demandForecastWiringFromEnv } from './modules/demand-forecast/index.js';
import { assistantFromEnv } from './modules/analysis-assistant/index.js';
import { GenerateEventReports, reportsFromEnv } from './modules/reports/index.js';
import { AlertmanagerIncidentAlarm, DrizzleIncidentStore, SendIncidentAlarms } from './modules/incidents/index.js';
import { IncidentAlarmJob } from './jobs/incident-alarm.js';
import { FUNNEL_BASELINE_TICK_MS, ONSALE_WINDOW_TICK_MS, PromOnsaleWindowGauge, funnelBaselineFromEnv, onsaleWindowFromEnv, PromBaselineGauge } from './modules/funnel-baseline/index.js';
import { PromBotReviewSignals } from './modules/bot-review/index.js';
import { botReviewLabelsFromEnv, botReviewSourceFromEnv } from './bot-review-wiring.js';
import { HttpReservedSeats } from './modules/realtime-table/index.js';
import { realtimeTableFromEnv } from './rt-wiring.js';
import { HttpCoreContract } from './adapters/http-core-contract.js';
import {
  DrizzleInvestigationStore,
  DrizzleRuleTrialStore,
  eventRecordKeepMs,
  keepReducedFromEnv,
  RuleTrialWorker,
  ruleTrialEnabledFromEnv,
  SourceExpiryNotice,
  startRuleTrialSweep,
  startSourceExpiryNotice,
  DrizzleFraudRestrictions,
  FraudActions,
  FraudClusterRunService,
  FraudClusterScheduler,
  GrpcTransferLocks,
  LoggingFraudAlerts,
  LoggingFraudLabels,
  LoggingFraudNotifier,
  LoggingFraudOpsEvent,
  LoggingInvestigationAccess,
  OpsFraudAlerts,
  UnavailableTransferLocks,
  assembleFraudGraph,
  assembleInvForensics,
  startFraudActionSweep,
  startFraudClusterCandidateSweep,
  GrpcFraudTickets,
  GrpcFraudCancellations,
  GrpcFraudLabels,
  GrpcFraudRestrictions,
  PromRestrictionDispatchSignals,
  FraudAppealCopySync,
  GrpcFraudAppealCopies,
  GrpcAppealRecords,
  AuditFraudApproverIdentity,
  AdminFraudApproverDirectory,
  DrizzleFraudEvidenceStore,
  DrizzleFraudGraphNodeStore,
  EvidenceBundles,
  ExternalPosts,
  PendingMalwareScanner,
  S3EvidenceDisposer,
  S3EvidenceObjectStore,
  S3ExternalPostCaptures,
  UnavailableEvidenceInventory,
  UnavailableFraudEventInfo,
  UnavailableFraudSeats,
  FraudRetention,
  startEvidenceSweep,
  VerifyDailySnapshots,
  startSnapshotVerificationSweep, ClickHouseEvidenceInventory, ComplianceEvidenceRequests, CoreFraudEventInfo, CsFraudCompensationCases, CsFraudInquiryReports, EvidenceSubmissionCsv, evidenceReaderFromEnv, TicketFraudSeats } from './modules/investigations/index.js';
import { GrantPriority, ResolveFraudObjection, WithdrawPriority } from './modules/priority/index.js';
import { DrizzleJudgementStore, HttpCoreSaleSchedule, NOT_IN_ENV_ENVS, NoGoRecheck, PrometheusReadinessProbe, UnavailableSaleSchedule } from './modules/readiness/index.js';
import { HttpBoxOfficeClaims } from './modules/paper-tickets/index.js';
import { DrizzleCsCaseStore, GrpcGateFlagReviews, GrpcMerchReturns, HttpStatementDisputes, HttpTicketIssueRequeue, PromCsCaseSignals, PromCsDispatchSignals, ReceiveCaseRequested, loadBusinessCalendar } from './modules/cases/index.js';
import { csAppealPortsFromEnv } from './cs-appeal-wiring.js';
import { PromFanLookupSignals, RedisUnmaskDailyCounter, fanLookupWiringFromEnv } from './modules/fan-lookup/index.js';

const SERVICE = 'ops-svc';
assertInternalGrpcToken(process.env);
const reauthStartup = reauthWiring(process.env);
const url = process.env.PEAKET_DATABASE_URL;
if (!url) throw new Error('PEAKET_DATABASE_URL이 없다(비밀 관리에서 넣는다)');
const identityUrl = process.env.PEAKET_IDENTITY_GRPC_URL;
if (!identityUrl) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없다(identity AdminAuthzService host:port)');

// CS 처리함 영업일 달력(ADR-0364 결정 1). 파일을 못 읽거나 staging·prod에 파일이 없으면 여기서 시작 실패다
const caseCalendar = loadBusinessCalendar(process.env, (path) => readFileSync(path, 'utf8'));
const caseSignals = new PromCsCaseSignals();
// 추가 검증 이의 처리 포트(F-06-7). staging·prod에서 queue·trust 주소가 없으면 여기서 시작 실패다
const csAppealPorts = csAppealPortsFromEnv(process.env);
const csDispatchSignals = new PromCsDispatchSignals();
const database = createDatabase({ url, applicationName: SERVICE });
// 파트너 회차 취소 경로의 DB 풀(ops_partner 역할 사용자, 행 보안의 대상, 웨이브 끝 리뷰 S2·authz-matrix §5.3). 운영은 PEAKET_PARTNER_DATABASE_URL이 없으면 시작하지 않고,
// local·ci는 관제 풀을 함께 쓴다(그때 행 보안은 시험하지 않는다)
const partnerUrl = partnerDatabaseUrlFromEnv(process.env, url);
const partnerDatabase = partnerUrl === url ? database : createDatabase({ url: partnerUrl, applicationName: `${SERVICE}-partner`, max: 5 });
// 파트너 풀의 DB 역할 시작 검사(W9-fix3 F1, authz-matrix §5.3 끝 '시작 검사'). 파트너 주소가 있으면 관제 주소와 같아도 요청을 받기 전에 보고, 어긋나면 시작하지 않는다
const partnerRoleChecked = partnerRoleCheckRequired(process.env);
if (partnerRoleChecked) await assertOpsPartnerRole(partnerDatabase);
// 회차 취소 지표(확정 실패 뒤 되돌리기 저장 실패, 웨이브 끝 리뷰 K4). 서비스를 만든 뒤 레지스트리에 붙인다
const eventCancellationSignals = new PromEventCancellationSignals();
const adminAuthz = new GrpcAdminAuthz(identityUrl);
// 관리 계정 REST(ADR-0322). identity AdminAccountService·AdminDesignationService·AdminSessionService 클라이언트
const adminIdentity = new GrpcIdentityAdminAccounts(identityUrl);
const purchaseUrl = process.env.PEAKET_PURCHASE_HTTP_URL;
const purchaseGrpcAddr = process.env.PEAKET_PURCHASE_GRPC_ADDR;
const coreUrl = process.env.PEAKET_CORE_HTTP_URL;
const promoterDirectory = coreUrl
  ? new HttpCorePromoterDirectory(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 3_000 }), process.env.PEAKET_INTERNAL_TOKEN)
  : new UnavailablePromoterDirectory();
const queueUrl = process.env.PEAKET_QUEUE_HTTP_URL;
const paymentUrl = process.env.PEAKET_PAYMENT_HTTP_URL;
const internalToken = process.env.PEAKET_INTERNAL_TOKEN;
// ticket-svc gRPC는 HTTP 내부 토큰이 아니라 내부 gRPC 공유 토큰을 쓴다(SEC-01)
const internalGrpcToken = internalGrpcTokenFromEnv(process.env);
// 회차 취소 일괄 환불 gRPC(BAT-425 GAT-130). 주소가 없으면 EVENT_CANCEL은 내부 HTTP 호환 경로로 물러난다.
const refunds = purchaseGrpcAddr ? new GrpcEventRefunds({ address: purchaseGrpcAddr }) : undefined;
// queue-svc 클라이언트는 판매 중지·재개 집행(BAT-465 R-584)과 우선 구매 사본(GAT-135)이 함께 쓴다. 요청마다 자기 마감을 넘긴다.
const queueClient = queueUrl ? createExternalHttpClient({ provider: 'queue-svc', baseUrl: queueUrl, timeoutCapMs: 5_000 }) : undefined;
// 제어 gRPC 정본(ADR-0102, F-02-1 ADR-0365 결정 3·4): 받는 쪽마다 준비된 모든 파드를 대상 찾기로 풀어(local·ci 주소 목록, 운영 헤드리스 DNS) 원장 판으로 보낸다.
// local·ci 밖에서 받는 쪽 주소 설정이 없으면 여기서 시작이 실패한다. 판매 중지·재개는 purchase·queue 설정이 다 있을 때만 이 길이다(없으면 HTTP 호환 경로).
const controlTargets = controlTargetsFromEnv(process.env);
const controlTransport = new GrpcControlTransport();
const previewSource = new ControlPreviewDryRunSource({ targets: controlTargets.targets, transport: controlTransport });
const controlFanout = new ControlFanout({ targets: controlTargets.targets, transport: controlTransport, deliveries: new DrizzleControlDeliveries(database), clock: { now: () => Date.now() } });
const saleControlWired = !controlTargets.missing.includes('purchase-svc') && !controlTargets.missing.includes('queue-svc');
const executor = new HttpCommandExecutor({
  ...(purchaseUrl ? { purchase: createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 30_000 }) } : {}),
  ...(coreUrl ? { core: createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 5_000 }) } : {}),
  ...(refunds ? { refunds } : {}),
  ...(queueClient ? { queue: queueClient } : {}),
  ...(saleControlWired ? { controlDelivery: controlFanout } : {}),
  internalToken,
});
// 명령 12 온세일 윈도우(core-svc 판매 설정)·하위 결제사 판정(payment-svc gRPC CheckEventPgAssignment), BAT-360 ADR-0349 결정 2·3.
// 주소가 없으면 그 원천이 없는 닫힌 쪽이라 명령 12 미리보기·접수·실행이 503이다. 설정 사건은 같은 트랜잭션의 ops Outbox로 내고 릴레이(dist/relay.js)가 보낸다
const paymentGrpcAddr = process.env.PEAKET_PAYMENT_GRPC_ADDR;
const pgAssignmentCheck = paymentGrpcAddr ? new GrpcPgAssignmentCheck({ address: paymentGrpcAddr }) : undefined;
// 명령 6 대체 결제사 전환의 갈 곳 묻기(payment-svc ResolvePgSwitch, F-02-2 ADR-0366 결정 5). 받는 쪽 주소는 PEAKET_PAYMENT_CONTROL_GRPC_ADDRS·_DNS(controlTargetsFromEnv)다
const pgSwitchResolver = paymentGrpcAddr ? new GrpcPgSwitchResolver({ address: paymentGrpcAddr }) : undefined;
const pgAssignment = {
  ...(coreUrl ? { onsale: new HttpCoreSaleStart(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 5_000 }), internalToken) } : {}),
  ...(pgAssignmentCheck ? { pgCheck: pgAssignmentCheck } : {}),
  // 집행이 payment 설정 사건과 함께 core event.pg_primary·pg_fallback 정본을 고친다(F-07-4). 주소가 없으면 명령 12가 FAILED target-not-wired다
  ...(coreUrl ? { target: new HttpCorePgAssignment(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 5_000 }), internalToken) } : {}),
};
// core가 재승인 커밋 뒤 보내는 오픈 전 회차 판매 중지 표시 풀기(F-07-4). purchase·queue 주소가 둘 다 있어야 잇는다
const saleReopen =
  purchaseUrl && queueClient
    ? new HttpSaleReopen(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 5_000 }), queueClient, internalToken)
    : undefined;
if (!saleReopen) console.warn(JSON.stringify({ level: 'warn', kind: 'sale-reopen-wiring', msg: 'PEAKET_PURCHASE_HTTP_URL·PEAKET_QUEUE_HTTP_URL이 없어 재승인 뒤 판매 중지 표시 풀기가 503이다' }));
// 명령 4 만료 확인(ADR-0349 결정 10): 정비 바퀴가 관제용 WAF IP 집합 둘(PEAKET_WAF_IPSET_V4·V6·SCOPE)을 읽기만 한다. 없으면 명령 4를 AUTO_EXPIRED로 적지 않는다
const wafConfig = wafIpSetsConfigFromEnv(process.env, { envName: auditEnvName(process.env) });
const wafIpSets = wafConfig ? new AwsWafIpSets(wafConfig) : undefined;
// F-02-6(동결 로컬): 명령 4 WAF 전송과 명령 6 엣지 저장소(mode:entry)·CloudFront 설정(S3 사본 고정·매진 정적)을
// local·ci에서 가짜로 잇는다. 진입 모드(mode:entry)는 쓰기 함수 ARN(PEAKET_ENTRY_MODE_WRITER_FUNCTION)이 있으면 어느 환경에서나 그 함수로 쓴다(ADR-0659).
// WAF 전송과 CloudFront 설정의 실제 어댑터는 F-09-4 `미실행`이라 local·ci 밖에서는 target-not-wired다.
const entryMode = entryModeFromEnv(process.env);
const edgePorts = ['local', 'ci'].includes(auditEnvName(process.env))
  ? { waf: new MemoryWafBlocks(), entryMode: entryMode ?? new MemoryEntryMode(), cdn: new MemoryCdnEdgeSettings() }
  : entryMode
    ? { entryMode }
    : undefined;
const purchasePriority = purchaseGrpcAddr ? new GrpcPurchasePriorityGrants(purchaseGrpcAddr) : undefined;
const priority =
  (purchasePriority || purchaseUrl) && queueClient
    ? {
        purchase:
          purchasePriority ?? new HttpPurchasePriorityGrants(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl!, timeoutCapMs: 5_000 }), internalToken),
        copies: new HttpQueuePriorityGrantCopies(queueClient, internalToken),
      }
    : undefined;
// 재인증 검증기는 결제사 HTTP URL과 분리한다(OPSV-05). identity JWKS만 있으면 회차 취소 확정의 패스키 재인증이 결제 URL 없이도 돈다.
// 재인증 jti 1회용(SEC-03). 주소가 없으면 local·ci용 메모리 기록을 쓰고, 운영은 닫힌 저장소를 쓴다.
const reauthRedisUrl = process.env.PEAKET_REAUTH_REDIS_URL;
const reauthRedis = reauthRedisUrl ? await createHotRedis({ url: reauthRedisUrl }) : undefined;
// 테넌트 한도 Redis(BAT-173 리뷰 RV-01): 재인증 jti Redis는 서비스별 Redis일 수 있어 테넌트 카운터를 두면 `rl:tenant:*`가 쪼개진다.
// `PEAKET_TENANT_REDIS_URL`(세션·캐시 클러스터)이 먼저이고 staging·prod·demo는 없으면 시작하지 않는다. local·ci만 재인증 Redis로 닫힌 대역을 쓴다.
const tenantRedisUrl = tenantRateLimitRedisUrlFromEnv(process.env, { fallbackUrl: reauthRedisUrl });
const tenantRedis = tenantRedisUrl ? await createHotRedis({ url: tenantRedisUrl }) : undefined;
const reauth = process.env.PEAKET_IDENTITY_JWKS_URL
  ? new JwksApprovalVerifier({
      jwksUrl: process.env.PEAKET_IDENTITY_JWKS_URL,
      issuer: process.env.PEAKET_IDENTITY_ISSUER ?? 'https://identity.peaket.example',
      jti: reauthJtiStoreFromEnv(process.env, reauthRedis),
    })
  : undefined;
// 지급 승인 업무(BAT-610 잔여). payment-svc 내부 경로가 없으면 지급 실행은 503이고, 재인증 JWKS가 없으면 승인은 403이다.
const payouts = paymentUrl
  ? {
      payments: new HttpPayoutPaymentClient(paymentUrl, internalToken),
      ...(reauth ? { reauth } : {}),
    }
  : undefined;
// 계약 조건 변경 승인(BAT-615): core 계약 적용·취소. 주소가 없으면 그 경로가 503이고 시작은 막지 않는다
const ticketReclaimUrl = process.env.PEAKET_TICKET_GRPC_URL;
const ticketReclaim = ticketReclaimUrl ? new TicketReclaimClient(ticketReclaimUrl, internalGrpcToken) : undefined;
const approvalPorts = new HttpApprovalLifecyclePorts(purchaseUrl, ticketReclaim, internalToken);
// 운영 결제 도구(ADR-0477): payment-svc 조회·사전 확인·원장 보정과 purchase-svc·core-svc 도메인 환불 도구 클라이언트
const paymentToolsClient = paymentUrl ? new HttpPaymentToolsClient(paymentUrl, internalToken) : undefined;
const refundOpsClient = purchaseUrl && coreUrl ? new HttpRefundOpsClient(purchaseUrl, coreUrl, internalToken) : undefined;
const approvals = {
  ...(coreUrl ? { core: new HttpCoreContract(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 3_000 }), internalToken) } : {}),
  ...(reauth ? { reauth } : {}),
  ...(paymentToolsClient ? { paymentTools: paymentToolsClient } : {}),
  ...(refundOpsClient ? { refundOps: refundOpsClient } : {}),
  lifecycle: { targets: approvalPorts, executors: approvalPorts },
};
if (!coreUrl) console.warn(JSON.stringify({ level: 'warn', kind: 'approval-wiring', msg: 'PEAKET_CORE_HTTP_URL이 없어 계약 승인 적용·반려가 503이다' }));
// core 회차 상태 반영(BAT-420-rest GAT-110): 주소가 없으면 local·ci만 경고로 시작하고 그 밖은 여기서 시작 실패다
const coreEventStatusWarning = requireCoreEventStatusUrl(process.env);
// 회차 취소 요청(BAT-420 GAT-110): 파트너 소속 확인(core 판매 설정)·확정 때 판매 멈춤(판매 중지 집행)·판정 미리보기와 진행률(purchase gRPC).
// 판매 중지 확인과 CS '판정 대기' 건은 AppModule이 같은 DB로 기본을 채운다.
// 환급 미룸(holds, BAT-420 몫 D)은 같은 purchase gRPC 클라이언트의 SetEventRefundHold다. 없으면 CANCEL 요청·판정·확정이 503이다.
const { holds, ...cancellationDeps } = eventCancellationDepsFromEnv({ env: process.env, executor, ...(refunds ? { refunds } : {}), ...(internalToken ? { internalToken } : {}) });
const eventCancellations = {
  ...(refunds ? { refunds } : {}),
  ...(reauth ? { reauth } : {}),
  ...cancellationDeps,
  ...(holds ? { holds } : {}),
  revertFailures: eventCancellationSignals.revertFailures,
  coreApplyFailures: eventCancellationSignals.coreApplyFailures,
  noticeFailures: eventCancellationSignals.noticeFailures,
};
// 파트너 긴급 공지를 core-svc로 넘기는 부품(ADR-0518 결정 1). 주소가 없으면(local·ci) 공지는 저장만 되고 '보내는 중'으로 남는다
const partnerNoticeSignals = new PromPartnerNoticeSignals();
const partnerNoticeDeps = partnerNoticeDepsFromEnv({ env: process.env, ...(internalToken ? { internalToken } : {}) });
/** AppModule이 만든 명령 사건 처리기(Kafka 소비자가 HTTP와 같은 객체를 쓴다) */
let commandEvents: HandleCommandEvent | undefined;
// 관제 스캐너 기기 경계(BAT-450): ops-svc가 권한·감사를 맡고 ticket-svc ScannerDeviceService gRPC가 원장을 쓴다.
const ticketGrpcUrl = process.env.PEAKET_TICKET_GRPC_URL;
const scannerDevices = ticketGrpcUrl ? new GrpcTicketScannerDevices({ address: ticketGrpcUrl }) : undefined;
// 감사 체크포인트 서명 키는 이 프로세스에 없다: 서명·게시는 게시 작업(dist/jobs/audit-anchor.js)만 한다(BAT-360, ADR-0348 결정 1·4).
// 봇 표본 검토(BAT-197 BOT-080): 후보 원장(ClickHouse, OPS-220 적재)과 trust-svc ApplyLabel을 조립한다.
// 주소가 없으면 닫힌 대역으로 시작하고 그 경로만 503이다(진행은 배치가 없어 404).
const botReviewSignals = new PromBotReviewSignals();
const botReviewSource = botReviewSourceFromEnv(process.env);
const botReviewLabels = botReviewLabelsFromEnv(process.env);
const botReviewActorRef = loadLogPseudonymizer(process.env).pseudonymizer;
// 관제 실시간 표(OPS-160, F-04-1): rt 뷰 0.5초 조회 보드와 파트너 판매 현황. 소속 확인은 회차 취소와 같은 core 판매 설정 클라이언트다
const realtimeTable = realtimeTableFromEnv(process.env, {
  ...(cancellationDeps.owners ? { owners: cancellationDeps.owners } : {}),
  ...(purchaseUrl ? { reservedSeats: new HttpReservedSeats(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 1_000 }), internalToken) } : {}),
});
// F-04-12 부정 예매 조사(동결 로컬). 실제 기록 재계산기·후보 실행기는 아직 조립하지 않아 하루 검증·자동 재시도는 판정하지 않는다.
const fraudTickets = ticketGrpcUrl ? new GrpcFraudTickets({ address: ticketGrpcUrl, ...(internalToken ? { token: internalToken } : {}) }) : undefined;
const fraudCancellations = purchaseGrpcAddr ? new GrpcFraudCancellations({ address: purchaseGrpcAddr, ...(internalToken ? { token: internalToken } : {}) }) : undefined;
const trustGrpcUrl = process.env.PEAKET_TRUST_GRPC_URL;
const queueGrpcUrl = process.env.PEAKET_QUEUE_GRPC_URL;
const coreGrpcUrl = process.env.PEAKET_CORE_GRPC_URL;
// 팬 조회(SCR-066, F-06-5): 원천 여섯의 주소·토큰이 있는 것만 잇고, 없는 칸은 503으로 닫는다.
// 지표는 서비스 레지스트리에 붙이고, 가림 열람 하루 상한은 모든 파드가 같은 세션·캐시 Redis로 센다.
const fanLookupSignals = new PromFanLookupSignals();
// 접속기록 점검 지표(observability §5, OPS-275): 긁힐 때 DB의 점검·이상 건·실행 기록을 읽는다
const accessReviewStore = new DrizzleAccessReviewStore(database);
const accessReviewSignals = new PromAccessReviewSignals(accessReviewStore, { onError: (err: unknown) => service.logger.warn({ err }, '접속기록 점검 지표를 읽지 못했다') });
const fanLookup = fanLookupWiringFromEnv(process.env, { database, calendar: caseCalendar, now: () => Date.now() });
const fraudLabels = trustGrpcUrl ? new GrpcFraudLabels({ address: trustGrpcUrl, ...(internalToken ? { token: internalToken } : {}) }) : new LoggingFraudLabels();
const fraudCopySender = coreGrpcUrl ? new GrpcFraudAppealCopies({ address: coreGrpcUrl, ...(internalToken ? { token: internalToken } : {}) }) : undefined;
const fraudRestrictions = identityUrl && queueGrpcUrl && purchaseGrpcAddr
  ? new GrpcFraudRestrictions({ identityAddress: identityUrl, queueAddress: queueGrpcUrl, purchaseAddress: purchaseGrpcAddr, ...(coreGrpcUrl ? { coreAddress: coreGrpcUrl } : {}), ...(internalToken ? { token: internalToken } : {}), rows: new DrizzleFraudRestrictions(database) })
  : undefined;
// 예매 제한 보낼 사본 지표(ops_booking_restriction_dispatch_*, ADR-0415)
const restrictionDispatchSignals = new PromRestrictionDispatchSignals();
// 예매 제한·부정 예매 소명의 글과 결과(ADR-0625)
// 굿즈 반품의 분쟁·지연 판단(ADR-0628). core-svc 주소가 없으면 판단이 503이다
const merchReturns = coreGrpcUrl ? new GrpcMerchReturns({ address: coreGrpcUrl, ...(internalToken ? { internalToken } : {}) }) : undefined;
// CS 처리함의 현장 확인·사후 검토 건(ADR-0532). ticket-svc 주소가 없으면 대조 자료를 읽지 못하고 사후 검토를 끝낼 수 없다
const gateFlagReviews = ticketGrpcUrl ? new GrpcGateFlagReviews({ address: ticketGrpcUrl, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }) : undefined;
const appealRecords = coreGrpcUrl ? new GrpcAppealRecords({ address: coreGrpcUrl, ...(internalToken ? { internalToken } : {}) }) : undefined;
const fraudApproverIdentity = adminIdentity ? new AuditFraudApproverIdentity({ identity: adminIdentity, database }) : undefined;
const fraudApproverDirectory = adminIdentity ? new AdminFraudApproverDirectory(adminIdentity) : undefined;
const fraudPriority = priority
  ? new ResolveFraudObjection(new GrantPriority(priority.purchase, priority.copies), new WithdrawPriority(priority.purchase, priority.copies))
  : undefined;
const investigationStore = new DrizzleInvestigationStore(database);
const keepReduced = keepReducedFromEnv(process.env);
// F-04-15 SCR-071 연결 그래프: inv ClickHouse 원천(자격이 있을 때)과 IP 원문 하루 한도.
// Redis는 이미 만든 tenantRedis(없으면 reauthRedis)를 그대로 쓰고 새 연결을 열지 않는다. 노드 ID 대응표는 ops DB 0064다.
const graphRedis = tenantRedis ?? reauthRedis;
const fraudGraph = await assembleFraudGraph({
  env: process.env,
  ...(graphRedis ? { redis: graphRedis } : {}),
  nodeStore: new DrizzleFraudGraphNodeStore(database),
  now: () => Date.now(),
});
// 표준 출력에 바로 쓰는 조사 줄은 플랫폼 로거의 가림을 거치지 않는다. 정규 로그 줄과 같은 로그 가명으로 바꿔 쓴다(ADR-0053 결정 1)
const accountRef = (accountId: string): string => botReviewActorRef.ref(accountId);
const fraudAlerts = new OpsFraudAlerts(new DrizzleOpsAlertStore(database), () => Date.now(), new LoggingFraudAlerts());
const investigationAccess = new LoggingInvestigationAccess(accountRef);
// F-04-12·F-04-19 inv-forensics 조립. CLI 경로가 없으면 Unavailable로 닫고, 있으면 실행기·검증기·기록 고정기를 쓴다.
// ClickHouse URL·자격은 CLI 프로세스 env로만 넘기고, 실제 연결은 T4다.
const saleSchedule = coreUrl ? HttpCoreSaleSchedule.fromUrl(coreUrl, () => Date.now(), internalToken) : new UnavailableSaleSchedule();
const invForensics = assembleInvForensics({
  env: process.env,
  schedule: saleSchedule,
  ...(coreUrl ? { coreUrl } : {}),
  ...(internalToken ? { internalToken } : {}),
});
// F-04-14 증거 저장소. 버킷·KMS 키가 없으면 증거 경로를 열지 않는다(기준 트리 404).
const evidenceBucket = process.env.PEAKET_EVIDENCE_BUCKET;
const evidenceKmsKeyId = process.env.PEAKET_EVIDENCE_KMS_KEY_ID;
const evidenceQuarantineBucket = process.env.PEAKET_EVIDENCE_QUARANTINE_BUCKET;
const evidenceEndpoint = process.env.PEAKET_EVIDENCE_S3_ENDPOINT;
const evidenceObjects = evidenceBucket && evidenceKmsKeyId ? new S3EvidenceObjectStore({ bucket: evidenceBucket, kmsKeyId: evidenceKmsKeyId, ...(evidenceEndpoint ? { endpoint: evidenceEndpoint } : {}) }) : undefined;
const evidenceDisposer = evidenceBucket && evidenceKmsKeyId ? new S3EvidenceDisposer({ bucket: evidenceBucket, kmsKeyId: evidenceKmsKeyId, ...(evidenceQuarantineBucket ? { quarantineBucket: evidenceQuarantineBucket } : {}), ...(evidenceEndpoint ? { endpoint: evidenceEndpoint } : {}) }) : undefined;
const evidenceCaptures =
  evidenceBucket && evidenceKmsKeyId && evidenceQuarantineBucket
    ? new S3ExternalPostCaptures({
        evidenceBucket,
        quarantineBucket: evidenceQuarantineBucket,
        kmsKeyId: evidenceKmsKeyId,
        ...(evidenceEndpoint ? { endpoint: evidenceEndpoint } : {}),
      })
    : undefined;
const evidenceReader = evidenceReaderFromEnv(process.env);
const evidence =
  evidenceObjects && evidenceCaptures
    ? {
        store: new DrizzleFraudEvidenceStore(database, investigationStore),
        cases: investigationStore,
        objects: evidenceObjects,
        // 조사 저장소 읽기 자격이 없으면 묶음은 만드는 중에 머물고 기관 제출은 503이다
        inventory: evidenceReader ? new ClickHouseEvidenceInventory({ reader: evidenceReader, snapshots: investigationStore }) : new UnavailableEvidenceInventory(),
        // 자료 요청 유스케이스는 앱을 만든 뒤에 생기므로 부를 때 꺼낸다
        dataRequests: new ComplianceEvidenceRequests(() => service.app.get(DataRequests), () => Date.now()),
        submission: new EvidenceSubmissionCsv(() => Date.now()),
        eventInfo: coreUrl ? new CoreFraudEventInfo(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 5_000 }), internalToken) : new UnavailableFraudEventInfo(),
        captures: evidenceCaptures,
        // 외부 게시물 캡처의 악성 코드 검사(ADR-0579). 기본은 끔이고, 끄면 캡처는 검사 대기에 머문다
        scanner: evidenceCaptureScannerFromEnv(process.env) ?? new PendingMalwareScanner(),
        seats: fraudTickets ? new TicketFraudSeats(fraudTickets) : new UnavailableFraudSeats(),
        inquiries: new CsFraudInquiryReports(new DrizzleCsCaseStore(database)),
        alerts: fraudAlerts,
        access: investigationAccess,
        now: () => Date.now(),
        ...(reauth ? { reauth } : {}),
        ...(evidenceDisposer ? { disposer: evidenceDisposer } : {}),
      }
    : undefined;
// 규칙 돌려 보기(ADR-0701). 후보 계산기가 없는 환경은 꺼진 것과 같다
const ruleTrials = invForensics.ruleTrialRunner
  ? { enabled: ruleTrialEnabledFromEnv(process.env), store: new DrizzleRuleTrialStore(database), runner: invForensics.ruleTrialRunner, deployedRuleVersion: invForensics.ruleVersion ?? 'fraud-rules-v1' }
  : undefined;
// 소명 사본과 팬 알림, 소명 요청의 전달 확인(ADR-0558). core-svc 주소가 없으면 전달을 확인할 수 없어 표 취소와 이용 제한이 막힌 채로 남는다
const fraudCopies = fraudCopySender
  ? new FraudAppealCopySync({
      store: investigationStore,
      sender: fraudCopySender,
      ...(fraudTickets ? { tickets: fraudTickets } : {}),
      restrictions: new DrizzleFraudRestrictions(database),
      schedule: saleSchedule,
      now: () => Date.now(),
      log: (fields, msg) => service.logger.warn(fields, msg),
    })
  : undefined;
const investigations = {
  store: investigationStore,
  schedule: saleSchedule,
  locks: ticketGrpcUrl ? new GrpcTransferLocks(ticketGrpcUrl) : new UnavailableTransferLocks(),
  ...(fraudTickets ? { fraudTickets } : {}),
  ...(fraudCancellations ? { fraudCancellations } : {}),
  ...(fraudRestrictions ? { fraudRestrictions } : {}),
  ...(appealRecords ? { appealRecords } : {}),
  restrictionDispatchSignals,
  ...(fraudApproverIdentity ? { fraudApproverIdentity } : {}),
  ...(fraudApproverDirectory ? { fraudApproverDirectory } : {}),
  ...(fraudCopies ? { fraudCopies } : {}),
  ...(fraudPriority ? { fraudPriority } : {}),
  fraudCompensation: new CsFraudCompensationCases(() => service.app.get(ReceiveCaseRequested), () => Date.now()),
  ...(evidence ? { evidence } : {}),
  calendar: caseCalendar,
  notifier: new LoggingFraudNotifier(accountRef),
  labels: fraudLabels,
  alerts: fraudAlerts,
  access: investigationAccess,
  events: new LoggingFraudOpsEvent(),
  verifier: invForensics.verifier,
  runner: invForensics.runner,
  graph: fraudGraph.graph,
  graphLimiter: fraudGraph.graphLimiter,
  ...(fraudGraph.stepTimes ? { stepTimes: fraudGraph.stepTimes } : {}),
  ...(ruleTrials ? { ruleTrials } : {}),
  keepReduced,
  now: () => Date.now(),
};
// 명령·감사 체인 지표(BAT-355): ops_command_dry_run_unavailable_total, ops_audit_mac_lag_seconds, ops_audit_kms_failover_total. 서비스를 만든 뒤 레지스트리에 붙인다
const commandSignals = new PromCommandSignals();
const commandMetrics = PrometheusCommandMetrics.fromEnv(process.env);
// 진행 불가로 멈춘 회차는 필수 점검까지 통과해야 저절로 연다(ADR-0721)
const noGoRecheck = new NoGoRecheck({
  judgements: new DrizzleJudgementStore(database),
  probe: PrometheusReadinessProbe.fromUrl(process.env[PROMETHEUS_URL_ENV], (NOT_IN_ENV_ENVS as readonly string[]).includes(process.env.PEAKET_ENV ?? '')),
  schedules: saleSchedule,
});
// 보전 표시를 가진 세 서비스(ADR-0586). 주소가 없는 쪽의 걸기·풀기는 503이다
const retentionTargets = new GrpcRetentionTargets({ ...(purchaseGrpcAddr ? { purchaseAddress: purchaseGrpcAddr } : {}), ...(coreGrpcUrl ? { coreAddress: coreGrpcUrl } : {}), ...(ticketGrpcUrl ? { ticketAddress: ticketGrpcUrl } : {}), ...(internalGrpcToken ? { token: internalGrpcToken } : {}) });
const orderTrails = purchaseGrpcAddr ? new GrpcOrderTrails({ address: purchaseGrpcAddr, ...(internalGrpcToken ? { token: internalGrpcToken } : {}) }) : undefined;
const auditSignals = new AuditSignals();
const notificationTemplateSignals = new PromNotificationTemplateSignals();
// 수사기관 자료 추출(F-03-8-ops): 자료 주인 넷 gRPC·접속기록 ClickHouse·제출 파일 S3. local·ci 밖에서 설정이 하나라도 없으면 여기서 시작하지 않는다
// 법정 원본 악성 코드 검사(ADR-0579). 기본은 끔이고, 끄면 올린 원본은 검사 대기에 머문다
const complianceScanner = complianceScannerFromEnv(process.env);
const complianceExtraction = complianceExtractionFromEnv(process.env, {
  clock: systemClock,
  log: { info: (obj, msg) => service.logger.info(obj, msg), warn: (obj, msg) => service.logger.warn(obj, msg) },
});
// 법정 자료 추출 지표(control-tower §16 자료 추출 줄, F-03-8-ops-retry R-3): 뽑기 결과 계수기와, 긁힐 때 DB에서 읽는 APPROVED 머문 건 게이지 셋
// 보안 사고 법정 기한 지표(FR-063, docs/observability.md §5). 경보 security_incident_duty_due_soon·security_incident_duty_breached의 원천이다
const incidentSignals = new PromIncidentSignals(new DrizzleComplianceRecords(database), { onError: (err: unknown) => service.logger.warn({ err }, '보안 사고 법정 기한 지표를 읽지 못했다') });
const dataRequestSignals = new PromDataRequestSignals(new DrizzleComplianceRecords(database), { onError: (err: unknown) => service.logger.warn({ err }, '법정 자료 추출 지표를 읽지 못했다') });
// 15시 지급 만료의 밀림 지표(settlement §11, ADR-0452): 긁힐 때 만료 시도 원장에서 읽는 게이지 둘. 경보 payout_expiry_attempt_stuck이 읽는다
const payoutExpirySignals = new PromPayoutExpirySignals(new DrizzleExpiryLedger(database), { onError: (err: unknown) => service.logger.warn({ err }, '지급 만료 밀림 지표를 읽지 못했다') });
// 관제 공연 리포트(F-04-21-close, analytics §8.2): 분석 ClickHouse dbt gold 원천·리포트 버킷 S3 저장소. 없으면 local·ci는 메모리, 그 밖은 503·작업 끔
const eventReports = reportsFromEnv(process.env);
// 분석 도우미(F-04-29, ADR-0669). 접속 키가 없으면 AI만 꺼지고, 분석 저장소가 없으면 '아직 켜지 않음'으로 답한다
const analysisAssistant = assistantFromEnv(process.env, { storeErrorText: (code, text) => service.logger.warn({ kind: 'analysis_store_error_text', code, text }, '분석 저장소의 오류 글') });
/** 포스트모템 초안의 회차 이름 */
const eventInfo = coreUrl ? new CoreFraudEventInfo(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 5_000 }), internalToken) : undefined;
const service = await createService({
  name: SERVICE,
  adminAuthz,
  // 파트너 테넌트당 600회/분 공용 가드(BAT-173, D-T50 ⑦). 재인증 Redis가 아니라 `PEAKET_TENANT_REDIS_URL`의 세션·캐시 Redis다(RV-01)
  ...(tenantRedis ? { tenantRateLimit: { redis: tenantRedis } } : {}),
  module: AppModule.register({
    database,
    partnerDatabase,
    executor,
    ...(analysisAssistant ? { analysisAssistant } : {}),
    ...(priority ? { priority } : {}),
    ...(scannerDevices ? { scannerDevices } : {}),
    ...(payouts ? { payouts } : {}),
    retentionTargets,
    ...(orderTrails ? { orderTrails } : {}),
    approvals,
    adminAccounts: { identity: adminIdentity, ...(reauth ? { reauth } : {}), promoters: promoterDirectory },
    eventCancellations,
    partnerNotices: { ...partnerNoticeDeps, deliveryFailures: partnerNoticeSignals.deliveryFailures },
    compliance: {
      ...(coreUrl ? { core: new HttpCoreCompliance(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 5_000 }), internalToken) } : {}),
      authorityData: complianceExtraction.counter,
      authorityExtractor: complianceExtraction.extractor,
      ...(complianceExtraction.documentBlobs ? { documentBlobs: complianceExtraction.documentBlobs } : {}),
      ...(complianceScanner ? { documentScanner: complianceScanner } : {}),
      extractSignals: dataRequestSignals,
    },
    realtimeTable: realtimeTable.deps,
    ...(eventInfo ? { incidents: { events: { nameOf: async (eventId: string) => (await eventInfo.get(eventId))?.eventName } } } : {}),
    reports: { source: eventReports.source, store: eventReports.store, ...(coreUrl ? { events: saleSchedule } : {}) },
    fanLookup: {
      accounts: fanLookup.accounts,
      orders: fanLookup.orders,
      refunds: fanLookup.refunds,
      tickets: fanLookup.tickets,
      transfers: fanLookup.transfers,
      queue: fanLookup.queue,
      cases: fanLookup.cases,
      signals: fanLookupSignals,
      ...(tenantRedis ? { unmaskDaily: new RedisUnmaskDailyCounter(tenantRedis) } : {}),
    },
    investigations,
    botReview: {
      source: botReviewSource.source,
      ...(coreUrl ? { events: saleSchedule } : {}),
      ...(botReviewLabels ? { labels: botReviewLabels } : {}),
      signals: botReviewSignals,
      accountRef: (accountId: string) => botReviewActorRef.ref(accountId),
    },
    noticeTemplates: { signals: notificationTemplateSignals },
    onCommandEvent: (h) => (commandEvents = h),
    commandExtras: { ...(commandMetrics ? { metrics: commandMetrics } : {}), pauseRelease: { ...(commandMetrics ? { metrics: commandMetrics } : {}), noGo: noGoRecheck }, signals: commandSignals, pgAssignment, ...(saleReopen ? { saleReopen } : {}), ...(wafIpSets ? { blockIpSets: wafIpSets } : {}), ...(edgePorts ? { edge: edgePorts } : {}), dryRunSources: { ADMISSION_TARGET: previewSource, KILL_SWITCH: previewSource }, settingsApply: { probe: settingsProbeFromEnv(process.env), store: new DrizzleApplyChecks(database), alerts: new DrizzleOpsAlertStore(database) }, ...(coreUrl ? { onsaleSchedule: { source: new HttpOnsaleScheduleSource({ baseUrl: coreUrl, token: process.env.PEAKET_INTERNAL_TOKEN }) } } : {}), control: { fanout: controlFanout, deliveries: new DrizzleControlDeliveries(database), ...(pgSwitchResolver ? { pgSwitch: pgSwitchResolver } : {}), simulatorPg: ['local', 'ci'].includes(process.env.PEAKET_ENV ?? '') } },
    auditSignals,
    calendar: caseCalendar,
    caseSignals,
    csAppeals: {
      ...(csAppealPorts.appeals ? { appeals: csAppealPorts.appeals } : {}),
      ...(csAppealPorts.labels ? { labels: csAppealPorts.labels } : {}),
      ...(csAppealPorts.evidence ? { evidence: csAppealPorts.evidence } : {}),
      ...(csAppealPorts.holds ? { holds: csAppealPorts.holds } : {}),
      ...(csAppealPorts.notices ? { notices: csAppealPorts.notices } : {}),
      signals: csDispatchSignals,
    },
    ...(merchReturns ? { merchReturns } : {}),
    ...(paymentUrl ? { statementDisputes: new HttpStatementDisputes(createExternalHttpClient({ provider: 'payment-svc', baseUrl: paymentUrl, timeoutCapMs: 3_000 }), internalToken) } : {}),
    ...(gateFlagReviews ? { gateFlagReviews, overrideReviews: gateFlagReviews } : {}),
    ...(purchaseUrl ? { boxOfficeClaims: new HttpBoxOfficeClaims(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 8_000 }), internalToken) } : {}),
    ...(purchaseUrl ? { ticketReissue: new HttpTicketIssueRequeue(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 3_000 }), internalToken) } : {}),
  }),
});
// Alertmanager 경보 받는 길(F-01-11-s5, ADR-0447): 전용 웹훅 포트와 경보 기록 표·목록 동기화.
// 지표 두 개는 서비스를 만든 뒤 레지스트리에 붙이고 같은 어댑터의 포트를 조립에 넘긴다(시작 때 0 시계열).
const onsaleWindowGauge = new PromOnsaleWindowGauge();
onsaleWindowGauge.register(service.metrics.registry);
const onsaleWindow = onsaleWindowFromEnv(process.env, { gauge: onsaleWindowGauge, now: () => Date.now() });
for (const warning of onsaleWindow.warnings) service.logger.warn({ event: 'onsale-wiring' }, warning);
// 시작 파일의 60초 타이머 수를 세는 기존 시험(R-T41 ③)과 부딪히지 않게, 첫 시작은 준비가 끝난 한 주기(60초) 뒤에 건다.
// 그 뒤에는 OnsaleWindowRefresher가 60초마다 core를 읽는다(게이지가 없던 처음 1분은 규칙이 or vector(0)으로 0으로 본다)
const onsaleWindowStart = onsaleWindow.refresher
  ? setTimeout(() => onsaleWindow.refresher?.start(ONSALE_WINDOW_TICK_MS), ONSALE_WINDOW_TICK_MS)
  : undefined;
onsaleWindowStart?.unref?.();
const alertSignals = new PromAlertSignals();
alertSignals.register(service.metrics.registry);
const alertRecords = new DrizzleAlertRecordStore(database);
const alertmanager = alertmanagerFromEnv(process.env, { store: alertRecords, runbookMissing: alertSignals.runbookMissing, syncFailures: alertSignals.syncFailures, now: () => Date.now() });
for (const warning of alertmanager.warnings) service.logger.warn({ event: 'alertmanager-wiring' }, warning);
if (!alertmanager.webhookListen) service.logger.warn({ event: 'alertmanager-wiring' }, 'PEAKET_ALERT_WEBHOOK_PORT·PEAKET_ALERT_WEBHOOK_TOKEN·PEAKET_ALERTMANAGER_URL이 없어 경보 웹훅 리스너를 열지 않는다(local·ci만)');
const alertWebhook = alertmanager.webhook && alertmanager.webhookListen
  ? await startAlertWebhookListener({
      port: alertmanager.webhook.port,
      token: alertmanager.webhook.token,
      tokenRequired: alertmanager.webhook.tokenRequired,
      receive: new ReceiveAlertmanagerWebhook({ store: alertRecords, links: alertmanager.links, runbookMissing: alertSignals.runbookMissing, now: () => Date.now() }),
      logger: service.logger,
    })
  : undefined;
alertmanager.sync?.start(ALERT_SYNC_INTERVAL_MS);
eventCancellationSignals.register(service.metrics.registry);
partnerNoticeSignals.register(service.metrics.registry);
botReviewSignals.register(service.metrics.registry);
commandSignals.register(service.metrics.registry);
auditSignals.register(service.metrics.registry);
caseSignals.register(service.metrics.registry);
fanLookupSignals.register(service.metrics.registry);
accessReviewSignals.register(service.metrics.registry);
realtimeTable.signals.register(service.metrics.registry);
realtimeTable.deps.board.setLog(service.logger);
for (const warning of realtimeTable.warnings) service.logger.warn({}, warning);
for (const warning of fanLookup.warnings) service.logger.warn({}, warning);
for (const warning of fraudGraph.warnings) service.logger.warn({}, warning);
csDispatchSignals.register(service.metrics.registry);
restrictionDispatchSignals.register(service.metrics.registry);
notificationTemplateSignals.register(service.metrics.registry);
dataRequestSignals.register(service.metrics.registry);
incidentSignals.register(service.metrics.registry);
payoutExpirySignals.register(service.metrics.registry);
if (csAppealPorts.missing.length > 0) {
  service.logger.warn({ missing: csAppealPorts.missing }, '추가 검증 이의 처리 주소가 없어 그 보낼 호출을 NOT_CONFIGURED로 쌓아 둔다(local·ci·demo만 허락한다)');
}
if (!caseCalendar.fromFile) service.logger.warn({}, 'PEAKET_HOLIDAY_CALENDAR_FILE이 없어 CS 처리함 기한을 주말만 빼고 센다(local·ci만 허락한다)');
if (botReviewSource.warning) service.logger.warn({}, botReviewSource.warning);
if (!botReviewLabels) service.logger.warn({}, 'PEAKET_TRUST_GRPC_URL이 없어 표본 판정 HUMAN·BOT이 503 bot-review-label-unavailable이다(UNDECIDED는 기록된다)');
if (!partnerRoleChecked) service.logger.warn({}, 'PEAKET_PARTNER_DATABASE_URL이 없어 파트너 회차 취소 경로가 관제 DB 풀을 함께 쓴다(local·ci만, 행 보안은 앱 대조만 남는다)');
if (!purchaseGrpcAddr) service.logger.warn({}, 'PEAKET_PURCHASE_GRPC_ADDR이 없어 회차 취소 환불 gRPC를 쓰지 않는다(내부 HTTP 호환 경로)');
if (!purchaseUrl && !purchaseGrpcAddr) service.logger.warn({}, 'PEAKET_PURCHASE_HTTP_URL·PEAKET_PURCHASE_GRPC_ADDR이 없어 EVENT_CANCEL 실행을 하지 않는다');
if (!coreUrl) service.logger.warn({}, 'PEAKET_CORE_HTTP_URL이 없어 SCALE_CHANGE 실행을 하지 않는다');
if (!coreGrpcUrl) service.logger.warn({}, 'PEAKET_CORE_GRPC_URL이 없어 core 화면용 사본(sup:rst·sup:far)을 보내지 않는다');
if (complianceExtraction.missing.length > 0) service.logger.warn({ missing: complianceExtraction.missing }, '수사기관 자료 추출 원천·제출 파일 저장소 설정이 없어 그 항목의 셈·뽑기가 실패하고 승인은 APPROVED에 남는다(local·ci만 허락한다)');
if (!wafIpSets) service.logger.warn({}, 'PEAKET_WAF_IPSET_V4·PEAKET_WAF_IPSET_V6이 없어 만료가 지난 명령 4를 AUTO_EXPIRED로 적지 않는다(ACKED 그대로)');
if (!entryMode) service.logger.warn({}, 'PEAKET_ENTRY_MODE_WRITER_FUNCTION이 없어 명령 6 ENTRY_DEGRADED가 엣지에 닿지 않는다(local·ci는 메모리에만 적고, 그 밖은 target-not-wired)');
if (!edgePorts || !('waf' in edgePorts)) service.logger.warn({}, 'local·ci가 아니라서 명령 4 WAF 전송과 명령 6 CloudFront 설정 포트를 잇지 않았다(실제 어댑터는 F-09-4 미실행, 실행은 target-not-wired)');
if (!coreUrl || !pgAssignmentCheck) service.logger.warn({}, 'PEAKET_CORE_HTTP_URL·PEAKET_PAYMENT_GRPC_ADDR이 없어 명령 12(PG_ASSIGN) 미리보기·접수·실행이 503이다');
if (!purchaseUrl || !queueUrl) service.logger.warn({}, 'PEAKET_PURCHASE_HTTP_URL·PEAKET_QUEUE_HTTP_URL이 없어 SALE_STOP·SALE_RESUME 실행을 하지 않는다');
if (!priority) service.logger.warn({}, 'PEAKET_PURCHASE_HTTP_URL·PEAKET_QUEUE_HTTP_URL이 없어 우선 구매 권리 발급·회수를 열지 않는다');
if (!scannerDevices) service.logger.warn({}, 'PEAKET_TICKET_GRPC_URL이 없어 관제 스캐너 기기 경로(/v1/ops/scanner-devices)를 열지 않는다');
if (!cancellationDeps.owners) service.logger.warn({}, 'PEAKET_CORE_HTTP_URL이 없어 파트너 회차 취소 요청·상태가 503 authz-unavailable이다');
if (!cancellationDeps.stopper) service.logger.warn({}, '판매 중지 집행 길(purchase·queue HTTP 또는 제어 gRPC)이 없어 회차 취소 확정이 503 sale-stop-unavailable이다');
if (!cancellationDeps.reader) service.logger.warn({}, 'PEAKET_PURCHASE_GRPC_ADDR이 없어 회차 취소 판정 미리보기가 503 event-refund-unavailable이다');
if (!reauth) service.logger.warn({}, 'PEAKET_IDENTITY_JWKS_URL이 없어 회차 취소 요청·확정이 503 reauth-unavailable이다');
for (const warning of reauthStartup.warnings) service.logger.warn({}, warning);
if (coreEventStatusWarning) service.logger.warn({}, coreEventStatusWarning);
if (controlTargets.missing.length > 0) service.logger.warn({ services: controlTargets.missing }, '제어 gRPC 받는 쪽 주소 설정(PEAKET_<서비스>_CONTROL_GRPC_ADDRS)이 없어 그 받는 쪽으로 가는 명령이 ack 시한에 FAILED다(local·ci만)');
// 종료 세션 목록(ADR-0333 결정 2): 듣기 전에 두 제어 토픽을 읽기 시작한다(다 읽어야 /ready 200). 브로커가 없으면 local·ci만 경고로 끄고 그 밖은 여기서 시작에 실패한다
const controlSync = startServiceControlSync(service, process.env);
await service.listen();
// 알림 템플릿 15분 [가정] 정합(ADR-0391 결정 7): ACTIVE·SUBMITTED 판의 제공자 상태를 다시 읽는다. 한 바퀴 실패는 다음 바퀴가 잇는다
const notificationTemplateReconcile = service.app ? new NotificationTemplateReconcileJob(service.app.get(NotificationTemplates), service.logger) : undefined;
notificationTemplateReconcile?.start();
// core 회차 상태 반영 다시 하기(1분 [가정], BAT-420-rest GAT-110, R-T41 ③)와 판정 알림 보내기(1분 [가정], ADR-0517 결정 3).
// 둘 다 잡기 뒤 미루기(SKIP LOCKED)라 파드 여럿이 함께 돌려도 한 요청은 한쪽만 부른다. 한 고리가 늦거나 실패해도 다른 고리가 돌게 저마다 부른다
const coreApplyTimer = cancellationDeps.core
  ? setInterval(() => {
      const cancellations = service.app.get(EventCancellations);
      void cancellations
        .retryDecisionNotices()
        .catch((err: unknown) => service.logger.warn({ event: 'event-cancellation-notice-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '판정 알림 보내기 한 바퀴가 실패했다'));
      void cancellations
        .retryCoreApply()
        .catch((err: unknown) => service.logger.warn({ event: 'event-cancellation-core-apply-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, 'core 반영 다시 하기 한 바퀴가 실패했다'));
    }, CORE_APPLY_RETRY_MS)
  : undefined;
coreApplyTimer?.unref();
// 일괄 환불 작업의 상태를 요청 행에 옮기기(1분 [가정], docs/planning/03 §2.11 T11~T15). 판 번호 조건부 저장이라 파드 여럿이 함께 돌려도 한쪽만 쓴다. 앞 바퀴가 길어지면 건너뛴다
let refundFollowRound: Promise<unknown> | undefined;
const refundFollowTimer = cancellationDeps.reader
  ? setInterval(() => {
      refundFollowRound ??= service.app
        .get(EventCancellations)
        .followRefundJobs()
        .catch((err: unknown) => service.logger.warn({ event: 'event-cancellation-refund-follow-failed', err: err instanceof Error ? err.name : 'unknown' }, '일괄 환불 상태 옮기기 한 바퀴가 실패했다'))
        .finally(() => {
          refundFollowRound = undefined;
        });
    }, 60_000)
  : undefined;
refundFollowTimer?.unref();
// 파트너 긴급 공지 넘기기(5초 [가정], ADR-0518 결정 1). 잡기 뒤 미루기(SKIP LOCKED)라 앞 바퀴가 늦거나 파드 여럿이 함께 돌려도 한 공지는 한쪽만 보낸다
const partnerNoticeTimer = partnerNoticeDeps.sender
  ? setInterval(() => {
      void service.app
        .get(PartnerNotices)
        .deliverDue()
        .catch((err: unknown) => service.logger.warn({ event: 'partner-notice-delivery-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '긴급 공지 넘기기 한 바퀴가 실패했다'));
    }, PARTNER_NOTICE_ROUND_MS)
  : undefined;
partnerNoticeTimer?.unref();
// 부정 예매 조치 정비(1분 [가정], F-04-13): 승인 기한 만료·마감 알림·이의 창이 지난 사건 닫기
const fraudActionSweep = service.app ? startFraudActionSweep({ actions: service.app.get(FraudActions), intervalMs: 60_000 }) : undefined;
// 소명 사본 다시 보내기와 전달 확인(1분 [가정], ADR-0558). 앞 바퀴가 길어지면 건너뛴다
let fraudCopyRound: Promise<unknown> | undefined;
const fraudCopyTimer = fraudCopies
  ? setInterval(() => {
      fraudCopyRound ??= fraudCopies
        .run()
        .catch((err: unknown) => service.logger.warn({ event: 'fraud-appeal-copy-round-failed', err: err instanceof Error ? err.name : 'unknown' }, '소명 사본 바퀴가 실패했다'))
        .finally(() => {
          fraudCopyRound = undefined;
        });
    }, 60_000)
  : undefined;
fraudCopyTimer?.unref();
// 예매 제한 집행 사본 다시 보내기(10분 [가정], Q-T59 ⑤): 장애 전환으로 q:rst·s:rst가 사라져도 ACTIVE 제한을 다시 세운다
const restrictionResend = service.app ? new RestrictionResendJob(service.app.get(FraudActions), service.logger) : undefined;
restrictionResend?.start();
// 예매 제한 보낼 사본 작업 워커(10초 [가정], ADR-0415): 승인 실행이 바로 보내지 못한 queue·purchase 사본을 DB에 남은 행대로 다시 보낸다
const restrictionDispatchJob = service.app ? new RestrictionDispatchJob(service.app.get(FraudActions), service.logger) : undefined;
restrictionDispatchJob?.start();
// 수요 예측 다시 계산(1분 [가정], ADR-0416): 오픈 30분 안 회차의 T_MINUS_30, 09:00 KST 뒤 오픈 전 회차의 DAILY 줄을 남긴다
for (const w of demandForecastWiringFromEnv(process.env).warnings) service.logger.warn({ event: 'demand-forecast-wiring' }, w);
const demandForecastJob = service.app ? new DemandForecastJob(service.app.get(DemandForecasts), service.logger) : undefined;
demandForecastJob?.start();
// 공연 리포트 생성(1분 [가정], analytics §8.2 '생성 작업'): 마감이 끝난 단계의 판을 리포트 버킷에 만든다. 설정이 없는 staging·prod·demo는 켜지 않는다
for (const w of eventReports.warnings) service.logger.warn({ event: 'event-report-wiring' }, w);
const eventReportJob = eventReports.generate && service.app ? new EventReportGenerateJob(service.app.get(GenerateEventReports), service.logger) : undefined;
eventReportJob?.start();
// 인시던트 선언 경보(15초 [가정], ADR-0704): 증거 수집기가 받는 IncidentDeclared를 Alertmanager에 보낸다. 주소가 없으면(local) 보내지 않고 선언만 남는다
const alertmanagerUrl = process.env.PEAKET_ALERTMANAGER_URL?.trim();
const incidentAlarmJob = alertmanagerUrl ? new IncidentAlarmJob(new SendIncidentAlarms(new DrizzleIncidentStore(database, systemClock), new AlertmanagerIncidentAlarm({ baseUrl: alertmanagerUrl }), () => Date.now()), service.logger) : undefined;
incidentAlarmJob?.start();
// 퍼널 기준선 게이지(60초 [가정], OPS-140): 오픈 창 안 회차마다 같은 규모 골드 중앙값을 funnel_baseline_ratio로 낸다. 처리량 급감 경보가 읽는다
const funnelBaselineGauge = new PromBaselineGauge();
funnelBaselineGauge.register(service.metrics.registry);
const funnelBaseline = funnelBaselineFromEnv(process.env, { gauge: funnelBaselineGauge });
for (const w of funnelBaseline.warnings) service.logger.warn({ event: 'funnel-baseline-wiring' }, w);
funnelBaseline.refresher?.start(FUNNEL_BASELINE_TICK_MS);
const evidenceSweep = evidence
  ? startEvidenceSweep({
      evidence: service.app.get(EvidenceBundles),
      posts: service.app.get(ExternalPosts),
      intervalMs: 60_000,
    })
  : undefined;
// F-04-12 하루 기록 검증(24시간 [가정], FX-T12 ㉑). 열린 사건이 있는 회차의 마지막 판만 다시 계산해 SEV2·내보내기 차단을 남긴다.
const snapshotVerifySweep = startSnapshotVerificationSweep({
  verify: service.app.get(VerifyDailySnapshots),
  onError: (err: unknown) => service.logger.warn({ err }, 'fraud snapshot verification tick failed'),
});
// 사건에 이어지지 않은 후보 묶음과 사건이 없는 회차의 고정 기록을 조사 원천과 같은 때에 지운다(1시간 [가정], docs/data.md §6)
const fraudEventRetention = coreUrl
  ? new FraudEventRetentionJob({ store: new FraudRetention(database, systemClock), schedule: saleSchedule, keepMs: eventRecordKeepMs(keepReduced), clock: systemClock, logger: service.logger, registry: service.metrics.registry })
  : undefined;
fraudEventRetention?.start();
// 조사 기록을 지우기 7일 전에 관제 경보 목록에 알린다(1시간 [가정], ADR-0700)
const sourceExpiryNotice = coreUrl
  ? startSourceExpiryNotice({
      notice: new SourceExpiryNotice({ store: investigationStore, schedule: saleSchedule, alerts: fraudAlerts, keepReduced, now: () => Date.now() }),
      onError: (err: unknown) => service.logger.warn({ err }, '조사 기록 보존 끝 안내를 맞추지 못했다'),
    })
  : undefined;
// F-04-19 후보 계산 스케줄러(1시간 [가정]): T+60분 첫 판, 판매 종료까지 판 더하기, 판매 종료 뒤 중단.
// 실행기 실패의 자동 재시도 3회는 FraudClusterRunService가 한다. CLI·core 회차 원천이 모두 있을 때만 켠다(T4 실제 ClickHouse).
const fraudClusterFreezer = invForensics.freezer;
const fraudClusterWindows = invForensics.windows;
const fraudClusterRuleVersion = invForensics.ruleVersion;
const fraudClusterScheduler =
  service.app && fraudClusterFreezer && fraudClusterWindows && fraudClusterRuleVersion
    ? new FraudClusterScheduler({
        store: investigationStore,
        freezer: fraudClusterFreezer,
        runs: service.app.get(FraudClusterRunService),
        windows: fraudClusterWindows,
        now: () => Date.now(),
        alerts: fraudAlerts,
        ruleVersion: fraudClusterRuleVersion,
        onError: (err: unknown) => service.logger.warn({ err }, 'fraud cluster schedule tick failed'),
      })
    : undefined;
const fraudClusterSweep = fraudClusterScheduler
  ? startFraudClusterCandidateSweep({
      scheduler: fraudClusterScheduler,
      onError: (err: unknown) => service.logger.warn({ err }, 'fraud cluster schedule tick failed'),
    })
  : undefined;
// 접수한 규칙 돌려 보기를 하나씩 계산한다. 정식 후보 계산이 도는 동안은 시작하지 않는다(ADR-0701)
const ruleTrialSweep = ruleTrials?.enabled
  ? startRuleTrialSweep({
      worker: new RuleTrialWorker({ trials: ruleTrials.store, store: investigationStore, schedule: saleSchedule, runner: ruleTrials.runner, keepReduced, now: () => Date.now(), events: investigations.events, candidateRunBusy: () => fraudClusterScheduler?.busy ?? false }),
      onError: (err: unknown) => service.logger.warn({ err }, '규칙 돌려 보기를 계산하지 못했다'),
    })
  : undefined;

// 명령 요청·결과 사건 소비자(ops.command-events, BAT-465 R-584). HTTP 수신기와 같은 처리기를 쓴다.
// 승인 수명주기 실제 포트와 5분 tick(IR-01·IR-02): 시작 조립이 끝난 뒤 로거·알림을 꽂는다.
// F-06-3-notice: 판매자 지급 연기는 core-svc 내부 입구로 넘기고, 관제 경보는 ops_alert에 연다.
const approvalLifecycle = service.app.get(ApprovalLifecycle);
// 양도 회수 예고·소명·결과(ADR-0623). 주소가 없으면(local·ci) 예고 없이 요청 + 1일만 본다
const reclaimNotices = coreGrpcUrl ? new GrpcReclaimNotices({ address: coreGrpcUrl, ...(internalToken ? { internalToken } : {}) }) : undefined;
if (!reclaimNotices) service.logger.warn({ kind: 'reclaim-notice-wiring' }, 'PEAKET_CORE_GRPC_URL이 없어 양도 회수 예고와 소명이 꺼져 있다');
approvalLifecycle.configure({
  notifier: new HttpPartnerNoticeNotifier(
    coreUrl ? createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 3_000 }) : undefined,
    process.env.PEAKET_INTERNAL_TOKEN,
    new LogApprovalNotifier(service.logger),
    service.logger,
  ),
  alerts: new OpsAlertEscalations(new DrizzleOpsAlertStore(database)),
  ...(reclaimNotices ? { reclaimNotices } : {}),
  log: service.logger,
});
const approvalTick = new ApprovalTickJob(approvalLifecycle, service.logger);
approvalTick.start();
// 접속기록 하루 탐지(FR-064, OPS-275, ADR-0405 결정 5): 배포는 CronJob(deploy/jobs/access-review.yaml)이 돌리고
// PEAKET_ACCESS_REVIEW_RUNNER=cronjob이면 앱 안 타이머를 켜지 않는다. local·ci는 앱 안 하루 1회 타이머다(겹쳐도 멱등).
const accessReviewRunner = accessReviewRunnerFromEnv(process.env);
const accessReviewSweep =
  accessReviewRunner === 'IN_PROCESS'
    ? new AccessReviewSweepJob({
        access: new DrizzleAdminDataAccessStore(database),
        records: new DrizzleComplianceRecords(database),
        reviewers: new IdentityAccessReviewers(adminIdentity),
        policy: accessReviewPolicyFromEnv(process.env),
        evidence: accessReviewStore,
        runs: accessReviewStore,
        runner: 'IN_PROCESS',
        logger: service.logger,
      })
    : undefined;
accessReviewSweep?.start();
// 닿지 못한 보전 표시를 다시 보내고 1년 [가정]이 지난 표시를 알린다(1분 [가정], ADR-0586)
const retentionHoldSync = new RetentionHoldSyncJob(service.app.get(RetentionHolds), service.logger);
retentionHoldSync.start();
// 법정 자료 다시 뽑기(5분 [가정], control-tower §9 P7, F-03-8-ops-retry R-1·R-2): 뽑기가 실패해 APPROVED에 남은 건을 같은 승인으로 다시 뽑는다.
// 모든 파드가 돌고 판 번호 선점이 겹침을 막는다. 자료 원천이 하나도 없으면(local·ci 설정 없음) 켜지 않는다
const complianceDocumentScan = complianceScanner ? new ComplianceDocumentScanJob(service.app.get(ComplianceDocuments), service.logger) : undefined;
complianceDocumentScan?.start();
if (!complianceDocumentScan) service.logger.warn({}, 'PEAKET_COMPLIANCE_SCANNER가 꺼져 있어 기관이 보낸 원본은 검사 대기에 머물고 내려받을 수 없다');
const dataRequestExtractRetry = complianceExtraction.hasSources ? new DataRequestExtractRetryJob(service.app.get(DataRequests), service.logger) : undefined;
dataRequestExtractRetry?.start();
if (!dataRequestExtractRetry) service.logger.warn({}, '수사기관 자료 원천 설정이 하나도 없어 법정 자료 다시 뽑기 정비 작업을 켜지 않는다(local·ci만 허락한다)');

let consumers: OpsConsumers | undefined;
try {
  const kafka = kafkaConsumersFromEnv(process.env);
  if (!kafka.enabled) {
    service.logger.warn({}, kafka.warning);
  } else if (commandEvents) {
    const erasureCopies = erasureCopiesFromEnv(process.env, () => systemClock.now());
    if (!erasureCopies) service.logger.warn({}, '파기 기록의 불변 사본 자리가 없다. ops DB를 되살리면 기록도 함께 옛날로 돌아간다(local·ci·demo만 허락한다)');
    const pod = (process.env.PEAKET_POD ?? process.env.HOSTNAME ?? 'local').slice(0, 64);
    consumers = startOpsConsumers({
      env: kafka.env,
      brokers: kafka.brokers,
      clientId: `${SERVICE}-${kafka.env}-${pod}`,
      ...(kafka.auth ? { auth: kafka.auth } : {}),
      database,
      handler: commandEvents,
      // CS 처리함 건 요청(support.cases-requested): 내부 HTTP와 같은 처리기(ADR-0364 결정 4)
      cases: service.app.get(ReceiveCaseRequested),
      // 탈퇴한 계정의 예매 제한 기록은 탈퇴한 날부터 3년 뒤 지운다(ADR-0627)
      withdrawn: new FraudRetention(database, systemClock),
      ...(erasureCopies ? { erasureCopies } : {}),
      logger: service.logger,
    });
    consumers.started.catch((err: unknown) => service.logger.error({ err }, 'ops.command-events·support.cases-requested·identity.accounts-withdrawn 소비자 시작 실패'));
  }
} catch (err) {
  // 설정 오류는 시작 실패다(조용히 사건을 잃지 않는다)
  service.logger.error({ err }, 'Kafka 소비자 설정이 올바르지 않다');
  throw err;
}

process.once('SIGTERM', () => {
  if (coreApplyTimer) clearInterval(coreApplyTimer);
  if (refundFollowTimer) clearInterval(refundFollowTimer);
  if (partnerNoticeTimer) clearInterval(partnerNoticeTimer);
  fraudActionSweep?.stop();
  if (fraudCopyTimer) clearInterval(fraudCopyTimer);
  restrictionResend?.stop();
  restrictionDispatchJob?.stop();
  demandForecastJob?.stop();
  eventReportJob?.stop();
  funnelBaseline.refresher?.stop();
  if (onsaleWindowStart) clearTimeout(onsaleWindowStart);
  onsaleWindow.refresher?.stop();
  notificationTemplateReconcile?.stop();
  snapshotVerifySweep.stop();
  fraudEventRetention?.stop();
  fraudClusterSweep?.stop();
  ruleTrialSweep?.stop();
  sourceExpiryNotice?.stop();
  approvalTick.stop();
  accessReviewSweep?.stop();
  complianceDocumentScan?.stop();
  dataRequestExtractRetry?.stop();
  retentionHoldSync.stop();
  retentionTargets.close();
  orderTrails?.close();
  alertmanager.sync?.stop();
  incidentAlarmJob?.stop();
  void alertWebhook?.close();
  void (async () => {
    try {
      await consumers?.stop();
    } catch (err) {
      service.logger.error({ err }, 'ops.command-events 소비자 종료 실패');
    }
    try {
      await service.close();
    } catch (err) {
      service.logger.error({ err }, 'ops-svc 종료 실패');
    } finally {
      try {
        refunds?.close();
        purchasePriority?.close();
      } catch (err) {
        service.logger.error({ err }, '회차 취소 환불·우선 구매 gRPC 클라이언트 닫기 실패');
      }
      try {
        controlTransport.close();
      } catch (err) {
        service.logger.error({ err }, '제어 gRPC 클라이언트 닫기 실패');
      }
      scannerDevices?.close();
      reclaimNotices?.close();
      appealRecords?.close();
      merchReturns?.close();
      if (investigations.locks instanceof GrpcTransferLocks) investigations.locks.close();
      fraudTickets?.close();
      fraudCancellations?.close();
      fraudRestrictions?.close();
      fraudCopySender?.close();
      if ('close' in fraudLabels && typeof fraudLabels.close === 'function') fraudLabels.close();
      pgAssignmentCheck?.close();
      pgSwitchResolver?.close();
      botReviewLabels?.close();
      complianceExtraction.close();
      csAppealPorts.close();
      adminIdentity.close();
      adminAuthz.close();
      // 종료 세션 목록 소비는 서비스를 닫은 뒤(처리 중인 요청이 끝난 뒤) 끈다
      await controlSync?.close();
      await tenantRedis?.close();
      await reauthRedis?.close();
      if (partnerDatabase !== database) await partnerDatabase.close();
      await database.close();
    }
  })();
});
