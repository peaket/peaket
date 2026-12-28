// 지급 승인 업무 저장·payment-svc 호출·재인증 포트.
import type { AuditChain } from '../../audit/index.js';
import type { AuditRecord } from '../../audit/audit.js';
import type { PayoutApprovalRecord, PayoutBatchDetailView, PayoutBatchView, PayoutPgStore } from './payout-approval.js';
import type { ExpiryAttemptStatus, ExpiryBacklogSide, ExpiryDeliveryFailure, ExpiryUnknownReason } from './payout-expiry.js';

/** 지급 만료 시도 한 행(docs/data.md payout_expiry_attempt, ADR-0452). 시각은 앱 시계의 밀리초이고, 값이 없으면 null이다 */
export interface PayoutExpiryAttempt {
  readonly batchId: string;
  readonly approvalId: string | null;
  readonly pg: 'TOSS' | 'PORTONE';
  readonly payoutDate: string;
  readonly status: ExpiryAttemptStatus;
  /** 답을 모르는 채 이어진 시도 수 */
  readonly attempts: number;
  /** 답을 모르기 시작한 시각. 다시 불러도 그대로다 */
  readonly requestedAtMs: number;
  readonly lastAttemptAtMs: number;
  readonly lastError: ExpiryUnknownReason | ExpiryDeliveryFailure | null;
  readonly confirmedAtMs: number | null;
  readonly postponedPayoutDate: string | null;
  readonly promoterIds: readonly string[] | null;
  readonly notifyRequired: boolean;
  readonly notifyClaimedUntilMs: number | null;
  readonly deliveredPromoterIds: readonly string[];
  readonly alertedAtMs: number | null;
  readonly notifiedAtMs: number | null;
}

/** 밀린 묶음: 답을 모르는 것(모르기 시작한 시각부터)과 덜 보낸 것(확인한 시각부터) */
export interface PayoutExpiryBacklog {
  readonly unconfirmed: ExpiryBacklogSide;
  readonly undelivered: ExpiryBacklogSide;
}

/**
 * 지급 만료 시도 원장. 묶음마다 한 행이고, 메서드마다 짧은 문장 하나다. 열린 행은 답을 모르거나(REQUESTED) 알림을 맡고 덜 보낸(CONFIRMED) 행이다.
 * nowMs는 앱 시계 값이다.
 */
export interface PayoutExpiryLedger {
  /** payment를 부르기 전에 시도를 적고 바뀐 행을 준다. REQUESTED면 시도 수만 늘고, REFUSED면 새 시도로 다시 열며, CONFIRMED는 상태를 바꾸지 않는다 */
  open(i: { batchId: string; approvalId: string | null; pg: 'TOSS' | 'PORTONE'; payoutDate: string }, nowMs: number): Promise<PayoutExpiryAttempt>;
  /** REQUESTED일 때만 실패 이름을 적는다 */
  unknown(batchId: string, failure: ExpiryUnknownReason, nowMs: number): Promise<void>;
  /** REQUESTED일 때만 REFUSED로 닫는다 */
  refuse(batchId: string, nowMs: number): Promise<void>;
  /** 만료를 확인했다. 날짜·목록·시각은 처음 값만 남고, 알림 책임은 참으로만 커진다. 행이 없으면 던진다 */
  confirm(batchId: string, i: { postponedPayoutDate: string; promoterIds: readonly string[]; notifyRequired: boolean }, nowMs: number): Promise<void>;
  /** 열린 행. 모르기 시작한 시각·묶음 ID 차례 */
  listOpen(limit: number): Promise<readonly PayoutExpiryAttempt[]>;
  /** 덜 보낸 행의 보내기를 잡는다. 다른 파드가 잡은 시간 안이거나 보낼 행이 아니면 undefined */
  claimDelivery(batchId: string, nowMs: number): Promise<PayoutExpiryAttempt | undefined>;
  recordDelivered(batchId: string, promoterId: string): Promise<void>;
  recordAlerted(batchId: string, nowMs: number): Promise<void>;
  /** 실패 이름만 적는다. 잡은 시간은 놓지 않는다(같은 바퀴의 다른 파드가 곧바로 다시 보내지 않게) */
  recordDeliveryFailure(batchId: string, failure: ExpiryDeliveryFailure): Promise<void>;
  /** 경보와 모든 판매자를 다시 세어 다 보냈을 때만 끝낸다. 끝냈으면 true */
  finishDelivery(batchId: string, nowMs: number): Promise<boolean>;
  backlog(): Promise<PayoutExpiryBacklog>;
  /**
   * 알림을 맡은 확인 행 가운데 미룬 지급일이 오늘(KST, YYYY-MM-DD)과 같거나 뒤인 것.
   * 다 보낸 뒤에도 지급일이 지나기 전까지는 지금 미뤄진 묶음이라 든다(F-06-3-notice 계획 §3.3)
   */
  listUnapproved(todayKst: string): Promise<readonly PayoutExpiryAttempt[]>;
}

export interface PayoutApprovalStore {
  /** 상태 행과 감사 기록을 같은 트랜잭션에 쓴다(감사 기록이 있으면) */
  insert(record: PayoutApprovalRecord, audit?: AuditRecord): Promise<void>;
  find(approvalId: string): Promise<PayoutApprovalRecord | undefined>;
  findActiveByBatch(batchId: string): Promise<PayoutApprovalRecord | undefined>;
  /** version 조건부 갱신과 감사 기록을 같은 트랜잭션에 쓴다. 다른 승인이 먼저 갱신했으면 false */
  save(record: PayoutApprovalRecord, audit?: AuditRecord): Promise<boolean>;
  list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<PayoutApprovalRecord[]>;
  /** 그 묶음의 모든 지급 승인(상태와 상관없이). 없으면 빈 배열 */
  listByBatch(batchId: string): Promise<PayoutApprovalRecord[]>;
  /** 그 묶음의 REJECTED 승인이 있는가. 반려는 payment가 묶음을 지운 뒤에만 저장되므로 '만료된 적이 없다'는 증거다(ADR-0452 결정 5) */
  wasReleased(batchId: string): Promise<boolean>;
  /** 15시 만료의 시도 원장. 저장소의 칸이라 조립이 빠뜨릴 수 없다 */
  readonly expiry: PayoutExpiryLedger;
}

export interface PayoutPaymentClient {
  createBatch(input: { pg: 'TOSS' | 'PORTONE'; pgStore: PayoutPgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; actor: string }): Promise<PayoutBatchView>;
  listBatches(filter: { payoutDate?: string | undefined; pg?: string | undefined; pgStore?: string | undefined; status?: readonly string[] | undefined; limit: number }): Promise<PayoutBatchView[]>;
  /** SCR-049 묶음 상세(정산서·지급 건·보류·KYC 예고). */
  getBatchDetail(batchId: string): Promise<PayoutBatchDetailView>;
  approveBatch(batchId: string, approvalId: string, payeeDigest?: string): Promise<PayoutBatchView>;
  executeBatch(batchId: string): Promise<PayoutBatchView>;
  /**
   * 15시 미승인 만료(F-06-3). PREPARED·PENDING_APPROVAL이고 지급 건이 없을 때만 푼다.
   * promoterIds는 실제로 지급을 미룬 판매자(정렬·중복 없음), firstExpiry는 이 호출이 만료 전이를 했는지다.
   * 두 칸은 계약상 필수다(F-06-3 S1b §2.2). 옛 payment(롤링 배포)·계약 위반 응답이 빠뜨리는 경우는
   * 응용 expireDue가 경계에서 없음으로 읽어 닫는다(알림 0, 만료는 성공).
   */
  expireBatch?(batchId: string, input: { approvalId: string; postponedPayoutDate: string }): Promise<{ batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: readonly string[]; firstExpiry: boolean }>;
  /** 반려한 배치를 풀어 정산서를 CONFIRMED로 되돌린다(CONS-V02). */
  releaseBatch(batchId: string): Promise<void>;
  recordPortoneExecution(batchId: string, bulkPayoutId: string): Promise<PayoutBatchView>;
  listStatements(filter: { kind?: string | undefined; status?: string | undefined; pg?: string | undefined; pgStore?: string | undefined; payoutDate?: string | undefined; limit: number }): Promise<unknown[]>;
  listReceivables(filter: { limit: number; cursor?: string | undefined; status?: readonly string[] | undefined }): Promise<ReceivablePageView | unknown[]>;
  /** 보증금·이행보증보험 충당(payment-svc 내부). commander 재인증은 ops가 먼저 확인한다. */
  collectGuarantee(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }): Promise<unknown>;
  /** 미수금 청구·회수·손실 수동 전이(F-07-15 I-01). payment 내부 경로 셋. 없으면 503 */
  billReceivable?(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }): Promise<unknown>;
  collectReceivable?(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string; amount: number }): Promise<unknown>;
  writeOffReceivable?(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }): Promise<unknown>;
  /** 결제사 서킷 상태(재개 조건 표시). payment-svc 내부 /internal/v1/circuits */
  listCircuits(): Promise<{ items: { pg: 'TOSS' | 'PORTONE' | 'SIMULATOR'; state: 'closed' | 'half_open' | 'open' }[] }>;
}

/** 미수금 목록 쪽(SCR-049 ⑤, F-07-15-cursor). nextCursor가 null이면 끝이다(guidelines §3) */
export interface ReceivablePageView {
  items: unknown[];
  nextCursor: string | null;
}

/** payment-svc 내부 조정 행 한 줄(ops가 승인 업무와 대조할 값만) */
export interface SettlementAdjustmentRow {
  adjustmentId: string;
  statementId: string;
  approvalId: string;
  reasonCode: string;
  disputeId: string | null;
  amount: number;
  status: 'PENDING' | 'APPLIED' | 'VOID';
}

/**
 * payment-svc 정산서 이의 기각·수기 조정 내부 HTTP(F-07-5, ADR-0368 결정 6·7·8). payment 4xx는 그 상태·종류 그대로,
 * 5xx·시간 초과·연결 실패는 503으로 전한다.
 */
export interface SettlementPaymentClient {
  dismissDispute(statementId: string, input: { reason: string; actorId: string }): Promise<unknown>;
  registerAdjustment(statementId: string, input: { approvalId: string; amount: number; reasonCode: string; disputeId?: string | undefined; evidenceNote?: string | undefined; requestedBy: string }): Promise<SettlementAdjustmentRow>;
  applyAdjustment(approvalId: string): Promise<unknown>;
  voidAdjustment(approvalId: string): Promise<unknown>;
  /** 정산서 단건 승인 브리프(F-06-3 S3). payment 내부 GET .../approval-brief의 원본을 그대로 준다. 없는 ID는 404 */
  getStatementBrief(statementId: string): Promise<unknown>;
}

/** 위험 작업의 재인증 작업 묶음(identity reauth 토큰의 act, authz-matrix §6, ADR-0206·0322) */
export type ReauthAct = 'APPROVAL' | 'OPS_COMMAND' | 'PERMISSION_CHANGE';
export interface ApprovalReauthVerifier {
  verify(token: string | undefined, o: { sessionId: string; act: ReauthAct }): Promise<{ accountId: string; factors: string[] }>;
}
/** 재인증 확인기·jti 저장소에 닿지 못했다(받는 층은 503 reauth-unavailable, Retry-After 5초 [가정]) */
export class ReauthUnavailable extends Error {
  constructor(cause?: unknown) {
    super('재인증 확인기나 jti 저장소에 닿지 못했다', { cause });
    this.name = 'ReauthUnavailable';
  }
}

/** 기각된 정산 이의의 CS 건을 닫는다 */
export interface StatementDisputeCaseClosing {
  dismissed(statementId: string, actorId: string, nowMs: number): Promise<void>;
}

export const PAYOUT_APPROVAL_STORE = Symbol.for('peaket.ops.payout-approval-store');
export const PAYOUT_PAYMENT_CLIENT = Symbol.for('peaket.ops.payout-payment-client');
export const APPROVAL_REAUTH_VERIFIER = Symbol.for('peaket.ops.approval-reauth-verifier');
export const PAYOUT_AUDIT_CHAIN = Symbol.for('peaket.ops.payout-audit-chain');
export const SETTLEMENT_PAYMENT_CLIENT = Symbol.for('peaket.ops.settlement-payment-client');

/** 지급 클라이언트가 정산 이의·조정 경로도 갖는가(HttpPayoutPaymentClient는 둘 다 갖는다) */
export const isSettlementPaymentClient = (v: unknown): v is SettlementPaymentClient =>
  typeof v === 'object' && v !== null && ['dismissDispute', 'registerAdjustment', 'applyAdjustment', 'voidAdjustment', 'getStatementBrief'].every((m) => typeof (v as Record<string, unknown>)[m] === 'function');

export type PayoutAuditChain = Pick<AuditChain, 'append'>;
