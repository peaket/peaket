// CS 처리함 모듈(BAT-425 GAT-130, F-06-2 GAT-280). 저장소·달력·경보 저장소는 AppModule이 DB/메모리로 골라 csCaseKit으로 묶어 넘긴다.
// 건 요청 처리기·기한 알림·실패한 승인 업무의 건은 다른 모듈(회차 취소·승인 업무)과 Kafka 소비자도 쓰므로 조립 때 한 벌만 만든다(csCaseKit).
// 기한 알림 배경 작업(1분 [가정])은 background가 켜진 때만 모듈 수명주기로 돈다(메모리 조립·시험은 끈다).
// 추가 검증 이의(F-06-7): 보낼 호출 배경 작업 CsCaseDispatchJob(10초 [가정])도 dispatchBackground가 켜진 때만 돈다. 시험은 runOnce()로 한 바퀴를 돈다.
import { type DynamicModule, Inject, Injectable, Module, type OnApplicationBootstrap, type OnModuleDestroy, Optional } from '@nestjs/common';
import { CLOCK, type Clock, INTERNAL_TOKEN, InternalTokenGuard, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { MemoryAuditChain, type AuditChain, type AuditChainReader } from '../audit/index.js';
import { RecordOpsAlert, type OpsAlertStore } from '../alerts/index.js';
import { AbuseHandover } from './application/abuse-handover.js';
import { EntryReviewDetail, HandedOverFromDetail } from './application/abuse-handover-detail.js';
import { CsApprovalFailureCases } from './application/approval-failure-cases.js';
import { CaseReplies } from './application/case-replies.js';
import { InquiryHold } from './application/inquiry-hold.js';
import { CS_CASE_DEADLINE_TICK_MS, CsCaseDeadlineTick } from './application/cs-case-deadline-tick.js';
import { CsCaseDispatch } from './application/cs-case-dispatch.js';
import { CsCases } from './application/cs-cases.js';
import { ReclaimAppealCsCases } from './application/reclaim-appeal-cases.js';
import { MerchReturnDecision } from './application/merch-return-decision.js';
import { MerchReturnDetail } from './application/merch-return-detail.js';
import { StatementDisputeCases } from './application/statement-dispute-cases.js';
import { StatementDisputeDetail } from './application/statement-dispute-detail.js';
import type { MerchReturnsPort } from './domain/merch-return.js';
import type { StatementDisputes } from './domain/statement-dispute.js';
import type { OverrideReviews } from './domain/override-review.js';
import { InquiryRecordDetail } from './application/inquiry-record-detail.js';
import { ReceiveCaseRequested } from './application/receive-case-requested.js';
import { VerificationAppealDecision } from './application/verification-appeal-decision.js';
import { VerificationAppealDetail } from './application/verification-appeal-detail.js';
import type { AbuseConfirmations, AbuseHandoverStore, GateFlagReviews } from './domain/abuse-handover.js';
import { weekendOnlyCalendar, type BusinessCalendar } from './domain/business-calendar.js';
import type { AppealResultStore } from './domain/appeal-result.js';
import { INQUIRY_LINKED_KINDS, type CsAssigneeDirectory, type CsCaseDetailReader, type CsCaseKind, type CsCaseSignals, type CsCaseStore } from './domain/cs-case.js';
import { TICKET_ISSUE_REQUEUE, type TicketIssueRequeue } from './domain/ticket-reissue.js';
import type { SupportCaseReplyPort, SupportInquiryLifecyclePort, SupportInquiryRecordPort, UnansweredInquiriesPort } from './domain/support-case.js';
import { GroupReplies } from './application/group-replies.js';
import { InquiryGroupsController } from './inbound/inquiry-groups.controller.js';
import { CS_CASE_DISPATCH_TICK_MS, type CsAppealPorts, type CsAppealStore } from './domain/verification-appeal.js';
import { CasesController } from './inbound/cases.controller.js';
import { SETTLEMENT_CASE_COUNTS, SettlementCaseCountsController } from './inbound/settlement-case-counts.controller.js';
import { OpsCasesController } from './inbound/ops-cases.controller.js';

export interface CsCaseKitOptions {
  /** 건 저장소(추가 검증 이의 행·보낼 호출도 같은 저장소가 한 트랜잭션으로 쓴다) */
  readonly store: CsCaseStore & CsAppealStore & AbuseHandoverStore & AppealResultStore;
  /** ops_alert 저장소(기한 경보 CS_CASE_DUE_SOON·CS_CASE_OVERDUE) */
  readonly alerts: OpsAlertStore;
  /** 영업일 달력(없으면 주말만 뺀다, local·ci) */
  readonly calendar?: BusinessCalendar;
  readonly signals?: CsCaseSignals;
  /** 추가 검증 이의 처리 포트(queue·trust·identity gRPC, 지표). 없는 칸은 NOT_CONFIGURED로 쌓는다 */
  readonly appeals?: CsAppealPorts;
  /** 답변 감사 기록을 남길 체인(없으면 시험용 메모리 체인) */
  readonly audit?: AuditChain & Partial<Pick<AuditChainReader, 'entriesOfRecord'>>;
}

/** 조립 때 한 벌만 만드는 CS 처리함 부품 */
export interface CsCaseKit {
  readonly store: CsCaseStore & CsAppealStore & AbuseHandoverStore & AppealResultStore;
  readonly calendar: BusinessCalendar;
  readonly receive: ReceiveCaseRequested;
  readonly tick: CsCaseDeadlineTick;
  readonly approvalFailures: CsApprovalFailureCases;
  readonly appealPorts: CsAppealPorts;
  readonly dispatch: CsCaseDispatch;
  /** 시스템이 건을 해결로 닫는다(다른 모듈의 자동 해결, 예: 남용 제한 Done·반려, ADR-0422 결정 4) */
  readonly system: Pick<CsCases, 'resolveAsSystem'>;
  /** 양도 회수 소명의 건(ADR-0623) */
  readonly reclaimAppeals: ReclaimAppealCsCases;
  /** 기각된 정산 이의의 건 닫기 */
  readonly statementDisputes: StatementDisputeCases;
  readonly signals?: CsCaseSignals;
  /** 남용 표시의 확인 승인 업무 쪽(다른 모듈의 부품이라 시작 조립이 늦게 꽂는다). 비면 넘기기가 503이다(GAT-310) */
  readonly abuse: { confirmations?: AbuseConfirmations };
  readonly audit?: AuditChain & Partial<Pick<AuditChainReader, 'entriesOfRecord'>>;
}

export function csCaseKit(o: CsCaseKitOptions): CsCaseKit {
  const calendar = o.calendar ?? weekendOnlyCalendar;
  const receive = new ReceiveCaseRequested(o.store, { calendar, ...(o.signals ? { signals: o.signals } : {}) });
  // 경보 시각은 부르는 쪽 시각(createdAt·resolvedAt)으로 적는다
  const tick = new CsCaseDeadlineTick({ store: o.store, alerts: new RecordOpsAlert(o.alerts, () => Date.now()), calendar, ...(o.signals ? { signals: o.signals } : {}) });
  // 시스템이 닫는 쪽(resolveAsSystem)은 부르는 쪽 시각을 받으므로 시계가 필요 없다
  const systemCases = new CsCases({ store: o.store, clock: { now: () => Date.now() }, calendar, alerts: tick });
  const appealPorts = o.appeals ?? {};
  // 반영 실패 경보 시각은 부르는 쪽 시각(앱 시계)으로 적는다
  const dispatch = new CsCaseDispatch({ store: o.store, ports: appealPorts, alerts: new RecordOpsAlert(o.alerts, () => Date.now()) });
  return { store: o.store, calendar, receive, tick, approvalFailures: new CsApprovalFailureCases(receive, o.store, systemCases), appealPorts, dispatch, system: systemCases, reclaimAppeals: new ReclaimAppealCsCases(receive, o.store, systemCases), statementDisputes: new StatementDisputeCases(o.store, systemCases), abuse: {}, ...(o.signals ? { signals: o.signals } : {}), ...(o.audit ? { audit: o.audit } : {}) };
}

export interface CasesModuleOptions {
  /** cs_lead 배정 대상 확인(identity 관리 계정). 없으면 다른 담당자에게 맡기기가 503이다 */
  readonly assignees?: CsAssigneeDirectory;
  /** 기한 알림 배경 작업. 없거나 enabled false면 켜지 않는다 */
  readonly background?: { readonly enabled: boolean; readonly intervalMs?: number };
  /** 종류별 상세 칸(추가 검증 이의는 늘 더한다) */
  readonly detailReaders?: ReadonlyMap<CsCaseKind, CsCaseDetailReader>;
  /** 보낼 호출 배경 작업(F-06-7). 없거나 enabled false면 켜지 않는다 */
  readonly dispatchBackground?: { readonly enabled: boolean; readonly intervalMs?: number };
  /**
   * 문의 답변(F-06-5) core-svc SupportCaseService.AddInquiryReply. 없으면 답변 경로가 503이다.
   * 닫기·보전 표시(closeInquiry)도 맡으면 건을 해결할 때 문의를 닫고 보전 표시 경로가 산다(ADR-0551).
   * GetInquiryRecord(record)도 맡으면 문의가 이어진 세 종류의 상세에 문의 기록(messages)을 싣는다(SCR-045, F-06-5 K4)
   */
  readonly supportCases?: SupportCaseReplyPort;
  /** CS '다시 발권'(F-06-3 T3) purchase 내부 HTTP. 없으면 그 경로가 503이다 */
  readonly ticketReissue?: TicketIssueRequeue;
  /** 현장 확인 건의 대조 자료(ticket-svc gRPC, GAT-310). 없으면 상세는 '읽지 못함'이고 넘기기가 503이다 */
  readonly gateFlagReviews?: GateFlagReviews;
  /** 예외 통과의 사후 검토 결과를 적는 곳(ticket-svc gRPC). 없으면 그 건의 해결이 503이다 */
  readonly overrideReviews?: OverrideReviews;
  /** 굿즈 반품(core-svc gRPC, ADR-0628). 없으면 상세는 '읽지 못함'이고 판단이 503이다 */
  readonly merchReturns?: MerchReturnsPort;
  /** 정산 이의(payment-svc 내부 HTTP). 없으면 상세는 '읽지 못함'이다 */
  readonly statementDisputes?: StatementDisputes;
}

const CS_CASE_KIT = Symbol.for('peaket.ops.cs-case-kit');
const CS_CASE_BACKGROUND = Symbol.for('peaket.ops.cs-case-background');
const CS_CASE_DISPATCH_BACKGROUND = Symbol.for('peaket.ops.cs-case-dispatch-background');

const hasInquiryRecord = (p: SupportCaseReplyPort | undefined): p is SupportCaseReplyPort & SupportInquiryRecordPort =>
  typeof (p as Partial<SupportInquiryRecordPort> | undefined)?.record === 'function';

const hasUnanswered = (p: SupportCaseReplyPort | undefined): p is SupportCaseReplyPort & UnansweredInquiriesPort =>
  typeof (p as Partial<UnansweredInquiriesPort> | undefined)?.unanswered === 'function';

const inquiryLifecycleOf = (p: SupportCaseReplyPort | undefined): SupportInquiryLifecyclePort | undefined =>
  typeof (p as Partial<SupportInquiryLifecyclePort> | undefined)?.closeInquiry === 'function' ? (p as unknown as SupportInquiryLifecyclePort) : undefined;

/** 문의가 이어진 세 종류의 상세 칸(문의 기록). core 연결이 기록 읽기를 맡지 않으면 없다 */
function inquiryRecordReaders(supportCases: SupportCaseReplyPort | undefined, logger?: PlatformLogger): Array<[CsCaseKind, CsCaseDetailReader]> {
  if (!hasInquiryRecord(supportCases)) return [];
  const reader = new InquiryRecordDetail({ records: supportCases, ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}) });
  return [...INQUIRY_LINKED_KINDS].map((kind) => [kind, reader]);
}

/** 굿즈 반품 세 종류의 상세 칸. 분쟁(DISPUTE)은 문의에서 온 건도 있어 그때는 문의 기록을 읽는다 */
function merchReturnReaders(o: CasesModuleOptions, calendar: BusinessCalendar, logger?: PlatformLogger): Array<[CsCaseKind, CsCaseDetailReader]> {
  const inquiry = new Map(inquiryRecordReaders(o.supportCases, logger)).get('DISPUTE');
  const reader = new MerchReturnDetail({ calendar, ...(o.merchReturns ? { returns: o.merchReturns } : {}), ...(inquiry ? { inquiry } : {}), ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}) });
  return [['DISPUTE', reader], ['RETURN_DELAYED', reader], ['COMPENSATION_PENDING', reader]];
}

/** 보낼 호출 배경 작업(10초 [가정]). 한 바퀴씩만 돌고(겹치지 않게) 실패해도 다음 바퀴에 다시 한다 */
@Injectable()
export class CsCaseDispatchJob implements OnApplicationBootstrap, OnModuleDestroy {
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(
    private readonly dispatch: CsCaseDispatch,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CS_CASE_DISPATCH_BACKGROUND) private readonly options: { readonly enabled: boolean; readonly intervalMs: number },
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: PlatformLogger,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.options.enabled || this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.options.intervalMs);
    this.#timer.unref();
  }

  onModuleDestroy(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async runOnce(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.dispatch.run(this.clock.now());
    } catch (err) {
      this.logger?.warn({ event: 'cs-case-dispatch-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, 'CS 처리함 보낼 호출 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}

@Injectable()
export class CsCaseDeadlineJob implements OnApplicationBootstrap, OnModuleDestroy {
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(
    private readonly tick: CsCaseDeadlineTick,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CS_CASE_BACKGROUND) private readonly options: { readonly enabled: boolean; readonly intervalMs: number },
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: PlatformLogger,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.options.enabled || this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.options.intervalMs);
    this.#timer.unref();
  }

  onModuleDestroy(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 한 바퀴(겹치지 않게 한 번에 하나). 실패해도 다음 바퀴에 다시 한다 */
  async runOnce(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.tick.run(this.clock.now());
    } catch (err) {
      this.logger?.warn({ event: 'cs-case-deadline-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, 'CS 처리함 기한 알림 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}

@Module({})
export class CasesModule {
  static register(kit: CsCaseKit, o: CasesModuleOptions = {}): DynamicModule {
    const inquiries = inquiryLifecycleOf(o.supportCases);
    return {
      module: CasesModule,
      controllers: [CasesController, OpsCasesController, InquiryGroupsController, SettlementCaseCountsController],
      providers: [
        { provide: SETTLEMENT_CASE_COUNTS, useValue: kit.store },
        { provide: CS_CASE_KIT, useValue: kit },
        { provide: ReceiveCaseRequested, useValue: kit.receive },
        { provide: CsCaseDeadlineTick, useValue: kit.tick },
        { provide: CsCaseDispatch, useValue: kit.dispatch },
        {
          provide: CsCases,
          inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }],
          useFactory: (clock: Clock, logger?: PlatformLogger) =>
            new CsCases({
              ...(o.merchReturns ? { merchReturns: o.merchReturns } : {}),
              ...(o.overrideReviews ? { overrideReviews: o.overrideReviews } : {}),
              store: kit.store,
              clock,
              calendar: kit.calendar,
              alerts: kit.tick,
              ...(o.assignees ? { assignees: o.assignees } : {}),
              ...(inquiries ? { inquiries } : {}),
              detailReaders: new Map<CsCaseKind, CsCaseDetailReader>([
                ...inquiryRecordReaders(o.supportCases, logger),
                ...merchReturnReaders(o, kit.calendar, logger),
                ['FLAGGED', new EntryReviewDetail({ store: kit.store, ...(o.gateFlagReviews ? { reviews: o.gateFlagReviews } : {}), ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}) })],
                ['ABUSE_FLAG', new HandedOverFromDetail(kit.store)],
                ['STATEMENT_DISPUTE', new StatementDisputeDetail({ ...(o.statementDisputes ? { disputes: o.statementDisputes } : {}), ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}) })],
                ...(o.detailReaders ?? new Map<CsCaseKind, CsCaseDetailReader>()),
                ['VERIFICATION_APPEAL', new VerificationAppealDetail({ store: kit.store, ports: kit.appealPorts, dispatch: kit.dispatch, clock })],
              ]),
              ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}),
            }),
        },
        {
          provide: CaseReplies,
          inject: [CsCases, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
          useFactory: (cases: CsCases, clock: Clock, logger?: PlatformLogger) =>
            new CaseReplies({
              cases,
              clock,
              audit: kit.audit ?? new MemoryAuditChain(),
              ...(o.supportCases ? { supportCases: o.supportCases } : {}),
              ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}),
            }),
        },
        {
          provide: GroupReplies,
          inject: [CsCases, CaseReplies],
          useFactory: (cases: CsCases, replies: CaseReplies) => new GroupReplies({ cases, replies, store: kit.store, ...(hasUnanswered(o.supportCases) ? { inquiries: o.supportCases } : {}) }),
        },
        {
          provide: MerchReturnDecision,
          inject: [CsCases, { token: PLATFORM_LOGGER, optional: true }],
          useFactory: (cases: CsCases, logger?: PlatformLogger) =>
            new MerchReturnDecision({ cases, ...(o.merchReturns ? { returns: o.merchReturns } : {}), ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}) }),
        },
        {
          provide: InquiryHold,
          inject: [CsCases, CLOCK],
          useFactory: (cases: CsCases, clock: Clock) => new InquiryHold({ cases, store: kit.store, clock, audit: kit.audit ?? new MemoryAuditChain(), ...(inquiries ? { inquiries } : {}) }),
        },
        {
          provide: AbuseHandover,
          inject: [CsCases, CLOCK],
          useFactory: (cases: CsCases, clock: Clock) =>
            new AbuseHandover({
              cases,
              store: kit.store,
              clock,
              calendar: kit.calendar,
              ...(kit.signals ? { signals: kit.signals } : {}),
              ...(o.gateFlagReviews ? { reviews: o.gateFlagReviews } : {}),
              confirmations: () => kit.abuse.confirmations,
            }),
        },
        {
          provide: VerificationAppealDecision,
          inject: [CsCases, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
          useFactory: (cases: CsCases, clock: Clock, logger?: PlatformLogger) =>
            new VerificationAppealDecision({
              cases,
              caseStore: kit.store,
              store: kit.store,
              dispatch: kit.dispatch,
              clock,
              ...(logger ? { log: { warn: (obj: object, msg: string) => logger.warn(obj, msg) } } : {}),
            }),
        },
        { provide: CS_CASE_BACKGROUND, useValue: { enabled: o.background?.enabled ?? false, intervalMs: o.background?.intervalMs ?? CS_CASE_DEADLINE_TICK_MS } },
        CsCaseDeadlineJob,
        { provide: CS_CASE_DISPATCH_BACKGROUND, useValue: { enabled: o.dispatchBackground?.enabled ?? false, intervalMs: o.dispatchBackground?.intervalMs ?? CS_CASE_DISPATCH_TICK_MS } },
        CsCaseDispatchJob,
        ...(o.ticketReissue ? [{ provide: TICKET_ISSUE_REQUEUE, useValue: o.ticketReissue }] : []),
        { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
        InternalTokenGuard,
      ],
      exports: [ReceiveCaseRequested, CsCaseDeadlineTick, CsCases, CaseReplies, CsCaseDeadlineJob, CsCaseDispatchJob],
    };
  }
}
