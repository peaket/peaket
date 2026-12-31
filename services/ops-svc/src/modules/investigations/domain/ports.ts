// F-04-12 조사 모듈 포트. 저장소·외부 의존을 도메인에서 떼어 둔다.
// 사건·후보·스냅숏 저장(InvestigationStore), 다른 서비스 호출(TransferLocks·FraudLabels·FraudCancellations),
// 승인·경보·감사 기록(FraudApprovalStore·FraudAlerts·InvestigationAccessLog)을 나눠 두어, 응용 층은 포트만 알고 조립은 모듈이 맡는다.
import type { AppealSource, AppealVerdict } from '../../cases/index.js';
import type { UUID } from 'node:crypto';
import type {
  FraudCaseRecord,
  FraudCaseStatus,
  FraudClusterRecord,
  FraudRunRecord,
  FraudSnapshotRecord,
} from './investigation.js';
import type {
  CustodyRecord,
  DataRequestScope,
  EvidenceBundleRecord,
  EvidenceBundleStatus,
  EvidenceExportRecord,
  EvidenceRow,
  ExternalPostRecord,
} from './fraud-evidence.js';
import type { FraudGraphScope, GraphNodeRecord } from './fraud-graph.js';
import type { FraudSummaryCase, FraudSummaryRow } from './fraud-summary.js';
import type { StepBaseline } from './step-times.js';

export interface InvestigationStore {
  /** 사건·감사 기록이 같은 트랜잭션에 들어가는지. 메모리 판은 감사기를 받았을 때만 참이다 */
  readonly auditsWrites: boolean;
  putSnapshot(s: FraudSnapshotRecord): Promise<void>;
  latestSnapshot(eventId: string): Promise<FraudSnapshotRecord | null>;
  getSnapshot(eventId: string, version: number): Promise<FraudSnapshotRecord | null>;
  /** 회차의 단계별 정상 범위(후보 계산이 함께 구한다). 같은 판을 다시 써도 결과가 같다 */
  putStepBaselines(eventId: string, snapshotVersion: number, baselines: readonly StepBaseline[], nowMs: number): Promise<void>;
  /** 가장 늦은 판의 정상 범위. 아직 없으면 빈 배열이다 */
  stepBaselines(eventId: string): Promise<StepBaseline[]>;
  verifySnapshot(eventId: string, version: number, status: 'OK' | 'MISMATCH', nowMs: number): Promise<void>;
  isSnapshotExportBlocked(eventId: string, version: number): Promise<boolean>;
  putRun(run: FraudRunRecord): Promise<void>;
  latestRun(eventId: string): Promise<FraudRunRecord | null>;
  listRuns(eventId: string): Promise<FraudRunRecord[]>;
  putClusters(eventId: string, generation: number, clusters: readonly FraudClusterRecord[], ruleVersion: string): Promise<void>;
  /**
   * 정렬: SCORE_DESC는 점수 범주·구매 수, PURCHASE_RATIO_DESC는 구매 수 ÷ 한도·점수 범주·구매 수, LATEST는 만든 시각이 앞서고 끝은 늘 묶음 ID다.
   * 커서는 앞 쪽의 마지막 묶음 ID이고, 다음 쪽은 같은 정렬에서 그 묶음 바로 뒤부터다. 그 회차·판에 없는 커서면 InvalidListCursorError를 던진다
   */
  listClusters(q: {
    eventId: string;
    generation: number;
    sort: 'SCORE_DESC' | 'PURCHASE_RATIO_DESC' | 'LATEST';
    cursor?: string;
    limit: number;
  }): Promise<{ items: FraudClusterRecord[]; nextCursor: string | null }>;
  getCluster(clusterId: string): Promise<FraudClusterRecord | null>;
  /** ticket-svc SetTransferLock.version. 사건 판과 분리한 단조 증가 값이다(IR-20) */
  nextLockVersion(): Promise<number>;
  putCase(c: FraudCaseRecord, o?: CaseWriteOptions): Promise<CaseWriteOutcome | undefined>;
  getCase(caseId: string): Promise<FraudCaseRecord | null>;
  findCaseByCluster(clusterId: string): Promise<FraudCaseRecord | null>;
  /**
   * 만든 시각, 사건 ID 순. 커서는 앞 쪽의 마지막 사건 ID이고, 다음 쪽은 그 사건의 저장된 (만든 시각, ID) 바로 뒤부터다.
   * 모르는 커서면 InvalidListCursorError를 던진다(빈 쪽을 주면 목록이 끝난 것으로 보인다)
   */
  listCases(q: {
    eventId?: string;
    status?: readonly FraudCaseStatus[];
    cursor?: string;
    limit: number;
  }): Promise<{ items: FraudCaseRecord[]; nextCursor: string | null }>;
  updateCase(c: FraudCaseRecord, expectedVersion: number, events: readonly FraudCaseRecord['events'][number][], o?: CaseWriteOptions): Promise<CaseUpdateOutcome>;
  /** 같은 계정×작업×키의 커밋된 결과를 읽는다. 멱등 재생을 잠금·알림 같은 부수 효과보다 먼저 하기 위한 입구다 */
  findIdempotent(idem: IdempotentWrite): Promise<IdempotentLookup>;
  markAppealSubmitted(caseId: string, accountId: string, nowMs: number): Promise<boolean>;
  countCases(eventId: string): Promise<{ total: number; byStatus: Record<string, number> }>;
  hasOpenCase(eventId: string): Promise<boolean>;
  openCaseEvents(): Promise<string[]>;
  /** 기록 고정 판이 남아 있는 회차 */
  frozenEvents(): Promise<string[]>;
}

/** 부정 예매 요약(ADR-0526)의 원천. 집계에 드는 칸만 돌려준다 */
export interface FraudSummarySource {
  /** createdFromMs 뒤에 만든 사건이 하나라도 있는 회차 */
  eventsWithCases(createdFromMs: number): Promise<string[]>;
  casesOf(eventId: string): Promise<FraudSummaryCase[]>;
}

/** 부정 예매 요약을 분석 수집(폴더나 S3 버킷)에 쓴다. 회차마다 파일 하나다 */
export interface FraudSummaryIntake {
  write(eventId: string, rows: readonly FraudSummaryRow[], atMs: number): Promise<void>;
}

/** 사건 변경과 같은 트랜잭션에 넣는 감사 기록 */
export interface CaseAuditRecord {
  readonly recordType: string;
  readonly recordId: string;
  readonly payload: Record<string, unknown>;
  readonly nowMs: number;
}

/** platform IdempotencyRequest와 같은 모양. 도메인은 프레임워크 타입을 모른다 */
export interface IdempotentWrite {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}

export type IdempotentLookup =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly result: unknown }
  | { readonly kind: 'reused' }
  | { readonly kind: 'in_progress' };

export interface CaseWriteOptions {
  readonly audit?: CaseAuditRecord;
  readonly idem?: IdempotentWrite;
  /** 처음 요청이 커밋할 때 함께 저장할 응답. 재생은 이 값을 그대로 돌려준다 */
  readonly result?: unknown;
  /** 규칙 돌려 보기의 걸린 줄에서 만드는 사건. 후보 묶음 넣기와 줄에 사건 번호 적기를 사건과 같은 트랜잭션에 한다 */
  readonly fromTrial?: { readonly rowId: string; readonly cluster: FraudClusterRecord; readonly ruleVersion: string };
}

export interface CaseWriteOutcome {
  readonly replayed: boolean;
  readonly result?: unknown;
}

export interface CaseUpdateOutcome {
  readonly ok: boolean;
  readonly replayed?: boolean;
  readonly result?: unknown;
}

/** 같은 묶음에 사건이 이미 있다. DB unique 위반과 메모리 판이 같은 이름을 쓴다 */
export class CaseAlreadyExistsError extends Error {
  readonly code = 'CASE_EXISTS';
  constructor() {
    super('이 묶음으로 만든 사건이 이미 있습니다');
    this.name = 'CaseAlreadyExistsError';
  }
}

/** 목록의 커서가 가리키는 행이 그 목록에 없다. DB 판과 메모리 판이 같은 이름을 쓴다 */
export class InvalidListCursorError extends Error {
  readonly code = 'LIST_CURSOR_INVALID';
  constructor() {
    super('목록의 커서가 올바르지 않습니다');
    this.name = 'InvalidListCursorError';
  }
}

/**
 * ticket-svc 양도 잠금. version은 사건 판이 아니라 잠그거나 풀 때마다 새로 받는 잠금 판(nextLockVersion)이다.
 * set은 잠근 표 수·철회한 양도 제안 수·보유자별 표 목록을 돌려주고, release는 새 판으로 푼다.
 */
export interface TransferLocks {
  set(i: {
    caseId: string;
    eventId: string;
    accountIds: readonly string[];
    version: number;
    expiresAtMs: number;
    actedBy: string;
  }): Promise<{
    lockedTicketCount: number;
    withdrawnOfferCount: number;
    holders: readonly { accountId: string; ticketIds: readonly string[] }[];
  }>;
  release(i: { caseId: string; eventId: string; accountIds: readonly string[]; version: number; actedBy: string; releaseReason?: string }): Promise<void>;
}

/** 표를 쥔 사람에게 보내는 알림. 기한(dueAtMs)을 함께 보내 언제까지 소명·이의를 할 수 있는지 알린다 */
export interface FraudNotifier {
  holderNotice(i: { eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; dueAtMs: number }): Promise<void>;
}

/** trust-svc의 사람·봇 라벨. 조치·이의 결정 때는 붙인 까닭(source)과 그때의 사건 판(version)도 보낸다 */
export interface FraudLabels {
  apply(i: {
    eventId: string;
    caseId: string;
    accountIds: readonly string[];
    label: 'HUMAN' | 'BOT';
    source?: 'FRAUD_ACTIONED' | 'FRAUD_APPEAL_ACCEPTED';
    version?: number;
    actedBy?: string;
  }): Promise<void>;
}

export interface FraudTicketDirectory {
  listForAction(i: { eventId: string; payerAccountIds: readonly string[] }): Promise<readonly import('./fraud-action.js').FraudTicketRef[]>;
}

export interface FraudCancellations {
  cancel(i: {
    approvalId: string;
    caseId: string;
    eventId: string;
    targets: readonly import('./fraud-action.js').FraudCancelTarget[];
    requestedBy: string;
    approvedBy: string;
    approvedAtMs: number;
  }): Promise<readonly { ticketId: string; outcome: 'ACCEPTED' | 'SKIPPED_ALREADY_ENDED' | 'SKIPPED_ENTRY_STARTED' | 'SKIPPED_HOLDER_CHANGED' | 'FAILED'; cancellationId?: string; refundAmount?: number; withdrawnTransferOfferId?: string; failureCode?: string }[]>;
}

export interface FraudIdentityHold {
  restrict(i: { accountId: string; caseId: string; version: number; untilMs: number }): Promise<void>;
  lift(i: { accountId: string; caseId: string; version: number }): Promise<void>;
}

/** queue-svc·purchase-svc SetBookingRestriction. caseId는 받는 쪽에 싣지 않는다(보낼 사본 행에는 없다) */
export interface FraudRestrictionCopies {
  set(i: { accountId: string; caseId?: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number }): Promise<void>;
}

/** 예매 제한 집행 사본을 받는 곳(docs/data.md booking_restriction_dispatch.target, ops 0057, ADR-0415) */
export type RestrictionCopyTarget = 'QUEUE' | 'PURCHASE';
/** 보낼 사본을 보내는 차례(queue 먼저, 입장 확정이 먼저 막히게) */
export const RESTRICTION_COPY_TARGETS: readonly RestrictionCopyTarget[] = ['QUEUE', 'PURCHASE'];
export type RestrictionDispatchState = 'PENDING' | 'APPLIED' | 'FAILED';

/**
 * docs/data.md booking_restriction_dispatch(ops 0057, ADR-0415). 계정·받는 곳마다 한 행이고 보낼 사본의 값(제한 ID·상태·끝 시각·판)을 그대로 담는다.
 * 받는 쪽 사본(q:rst·s:rst)이 계정 단위라 행도 계정 단위다. 판이 같거나 클 때만 바꿔 넣는다.
 */
export interface RestrictionDispatchRow {
  readonly accountId: string;
  readonly target: RestrictionCopyTarget;
  readonly restrictionId: string;
  readonly restrictionState: 'ACTIVE' | 'LIFTED';
  readonly endsAtMs: number;
  readonly version: number;
  readonly state: RestrictionDispatchState;
  readonly attempts: number;
  /** 다음에 보낼 시각. APPLIED와 다시 보내지 않는 실패면 null */
  readonly nextAttemptAtMs: number | null;
  readonly claimedUntilMs: number | null;
  /** 마지막 실패의 gRPC 상태 이름. 받은 값·오류 원문은 두지 않는다 */
  readonly lastError: string | null;
  readonly result: string | null;
  readonly updatedAtMs: number;
  /**
   * 열어 둔 반영 실패 경보의 열쇠(ops 0060 failed_alert_key, ADR-0422 결정 2). FAILED가 되는 때 한 번 적고, 반영되면 그 열쇠로 풀고 비운다.
   * 더 큰 판으로 바꿔 넣어도 그대로 둔다(옛 열쇠의 경보를 새 판이 반영될 때 푼다)
   */
  readonly failedAlertKey: string | null;
}

/** 지표 ops_booking_restriction_dispatch_total{target,result}·ops_booking_restriction_dispatch_backlog{state}(ADR-0415) */
export interface RestrictionDispatchSignals {
  dispatch(target: RestrictionCopyTarget, result: 'applied' | 'retry' | 'failed' | 'stale'): void;
  backlog?(b: { readonly pending: number; readonly failed: number }): void;
}

/** 예매 제한 승인 실행 지표 ops_restriction_executions_total{kind,result}(ADR-0422 결정 1) */
export interface RestrictionExecutionSignals {
  execution(kind: 'FRAUD_ACTION' | 'BOOKING_RESTRICTION', result: 'done' | 'waiting' | 'failed'): void;
}

/**
 * 반영 실패 경보 BOOKING_RESTRICTION_DISPATCH_FAILED(SEV3, ADR-0422 결정 2)를 여닫는 경보 원장(ops RecordOpsAlert의 handle·resolve와 같은 모양).
 * 같은 열쇠의 열린 경보는 다시 열지 않고, 풀린 뒤 다시 열면 같은 열쇠의 경보가 다시 열린다
 */
export interface RestrictionDispatchAlertSink {
  handle(i: {
    readonly eventKey: string;
    readonly kind: string;
    readonly severity: 'SEV1' | 'SEV2' | 'SEV3';
    readonly source: string;
    readonly reason: string;
    readonly detail?: Record<string, unknown>;
    readonly createdAt?: string;
  }): Promise<unknown>;
  resolve(i: { eventKey: string; kind: string; reason: string; resolvedAt?: string }): Promise<unknown>;
}

/** 예매 제한 보낼 사본 저장소(ops 0057). restrict·lift가 제한 행과 같은 트랜잭션에 넣고, 작업 워커가 잡아 보낸다 */
export interface FraudRestrictionOutbox {
  /** 보낼 때가 된 행을 잡는다(next_attempt_at ≤ now, 잡음이 없거나 지남). next_attempt_at·계정·받는 곳 차례 */
  claimDue(nowMs: number, limit: number, claimMs: number): Promise<RestrictionDispatchRow[]>;
  /** 그 계정의 반영되지 않은(다시 보내지 않는 실패가 아닌) 행을 다음 시각과 상관없이 잡는다(승인 직후 보내기) */
  claimAccount(accountId: string, nowMs: number, claimMs: number): Promise<RestrictionDispatchRow[]>;
  /** 보낸 결과를 적고 잡음을 푼다. 그 사이 다른 판이 들어왔으면 바꾸지 않고 false다 */
  saveDispatch(row: RestrictionDispatchRow): Promise<boolean>;
  dispatchRowsOf(accountId: string): Promise<RestrictionDispatchRow[]>;
  /** 10분 다시 세우기: 끝나지 않은 ACTIVE 제한(계정마다 가장 큰 판)을 같은 판으로 다시 넣는다. 더 큰 판의 행은 그대로. 넣은 행 수 */
  rearmActive(nowMs: number): Promise<number>;
  /** 아직 반영되지 않은 행 수(지표) */
  backlog(): Promise<{ readonly pending: number; readonly failed: number }>;
}

/**
 * 예매 제한의 화면용 사본(core-svc support `sup:rst:{account}`)을 보낸다.
 * 집행 사본(q:rst·s:rst)이 아니라 팬 화면(GET /v1/booking-restrictions/me)에 답하는 값이고, 실패해도 실행은 끝난다(docs/data.md §3).
 * 필드 모양은 core.proto SetBookingRestrictionViewRequest와 같다.
 */
export interface FraudBookingRestrictionView {
  set(i: {
    accountId: string;
    restrictionId: string;
    reasonCode: string;
    state: 'ACTIVE' | 'LIFTED';
    startsAtMs: number;
    endsAtMs: number | null;
    appealDueAtMs: number;
    version: number;
  }): Promise<void>;
}

/** booking_restriction 행에서 사본에 실을 값. 행을 읽지 못한 조립(메모리)에서는 version만 있다. */
export interface FraudRestrictionState {
  readonly version: number;
  readonly reasonCode?: string;
  readonly startsAtMs?: number;
  readonly endsAtMs?: number;
  readonly appealDueAtMs?: number;
}

/** 부정 예매 이용 제한의 사유 코드(booking_restriction.reason_code, docs/data.md §3) */
export const FRAUD_RESTRICTION_REASON_CODE = 'FRAUD';

/** 계정 제한 행을 쓰는 트랜잭션의 계정 잠금 이름공간(ADR-0422 결정 7 '잠금 열쇠', ops-svc `ops.<이름공간>:<ID>` 규칙) */
export const BOOKING_RESTRICTION_LOCK_NAMESPACE = 'ops.booking-restriction';

/** 계정 잠금 열쇠 글 `ops.booking-restriction:{계정 ID 소문자}`. DB 판은 이 글로 `pg_advisory_xact_lock(hashtextextended(<열쇠 글>, 0))`을 잡는다 */
export function bookingRestrictionLockKey(accountId: string): string {
  return `${BOOKING_RESTRICTION_LOCK_NAMESPACE}:${accountId.toLowerCase()}`;
}

/**
 * 효력 제한 고르기(ADR-0422 결정 7 '사본에 싣는 것'): ACTIVE이고 끝 > 지금인 행 가운데 끝이 가장 늦은 것, 같으면 사유 FRAUD, 그다음 판이 큰 것.
 * 끝이 지금과 같은 행은 끝난 것이다. 없으면 undefined
 */
export function effectiveRestriction<T extends { readonly status: string; readonly endsAtMs: number; readonly reasonCode: string; readonly version: number }>(rows: readonly T[], nowMs: number): T | undefined {
  let best: T | undefined;
  for (const r of rows) {
    if (r.status !== 'ACTIVE' || r.endsAtMs <= nowMs) continue;
    if (!best) {
      best = r;
      continue;
    }
    const byEnd = r.endsAtMs - best.endsAtMs;
    const byReason = Number(r.reasonCode === FRAUD_RESTRICTION_REASON_CODE) - Number(best.reasonCode === FRAUD_RESTRICTION_REASON_CODE);
    if (byEnd > 0 || (byEnd === 0 && (byReason > 0 || (byReason === 0 && r.version > best.version)))) best = r;
  }
  return best;
}

/**
 * 계정 사본(집행 사본·화면용 사본)에 실을 것(ADR-0422 결정 7): 그 계정의 효력 제한(ACTIVE)이고, 없으면 기준 행(방금 쓴 행)의 LIFTED다.
 * 제한 ID·사유·시작·끝·소명 기한은 그 행의 값, 판은 그 계정 모든 행의 가장 큰 판이다
 */
export interface AccountRestrictionCopy {
  readonly restrictionId: string;
  readonly reasonCode: string;
  readonly state: 'ACTIVE' | 'LIFTED';
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly appealDueAtMs: number;
  readonly version: number;
}

/** 승인 하나가 쓴 예매 제한 행(ops 0060 booking_restriction.approval_id, ADR-0422 결정 1). 마무리·다시 실행이 DB에서 읽는다 */
export interface RestrictionRowOfApproval extends FraudRestrictionState {
  readonly accountId: string;
  /** 사유 FRAUD의 사건 ID. 사유 ABUSE는 사건이 없어 null */
  readonly caseId: string | null;
  readonly restrictionId: string;
  readonly status: 'ACTIVE' | 'LIFTED' | 'EXPIRED';
  readonly untilMs: number;
}

export interface FraudRestrictionRows {
  /**
   * nowMs: 보낼 사본(ops 0057)을 함께 쓰는 저장소가 다음 시각에 쓰는 앱 시계(없으면 지금).
   * approvalId: 이 행을 쓴 승인(ops 0060). 마무리가 그 승인의 행을 찾고, 다시 실행이 같은 제한 ID·판을 쓴다(ADR-0422 결정 1)
   * 걸기·풀기는 계정 잠금 안에서 판을 그 계정 모든 행의 가장 큰 판 + 1로 쓰고(걸기는 미리 본 판과 큰 쪽), 보낼 사본에는 계정 사본(효력 제한, 없으면 방금 쓴 행의 LIFTED)을
   * 방금 쓴 행의 판으로 싣는다(ADR-0422 결정 7). 같은 제한 ID의 다시 쓰기(재시도)는 판을 그대로 둔다
   */
  restrict(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState>;
  lift(i: { accountId: string; caseId: string; restrictionId: string; version: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState>;
  activeForCase(caseId: string): Promise<readonly ({ accountId: string; caseId: string; restrictionId: string; untilMs: number } & FraudRestrictionState)[]>;
  /**
   * restrict가 그 계정·사건에 줄 판(쓰지 않고 읽기만 한다). identity SetRestrictedCiHold를 행보다 먼저 부를 때 같은 판을 싣는다(transfer-refund §7.4, ADR-0422 결정 1).
   * 없는 저장소(시험 대역)는 부르는 쪽이 넘긴 판을 쓴다
   */
  previewVersion?(i: { accountId: string; caseId: string; restrictionId: string; version: number }): Promise<number>;
  /** 승인 하나가 쓴 제한 행(ops 0060 approval_id). 계정 차례 */
  rowsOfApproval?(approvalId: string): Promise<readonly RestrictionRowOfApproval[]>;
  /**
   * 다시 실행(T16)의 다시 넣기(ADR-0422 결정 1·7): 그 행을 다시 쓰지 않고, 그 계정의 지금 효력 제한(없으면 그 행의 LIFTED)을 계정의 가장 큰 판으로
   * 보낼 사본 둘에 다시 넣는다. 판은 올리지 않는다. 돌려주는 판은 그 사본의 판(계정의 가장 큰 판)이다. 행이 없으면 undefined
   */
  requeue?(restrictionId: string, nowMs: number): Promise<FraudRestrictionState | undefined>;
  /** 그 계정의 지금 사본(효력 제한, 없으면 restrictionId 행의 LIFTED)과 계정의 가장 큰 판(ADR-0422 결정 7). 화면용 사본과 보낼 사본 없는 조립의 직접 보내기가 쓴다 */
  accountCopyOf?(i: { accountId: string; restrictionId: string; nowMs: number }): Promise<AccountRestrictionCopy | undefined>;
  /**
   * 아직 끝나지 않은 ACTIVE 제한 전부(10분 [가정]마다 집행 사본을 다시 보내는 작업용, docs/data.md `q:rst`·`Q-T59 ⑤`).
   * 사본이 장애 전환으로 사라져도 이 목록에서 다시 세운다.
   */
  listActive?(nowMs: number): Promise<readonly ({ accountId: string; caseId: string; restrictionId: string; untilMs: number } & FraudRestrictionState)[]>;
  /** 사유가 FRAUD인 예매 제한 ID가 어느 사건·계정의 것인가(R-T32 ⑥, 소명 RESTRICTION을 사건에 잇는 데 쓴다) */
  caseOfRestriction?(restrictionId: string): Promise<{ caseId: string; accountId: string } | undefined>;
}

/**
 * 소명 ID → 소명한 계정 링크(ops 0058 appeal_account, ADR-0415). 원본과 대조해 받은 소명의 계정을 먼저 적어,
 * 뒤이어 열리는 CS 처리함 APPEAL 건(target_ref = 소명 ID)의 SetAccountHold(kind APPEAL)가 그 계정을 싣게 한다.
 * CS 처리함 저장소(cases 모듈)가 구현한다.
 */
export interface FraudAppealAccounts {
  /** source는 이 소명이 기다리는 결정이다. AppealResults가 그 결정이 났는지 본다(ADR-0625) */
  linkAppealAccount(i: { appealId: string; accountId: string; nowMs: number; source?: AppealSource }): Promise<void>;
}

/** core-svc가 가진 소명 글과 결과(AppealRecordService, ADR-0625) */
export interface AppealRecordsPort {
  /** 없거나 닫혔거나 글을 지운 소명은 빠진다 */
  texts(appealIds: readonly string[]): Promise<ReadonlyMap<string, { readonly body: string; readonly submittedAtMs: number }>>;
  /** 그런 소명이 없으면 false */
  record(appealId: string, o: AppealVerdict): Promise<boolean>;
}

export interface FraudCaseNotifier {
  holderNotice(i: { eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; dueAtMs: number }): Promise<void>;
  actionNotice(i: { eventId: string; caseId: string; accountId: string; action: import('./fraud-action.js').FraudAction; ticketIds: readonly string[]; restrictionEndsAtMs: number | null }): Promise<void>;
  holderResult(i: { eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; result: 'CANCELED' | 'EXCLUDED' }): Promise<void>;
  objectionDecided(i: { eventId: string; caseId: string; accountId: string; decision: 'ACCEPTED' | 'REJECTED'; reason: string; restrictionLifted: boolean }): Promise<void>;
  restrictionLifted(i: { eventId: string; caseId: string; accountId: string }): Promise<void>;
  transferLockReleased(i: { eventId: string; caseId: string; accountId: string }): Promise<void>;
  deadlineNotice(i: { eventId: string; caseId: string; approvalId: string; leadMs: number; recipients: readonly string[] }): Promise<void>;
}

export interface FraudApproverIdentity {
  designations(adminAccountId: string): Promise<readonly string[]>;
  recentlyRevoked(adminAccountId: string): Promise<readonly { kind: string; revokedAtMs: number }[]>;
}

export interface FraudApproverDirectory {
  listEligible(): Promise<readonly string[]>;
}

export interface FraudAppealCopies {
  set(i: {
    caseId: string;
    eventId: string;
    accountId: string;
    version: number;
    lockActive: boolean;
    objectionDueAtMs: number | null;
    actionResult: Record<string, unknown> | null;
    party: 'PAYER' | 'HOLDER';
    /** 사건 상태. CLEARED면 팬 목록에서 숨긴다(IR-12). */
    caseStatus?: 'INVESTIGATING' | 'APPEAL_PENDING' | 'DECISION_PENDING' | 'ACTIONED' | 'OBJECTED' | 'CLEARED' | 'REVERSED';
    state?: 'OPEN' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
    reasonCategories?: readonly string[];
    dueAtMs?: number;
    lockedTicketIds?: readonly string[];
    heldTicketIds?: readonly string[];
    excludedTicketIds?: readonly string[];
    lockExpiresAtMs?: number | null;
    objectionState?: 'NONE' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED';
    objectionNote?: string | null;
    priorityPurchases?: readonly Record<string, unknown>[];
    restrictedUntilMs?: number | null;
    cancelledTicketIds?: readonly string[];
  }): Promise<void>;
}

export type FraudAppealCopy = Parameters<FraudAppealCopies['set']>[0];

/** core-svc에 사본 하나를 보내고 소명 요청의 전달 상태를 받는다(ADR-0558) */
export interface FraudAppealCopySender {
  set(i: FraudAppealCopy): Promise<import('./appeal-notice.js').AppealNoticeReceipt>;
}

export interface FraudApprovalRecord {
  approvalId: string;
  caseId: string;
  eventId: string;
  action: import('./fraud-action.js').FraudAction;
  accountIds: readonly string[];
  targets: readonly import('./fraud-action.js').FraudTicketRef[];
  restrictionEndsAtMs: number | null;
  reason: string;
  requestedBy: string;
  requesterRole?: string;
  dueAtMs: number;
  status: import('./fraud-action.js').FraudApprovalStatus;
  requestedAtMs?: number;
  /** 저장소가 요청 시각을 requestedAtMs 대신 받는 이름(통합 시험 계약). */
  nowMs?: number;
  /** 예매 제한 승인의 처리 기한(실행 시작 + 1영업일, ops 0060 execution_due_at, ADR-0422 결정 1). 다른 조치는 null */
  executionDueAtMs?: number | null;
  approverId: string | null;
  approvedAtMs: number | null;
  closeReason: string | null;
  approvals: readonly string[];
}

/** 한 사건의 열린 FRAUD_ACTION 하나 규칙을 DB가 거절했을 때(IR-11). */
export class FraudApprovalConflictError extends Error {}
/** 사건 판이 이미 바뀌어 트랜잭션을 되돌렸을 때(IR-07). */
export class FraudCaseConflictError extends Error {}

/**
 * FRAUD_ACTION 승인 업무 저장소(IR-04·IR-07·IR-11). 사건 상태·판·회원 변경과 승인 행을 같은 트랜잭션에 쓰고,
 * 조건부 전이(현재 상태·판)를 지켜 두 사람이 동시에 승인해도 하나만 성공하게 한다.
 */
export interface FraudApprovalStore {
  request(
    i: FraudApprovalRecord,
    o: {
      idem?: IdempotentWrite;
      result?: unknown;
      audit?: CaseAuditRecord;
      events: readonly FraudCaseRecord['events'][number][];
      caseStatus?: FraudCaseRecord['status'];
      /** 사건 상태·판·회원 변경을 승인 저장과 같은 트랜잭션에 쓴다(IR-04·IR-07). */
      caseNext?: FraudCaseRecord;
      expectedVersion?: number;
    },
  ): Promise<{ replayed: boolean }>;
  get(approvalId: string): Promise<FraudApprovalRecord | null>;
  list(q: { status?: readonly string[]; requesterId?: string; awaitingApprover?: string; limit: number }): Promise<FraudApprovalRecord[]>;
  /** 기한이 dueToMs까지인 승인을 기한 순(같으면 ID 순)으로 준다. 다음 쪽은 after에 앞 쪽의 마지막 행을 넘긴다 */
  listDue(q: { status: readonly string[]; dueToMs: number; after?: { dueAtMs: number; approvalId: string }; limit: number }): Promise<FraudApprovalRecord[]>;
  setStatus(i: {
    approvalId: string;
    status: import('./fraud-action.js').FraudApprovalStatus;
    approverId?: string | null;
    reason?: string | null;
    closeReason?: string | null;
    nowMs: number;
    /** 이 상태에서만 바꾼다(조건부 전이, IR-11). */
    from?: readonly import('./fraud-action.js').FraudApprovalStatus[];
    /** 예매 제한 승인의 처리 기한(ops 0060). 없으면(undefined) 그대로 둔다 */
    executionDueAtMs?: number | null;
    /** 사건 상태·판·회원 변경·기록·감사를 같은 트랜잭션에 쓴다(IR-07). */
    case?: {
      next: FraudCaseRecord;
      expectedVersion: number;
      events: readonly FraudCaseRecord['events'][number][];
      audit?: CaseAuditRecord;
    };
  }): Promise<{ ok: boolean }>;
  recordSummaryView(i: { approvalId: string; adminAccountId: string; nowMs: number }): Promise<number>;
  summaryViewedAt(i: { approvalId: string; adminAccountId: string }): Promise<number | null>;
  /** 두 곳 반영을 기다리는 예매 제한 승인(EXECUTING·처리 기한 있음)을 처리 기한·ID 차례로 limit개(ADR-0422 결정 1) */
  waitingExecutions(limit: number): Promise<FraudApprovalRecord[]>;
}

/** 취소 마감이 가까운데 결정하지 않은 사건이 있는 회차 하나. 회차와 사건 수만 싣는다(control-tower §9.2 '취소 마감 알림') */
export interface CancelDeadlineAlert {
  readonly eventId: string;
  readonly severity: 'SEV2' | 'SEV3';
  readonly caseCount: number;
}

/** 보존이 곧 끝나는 회차 하나. 회차와 열린 사건 수, 지우는 때만 싣는다(ADR-0700) */
export interface SourceExpiryAlert {
  readonly eventId: string;
  /** IP: 원래 IP와 행동 요약만, ALL: 조사 기록 전부 */
  readonly scope: 'IP' | 'ALL';
  readonly openCaseCount: number;
  readonly expiresAtMs: number;
}

export interface FraudAlerts {
  raise(i: { eventId: string; version: number; severity: 'SEV2' | 'SEV3'; kind: string }): Promise<void>;
  /** 지금 걸려 있어야 할 취소 마감 경보 전부. 구현하지 않으면 띄우지 않는다 */
  syncCancelDeadlines?(alerts: readonly CancelDeadlineAlert[]): Promise<void>;
  /** 지금 걸려 있어야 할 보존 끝 안내 전부 */
  syncSourceExpiry?(alerts: readonly SourceExpiryAlert[]): Promise<void>;
  /** 승인 없이 기한이 지나 조치 요청이 만료됐다(C-T68 ③). 요청한 사람과 승인할 사람이 함께 보는 관제 경보다 */
  approvalExpired?(i: { eventId: string; approvalId: string; action: import('./fraud-action.js').FraudAction }): Promise<void>;
}

/** 민감한 조사 자료를 누가 열었는지 남기는 접근 기록. 거절(DENIED)도 남겨 반복 시도를 볼 수 있게 한다 */
export interface InvestigationAccessLog {
  record(i: {
    accountId: string;
    role: string;
    action: string;
    eventId?: string;
    caseId?: string;
    clusterId?: string;
    /** 응답에 든 줄·점·파일 수(로그 줄) */
    rows?: number;
    /** 응답에 든 계정 수. 줄 수와 다를 때만 준다(그래프·리플레이). 법정 접속기록의 대상 건수다 */
    accounts?: number;
    /** 사람이 적은 사유. 법정 접속기록에만 싣고 로그에는 쓰지 않는다 */
    reason?: string;
    detail?: Record<string, unknown>;
    outcome: 'ALLOWED' | 'DENIED';
  }): Promise<void>;
}

export interface FraudOpsEventSink {
  emit(i: {
    opsEvent: 'FRAUD_SNAPSHOT' | 'FRAUD_CLUSTER_RUN' | 'FRAUD_RULE_TRIAL';
    stage: string;
    eventId: string;
    generation?: number;
    attempt?: number;
    trigger?: string;
    result?: string;
    clusterCount?: number | null;
    /** 규칙 돌려 보기에서 바꾼 규칙의 후보 수 */
    changedClusterCount?: number;
    durationMs?: number;
  }): void;
}

export interface SnapshotVerifier {
  verify(s: FraudSnapshotRecord): Promise<{ ok: boolean; mismatchedTables: string[] }>;
}

export interface FraudForensicsRunner {
  run(i: {
    eventId: string;
    generation: number;
    attempt: number;
    snapshotVersion: number;
    /** 이 판의 고정 시각·범위. inv-forensics cluster CLI가 같은 행 범위를 읽는 데 쓴다. */
    frozenAtMs?: number;
    rangeFromMs?: number | null;
    /** 회차 판매 설정의 1인 한도. 없으면 실행기 기본값 */
    limitPerPerson?: number;
    ruleVersion: string;
  }): Promise<
    /** result는 F-04-11 ClusterResult JSON이다. 있으면 실행기가 후보 묶음을 저장한다(F-04-19 결과 적재). */
    { ok: true; resultFingerprint: string; clusterCount: number; result?: unknown } | { ok: false; error: unknown }
  >;
}

/** 후보 계산 스케줄러가 보는 판매 창. 실제 core-svc 조회는 어댑터가 맡는다(F-04-19). */
export interface FraudEventWindow {
  readonly eventId: string;
  readonly opensAtMs: number;
  readonly saleEndsAtMs: number;
  readonly limitPerPerson: number;
}

export interface FraudEventWindows {
  list(nowMs: number): Promise<readonly FraudEventWindow[]>;
}

/** 기록 고정 판을 만드는 실행기. inv-forensics `snapshot` CLI를 부르는 어댑터가 구현한다. */
export interface FraudSnapshotFreezer {
  /** 적재 진행을 보고 지금 고정할지·늦은 적재로 고정할지 정한다. 없으면 바로 고정한다 */
  decide?(i: { eventId: string; windowEndsAtMs: number; nowMs: number }): Promise<{ action: 'freeze' | 'wait'; late: boolean }>;
  freeze(i: {
    eventId: string;
    version: number;
    frozenAtMs: number;
    rangeFromMs: number | null;
    prevHash: string | null;
    late: boolean;
  }): Promise<FraudSnapshotRecord>;
}

/** F-04-14 증거 객체 저장소. ops-svc는 넣기·읽기·법적 보존 걸기만 하고 dispose는 파기 정비만 부른다. */
export interface EvidenceObjectStore {
  readonly kind: 'S3' | 'MEMORY';
  putOnce(key: string, bytes: Uint8Array, contentType: string): Promise<'CREATED' | 'SAME' | 'DIFFERENT'>;
  get(key: string): Promise<Uint8Array | undefined>;
  list(prefix: string): Promise<readonly { key: string; sizeBytes: number }[]>;
  /** 시험·메모리 저장소 호환. 운영 파기는 EvidenceDisposer로만 한다(IR-09). */
  dispose?(prefix: string): Promise<void>;
}

/** 법적 보존 풀기·모든 판 지우기 전용 포트. 일반 저장소와 다른 신원·클라이언트로 조립한다(IR-09). */
export interface EvidenceDisposer {
  dispose(prefix: string): Promise<void>;
  /** 외부 게시물 캡처(증거 버킷 + 격리 버킷) 파기. 없으면 dispose로 대신한다. */
  disposeCapture?(prefix: string): Promise<void>;
}

export interface EvidenceInventory {
  read(i: {
    eventId: string;
    accountIds: readonly string[];
    fromMs: number;
    toMs: number;
    snapshotVersions: readonly number[];
    /** ARROW는 묶음에 넣을 파일만(rows 빈 배열), ROWS는 제출 범위를 고를 행만(arrow 빈 바이트). 없으면 둘 다 */
    need?: 'ARROW' | 'ROWS';
  }): Promise<{
    files: readonly { name: string; table: string; sql: string; arrow: Uint8Array; rows: readonly EvidenceRow[] }[];
    snapshots: readonly { version: number; invHash: string; tableRowCounts: Record<string, number> }[];
  }>;
}

export interface EvidenceDataRequests {
  approvedScope(i: { dataRequestId: string; eventId: string }): Promise<DataRequestScope | null>;
  attachSubmission(i: { dataRequestId: string; document: { mediaType: string; bytes: Uint8Array; sha256: string; rows: number } }): Promise<{ documentId: string; status?: string }>;
}

export interface EvidenceSubmissionBuilder {
  build(i: { scope: DataRequestScope; rows: readonly EvidenceRow[]; posts: readonly ExternalPostRecord[] }): Promise<{ mediaType: string; bytes: Uint8Array; sha256: string; rows: number }>;
}

export interface FraudEventInfo {
  get(eventId: string): Promise<{ eventName: string; showAtMs: number; salesOpenedAtMs: number } | null>;
}

export interface ExternalPostCaptures {
  putQuarantine(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  promote(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  putView(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | undefined>;
  dispose(prefix: string): Promise<void>;
}

export interface MalwareScanner {
  /** 격리 버킷에 있는 파일의 검사 결과를 묻는다(바이트를 넘기지 않는다). 모르면 PENDING이다 */
  scan(i: { key: string }): Promise<'CLEAN' | 'THREAT' | 'PENDING'>;
}

export interface FraudSeatDirectory {
  match(i: { eventId: string; claimedSeats: string }): Promise<readonly { ticketId: string; accountId: string; seatLabel: string }[]>;
}

export interface FraudInquiryReports {
  /** 신고가 접수된 CS 처리함 건의 문의 유형. 문의 건이 아니거나 없으면 null */
  publicPost(i: { reportCaseId: string; eventId: string }): Promise<{ inquiryType: string } | null>;
}

export interface FraudCompensationCases {
  open(i: { caseId: string; eventId: string; accountId: string; ticketId: string; reason: 'NO_SEAT' | 'ENTRY_STARTED'; actorId: string }): Promise<{ caseId: string }>;
}

/** SCR-071 연결 그래프. IP 점의 label은 가린 값이고 원문은 revealIps로만 준다(IR-01). */
export interface FraudGraphNode {
  readonly nodeId: string;
  readonly kind: 'ACCOUNT' | 'DEVICE' | 'PAYMENT_METHOD' | 'CONTACT' | 'IP' | 'ASN';
  readonly label: string;
  readonly inCluster: boolean;
  /** IP만. 원래 IP가 남아 있어 열 수 있는가 */
  readonly ipAvailable?: boolean;
}
export interface FraudGraphEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: string;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly count: number;
}
export interface FraudGraphView {
  readonly nodes: readonly FraudGraphNode[];
  readonly edges: readonly FraudGraphEdge[];
  readonly truncated: boolean;
}
export interface FraudGraphSource {
  graph(scope: FraudGraphScope): Promise<FraudGraphView>;
  revealIps(scope: FraudGraphScope, nodeIds: readonly string[]): Promise<readonly { nodeId: string; ip: string }[]>;
}

/** 사건·회차·빼지 않은 계정 범위. 어댑터는 이 범위 밖의 회차·계정을 읽지 않는다 */
export type { FraudGraphScope, GraphNodeRecord } from './fraud-graph.js';

/** fraud_graph_node 대응표. IP 점만 source_request_id로 원문 요청을 찾고, 목록·동기화는 사건 범위다 */
export interface StoredGraphNodeRecord extends GraphNodeRecord {
  /** 0064의 node_id는 UUID다. 값에서 계산하지 않고 randomUUID()로 만든다 */
  readonly nodeId: UUID;
}
export interface FraudGraphNodeStore {
  list(caseId: string): Promise<readonly StoredGraphNodeRecord[]>;
  /** 응답에 실린 점만 넣는다. 이미 있는 (사건,종류,값)·IP 대표 요청은 그대로 둔다 */
  sync(caseId: string, nodes: readonly GraphNodeRecord[]): Promise<void>;
  /** 그 사건의 IP 점 가운데 nodeIds에 든 것만. 다른 사건의 ID는 돌려주지 않는다 */
  listIps(caseId: string, nodeIds: readonly string[]): Promise<readonly StoredGraphNodeRecord[]>;
}

export type IpRevealDecision = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

/** IP 원문 하루 상한. 계정·UTC 하루 키로 세고 거절은 세지 않는다 */
export interface IpRevealLimiter {
  take(i: { accountId: string; points: number; nowMs: number }): Promise<IpRevealDecision>;
}

/** F-04-14 증거 저장소. 묶음·관리 연속성·내보내기·외부 게시물을 같은 트랜잭션 규칙으로 쓴다. */
export interface FraudEvidenceStore {
  readonly auditsWrites: boolean;
  putBundle(b: EvidenceBundleRecord, c: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>, o?: { idem?: IdempotentWrite; result?: unknown }): Promise<{ replayed: boolean; result?: unknown }>;
  getBundle(bundleId: string): Promise<EvidenceBundleRecord | null>;
  /** 최신순(같은 시각이면 ID 순). 커서는 앞 쪽의 마지막 묶음 ID이고, 그 회차에 없는 커서면 InvalidListCursorError를 던진다 */
  listBundles(q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: EvidenceBundleRecord[]; nextCursor: string | null }>;
  /** 사건 상세 evidenceBundleIds를 만든 순서로 준다(IR-07). 없으면 listBundles를 페이지로 읽어 만든 순서로 정렬한다. */
  listBundleIdsForCase?(eventId: string, caseId: string): Promise<readonly string[]>;
  updateBundle(b: EvidenceBundleRecord, expectedStatus?: readonly EvidenceBundleStatus[]): Promise<boolean>;
  /** 묶음 갱신과 관리 연속성 행 추가를 한 트랜잭션으로 쓴다(IR-06). */
  updateBundleWithCustody?(b: EvidenceBundleRecord, c: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>, expectedStatus?: readonly EvidenceBundleStatus[], o?: { idem?: IdempotentWrite; result?: unknown }): Promise<boolean>;
  appendCustody(bundleId: string, c: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>): Promise<CustodyRecord>;
  listCustody(bundleId: string): Promise<CustodyRecord[]>;
  listDueForBuild(nowMs: number, limit: number): Promise<EvidenceBundleRecord[]>;
  listDueForDispose(nowMs: number, limit: number): Promise<EvidenceBundleRecord[]>;
  putExport(e: EvidenceExportRecord, custody: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>, o?: { idem?: IdempotentWrite; result?: unknown }): Promise<void>;
  exportCountSince(actorId: string, sinceMs: number): Promise<number>;
  listClosedCases(eventId: string): Promise<FraudCaseRecord[]>;
  putPost(p: ExternalPostRecord, o?: { idem?: IdempotentWrite; result?: unknown }): Promise<{ replayed: boolean; result?: unknown }>;
  getPost(postId: string): Promise<ExternalPostRecord | null>;
  /** 최신순(같은 시각이면 ID 순). 커서 규칙은 listBundles와 같다 */
  listPosts(q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: ExternalPostRecord[]; nextCursor: string | null }>;
  updatePost(p: ExternalPostRecord): Promise<boolean>;
  listPendingScans(limit: number): Promise<ExternalPostRecord[]>;
  /** 수집본이 남은 회차 */
  listPostEvents(): Promise<readonly string[]>;
  /** 그 회차의 수집본 가운데 파기해도 되는 것. 연결된 사건이 진행 중이거나 그 사건의 증거 묶음이 남아 있으면 빼고, 봉인하지 않은 증거 묶음이 있는 회차는 비운다 */
  listDisposablePosts(eventId: string, limit: number): Promise<ExternalPostRecord[]>;
  /** 행을 지우고 같은 트랜잭션에 파기 기록을 적는다. 이미 없으면 false */
  erasePost(postId: string, nowMs: number): Promise<boolean>;
  findByIdempotent(idem: IdempotentWrite): Promise<IdempotentLookup>;
  /** 있으면 하루 검증이 프로세스 밖의 묶음까지 본다. 메모리 시험 저장소에는 없다. */
  listAllBundles?(limit: number): Promise<EvidenceBundleRecord[]>;
}

