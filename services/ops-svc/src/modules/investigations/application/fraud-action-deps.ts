// FRAUD_ACTION 조치 코드(F-04-13)가 받는 의존과, 의존이 없을 때 쓰는 값. 조치 클래스마다 쓰는 칸만 Pick으로 받는다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { weekendOnlyCalendar, type ApprovalFailureCases, type BusinessCalendar } from '../../cases/index.js';
import type { ApprovalReauthVerifier } from '../../payouts/index.js';
import type { SaleScheduleSource } from '../../readiness/index.js';
import type {
  CaseAuditRecord,
  FraudAlerts,
  FraudAppealAccounts,
  FraudAppealCopies,
  FraudApprovalStore,
  FraudApproverDirectory,
  FraudApproverIdentity,
  FraudBookingRestrictionView,
  FraudCancellations,
  FraudCaseNotifier,
  FraudIdentityHold,
  FraudLabels,
  FraudRestrictionCopies,
  FraudRestrictionRows,
  FraudTicketDirectory,
  InvestigationAccessLog,
  InvestigationStore,
  RestrictionExecutionSignals,
  TransferLocks,
} from '../domain/ports.js';
import type { AbuseRestrictions } from './abuse-restrictions.js';
import type { AppealResults } from './appeal-results.js';
import type { RestrictionDispatch } from './restriction-dispatch.js';

export interface FraudActionActor {
  readonly accountId: string;
  readonly sessionId?: string;
  readonly role: string;
}

export interface FraudActionsDeps {
  readonly store: InvestigationStore;
  readonly approvals: FraudApprovalStore;
  readonly schedule: SaleScheduleSource;
  readonly tickets?: FraudTicketDirectory;
  readonly cancellations?: FraudCancellations;
  readonly restrictions?: {
    readonly identity: FraudIdentityHold;
    readonly queue: FraudRestrictionCopies;
    readonly purchase: FraudRestrictionCopies;
    /** F-04-15 예매 제한의 화면용 사본(core-svc `sup:rst`). 없으면 보내지 않는다. 실패해도 실행은 끝난다 */
    readonly view?: FraudBookingRestrictionView;
    activeForCase(caseId: string): Promise<readonly { accountId: string; caseId?: string; restrictionId: string; untilMs: number; version: number; reasonCode?: string; startsAtMs?: number; endsAtMs?: number; appealDueAtMs?: number }[]>;
  };
  readonly restrictionRows?: FraudRestrictionRows;
  /**
   * 예매 제한 보낼 사본(ops 0057, ADR-0415). 있으면 queue·purchase 사본을 직접 부르지 않고, restrictionRows가 제한 행과 같은 트랜잭션에 넣은 사본을
   * 바로 한 번 보내 보며 못 보낸 것은 작업 워커가 다시 보낸다. 없으면(메모리 조립) 지금처럼 직접 부른다
   */
  readonly restrictionDispatch?: Pick<RestrictionDispatch, 'run' | 'sendAccount' | 'rearm' | 'applied'>;
  /** 소명 ID → 계정 링크(ops 0058). 소명 CS 건의 SetAccountHold(kind APPEAL)가 그 계정을 싣는다. 없으면 적지 않는다 */
  readonly appealAccounts?: FraudAppealAccounts;
  /** 결정을 팬의 소명 기록에 돌려준다(ADR-0625). core-svc 연결이 없으면 없다 */
  readonly appealResults?: Pick<AppealResults, 'run'>;
  readonly locks: TransferLocks;
  readonly labels: FraudLabels;
  readonly notifier: FraudCaseNotifier;
  /** 취소 마감 경보(control-tower §9.2). 없으면 띄우지 않는다 */
  readonly alerts?: Pick<FraudAlerts, 'syncCancelDeadlines'>;
  readonly copies?: FraudAppealCopies;
  readonly priority?: { run(i: { caseId: string; accountId: string; eventId: string; cancelledTicketIds: readonly string[]; cancelledTicketId?: string; decision: 'ACCEPTED' | 'REJECTED'; actedBy: string }): Promise<{ decision: 'ACCEPTED' | 'REJECTED'; grants: readonly Record<string, unknown>[] }> };
  readonly evidence?: { autoCreate(i: { caseId: string; actorId: string | null }): Promise<void> };
  readonly compensation?: { open(i: { caseId: string; eventId: string; accountId: string; ticketId: string; reason: 'NO_SEAT' | 'ENTRY_STARTED'; actorId: string }): Promise<{ caseId: string }> };
  readonly approverIdentity?: FraudApproverIdentity;
  readonly approverDirectory?: FraudApproverDirectory;
  readonly reauth?: ApprovalReauthVerifier;
  readonly calendar?: BusinessCalendar;
  /**
   * 승인 업무 실행 실패 건(CS 처리함 APPROVAL_EXECUTION_FAILED, ADR-0364 결정 6, ADR-0422 결정 1). 이용 제한 걸기·풀기가 FAILED가 되면 열고
   * (category FRAUD_ACTION, 결과 기한 = 연 때 + 1영업일), Done이 되면 시스템이 닫는다. 없으면 열지 않는다
   */
  readonly failureCases?: Pick<ApprovalFailureCases, 'failed' | 'succeeded'>;
  /** 지표 ops_restriction_executions_total{kind,result}(ADR-0422 결정 1) */
  readonly executionSignals?: RestrictionExecutionSignals;
  /**
   * 사람 확인 남용 제한(BOOKING_RESTRICTION, ADR-0422 결정 4). 같은 마무리(settleRestrictionExecutions)가 그 승인도 끝내고,
   * 사유 ABUSE 제한의 소명(by-restriction)을 이쪽으로 넘긴다. 없으면 FRAUD 제한만 다룬다
   */
  readonly abuse?: Pick<AbuseRestrictions, 'waitingExecutions' | 'settleExecution' | 'abuseRestrictionOf' | 'receiveAppeal'>;
  readonly now: () => number;
  readonly audit?: { append(r: CaseAuditRecord): Promise<void> };
  /** 승인자의 사건 요약 열람과 자격 없는 승인·반려 시도의 접속기록(forensic-replay §6.4, internal-management-plan §4.2 OUT_OF_SCOPE) */
  readonly access?: InvestigationAccessLog;
}

/**
 * 승인 ID → 이 프로세스가 마지막에 실행한 결과. 다시 실행이 실패한 표만 고르고 같은 제한 ID·판을 쓰게 한다.
 * FraudActions(입구)가 만들어 갖고, 표 취소와 이용 제한 실행이 같은 Map을 읽고 쓴다
 */
export type FraudExecutions = Map<string, { results: readonly any[]; restrictions: Map<string, { restrictionId: string; version: number }> }>;

/** 영업일 달력(없으면 주말만 뺀다) */
export function calendarOf(d: Pick<FraudActionsDeps, 'calendar'>): BusinessCalendar {
  return d.calendar ?? weekendOnlyCalendar;
}

/** 회차의 입장 시작·판매 끝 시각. 읽지 못하면 null */
export async function scheduleOf(d: Pick<FraudActionsDeps, 'schedule'>, eventId: string): Promise<{ entryOpensAtMs: number | null; saleEndsAtMs: number } | null> {
  try {
    const s = await d.schedule.get(eventId);
    return s ? { entryOpensAtMs: s.entryOpensAtMs ?? null, saleEndsAtMs: s.saleEndsAtMs } : null;
  } catch {
    return null;
  }
}
