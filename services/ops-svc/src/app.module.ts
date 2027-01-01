// 뿌리 모듈: 운영 명령·CS 처리함의 저장소를 DB/메모리로 골라 싣는다.
// DB 조립은 감사 체인 작업자·5분 앵커와 명령 정비 작업을 모듈 수명주기로 켠다(BAT-355). 지표 묶음은 COMMAND_SIGNALS·AUDIT_SIGNALS로 내놓는다.
import { type DynamicModule, Module } from '@nestjs/common';
import { type Database, databaseModule, systemClock } from '@peaket/platform';
import {
  AuditCheckpointService,
  AuditModule,
  DrizzleAdminDataAccessStore,
  DrizzleAuditChain,
  DrizzleAuditLedger,
  DrizzleAuditCheckpointStore,
  DrizzleAuditIntakeStore,
  MemoryAdminDataAccessStore,
  MemoryAuditChain,
  MemoryAuditLedger,
  MemoryAuditCheckpointStore,
  MemoryAuditIntakeStore,
  type AdminDataAccessStore,
  type AuditCheckpointStore,
  type AuditBackgroundOptions,
  type AuditChain,
  type AuditChainReader,
  type AuditMacKey,
  type AuditSignals,
  type MacAnchorStore,
} from './modules/audit/index.js';
import { CommandsModule, type CommandExecutor, type CommandsModuleExtras, type HandleCommandEvent } from './modules/commands/index.js';
import { DrizzleCommandStore, IdentityActiveCommanders, MemoryCommandStore } from './modules/commands/index.js';
import { CasesModule, DrizzleCsCaseStore, IdentityCsAssigneeDirectory, MemoryCsCaseStore, csCaseKit, supportCaseWiringFromEnv, type BusinessCalendar, type CsAppealPorts, type CsAppealStore, type CsCaseKit, type CsCaseSignals, type SupportCaseReplyPort, type TicketIssueRequeue } from './modules/cases/index.js';
import { DrizzleLegalRecordTargets, AuditCompliance, ComplianceModule, type AuthorityDataCounter, type AuthorityExtractor, type ComplianceAudit, type ComplianceCore, type ComplianceDocumentBlobs, type ComplianceDocumentScanner, type ComplianceNoticeStore, type ComplianceRecordsStore, type ComplianceReauth, type DataRequestExtractSignals } from './modules/compliance/index.js';
import {
  AuditNoticeTemplates,
  CommandLedgerNoticeUsage,
  DrizzleNoticeTemplateStore,
  MemoryNoticeTemplateStore,
  NoticeTemplatesModule,
  StoreLobbyBannerTemplates,
  notificationTemplateProviderFromEnv,
  type NoticeTemplateAudit,
  type NoticeTemplateReauth,
  type NoticeTemplateStore,
  type NoticeTemplateUsage,
  type NotificationTemplateProvider,
  type NotificationTemplateSignals,
} from './modules/notice-templates/index.js';
import {
  AuditPartnerNotices,
  DrizzlePartnerNoticeStore,
  MemoryPartnerNoticeStore,
  PartnerNoticesModule,
  type PartnerNoticeAudit,
  type PartnerNoticeEventLookup,
  type PartnerNoticeSender,
  type PartnerNoticeStore,
} from './modules/partner-notices/index.js';
import {
  AuditHomeLayout,
  HomeLayoutModule,
  homeLayoutWiringFromEnv,
  type HomeBannerImageUploader,
  type HomeLayoutAudit,
  type HomeLayoutPublisher,
  type HomeLayoutStore,
} from './modules/home-layout/index.js';
import { AlertsModule, DrizzleAlertHygieneSource, DrizzleAlertRecordStore, DrizzleOpsAlertStore, MemoryAlertRecordStore, MemoryOpsAlertStore, RecordOpsAlert, type AlertRecordHistory, type OpsAlertStore } from './modules/alerts/index.js';
import { CsUndeliveredCases, NotificationDeliveriesModule, type NotificationDeliveryCore, type NotificationUndeliveredCases } from './modules/notification-deliveries/index.js';
import { LiveModule, OpsLiveFeed, widgetSourcesFromEnv, type LiveModuleExtras } from './modules/live/index.js';
import { PriorityModule, type PriorityModuleDeps } from './modules/priority/index.js';
import { ScannerDevicesModule, type TicketScannerDevices } from './modules/scanner-devices/index.js';
import { PayoutsModule, UnavailableApprovalVerifier, type ApprovalReauthVerifier, type PayoutsModuleDeps } from './modules/payouts/index.js';
import { ApprovalsModule, type ApprovalsModuleDeps } from './modules/approvals/index.js';
import { BotReviewModule, DrizzleBotReviewStore, MemoryBotReviewStore, ReportMissedBots, type BotReviewStore, type BotReviewSignals, type BotReviewSource, type TrustLabels } from './modules/bot-review/index.js';
import { RealtimeTableModule, RtWidgetSource, type RealtimeTableModuleDeps } from './modules/realtime-table/index.js';
import {
  AbuseRestrictions,
  BookingRestrictionsModule,
  AppealResults,
  DrizzleBookingRestrictionApprovals,
  DrizzleFraudApprovalStore,
  DrizzleFraudRestrictions,
  EvidenceBundles,
  ExternalPosts,
  FraudActions,
  InvestigationsModule,
  LedgerInvestigationAccess,
  MemoryBookingRestrictionApprovals,
  MemoryFraudApprovalStore,
  MemoryFraudRestrictions,
  requestSource,
  RestrictionDispatch,
  type EvidenceBundlesDeps,
  type InvestigationsModuleDeps,
  type RuleTrialStore,
} from './modules/investigations/index.js';
import { OrderTrailsModule, UnavailableOrderTrails, type OrderTrails } from './modules/order-trails/index.js';
import { DrizzleRetentionHoldStore, MemoryRetentionHoldStore, RetentionHoldsModule, RoutedRetentionTargets, UnavailableRetentionTargets, type RetentionTargets } from './modules/retention-holds/index.js';
import { DrizzleStatisticsLogStore, MemoryStatisticsLogStore, StatisticsLogModule, type StatisticsLogStore } from './modules/statistics-log/index.js';
import { AccessReviewModule, DrizzleAccessReviewStore, MemoryAccessReviewStore, type AccessFindingEvidenceStore } from './modules/access-review/index.js';
import {
  AuditFanAccessLog,
  FanLookupModule,
  unavailableFanLookup,
  type FanAccessLog,
  type FanAccountSource,
  type FanCaseSource,
  type FanLookupSignals,
  type FanOrderSource,
  type FanQueueSource,
  type FanRefundSource,
  type FanTicketSource,
  type FanTransferSource,
} from './modules/fan-lookup/index.js';
import {
  closedCasesOf,
  PartnerReportsModule,
  partnerReportsSourceFromEnv,
  type ClosedFraudCases,
  type PartnerEventOwners,
  type PartnerSalesGoldSource,
} from './modules/partner-reports/index.js';
import { DemandForecastModule, demandForecastWiringFromEnv, type DemandForecastWiring } from './modules/demand-forecast/index.js';
import { MemoryReportSource, MemoryReportStore, type ReportSource, type ReportStore } from './modules/reports/index.js';
import { DrizzleIncidentCommands, DrizzleIncidentStore, Incidents, IncidentsModule, MemoryIncidentStore, RecordedAlerts, StoredIncidentCommands, type EventNames, type IncidentsModuleDeps } from './modules/incidents/index.js';
import type { SaleScheduleSource } from './modules/readiness/index.js';
import { type BoxOfficeClaims, PaperTicketsModule, UnavailableBoxOfficeClaims } from './modules/paper-tickets/index.js';
import { AnalysisAssistantModule, ChainAuditLog, DrizzlePinStore, DrizzleQuestionStore, DrizzleSettingsStore, MemoryPinStore, MemoryQuestionStore, MemorySettingsStore, type AssistantWiring } from './modules/analysis-assistant/index.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { DecisionsModule, PartnerRecommendations, DrizzleDecisionStore, MemoryDecisionStore, ReportTriggerSource, reportDecisionLookup, type DecisionStore, type RuleTrialTriggerSource } from './modules/decisions/index.js';
import type { AdminIdentity, AdminReauth, PromoterDirectory } from './modules/admin-accounts/domain/ports.js';
import {
  CsCaseEventCancellationCases,
  DrizzleEventCancellationStore,
  DrizzlePartnerEventCancellationStore,
  DrizzleSaleSuspensionLookup,
  EventCancellationsModule,
  MemoryEventCancellationStore,
  MemorySaleSuspensionLookup,
  StoreCancelledEventGuard,
  type EventCancellationCases,
  type EventCancellationReauth,
  type EventCancellationStore,
  type EventOwnerLookup,
  type EventRefundReader,
  type EventRefundStarter,
  type PgCircuitReader,
  type EventSaleStopper,
  type PartnerEventCancellationStore,
  type SaleSuspensionLookup,
} from './modules/event-cancellations/index.js';

interface CommonWiring {
  readonly executor?: CommandExecutor;
  /**
   * 감사 체인 작업자·빈 행 경보·5분 앵커와 명령 정비 작업의 타이머(BAT-355, ADR-0340·0341). DB 조립은 기본으로 켠다.
   * false면 타이머를 켜지 않는다(감사 체인 키·앵커 설정 검사는 한다). 시험은 간격을 바꿔 넣을 수 있다
   */
  readonly background?: false | { readonly audit?: Partial<Omit<AuditBackgroundOptions, 'enabled'>>; readonly maintenanceMs?: number; readonly csCaseDeadlineMs?: number; readonly csCaseDispatchMs?: number };
  /**
   * 추가 검증 이의 처리 포트(F-06-7): queue-svc VerificationAppealService·trust-svc ApplyLabel·GetVerdictEvidence·identity-svc SetAccountHold 클라이언트와 지표.
   * 시작 조립(cs-appeal-wiring.ts)이 주소마다 채운다. 없는 칸은 보낼 호출이 NOT_CONFIGURED로 쌓인다.
   * 보낼 호출 배경 작업(10초 [가정])은 DB 조립에서 background가 켜지면 돌고, 메모리 조립은 background를 주었을 때만 돈다(시험)
   */
  readonly csAppeals?: CsAppealPorts;
  /** CS 처리함 영업일 달력(F-06-2 ADR-0364 결정 1). 시작 조립이 공휴일 파일로 만든다. 없으면 주말만 뺀다 */
  readonly calendar?: BusinessCalendar;
  /** CS '다시 발권'(F-06-3 T2) purchase 내부 HTTP. 없으면 그 경로가 503이다 */
  readonly ticketReissue?: TicketIssueRequeue;
  /** 종이 표 접수(purchase-svc 매표소 내부 HTTP, ADR-0691). 없으면 그 경로가 503이다 */
  readonly boxOfficeClaims?: BoxOfficeClaims;
  /** 현장 확인 건의 대조 자료(ticket-svc gRPC, GAT-310). 없으면 상세는 '읽지 못함'이고 남용 표시로 넘기기가 503이다 */
  readonly gateFlagReviews?: import('./modules/cases/index.js').GateFlagReviews;
  /** 예외 통과의 사후 검토 결과를 적는 곳(ticket-svc gRPC). 없으면 그 건의 해결이 503이다 */
  readonly overrideReviews?: import('./modules/cases/index.js').OverrideReviews;
  /** 굿즈 반품(core-svc gRPC, ADR-0628) */
  readonly merchReturns?: import('./modules/cases/index.js').MerchReturnsPort;
  /** 정산 이의 건의 정산서와 이의(payment-svc 내부 HTTP). 없으면 상세는 '읽지 못함'이다 */
  readonly statementDisputes?: import('./modules/cases/index.js').StatementDisputes;
  /** 문의 답변·진행 경과(F-06-5) core-svc SupportCaseService.AddInquiryReply. 없으면 PEAKET_CORE_GRPC_URL로 만든다 */
  readonly supportCases?: SupportCaseReplyPort;
  /** CS 처리함 건 지표(main.ts가 서비스 레지스트리에 붙인다) */
  readonly caseSignals?: CsCaseSignals;
  /** 감사 체인 키·앵커 저장소·환경 값을 넘긴다(시험). 없으면 process.env로 고른다(local·ci·demo 밖에서 키 ID·넘길 리전·버킷이 없으면 시작하지 않는다) */
  readonly auditMac?: { readonly key?: AuditMacKey; readonly anchors?: MacAnchorStore; readonly env?: Record<string, string | undefined> };
  /** 감사 체인 지표 묶음(시작 조립이 서비스 레지스트리에 붙인다). 없으면 모듈이 만든다 */
  readonly auditSignals?: AuditSignals;
  /** dry-run 센 값 원천·명령 4 보호 대역 목록(시험·BAT-365), 명령 12 온세일 윈도우·하위 결제사 판정 원천(BAT-360, 시작 조립이 core HTTP·payment gRPC로 채운다) */
  readonly commandExtras?: Pick<CommandsModuleExtras, 'dryRunSources' | 'protectedRanges' | 'signals' | 'pgAssignment' | 'saleReopen' | 'postReviews' | 'blockIpSets' | 'opsEvents' | 'control' | 'settingsApply' | 'onsaleSchedule' | 'metrics' | 'pauseRelease'>;
  /** 우선 구매 권리 발급·회수(GAT-135). 없으면 그 경로를 열지 않는다 */
  readonly priority?: PriorityModuleDeps;
  /** 시험에서 체크포인트 시각을 고정한다. 없으면 Date.now */
  readonly nowMs?: number;
  /** Kafka 소비자(ops.command-events)가 쓸 처리기(BAT-465 R-584). HTTP 수신기와 같은 객체다 */
  readonly onCommandEvent?: (h: HandleCommandEvent) => void;
  /** 메모리 조립의 감사 체크포인트 저장소(시험이 게시 작업과 같은 행을 나눠 본다, BAT-360). 없으면 새로 만든다. API 프로세스는 서명 키를 갖지 않는다(ADR-0348 결정 1) */
  readonly auditCheckpoints?: AuditCheckpointStore;
  /** ticket-svc ScannerDeviceService gRPC 클라이언트(BAT-450). 없으면 관제 기기 경로를 열지 않는다 */
  readonly scannerDevices?: TicketScannerDevices;
  /** 시험에서 감사 체인을 넘겨 기록을 확인한다. 없으면 DB/메모리 체인을 만든다 */
  readonly auditChain?: AuditChain & AuditChainReader;
  /** F-06-9 CS 다시 보내기·알림 미도달 목록: 시험 core 대역·CS 건 연결. 없으면 환경 값(core HTTP)과 기본 CS 건 연결을 쓴다 */
  readonly notificationDeliveries?: {
    readonly core?: NotificationDeliveryCore;
    readonly cases?: NotificationUndeliveredCases;
    readonly reauth?: ApprovalReauthVerifier;
  };
  /** 지급 승인 업무(BAT-610 잔여). 없으면 메모리 저장·503 payment 클라이언트로 조립한다 */
  readonly payouts?: PayoutsModuleDeps;
  /** 계약 조건 변경 승인 업무(BAT-615). 없으면 메모리 저장·메모리 core 대역, 재인증은 닫힌 대역이다 */
  readonly approvals?: ApprovalsModuleDeps;
  /** 법정 조치 모듈(F-07-11): 통보·자료 요청·사고·접속기록 점검의 시험 저장소·core 클라이언트·감사·재인증·파일 저장·추출 원천 */
  readonly compliance?: {
    readonly store?: ComplianceNoticeStore;
    readonly core?: ComplianceCore;
    readonly audit?: ComplianceAudit;
    readonly records?: ComplianceRecordsStore;
    readonly reauth?: ComplianceReauth;
    readonly documentBlobs?: ComplianceDocumentBlobs;
    readonly documentScanner?: ComplianceDocumentScanner;
    readonly authorityData?: AuthorityDataCounter;
    readonly authorityExtractor?: AuthorityExtractor;
    readonly demoMode?: boolean;
    /** 법정 자료 뽑기 결과 신호(main.ts의 PromDataRequestSignals, F-03-8-ops-retry) */
    readonly extractSignals?: DataRequestExtractSignals;
  };
  /**
   * 대기실 공지 템플릿(F-03-5 OPS-410): 시험 저장소·감사·재인증·현재 사용 여부. 없으면 메모리·감사 체인·닫힌 재인증·명령 원장 판정(CommandLedgerNoticeUsage).
   * 메모리 조립은 넘긴(또는 새로 만든) 저장소 하나를 명령 7 승인 템플릿 찾기와 함께 쓴다(ADR-0424)
   */
  readonly noticeTemplates?: {
    readonly store?: NoticeTemplateStore;
    readonly audit?: NoticeTemplateAudit;
    readonly reauth?: NoticeTemplateReauth;
    readonly usage?: NoticeTemplateUsage;
    /** F-06-11 알림 템플릿 제공자(시험). 없으면 운영은 PEAKET_CORE_GRPC_URL, 메모리는 흉내다 */
    readonly provider?: NotificationTemplateProvider;
    /** F-06-11 notify_template_* 지표. 없으면 지표를 세지 않는다 */
    readonly signals?: NotificationTemplateSignals;
  };
  /** 파트너 긴급 공지(F-03-5 OPS-410): 시험 저장소·감사·회차 실재 확인. 없으면 메모리·감사 체인·회차 검사 생략 */
  readonly partnerNotices?: {
    readonly store?: PartnerNoticeStore;
    readonly audit?: PartnerNoticeAudit;
    readonly events?: PartnerNoticeEventLookup;
    /** 공지를 core-svc로 넘기는 부품(partner-notice-wiring.ts, ADR-0518). 없으면 넘기지 않는다 */
    readonly sender?: PartnerNoticeSender;
    /** ops_partner_notice_delivery_failures_total */
    readonly deliveryFailures?: { inc(): void };
  };
  /**
   * 홈 구성(F-03-5 OPS-410): 시험 저장소·감사·core 게시자. 없으면 메모리/DB 저장·감사 체인·게시 건너뜀(로그)을 쓴다.
   * 게시자는 PEAKET_CORE_GRPC_URL이 있을 때 환경 값으로 만들고, 판매 승인·홈 캐시는 core PublishHomeLayout이 함께 처리한다.
   */
  readonly homeLayout?: {
    readonly store?: HomeLayoutStore;
    readonly audit?: HomeLayoutAudit;
    readonly publisher?: HomeLayoutPublisher;
    readonly bannerImages?: HomeBannerImageUploader;
  };
  /** 관리 계정 REST·승인 업무(BAT-045 BOT-152, ADR-0322). identity는 필수이고, reauth가 없으면 쓰기가 503이다 */
  readonly adminAccounts?: {
    readonly identity: AdminIdentity;
    readonly reauth?: AdminReauth;
    /** 파트너사 실재 확인(RV-12). 없으면 확인을 건너뛴다 */
    readonly promoters?: PromoterDirectory;
  };
  /**
   * 봇 표본 검토(BAT-197 BOT-080, FR-049). source가 없으면 진행·배정이 503이고, labels가 없으면 HUMAN·BOT 판정이 503이다.
   * signals는 main.ts가 서비스 레지스트리에 붙인다. accountRef는 처리자의 로그 가명이다.
   */
  readonly botReview?: {
    readonly source?: BotReviewSource;
    readonly events?: SaleScheduleSource;
    readonly labels?: TrustLabels;
    readonly signals?: BotReviewSignals;
    readonly accountRef?: (accountId: string) => string | undefined;
  };
  /** 관제 실시간 표(OPS-160, F-04-1): 0.5초 조회 보드와 파트너 판매 현황 REST. 시작 조립(rt-wiring)이 만든다. 없으면 그 경로를 열지 않는다 */
  readonly realtimeTable?: RealtimeTableModuleDeps;
  /** 보전 표시를 보낼 서비스(ADR-0586). 없으면 걸기·풀기가 503이다 */
  readonly retentionTargets?: RetentionTargets;
  /** 주문 하나가 겪은 일을 읽는 곳(purchase-svc). 없으면 503이다 */
  readonly orderTrails?: OrderTrails;
  /** F-04-12 부정 예매 조사 모듈. identity·audit은 AppModule이 채운다 */
  readonly investigations?: Omit<InvestigationsModuleDeps, 'identity' | 'audit'>;
  /** OPS-210 통계작성 가명정보 처리 기록. 없으면 DB 조립은 Drizzle, 메모리 조립은 메모리 저장소를 만든다. 시험은 저장소를 넘겨 행을 본다 */
  readonly statisticsLog?: { readonly store?: StatisticsLogStore; readonly keyVersion?: string };
  /**
   * F-06-5 팬 조회(SCR-066). 원천 다섯과 열람 기록 저장소. 빈 칸은 503(원천 없음)으로 조립한다.
   * 지금 저장소에는 팬 계정 요약·주문 목록·대기 참여 목록을 주는 내부 계약이 없어 운영 어댑터는 후속이다(계획 F-06-5 §4).
   */
  /** OPS-275 접속기록 이상 건 근거 저장소. 없으면 DB 조립은 Drizzle, 메모리 조립은 메모리 저장소다(시험은 넘겨 행을 본다) */
  readonly accessReview?: { readonly evidence?: AccessFindingEvidenceStore };
  readonly fanLookup?: {
    readonly accounts?: FanAccountSource;
    readonly orders?: FanOrderSource;
    readonly refunds?: FanRefundSource;
    readonly tickets?: FanTicketSource;
    readonly transfers?: FanTransferSource;
    readonly queue?: FanQueueSource;
    readonly cases?: FanCaseSource;
    readonly accessLog?: FanAccessLog;
    readonly signals?: FanLookupSignals;
    /** 가림 열람 하루 상한의 공용 카운터(F-06-5 T2). 없으면 프로세스 메모리로 센다(시험·local) */
    readonly unmaskDaily?: import('./modules/fan-lookup/index.js').UnmaskDailyCounter;
  };
  /**
   * 수요 예측(ADR-0078 결정 1, ADR-0416). 시험은 core 입력·골드 비율·수집·일정·메모리 저장소를 넘긴다.
   * DB 조립에서 주지 않은 칸은 환경 값(PEAKET_CORE_HTTP_URL·PEAKET_ANALYTICS_CLICKHOUSE_URL·PEAKET_ANALYTICS_INTAKE_DIR)으로 채운다.
   */
  readonly demandForecast?: DemandForecastWiring;
  /**
   * SCR-027 파트너 공연 결과·부정 예매 조치(FR-068·FR-074). gold 원천은 시작 조립이 고르고,
   * 소속 확인은 eventCancellations.owners, 끝난 사건은 investigations.store를 기본으로 쓴다.
   * 시험은 source·owners·cases·now를 직접 넘긴다.
   */
  readonly partnerReports?: {
    readonly source?: PartnerSalesGoldSource;
    readonly owners?: PartnerEventOwners;
    readonly cases?: ClosedFraudCases;
    readonly now?: () => number;
  };
  /**
   * F-04-21 관제 공연 리포트(SCR-029 ④). 원천·저장소가 없으면 메모리 어댑터를 쓴다(시험).
   * 운영 조립(main.ts)은 reportsFromEnv로 ClickHouse dbt gold 원천·리포트 버킷 S3 저장소를 넘긴다(F-04-21-close).
   * 같은 저장소를 결정 기록 작성의 계기 판정이 읽는다.
   */
  readonly reports?: { readonly source?: ReportSource; readonly store?: ReportStore; readonly events?: SaleScheduleSource };
  /** 분석 도우미(F-04-29, ADR-0669): 분석 저장소와 AI. 없으면 경로가 '아직 켜지 않음'으로 답한다 */
  readonly analysisAssistant?: AssistantWiring;
  /** 인시던트(C-T34, ADR-0704): 지난 경보와 회차 이름의 원천. 없으면 조립의 기본 저장소를 쓰고 이름 대신 회차 ID를 적는다 */
  readonly incidents?: { readonly alertHistory?: AlertRecordHistory; readonly events?: EventNames };
  /**
   * 회차 취소 요청(BAT-425 GAT-130 잔여, BAT-420 GAT-110). refunds·reauth가 없으면 요청·확정이 503이다.
   * reader(미리보기·진행률)·stopper(판매 멈춤)·owners(파트너 소속)는 시작 조립(event-cancellation-wiring)이 고른다. 없으면 그 경로가 503이다.
   * suspension(판매 중지 확인, ops 명령 기록)·cases(CS '판정 대기' 건)는 주지 않으면 같은 DB/메모리 저장소의 기본을 쓴다.
   */
  readonly eventCancellations?: {
    readonly refunds?: EventRefundStarter;
    readonly reauth?: EventCancellationReauth;
    readonly reader?: EventRefundReader;
    /** payment-svc GET /internal/v1/circuits(재개 조건, F-07-15 I-06) */
    readonly circuits?: PgCircuitReader;
    readonly stopper?: EventSaleStopper;
    readonly owners?: EventOwnerLookup;
    readonly suspension?: SaleSuspensionLookup;
    readonly cases?: EventCancellationCases;
    /** purchase-svc SetEventRefundHold(BAT-420 몫 D, 시작 조립이 purchase gRPC 클라이언트로 채운다). 없으면 CANCEL 요청·판정·확정이 503이다 */
    readonly holds?: import('./modules/event-cancellations/index.js').EventRefundHolds;
    /** 지표 ops_event_cancellation_revert_failures_total(웨이브 끝 리뷰 K4, main.ts가 서비스 레지스트리에 붙인다) */
    readonly revertFailures?: { inc(): void };
    /** core 회차 상태 반영(BAT-420-rest GAT-110, 시작 조립이 PEAKET_CORE_HTTP_URL로 채운다). 없으면 부르지 않는다 */
    readonly core?: import('./modules/event-cancellations/index.js').CoreEventStatus;
    /** 지표 ops_event_cancellation_core_apply_failures_total(main.ts가 서비스 레지스트리에 붙인다) */
    readonly coreApplyFailures?: { inc(): void };
    /** 판정 알림을 core-svc에 보내는 부품(ADR-0517, 시작 조립이 PEAKET_CORE_HTTP_URL로 채운다). 없으면 보내지 않는다 */
    readonly decisionNoticeSender?: import('./modules/event-cancellations/index.js').DecisionNoticeSender;
    /** 지표 ops_event_cancellation_notice_failures_total(main.ts가 서비스 레지스트리에 붙인다) */
    readonly noticeFailures?: { inc(): void };
  };
}

type DatabaseWiring = { database: Database; partnerDatabase?: Database } & CommonWiring;

/** 승인 업무가 함께 쓰는 재인증 검증기. 승인 조립이 먼저이고, 없으면 지급 조립의 것이다 */
const sharedReauthOf = (o: CommonWiring) => o.approvals?.reauth ?? o.payouts?.reauth;

/** 조립의 시계: 시험이 고정한 시각(nowMs)이 먼저다 */
const clockOf = (o: CommonWiring) => (): number => o.nowMs ?? Date.now();

/** 시연 데이터(데모 환경) 표시. 명시한 값이 없으면 PEAKET_ENV=demo일 때만 켠다(스테이징·운영은 꺼진다) */
function complianceDemoModeOf(o: CommonWiring): boolean {
  return o.compliance?.demoMode ?? process.env.PEAKET_ENV?.trim() === 'demo';
}

/** 명령 3·11 사후 검토의 의존(ADR-0349 결정 7): 1인 기간 판정은 관리 계정 identity(넘긴 것이 먼저), 기한 넘김 SEV3는 같은 ops 경보 저장소 */
function postReviewWiring(o: CommonWiring, alerts: OpsAlertStore): NonNullable<CommandsModuleExtras['postReviews']> {
  const commanders = o.commandExtras?.postReviews?.commanders ?? (o.adminAccounts ? new IdentityActiveCommanders(o.adminAccounts.identity) : undefined);
  return { ...(commanders ? { commanders } : {}), alerts: o.commandExtras?.postReviews?.alerts ?? alerts };
}

/** 긴급 공지를 core-svc로 넘기는 부품과 실패 계수기(ADR-0518). 넘긴 것만 싣는다 */
const partnerNoticeDelivery = ({ partnerNotices: p }: CommonWiring) => ({
  ...(p?.sender ? { sender: p.sender } : {}),
  ...(p?.deliveryFailures ? { deliveryFailures: p.deliveryFailures } : {}),
});

/** 회차 취소 모듈의 의존(넘긴 것만 싣고, 판매 중지 확인·판정 대기 건은 기본을 채운다). 파트너 저장소는 DB 조립에서만 넣는다 */
function eventCancellationDeps(
  o: CommonWiring,
  store: EventCancellationStore,
  defaults: { suspension: SaleSuspensionLookup; cases: EventCancellationCases; partnerStore?: PartnerEventCancellationStore },
  audit: AuditChain,
) {
  const e = o.eventCancellations ?? {};
  return {
    store,
    audit,
    ...(defaults.partnerStore ? { partnerStore: defaults.partnerStore } : {}),
    ...(e.revertFailures ? { revertFailures: e.revertFailures } : {}),
    suspension: e.suspension ?? defaults.suspension,
    cases: e.cases ?? defaults.cases,
    ...(e.refunds ? { refunds: e.refunds } : {}),
    ...(e.reauth ? { reauth: e.reauth } : {}),
    ...(e.reader ? { reader: e.reader } : {}),
    ...(e.circuits ? { circuits: e.circuits } : o.payouts?.payments ? { circuits: o.payouts.payments } : {}),
    ...(e.stopper ? { stopper: e.stopper } : {}),
    ...(e.owners ? { owners: e.owners } : {}),
    ...(e.holds ? { holds: e.holds } : {}),
    ...(e.core ? { core: e.core } : {}),
    ...(e.coreApplyFailures ? { coreApplyFailures: e.coreApplyFailures } : {}),
    ...(e.decisionNoticeSender ? { decisionNoticeSender: e.decisionNoticeSender } : {}),
    ...(e.noticeFailures ? { noticeFailures: e.noticeFailures } : {}),
    ...(o.calendar ? { calendar: o.calendar } : {}),
  };
}

/**
 * CS 처리함 모듈 조립(F-06-2): cs_lead 배정 대상은 관리 계정 identity로 확인하고, 기한 알림은 배경 작업이 켜진 조립에서만 돈다.
 * 보낼 호출 배경 작업(F-06-7)은 dispatch가 있을 때만 돈다
 */
function casesModule(o: CommonWiring, kit: CsCaseKit, background: { csCaseDeadlineMs?: number } | undefined, dispatch: { csCaseDispatchMs?: number } | undefined) {
  const supportCases = supportCaseWiringFromEnv(process.env, o.supportCases);
  return CasesModule.register(kit, {
    ...(o.adminAccounts ? { assignees: new IdentityCsAssigneeDirectory(o.adminAccounts.identity) } : {}),
    background: { enabled: background !== undefined, ...(background?.csCaseDeadlineMs !== undefined ? { intervalMs: background.csCaseDeadlineMs } : {}) },
    dispatchBackground: { enabled: dispatch !== undefined, ...(dispatch?.csCaseDispatchMs !== undefined ? { intervalMs: dispatch.csCaseDispatchMs } : {}) },
    ...(supportCases ? { supportCases } : {}),
    ...(o.ticketReissue ? { ticketReissue: o.ticketReissue } : {}),
    ...(o.gateFlagReviews ? { gateFlagReviews: o.gateFlagReviews } : {}),
    ...(o.overrideReviews ? { overrideReviews: o.overrideReviews } : {}),
    ...(o.merchReturns ? { merchReturns: o.merchReturns } : {}),
    ...(o.statementDisputes ? { statementDisputes: o.statementDisputes } : {}),
  });
}

/**
 * F-06-9 CS 다시 보내기·알림 미도달 목록(SCR-045, notify §4.10.1). core는 환경 값(PEAKET_CORE_HTTP_URL)이 없으면 503이다.
 * 재인증은 승인·지급과 같은 검증기(act OPS_COMMAND)를 쓰고, 503일 때 남기는 CS 건은 기존 cases 저장소를 쓴다.
 */
function notificationDeliveriesModule(o: CommonWiring, cases: CsCaseKit, chain: AuditChain & AuditChainReader): DynamicModule {
  const reauth = o.notificationDeliveries?.reauth ?? sharedReauthOf(o);
  return NotificationDeliveriesModule.register({
    ...(o.notificationDeliveries?.core ? { core: o.notificationDeliveries.core } : {}),
    ...(reauth ? { reauth } : {}),
    cases: o.notificationDeliveries?.cases ?? new CsUndeliveredCases(cases.store, o.calendar),
    audit: chain,
  });
}

/** 종이 표 접수(ADR-0691). 재인증은 승인 업무와 같은 검증기를 쓴다 */
function paperTicketsModule(o: CommonWiring, cases: CsCaseKit, audit: AuditChain): DynamicModule {
  return PaperTicketsModule.register({ claims: o.boxOfficeClaims ?? new UnavailableBoxOfficeClaims(), cases: cases.receive, audit, reauth: sharedReauthOf(o) ?? new UnavailableApprovalVerifier(), clock: { ...systemClock, now: clockOf(o) } });
}

/** CS 처리함 부품 한 벌(건 요청 처리기·기한 알림·실패한 승인 업무의 건·이의 보낼 호출·답변 감사) */
function caseKitOf(o: CommonWiring, store: import('./modules/cases/index.js').CsCaseStore & CsAppealStore & import('./modules/cases/index.js').AbuseHandoverStore & import('./modules/cases/index.js').AppealResultStore, alerts: OpsAlertStore, audit?: import('./modules/audit/index.js').AuditChain & Partial<Pick<import('./modules/audit/index.js').AuditChainReader, 'entriesOfRecord'>>): CsCaseKit {
  return csCaseKit({ store, alerts, ...(o.calendar ? { calendar: o.calendar } : {}), ...(o.caseSignals ? { signals: o.caseSignals } : {}), ...(o.csAppeals ? { appeals: o.csAppeals } : {}), ...(audit ? { audit } : {}) });
}

/** 관제 위젯 원천: 환경 값의 Prometheus 원천에 관제 실시간 표(rt-sales.summary, F-04-1)를 더한다. 실시간 표가 없으면 LiveModule 기본 그대로 */
function liveExtrasOf(o: { readonly realtimeTable?: RealtimeTableModuleDeps }): LiveModuleExtras {
  return o.realtimeTable ? { widgetSources: [...widgetSourcesFromEnv(process.env), new RtWidgetSource(o.realtimeTable.board)] } : {};
}

type RestrictionRowsStore = import('./modules/investigations/index.js').FraudRestrictionRows &
  import('./modules/investigations/index.js').FraudRestrictionOutbox &
  import('./modules/investigations/index.js').AbuseRestrictionRows &
  import('./modules/investigations/index.js').ActiveRestrictionReader;

/** 예매 제한 집행 부품 한 벌(부정 예매 조치와 남용 제한이 같은 행 저장소·보낼 사본·지표를 쓴다) */
interface RestrictionWiring {
  readonly rows?: RestrictionRowsStore;
  readonly restrictionDispatch?: RestrictionDispatch;
  readonly executionSignals?: import('./modules/investigations/index.js').RestrictionExecutionSignals;
  readonly abuse?: AbuseRestrictions;
  readonly appealResults?: AppealResults;
}

/**
 * 예매 제한 집행 조립(F-06-4, ADR-0415·0422). DB 조립은 예매 제한 행 저장소가 보낼 사본(ops 0057)도 함께 쓰므로, queue·purchase 사본 경로가 있으면
 * RestrictionDispatch로 바로 보내고 작업 워커가 다시 보낸다. 보낼 사본 반영 실패 경보는 운영 경보 원장(ops_alert)에 연다(ADR-0422 결정 2).
 * 메모리 조립은 행 저장소만 두고 직접 부른다. 사람 확인 남용 제한(BOOKING_RESTRICTION, ADR-0422 결정 4)은 같은 행 저장소·보낼 사본으로 걸고 풀며,
 * 남용 표시 건을 받으면 확인 승인 업무를 만들도록 CS 처리함 건 요청 처리기에 꽂는다
 */
function restrictionWiringOf(
  o: CommonWiring,
  cases: CsCaseKit,
  stores: { rows?: RestrictionRowsStore; dispatch: boolean; abuseApprovals: import('./modules/investigations/index.js').BookingRestrictionApprovalStore; alerts: OpsAlertStore; audit: AuditChain },
): RestrictionWiring {
  const inv = o.investigations as (InvestigationsModuleDeps & Record<string, any>) | undefined;
  if (!inv) return {};
  const rows = stores.rows;
  const restrictionDispatch =
    rows && inv.fraudRestrictions && stores.dispatch
      ? new RestrictionDispatch({
          store: rows,
          copies: { queue: inv.fraudRestrictions.queue, purchase: inv.fraudRestrictions.purchase },
          ...(inv.restrictionDispatchSignals ? { signals: inv.restrictionDispatchSignals } : {}),
          // 경보 시각은 부르는 쪽 시각(작업 워커의 앱 시계)으로 적는다
          alerts: new RecordOpsAlert(stores.alerts, () => Date.now()),
        })
      : undefined;
  // 보낼 사본 지표(PromRestrictionDispatchSignals)가 실행 지표 ops_restriction_executions_total도 낸다(ADR-0422 결정 1)
  const signals = inv.restrictionDispatchSignals as Partial<import('./modules/investigations/index.js').RestrictionExecutionSignals> | undefined;
  const executionSignals = typeof signals?.execution === 'function' ? (signals as import('./modules/investigations/index.js').RestrictionExecutionSignals) : undefined;
  const reauth = sharedReauthOf(o);
  const calendar = inv.calendar ?? o.calendar;
  const abuse =
    rows && inv.fraudRestrictions
      ? new AbuseRestrictions({
        approvals: stores.abuseApprovals,
        rows,
        ...(restrictionDispatch ? { restrictionDispatch } : {}),
        copies: inv.fraudRestrictions,
        cases: {
          find: (caseId) => cases.store.find(caseId),
          findOpen: (kind, targetRef) => cases.store.findOpen(kind, targetRef),
          resolveAsSystem: (caseId, note, nowMs) => cases.system.resolveAsSystem(caseId, note, nowMs),
        },
        appealAccounts: cases.store,
        audit: stores.audit,
        ...(inv.appealRecords ? { appealRecords: inv.appealRecords } : {}),
        ...(reauth ? { reauth } : {}),
        failureCases: cases.approvalFailures,
        ...(executionSignals ? { executionSignals } : {}),
        ...(calendar ? { calendar } : {}),
        now: typeof inv.now === 'function' ? inv.now : () => o.nowMs ?? Date.now(),
      })
    : undefined;
  // 남용 표시 건(ABUSE_FLAG)을 받으면 확인 승인 업무를 만들거나, 이미 제한 중이면 건을 바로 해결한다
  if (abuse) {
    cases.receive.onReceived('ABUSE_FLAG', (c, nowMs) => abuse.flagReceived(c, nowMs));
    cases.abuse.confirmations = abuse.confirmations;
  }
  const appealResults = inv.appealRecords
    ? new AppealResults({ appeals: cases.store, approvals: stores.abuseApprovals, cases: inv.store, csCases: { findOpen: (kind, targetRef) => cases.store.findOpen(kind, targetRef), resolveAsSystem: (caseId, note, nowMs) => cases.system.resolveAsSystem(caseId, note, nowMs) }, records: inv.appealRecords })
    : undefined;
  return { ...(appealResults ? { appealResults } : {}), ...(rows ? { rows } : {}), ...(restrictionDispatch ? { restrictionDispatch } : {}), ...(executionSignals ? { executionSignals } : {}), ...(abuse ? { abuse } : {}) };
}

/**
 * 부정 예매 조치(F-04-13). 예매 제한 집행 부품은 restrictionWiringOf가 만든다(ADR-0415·0422). 소명 계정 링크(ops 0058)는 CS 처리함 저장소에 적고,
 * 예매 제한 승인의 실행 실패는 CS 처리함 건으로 연다
 */
function fraudActionsOf(
  o: CommonWiring,
  approvals: import('./modules/investigations/index.js').FraudApprovalStore,
  restriction: RestrictionWiring,
  evidenceServices?: { evidence: EvidenceBundles; posts: ExternalPosts },
  appealAccounts?: import('./modules/investigations/index.js').FraudAppealAccounts,
  extras: { failureCases?: import('./modules/cases/index.js').ApprovalFailureCases } = {},
): FraudActions | undefined {
  const inv = o.investigations as (InvestigationsModuleDeps & Record<string, any>) | undefined;
  if (!inv) return undefined;
  const { rows: restrictionRows, restrictionDispatch, executionSignals, abuse } = restriction;
  const reauth = sharedReauthOf(o);
  return new FraudActions({
    store: inv.store,
    approvals,
    schedule: inv.schedule,
    ...(inv.fraudTickets ? { tickets: inv.fraudTickets } : {}),
    ...(inv.fraudCancellations ? { cancellations: inv.fraudCancellations } : {}),
    ...(inv.fraudRestrictions ? { restrictions: inv.fraudRestrictions } : {}),
    ...(restrictionRows ? { restrictionRows } : {}),
    ...(restrictionDispatch ? { restrictionDispatch } : {}),
    ...(appealAccounts ? { appealAccounts } : {}),
    ...(restriction.appealResults ? { appealResults: restriction.appealResults } : {}),
    locks: inv.locks,
    labels: inv.labels,
    notifier: (inv.fraudNotifier ?? inv.notifier) as any,
    ...(inv.alerts ? { alerts: inv.alerts } : {}),
    ...(inv.fraudCopies ? { copies: inv.fraudCopies } : {}),
    ...(inv.fraudPriority ? { priority: inv.fraudPriority } : {}),
    ...(evidenceServices ? { evidence: evidenceServices.evidence } : {}),
    ...(inv.fraudCompensation ? { compensation: inv.fraudCompensation } : {}),
    ...(inv.fraudApproverIdentity ? { approverIdentity: inv.fraudApproverIdentity } : {}),
    ...(inv.fraudApproverDirectory ? { approverDirectory: inv.fraudApproverDirectory } : {}),
    ...(reauth ? { reauth } : {}),
    ...(inv.calendar ? { calendar: inv.calendar } : {}),
    ...(extras.failureCases ? { failureCases: extras.failureCases } : {}),
    ...(executionSignals ? { executionSignals } : {}),
    ...(abuse ? { abuse } : {}),
    now: typeof inv.now === 'function' ? inv.now : () => o.nowMs ?? Date.now(),
    ...(o.auditChain ? { audit: o.auditChain } : {}),
    access: inv.access,
  });
}

/** 조사 화면 접속기록 포트를 법정 접속기록(admin_data_access)에도 남기는 것으로 감싼다. 조사·증거 묶음·승인 요약이 같은 포트를 쓴다(ADR-0578) */
function withInvestigationLedger<T extends CommonWiring>(o: T, store: AdminDataAccessStore): T {
  const inv = o.investigations;
  if (!inv) return o;
  const now = (): number => (typeof inv.now === 'function' ? inv.now() : (o.nowMs ?? Date.now()));
  const ledger = (inner: InvestigationsModuleDeps['access']) => new LedgerInvestigationAccess(inner, store, requestSource, now);
  const access = ledger(inv.access);
  // 증거 묶음이 같은 포트를 받았으면 감싼 것도 하나로 쓴다
  const evidence = inv.evidence ? { ...inv.evidence, access: inv.evidence.access === inv.access ? access : ledger(inv.evidence.access) } : undefined;
  return { ...o, investigations: { ...inv, access, ...(evidence ? { evidence } : {}) } };
}

/** F-04-14 증거 서비스 한 벌. FraudActions와 InvestigationsModule이 같은 인스턴스를 쓴다. */
function evidenceServicesOf(o: CommonWiring, audit?: InvestigationsModuleDeps['audit']): { evidence: EvidenceBundles; posts: ExternalPosts } | undefined {
  const inv = o.investigations as (InvestigationsModuleDeps & Record<string, any>) | undefined;
  if (!inv?.evidence) return undefined;
  const deps = { ...(inv.evidence as EvidenceBundlesDeps) } as EvidenceBundlesDeps;
  if (!deps.audit && audit) deps.audit = audit;
  return { evidence: new EvidenceBundles(deps), posts: new ExternalPosts(deps) };
}

/**
 * F-06-5 팬 조회 조립. 원천이 없는 칸은 503 어댑터로 채운다(0건으로 속이지 않는다).
 * 열람 기록은 넘긴 저장소가 먼저이고, 없으면 admin_data_access 행과 ADMIN_DATA_ACCESS_RECORDED 체인을 함께 남긴다.
 */
function fanLookupModule(o: CommonWiring, accessStore: AdminDataAccessStore): DynamicModule {
  const u = unavailableFanLookup();
  return FanLookupModule.register({
    accounts: o.fanLookup?.accounts ?? u.account,
    orders: o.fanLookup?.orders ?? u.orders,
    refunds: o.fanLookup?.refunds ?? u.refunds,
    tickets: o.fanLookup?.tickets ?? u.tickets,
    transfers: o.fanLookup?.transfers ?? u.transfers,
    queue: o.fanLookup?.queue ?? u.queue,
    cases: o.fanLookup?.cases ?? u.cases,
    accessLog: o.fanLookup?.accessLog ?? new AuditFanAccessLog(accessStore),
    ...(o.fanLookup?.signals ? { signals: o.fanLookup.signals } : {}),
    ...(o.fanLookup?.unmaskDaily ? { unmaskDaily: o.fanLookup.unmaskDaily } : {}),
  });
}

const finishedTrialsOf = (store: Pick<RuleTrialStore, 'get'>): RuleTrialTriggerSource => ({
  async isFinished({ eventId, trialId }) {
    const trial = await store.get(trialId);
    return trial?.eventId === eventId && trial.status === 'DONE';
  },
});

/**
 * F-04-21 관제 공연 리포트와 결정 기록(F-04-21-close): 넘긴 원천·저장소가 먼저이고, 없으면 메모리 기본값이다.
 * 결정 기록 작성은 리포트 저장소의 계기 판정을 읽고, 리포트 생성 작업은 결정 저장소에서 확인 줄·결정 ID를 읽는다.
 */
function reportsAndDecisionsModules(o: CommonWiring, d: { readonly decisions: DecisionStore; readonly incidents: IncidentsModuleDeps; readonly botReviews: BotReviewStore }): DynamicModule[] {
  const store = o.reports?.store ?? new MemoryReportStore();
  const trials = o.investigations?.ruleTrials?.store;
  return [
    ReportsModule.register({
      source: o.reports?.source ?? new MemoryReportSource(),
      store,
      ...(o.reports?.events ? { events: o.reports.events } : {}),
      decisions: reportDecisionLookup(d.decisions),
      missedBots: new ReportMissedBots(d.botReviews),
      timeline: new Incidents({ ...d.incidents, clock: systemClock }),
    }),
    DecisionsModule.register({ store: d.decisions, triggers: new ReportTriggerSource(store), ...(trials ? { trials: finishedTrialsOf(trials) } : {}) }),
    IncidentsModule.register(d.incidents),
    partnerReportsModule(o, d.decisions),
  ];
}

/** SCR-027 파트너 리포트: gold 원천은 환경 값, 소속은 회차 취소의 core 판매 설정, 사건은 조사 저장소를 기본으로 쓴다 */
function partnerReportsModule(o: CommonWiring, decisions: DecisionStore): DynamicModule {
  const source = o.partnerReports?.source ?? partnerReportsSourceFromEnv(process.env).source;
  const owners = o.partnerReports?.owners ?? o.eventCancellations?.owners;
  const cases = o.partnerReports?.cases ?? (o.investigations ? closedCasesOf(o.investigations.store) : undefined);
  return PartnerReportsModule.register({
    source,
    recommendations: new PartnerRecommendations(decisions, { now: clockOf(o) }),
    ...(owners ? { owners } : {}),
    ...(cases ? { cases } : {}),
    now: o.partnerReports?.now ?? (() => o.nowMs ?? Date.now()),
  });
}

/** 법정 조치 모듈(F-07-11)의 의존 가운데 DB·메모리 조립이 같은 것. 저장소만 부르는 쪽이 고른다 */
function complianceDepsOf(o: CommonWiring, chain: AuditChain & AuditChainReader, dataAccess: AdminDataAccessStore, alerts: OpsAlertStore) {
  const reauth = o.compliance?.reauth ?? sharedReauthOf(o);
  return {
    ...(o.compliance?.core ? { core: o.compliance.core } : {}),
    audit: o.compliance?.audit ?? new AuditCompliance(chain),
    ...(o.compliance?.records ? { records: o.compliance.records } : {}),
    ...(reauth ? { reauth: reauth as unknown as ComplianceReauth } : {}),
    ...(o.compliance?.documentBlobs ? { documentBlobs: o.compliance.documentBlobs } : {}),
    ...(o.compliance?.documentScanner ? { documentScanner: o.compliance.documentScanner } : {}),
    ...(o.compliance?.authorityData ? { authorityData: o.compliance.authorityData } : {}),
    ...(o.compliance?.authorityExtractor ? { authorityExtractor: o.compliance.authorityExtractor } : {}),
    ...(o.compliance?.extractSignals ? { extractSignals: o.compliance.extractSignals } : {}),
    ...(complianceDemoModeOf(o) ? { demoMode: true } : {}),
    dataAccess,
    alerts: new RecordOpsAlert(alerts, clockOf(o)),
  };
}

/** 파트너 긴급 공지의 의존 가운데 DB·메모리 조립이 같은 것. 회차 확인은 넘긴 것이 먼저이고, 없으면 회차 취소의 core 판매 설정을 쓴다 */
function partnerNoticeDepsOf(o: CommonWiring, chain: AuditChain) {
  const events = o.partnerNotices?.events ?? o.eventCancellations?.owners;
  return {
    ...partnerNoticeDelivery(o),
    audit: o.partnerNotices?.audit ?? new AuditPartnerNotices(chain),
    ...(events ? { events } : {}),
  };
}

/** 부정 예매 조사 모듈(F-04-12). 조사 조립과 관리 계정이 모두 있을 때만 연다 */
function investigationsModules(
  o: CommonWiring,
  chain: AuditChain & AuditChainReader,
  fraudActions: FraudActions | undefined,
  evidenceServices: { evidence: EvidenceBundles; posts: ExternalPosts } | undefined,
): DynamicModule[] {
  if (!o.investigations || !o.adminAccounts) return [];
  return [InvestigationsModule.register({ ...o.investigations, identity: o.adminAccounts.identity, audit: chain, ...(fraudActions ? { fraudActions } : {}), ...(evidenceServices ? { evidenceServices } : {}) })];
}

/** DB 조립: 저장소는 모두 관제 풀이고, 파트너 회차 취소만 파트너 풀이다. 배경 작업은 background로 켜고 끈다 */
function databaseImports(input: DatabaseWiring): NonNullable<DynamicModule['imports']> {
  const chain = input.auditChain ?? new DrizzleAuditChain(input.database);
  const dataAccess = new DrizzleAdminDataAccessStore(input.database);
  const o = withInvestigationLedger(input, dataAccess);
  const now = clockOf(o);
  const checkpoints = new AuditCheckpointService(new DrizzleAuditCheckpointStore(o.database), chain, now);
  const store = new DrizzleCommandStore(o.database);
  const cancellations = new DrizzleEventCancellationStore(o.database);
  const alerts = new DrizzleOpsAlertStore(o.database);
  const cases = caseKitOf(o, new DrizzleCsCaseStore(o.database), alerts, chain);
  const evidenceServices = evidenceServicesOf(o, chain);
  const restriction = restrictionWiringOf(o, cases, { rows: new DrizzleFraudRestrictions(o.database), dispatch: true, abuseApprovals: new DrizzleBookingRestrictionApprovals(o.database), alerts, audit: chain });
  const fraudActions = fraudActionsOf(o, new DrizzleFraudApprovalStore(o.database), restriction, evidenceServices, cases.store, { failureCases: cases.approvalFailures });
  const background = o.background === false ? undefined : (o.background ?? {});
  // 명령 7은 공지 템플릿 저장소에서 승인된 판을 찾는다(F-03-5 OPS-410, ADR-0424 결정 5). 같은 DB의 notice_template를 읽는다
  const bannerTemplates = new StoreLobbyBannerTemplates(new DrizzleNoticeTemplateStore(o.database));
  return [
    databaseModule(o.database),
    CommandsModule.register(store, o.executor, checkpoints, o.onCommandEvent, new StoreCancelledEventGuard(cancellations), o.adminAccounts?.reauth ?? sharedReauthOf(o), {
      ...(o.commandExtras ?? {}),
      postReviews: postReviewWiring(o, alerts),
      maintenance: { enabled: background !== undefined, ...(background?.maintenanceMs !== undefined ? { intervalMs: background.maintenanceMs } : {}) },
      bannerTemplates,
    }),
    AuditModule.register(checkpoints, {
      intake: new DrizzleAuditIntakeStore(o.database),
      downloads: dataAccess,
      ledger: { reader: new DrizzleAuditLedger(o.database), access: dataAccess },
      ...(o.auditSignals ? { signals: o.auditSignals } : {}),
      background: {
        database: o.database,
        alerts,
        ...(o.auditMac?.key ? { key: o.auditMac.key } : {}),
        ...(o.auditMac?.anchors ? { anchors: o.auditMac.anchors } : {}),
        ...(o.auditMac?.env ? { env: o.auditMac.env } : {}),
        enabled: background !== undefined,
        ...(background?.audit ? { options: background.audit } : {}),
      },
    }),
    LiveModule.register(new OpsLiveFeed({ commands: store, checkpoints }), liveExtrasOf(o)),
    casesModule(o, cases, background, background),
    paperTicketsModule(o, cases, chain),
    notificationDeliveriesModule(o, cases, chain),
    AlertsModule.register(alerts, new DrizzleAlertHygieneSource(o.database)),
    StatisticsLogModule.register(
      o.statisticsLog?.store ?? new DrizzleStatisticsLogStore(o.database),
      o.statisticsLog?.keyVersion ?? process.env.PEAKET_ANALYTICS_KEY_VERSION ?? 'v1',
    ),
    ...(o.priority ? [PriorityModule.register({ ...o.priority, audit: chain })] : []),
    ...(o.scannerDevices ? [ScannerDevicesModule.register({ devices: o.scannerDevices, audit: chain })] : []),
    PayoutsModule.register(
      o.payouts
        ? { storage: 'database', database: o.database, ...o.payouts, audit: chain, failureCases: cases.approvalFailures, disputeCases: cases.statementDisputes }
        : { storage: 'memory', deps: { audit: chain, failureCases: cases.approvalFailures, disputeCases: cases.statementDisputes } },
    ),
    ApprovalsModule.register({
      storage: 'database',
      database: o.database,
      audit: chain,
      reader: chain,
      ...(o.approvals ?? {}),
      ...(o.adminAccounts ? { admin: o.adminAccounts } : {}),
      reauth: sharedReauthOf(o) ?? new UnavailableApprovalVerifier(),
      failureCases: cases.approvalFailures,
      reclaimCases: cases.reclaimAppeals,
      ...(fraudActions ? { fraud: fraudActions } : {}),
      ...(restriction.abuse ? { abuse: restriction.abuse } : {}),
    }),
    BotReviewModule.register({ database: o.database, ...(o.botReview ?? {}) }),
    ...investigationsModules(o, chain, fraudActions, evidenceServices),
    ...(restriction.abuse && restriction.rows ? [BookingRestrictionsModule.register({ restrictions: restriction.rows, abuse: restriction.abuse })] : []),
    ...(o.realtimeTable ? [RealtimeTableModule.register(o.realtimeTable)] : []),
    fanLookupModule(o, dataAccess),
    OrderTrailsModule.register(o.orderTrails ?? new UnavailableOrderTrails()),
    RetentionHoldsModule.register({
      store: new DrizzleRetentionHoldStore(o.database),
      targets: new RoutedRetentionTargets(new DrizzleLegalRecordTargets(o.database, now), o.retentionTargets ?? new UnavailableRetentionTargets()),
      access: dataAccess,
      alerts: new RecordOpsAlert(alerts, now),
      reauth: sharedReauthOf(o) ?? new UnavailableApprovalVerifier(),
    }),
    ...reportsAndDecisionsModules(o, {
      decisions: new DrizzleDecisionStore(o.database),
      incidents: {
        store: new DrizzleIncidentStore(o.database, systemClock),
        commands: new DrizzleIncidentCommands(o.database),
        alerts: new RecordedAlerts(o.incidents?.alertHistory ?? new DrizzleAlertRecordStore(o.database), new DrizzleOpsAlertStore(o.database)),
        ...(o.incidents?.events ? { events: o.incidents.events } : {}),
      },
      botReviews: new DrizzleBotReviewStore(o.database, systemClock),
    }),
    AnalysisAssistantModule.register({ questions: new DrizzleQuestionStore(o.database), pins: new DrizzlePinStore(o.database), settings: new DrizzleSettingsStore(o.database), auditLog: new ChainAuditLog(chain), ...(o.analysisAssistant ? { wiring: o.analysisAssistant } : {}) }),
    DemandForecastModule.register({ storage: 'database', database: o.database, ...demandForecastWiringFromEnv(process.env).wiring, ...(o.demandForecast ?? {}) }),
    AccessReviewModule.register({ evidence: o.accessReview?.evidence ?? new DrizzleAccessReviewStore(o.database) }),
    EventCancellationsModule.register(
      eventCancellationDeps(
        o,
        cancellations,
        {
          suspension: new DrizzleSaleSuspensionLookup(o.database),
          cases: new CsCaseEventCancellationCases(cases.receive, { store: cases.store, cases: cases.system }),
          // 파트너 경로는 파트너 풀과 세션 테넌트로만 접속한다(행 보안, authz-matrix §5.3 'ops-svc 구현')
          partnerStore: new DrizzlePartnerEventCancellationStore(o.partnerDatabase ?? o.database),
        },
        chain,
      ),
    ),
    ComplianceModule.register({
      storage: 'database',
      database: o.database,
      ...complianceDepsOf(o, chain, dataAccess, alerts),
    }),
    NoticeTemplatesModule.register({
      storage: 'database',
      database: o.database,
      audit: o.noticeTemplates?.audit ?? new AuditNoticeTemplates(chain),
      reauth: o.noticeTemplates?.reauth ?? sharedReauthOf(o) ?? new UnavailableApprovalVerifier(),
      provider: notificationTemplateProviderFromEnv(process.env, o.noticeTemplates ?? {}),
      alerts,
      ...(o.noticeTemplates?.signals ? { signals: o.noticeTemplates.signals } : {}),
      // 지금 명령 7로 걸린 템플릿 고치기는 409다(ADR-0424 결정 4). 넘긴 판정이 먼저다
      usage: o.noticeTemplates?.usage ?? new CommandLedgerNoticeUsage(store),
    }),
    PartnerNoticesModule.register({
      storage: 'database',
      database: o.database,
      ...partnerNoticeDepsOf(o, chain),
    }),
    HomeLayoutModule.register({
      storage: 'database',
      database: o.database,
      audit: o.homeLayout?.audit ?? new AuditHomeLayout(chain),
      ...homeLayoutWiringFromEnv(process.env, o.homeLayout ?? {}),
    }),
  ];
}

/** 메모리 조립. 저장소끼리 같은 감사 체인을 나눠 쓴다 */
function memoryImports(input: CommonWiring): NonNullable<DynamicModule['imports']> {
  const chain = input.auditChain ?? new MemoryAuditChain();
  const dataAccess = new MemoryAdminDataAccessStore(chain);
  const o = withInvestigationLedger(input, dataAccess);
  const now = clockOf(o);
  const checkpoints = new AuditCheckpointService(o.auditCheckpoints ?? new MemoryAuditCheckpointStore(), chain, now);
  const store = new MemoryCommandStore(chain);
  const botReviews = new MemoryBotReviewStore();
  const cancellations = new MemoryEventCancellationStore(chain);
  const memoryAlerts = new MemoryOpsAlertStore();
  const cases = caseKitOf(o, new MemoryCsCaseStore(chain), memoryAlerts, chain);
  const evidenceServices = evidenceServicesOf(o, chain);
  // 메모리 조립은 보낼 사본 작업 워커 없이 행 저장소만 두고 직접 부른다(ADR-0422 결정 1)
  const memoryNow = (o.investigations as { now?: () => number } | undefined)?.now ?? now;
  const memoryRows = (o.investigations as { fraudRestrictions?: unknown } | undefined)?.fraudRestrictions ? new MemoryFraudRestrictions(() => memoryNow()) : undefined;
  const restriction = restrictionWiringOf(o, cases, { ...(memoryRows ? { rows: memoryRows } : {}), dispatch: false, abuseApprovals: new MemoryBookingRestrictionApprovals(), alerts: memoryAlerts, audit: chain });
  const fraudActions = fraudActionsOf(o, new MemoryFraudApprovalStore(o.investigations?.store), restriction, evidenceServices, cases.store, { failureCases: cases.approvalFailures });
  // 공지 템플릿 저장소 하나를 템플릿 모듈과 명령 7 승인 템플릿 찾기가 함께 쓴다(F-03-5 OPS-410, ADR-0424 결정 5)
  const noticeTemplateStore = o.noticeTemplates?.store ?? new MemoryNoticeTemplateStore();
  return [
    CommandsModule.register(store, o.executor, checkpoints, o.onCommandEvent, new StoreCancelledEventGuard(cancellations), o.adminAccounts?.reauth ?? sharedReauthOf(o), {
      ...(o.commandExtras ?? {}),
      postReviews: postReviewWiring(o, memoryAlerts),
      bannerTemplates: new StoreLobbyBannerTemplates(noticeTemplateStore),
    }),
    AuditModule.register(checkpoints, { intake: new MemoryAuditIntakeStore(chain), downloads: dataAccess, ...(chain instanceof MemoryAuditChain ? { ledger: { reader: new MemoryAuditLedger(chain), access: dataAccess } } : {}), ...(o.auditSignals ? { signals: o.auditSignals } : {}) }),
    LiveModule.register(new OpsLiveFeed({ commands: store, checkpoints }), liveExtrasOf(o)),
    casesModule(o, cases, undefined, o.background === false ? undefined : o.background),
    paperTicketsModule(o, cases, chain),
    notificationDeliveriesModule(o, cases, chain),
    AlertsModule.register(memoryAlerts),
    StatisticsLogModule.register(
      o.statisticsLog?.store ?? new MemoryStatisticsLogStore(),
      o.statisticsLog?.keyVersion ?? process.env.PEAKET_ANALYTICS_KEY_VERSION ?? 'v1',
    ),
    ...(o.priority ? [PriorityModule.register({ ...o.priority, audit: chain })] : []),
    ...(o.scannerDevices ? [ScannerDevicesModule.register({ devices: o.scannerDevices, audit: chain })] : []),
    PayoutsModule.register({ storage: 'memory', deps: { ...(o.payouts ?? {}), audit: chain, failureCases: cases.approvalFailures, disputeCases: cases.statementDisputes } }),
    ApprovalsModule.register({
      storage: 'memory',
      audit: chain,
      deps: {
        ...(o.approvals ?? {}),
        ...(o.adminAccounts ? { admin: o.adminAccounts } : {}),
        reader: chain,
        reauth: sharedReauthOf(o) ?? new UnavailableApprovalVerifier(),
        failureCases: cases.approvalFailures,
        reclaimCases: cases.reclaimAppeals,
        ...(fraudActions ? { fraud: fraudActions } : {}),
        ...(restriction.abuse ? { abuse: restriction.abuse } : {}),
      },
    }),
    BotReviewModule.register({ ...(o.botReview ?? {}), store: botReviews }),
    ...investigationsModules(o, chain, fraudActions, evidenceServices),
    ...(restriction.abuse && restriction.rows ? [BookingRestrictionsModule.register({ restrictions: restriction.rows, abuse: restriction.abuse })] : []),
    ...(o.realtimeTable ? [RealtimeTableModule.register(o.realtimeTable)] : []),
    fanLookupModule(o, dataAccess),
    OrderTrailsModule.register(o.orderTrails ?? new UnavailableOrderTrails()),
    RetentionHoldsModule.register({ store: new MemoryRetentionHoldStore(chain), targets: o.retentionTargets ?? new UnavailableRetentionTargets(), access: dataAccess, alerts: new RecordOpsAlert(memoryAlerts, now), reauth: sharedReauthOf(o) ?? new UnavailableApprovalVerifier() }),
    ...reportsAndDecisionsModules(o, {
      decisions: new MemoryDecisionStore(chain),
      incidents: {
        store: new MemoryIncidentStore(chain),
        commands: new StoredIncidentCommands(store),
        alerts: new RecordedAlerts(o.incidents?.alertHistory ?? new MemoryAlertRecordStore(), memoryAlerts),
        ...(o.incidents?.events ? { events: o.incidents.events } : {}),
      },
      botReviews,
    }),
    AnalysisAssistantModule.register({ questions: new MemoryQuestionStore(new ChainAuditLog(chain)), pins: new MemoryPinStore(), settings: new MemorySettingsStore(new ChainAuditLog(chain)), auditLog: new ChainAuditLog(chain), ...(o.analysisAssistant ? { wiring: o.analysisAssistant } : {}) }),
    DemandForecastModule.register({ storage: 'memory', ...(o.demandForecast ?? {}) }),
    AccessReviewModule.register({ evidence: o.accessReview?.evidence ?? new MemoryAccessReviewStore() }),
    EventCancellationsModule.register(eventCancellationDeps(o, cancellations, { suspension: new MemorySaleSuspensionLookup(store), cases: new CsCaseEventCancellationCases(cases.receive, { store: cases.store, cases: cases.system }) }, chain)),
    ComplianceModule.register({
      storage: 'memory',
      ...(o.compliance?.store ? { store: o.compliance.store } : {}),
      ...complianceDepsOf(o, chain, dataAccess, memoryAlerts),
    }),
    NoticeTemplatesModule.register({
      storage: 'memory',
      store: noticeTemplateStore,
      audit: o.noticeTemplates?.audit ?? new AuditNoticeTemplates(chain),
      reauth: o.noticeTemplates?.reauth ?? sharedReauthOf(o) ?? new UnavailableApprovalVerifier(),
      ...(o.noticeTemplates?.provider ? { provider: o.noticeTemplates.provider } : {}),
      alerts: memoryAlerts,
      ...(o.noticeTemplates?.signals ? { signals: o.noticeTemplates.signals } : {}),
      usage: o.noticeTemplates?.usage ?? new CommandLedgerNoticeUsage(store),
    }),
    PartnerNoticesModule.register({
      storage: 'memory',
      ...(o.partnerNotices?.store ? { store: o.partnerNotices.store } : {}),
      ...partnerNoticeDepsOf(o, chain),
    }),
    HomeLayoutModule.register({
      storage: 'memory',
      ...(o.homeLayout?.store ? { store: o.homeLayout.store } : {}),
      audit: o.homeLayout?.audit ?? new AuditHomeLayout(chain),
      ...homeLayoutWiringFromEnv(process.env, o.homeLayout ?? {}),
    }),
  ];
}

@Module({})
export class AppModule {
  /**
   * partnerDatabase: 파트너 회차 취소 경로의 DB 풀(ops_partner 역할, PEAKET_PARTNER_DATABASE_URL, 웨이브 끝 리뷰 S2). 없으면 관제 풀을 함께 쓴다(local·ci·시험)
   */
  static register(o: DatabaseWiring | ({ memory: true } & CommonWiring)): DynamicModule {
    return { module: AppModule, imports: 'database' in o ? databaseImports(o) : memoryImports(o) };
  }
}
