// 정산서·지급 묶음·KYC·미수금 도메인(BUILD_ORDER BAT-610 잔여, FR-062, POL-038·POL-039, ADR-0047·0062·0101).
// 금액 식과 상태 전이는 docs/features/settlement.md §4·§5·§6, 표는 docs/data.md settlement_statement…payout.
// 이 파일은 프레임워크·저장소를 모른다(순수 값·식·전이 규칙). 금액은 원 단위 정수, 수수료율은 만분율(bp, 10000 = 100%)이다.
// 전이 표를 다른 곳에 다시 적지 않는다. 저장소·유스케이스·어댑터가 모두 여기의 식과 상태 값을 쓴다.
import { createHash } from 'node:crypto';
import { bankBusinessDaysAfter } from './bank-calendar.js';
import { payoutApprovalDueAt } from './payee-digest.js';

export type Pg = 'TOSS' | 'PORTONE';
/** 토스페이먼츠 결제 상점(settlement §3). ONSITE는 매표소 단말기다(ADR-0648). 정산서와 대사를 이 차례로 상점마다 따로 낸다 */
export const PG_STORES = ['STANDARD', 'ESCROW', 'ONSITE'] as const;
export type PgStore = (typeof PG_STORES)[number];
export type StatementKind = 'EVENT' | 'PRODUCT';
export type StatementStatus = 'CALCULATED' | 'NOTIFIED' | 'DISPUTED' | 'CONFIRMED' | 'HELD' | 'SCHEDULED' | 'FAILED' | 'PAID' | 'CARRIED_OVER' | 'SUPERSEDED';
/** RECALCULATION: 회차 취소·연기 환급의 다시 계산 대기(settlement §4.4 HELD, ADR-0380 결정 4) */
export type HoldReason = 'KYC' | 'ACCOUNT_CHANGE' | 'BALANCE' | 'ACCOUNT_MISMATCH' | 'SALE_SUSPENDED' | 'RECALCULATION';
export type DisputeReasonCode = 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER';
export type KycStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
/** 토스페이먼츠 셀러 상태(settlement §3·§6, ADR-0369 결정 3). PARTIALLY_APPROVED는 KYC 예고 대상이고, 묶을 수 있는 상태는 PARTIALLY_APPROVED·APPROVED다. */
export type TossSellerStatus = 'PENDING' | 'APPROVAL_REQUIRED' | 'PARTIALLY_APPROVED' | 'APPROVED' | 'KYC_REQUIRED' | 'REJECTED';
export const TOSS_SELLER_STATUSES: readonly TossSellerStatus[] = ['PENDING', 'APPROVAL_REQUIRED', 'PARTIALLY_APPROVED', 'APPROVED', 'KYC_REQUIRED', 'REJECTED'];
/** 지급 건 FAILED의 갈래(settlement §12) */
export type PayoutFailureClass = 'ACCOUNT' | 'TRANSIENT' | 'LIMIT_KYC' | 'UNKNOWN';
/** 지급 쪽 CS 건 요청 종류(payment 0029 settlement_case_request, ADR-0369 결정 10) */
export type SettlementCaseKind =
  | 'PAYOUT_ERROR'
  | 'PAYOUT_FAILED'
  | 'PAYOUT_DELAYED'
  | 'SELLER_KYC_REQUIRED'
  | 'PG_BALANCE_MISMATCH'
  | 'PORTONE_PAYOUT_EXECUTION'
  | 'PORTONE_LEDGER_MISMATCH'
  /** 대사 불일치로 뺀 결제가 풀린 뒤의 조정 제안(F-07-8 I-05, ADR-0380 결정 7) */
  | 'SETTLEMENT_ADJUSTMENT_SUGGESTED';
/** ops 받기의 거절 까닭(F-07-7 계획 §5.1 (파) (마)). 일시 실패(연결·401·429·5xx)는 세지 않는다 */
export type OpsRefusal = 'NOT_ACCEPTED' | 'HTTP_400' | 'HTTP_422';
/** 지급대행을 등록하는 곳(ADR-0370 결정 1). TOSS_ONSITE는 현장 단말기 상점의 지급대행 키가 있는 환경만이다(ADR-0648) */
export type PayoutAgency = 'PORTONE' | 'TOSS_STANDARD' | 'TOSS_ESCROW' | 'TOSS_ONSITE';
export type PayoutAgencyOutcome = 'REGISTERED' | 'UPDATED' | 'SKIPPED' | 'FAILED';
export type PayoutAgencyResults = Record<Exclude<PayoutAgency, 'TOSS_ONSITE'>, PayoutAgencyOutcome> & { TOSS_ONSITE?: PayoutAgencyOutcome };
export type GuaranteeKind = 'DEPOSIT' | 'PERFORMANCE_BOND';
export type PayoutBatchStatus = 'PREPARED' | 'PENDING_APPROVAL' | 'APPROVED' | 'SUBMITTED' | 'COMPLETED' | 'PARTIAL_FAILED' | 'EXPIRED';
export type PayoutStatus = 'REQUESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELED';
export type ReceivableCause = 'REFUND_AFTER_PAYOUT' | 'CHARGEBACK' | 'COMPENSATION_ADVANCE' | 'NEGATIVE_STATEMENT';
export type ReceivableStatus = 'OPEN' | 'OFFSET' | 'GUARANTEE' | 'BILLED' | 'CLOSED' | 'WRITTEN_OFF';

export interface ReceivableRecord {
  receivableId: string;
  promoterId: string;
  /**
   * 파트너사 상호(목록 응답에만 싣는다). payment가 판매 승인 때 core promoter.legal_name을 복사한
   * seller_kyc.legal_name이고, 없거나 빈 값이면 null이다. 화면은 null이면 promoterId를 보인다(F-07-15-partner).
   */
  promoterName?: string | null;
  /** 돈이 빠진 결제사. COMPENSATION_ADVANCE(배상금 미리 지급)는 결제사 무관이라 null이다(ADR-0317) */
  pg: Pg | null;
  cause: ReceivableCause;
  /** 원래 회차. 상품 환급은 null */
  eventId?: string | null;
  /** 원천 참조. 배상은 `compensation:{id}`이고 부분 유일 인덱스의 재료다(0024) */
  sourceRef?: string | null;
  amount: number;
  remaining: number;
  status: ReceivableStatus;
  createdAt: Date;
  updatedAt: Date;
  // ---- 계산 뒤 환급의 미수금(payment 0033, F-07-8 I-02, docs/data.md partner_receivable). 다른 원인은 비운다 ----
  /** 원래 정산서 */
  statementId?: string | null;
  /** 원래 회차의 고정 수수료율(만분율) */
  commissionRateBp?: number | null;
  /** 환불액 */
  refundAmount?: number | null;
  /** 뺀 수수료 몫(원 미만 버림) */
  commissionShare?: number | null;
  /** 뺀 수수료 몫의 부가세(원 미만 버림). amount = refundAmount − commissionShare − commissionVatShare */
  commissionVatShare?: number | null;
}

/**
 * 미수금 목록의 파트너 이름(seller_kyc.legal_name 사본)을 계약 모양으로 다듬는다(F-07-15-partner).
 * 문자열이면 앞뒤 공백을 지우고, 빈 값이거나 문자열이 아니면 null이다. 화면은 null이면 promoterId를 보인다.
 */
export function receivablePromoterName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export interface ReceivableMoveRecord {
  /** 0026부터 이동마다 하나. 기존 코드는 생략하고 저장소가 채운다 */
  moveId?: string;
  receivableId: string;
  /** 회수·손실처럼 근거 정산서가 없는 이동은 null(0034, F-07-15) */
  statementId: string | null;
  amount: number;
  /** SUPERSEDED: 다시 계산으로 옛 판의 NEGATIVE_STATEMENT 미수금을 남은 금액만큼 닫음(ADR-0380 결정 8) */
  kind?: 'OFFSET' | 'GUARANTEE' | 'COLLECTED' | 'WRITE_OFF' | 'REVERSAL' | 'SUPERSEDED';
  /** REVERSAL이 되돌린 이동 기록(payment 0033, 외래 키 없음) */
  reversesId?: string | null;
  movedAt: Date;
}

/** 미수금 수동 전이 한 건(0034, F-07-15 I-01). 청구·회수·손실의 멱등 기록이고 감사 근거다 */
export type ReceivableActionKind = 'BILLED' | 'COLLECTED' | 'WRITE_OFF';

export interface ReceivableActionRecord {
  actionId: string;
  idempotencyKey: string;
  receivableId: string;
  promoterId: string;
  kind: ReceivableActionKind;
  /** BILLED는 그때의 remaining, COLLECTED는 받은 금액, WRITE_OFF는 남은 금액 */
  amount: number;
  remainingAfter: number;
  actor: string;
  reason: string;
  createdAt: Date;
}

export class SettlementProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
  ) {
    super(title);
    this.name = 'SettlementProblem';
  }
}

/** 같은 멱등 키를 다른 정산서나 다른 내용의 이의에 썼다(docs/api/guidelines.md §4) */
export const disputeKeyReused = () => new SettlementProblem('idempotency-key-reused', 422, '같은 멱등 키를 다른 이의에 썼습니다');

/** 겹친 계산이 같은 상품 항목이나 배송비를 먼저 정산서에 실었다(ADR-0525 결정 4). 아무것도 쓰지 않았다 */
export const productAlreadySettled = () => new SettlementProblem('product-already-settled', 409, '다른 계산이 같은 상품 항목이나 배송비를 먼저 정산서에 실었습니다');

/**
 * 지급 묶음의 상계가 읽은 미수금 남은 금액이 트랜잭션 안에서 달라졌다(겹친 다른 묶음·다시 계산이 먼저 썼다). 묶음은 아무것도 쓰지 않았고
 * 응용 층이 다시 판정한다(F-07-8 F-20·F-25: 같은 미수금을 겹쳐 상계해도 합계가 미수금을 넘지 않고 두 묶음 모두 만들어진다)
 */
export class ReceivableBalanceConflict extends SettlementProblem {
  constructor() {
    super('payout-batch-statement-conflict', 409, '미수금 잔액이 다른 지급 묶음과 겹쳤습니다');
    this.name = 'ReceivableBalanceConflict';
  }
}

export interface PaymentFact {
  paymentId: string;
  amount: number;
  cancelledAmount: number;
  status: string;
  failureCategory: string | null;
  /** 대사가 끝나지 않았으면 그 이유. 있으면 정산서 계산에서 빼고 excludedPayments에 남긴다(A1-H8). */
  excludedReason?: string | null;
  /**
   * 결제 원장의 승인 시각(payment.approved_at). 없는(null) CANCELED는 승인된 적 없이 대사가 닫은 취소라 판매 대금·환급·원본 목록 어디에도 넣지 않는다
   * (settlement §4.1 '전액 취소된 결제', F-07-5 리뷰 RV-01, A1-H3의 원래 경우).
   */
  approvedAt?: Date | null;
  /** 누적 취소 가운데 PEAKET 부담분(payment_cancel.settlement_burden = PEAKET, POL-038 ①②). 정산 환급·미수금에 넣지 않는다(F-07-8 I-02). 없으면 0 */
  peaketBorneRefund?: number;
  /** 마지막으로 끝난 결제 취소의 시각(계산 뒤 환급 훑기, F-07-8 I-02). 없으면 null */
  refundedAt?: Date | null;
}

/**
 * 지급액 식 하나(settlement §4.1 지급액 칸·§4.3 '적용', F-07-5 리뷰 RV-02): 판매 대금 − 환급 − 중개수수료 − 수수료 부가세 − 상계 + 조정 합계 + 반품 배송비(상품만, ADR-0539).
 * 계산·상품 계산·조정 적용·묶음 상계가 모두 이 함수를 쓴다. 0에서 자르지 않는다(0 아래는 감액 조정뿐이고 확정 때 CARRIED_OVER·NEGATIVE_STATEMENT가 된다).
 */
export const payoutAmountOf = (s: { grossAmount: number; refundAmount: number; commissionAmount: number; commissionVat: number; offsetAmount: number; adjustmentAmount?: number | undefined; returnFeeAmount?: number | undefined }): number =>
  s.grossAmount - s.refundAmount - s.commissionAmount - s.commissionVat - s.offsetAmount + (s.adjustmentAmount ?? 0) + (s.returnFeeAmount ?? 0);

export interface KycRecord {
  promoterId: string;
  status: KycStatus;
  businessVerified: boolean;
  representativeVerified: boolean;
  /** 사업자 상호·대표자 이름. 예금주 대조에만 쓰고 계좌번호와 함께 저장하지 않는다(A1-H7). */
  legalName?: string | null;
  representative?: string | null;
  verifiedAt: Date | null;
  source: string;
  updatedAt: Date;
  /** 토스 셀러 ID와 상태. seller.changed 웹훅이 상태를 바꾸고 KYC 예고가 이 값을 본다(0026) */
  tossSellerId?: string | null;
  tossSellerStatus?: TossSellerStatus;
}

export interface PayoutAccountRecord {
  promoterId: string;
  bankCode: string;
  accountLast4: string;
  version: number;
  changedAt: Date;
  holdUntil: Date;
  holderVerified: boolean;
  /** 결제사 수정 대기(payment 0030, ADR-0370 결정 5). 없으면 false로 읽는다(옛 행·고정된 F-07-6 시험) */
  agencySyncPending?: boolean;
}

/** 정산 계좌 변경 시도 한 번(payment 0030 payout_account_change, 덧붙이기만). 계좌번호·예금주명은 없다 */
export interface PayoutAccountChangeRecord {
  id: string;
  promoterId: string;
  actorAccountId: string;
  reauthJti: string;
  result: 'ACCEPTED' | 'HOLDER_MISMATCH' | 'AGENCY_FAILED';
  bankCode: string;
  accountLast4: string;
  /** ACCEPTED·AGENCY_FAILED만 */
  holdUntil: Date | null;
  agencyResults: PayoutAgencyResults;
  /** 재인증 토큰이 거친 요소(감사 본문 reauthFactors) */
  reauthFactors?: readonly string[];
  createdAt: Date;
  auditSentAt: Date | null;
  auditRefusedCount: number;
  auditFailedAt: Date | null;
}

/** 포트원 파트너 등록(payment 0030 portone_partner). 계좌번호는 없다 */
export interface PortonePartnerRecord {
  promoterId: string;
  portonePartnerId: string;
  contractId: string;
  registeredAt: Date;
  accountUpdatedAt: Date;
  lastAccountCheck: 'MATCHED' | 'MISMATCH' | null;
  lastAccountCheckedAt: Date | null;
  updatedAt: Date;
}

/** 포트원 이체 원장의 출금 하나(payment 0032 portone_transfer). 계좌번호 전체·예금주명은 없다 */
export interface PortoneTransferRecord {
  transferId: string;
  withdrawalType: string | null;
  payoutId: string | null;
  amount: number;
  bankCode: string | null;
  accountLast4: string | null;
  holderMatched: boolean | null;
  checkResult: 'MATCHED' | 'MISMATCH' | 'UNLINKED';
  transferredAt: Date;
  checkedAt: Date;
}

export type PortoneLedgerSyncName = 'WITHDRAWAL' | 'PARTNER_ACCOUNT';

/** 포트원 사후 대사 진행(payment 0032 portone_ledger_sync) */
export interface PortoneLedgerSyncRecord {
  name: PortoneLedgerSyncName;
  lastSuccessAt: Date | null;
  readThrough: Date | null;
  /** 'YYYY-MM-DD'(KST) */
  haltedOn: string | null;
  updatedAt: Date;
}

/** 운영 경보 요청(payment 0032 settlement_alert_request). 원인 쓰기와 같은 트랜잭션에 넣고 정산 일꾼이 보낸 뒤 requestedAt을 채운다 */
export interface SettlementAlertRequestRecord {
  eventKey: string;
  kind: string;
  severity: 'SEV2' | 'SEV3';
  sourceId: string;
  createdAt: Date;
  requestedAt: Date | null;
  refusedCount: number;
  failedAt: Date | null;
  lastRefusal: OpsRefusal | null;
}

export interface StatementRecord {
  statementId: string;
  promoterId: string;
  kind: StatementKind;
  eventId: string | null;
  pg: Pg;
  pgStore: PgStore;
  periodStart: string | null;
  periodEnd: string | null;
  grossAmount: number;
  refundAmount: number;
  commissionAmount: number;
  commissionVat: number;
  offsetAmount: number;
  payoutAmount: number;
  revision: number;
  supersedesId: string | null;
  excludedPayments: string[];
  status: StatementStatus;
  holdReason: HoldReason | null;
  disputeDueAt: Date | null;
  payoutDate: string | null;
  payoutBankCode: string | null;
  payoutAccountLast4: string | null;
  /** 이 정산서를 지급하는 묶음. 승인 시점에 묶여 실행은 이 목록만 지급한다(CONS-02). */
  payoutBatchId: string | null;
  /** 적용한 수기 조정의 합계(payment 0027, settlement §4.3). 없으면 0이다. 지급액 = 판매 대금 − 환급 − 수수료 − 부가세 − 상계 + 조정 합계 */
  adjustmentAmount?: number;
  /** 환급액에서 빼 판매자에게 주는 반품 배송비(상품 정산서만, payment 0068, ADR-0539). 수수료를 떼지 않는다 */
  returnFeeAmount?: number;
  /** 계산 때 쓴 고정 수수료율(만분율, payment 0033). 0033 이전 행은 비었다. 다시 계산·계산 뒤 환급 미수금이 이 값을 쓴다(F-07-8) */
  commissionRateBp?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StatementSource {
  statementId: string;
  sourceId: string;
  /**
   * SHIPPING: 상품 정산서가 실은 주문의 처음 배송비. sourceId가 주문, paymentId가 그 배송비를 실은 항목이다(ADR-0525 결정 4).
   * RETURN_FEE: 반품 배송비. sourceId와 paymentId가 core-svc의 환급 ID다(ADR-0628)
   */
  kind: 'GROSS' | 'REFUND' | 'SHIPPING' | 'RETURN_FEE';
  paymentId: string;
  amount: number;
}

export interface DisputeRecord {
  disputeId: string;
  statementId: string;
  reasonCode: DisputeReasonCode;
  detail: string;
  submittedBy: string;
  submittedAt: Date;
  /** SUPERSEDED: 다시 계산으로 옛 판이 바뀌어 닫힘(새 판에 다시 낸다, ADR-0380 결정 6) */
  result: 'ADJUSTED' | 'DISMISSED' | 'SUPERSEDED' | null;
  resolvedAt: Date | null;
  /** 기각·인정한 사람(관리 계정 ID, payment 0027) */
  resolvedBy?: string | null;
  /** 기각 사유(1~2,000자, payment 0027). 이의 인정은 조정 행이 근거다 */
  resolutionNote?: string | null;
  /** ops-svc CS 처리함 '정산 이의' 건을 연 시각(payment 0027). 비었으면 정산 일꾼이 다시 보낸다 */
  caseRequestedAt?: Date | null;
  /** ops 거절 횟수·영구 실패 시각(payment 0030, F-07-7 계획 §5.1 (파) (마)) */
  caseRefusedCount?: number;
  caseFailedAt?: Date | null;
  /** 낸 계정이 보낸 멱등 키(payment 0048). 그 전의 이의는 비었다 */
  idempotencyKey?: string | null;
}

/** 정산서 상태 전이 감사(A1V-12). 돈이 나가는 전이의 사유·행위자·이전 상태를 남긴다. */
export interface StatementAuditRecord {
  auditId: string;
  statementId: string;
  fromStatus: StatementStatus;
  toStatus: StatementStatus;
  reason: string;
  actor: string;
  createdAt: Date;
}

export interface PayoutBatchRecord {
  batchId: string;
  pg: Pg;
  pgStore: PgStore;
  payoutDate: string;
  totalAmount: number;
  statementCount: number;
  approvalId: string | null;
  portoneBulkPayoutId: string | null;
  pgBalanceKrw: number | null;
  pgBalanceSource: 'PG_API' | 'OPERATOR_CONSOLE' | null;
  pgBalanceObservedAt: Date | null;
  pgBalanceObservedBy: string | null;
  pgBalanceLedgerKrw: number | null;
  status: PayoutBatchStatus;
  /** 토스 전송 시도 수·다음 전송 시각·자동 전송 마감·마지막 전송 결과 이름표·날짜 오류 한 번 재요청을 썼는지(payment 0029, ADR-0369 결정 7) */
  submitAttempts: number;
  /** 정산서별 지급 대상 지문(F-06-3, BAT-625 RV-02). 옛 행은 null */
  payeeDigest?: string | null;
  /** 만료 때 처음 미룬 지급일(F-06-3 S1a, 0041). 만료 트랜잭션만 쓰고 옛 EXPIRED 행은 null */
  postponedPayoutDate?: string | null;
  /** 만료가 실제로 지급을 미룬 판매자 ID(정렬·중복 없음, F-06-3 S1b, 0042). 만료 트랜잭션만 쓰고 옛 EXPIRED 행은 null */
  postponedPromoterIds?: string[] | null;
  nextSubmitAt: Date | null;
  submitDeadlineAt: Date | null;
  lastSubmitError: string | null;
  dateRetryUsed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PayoutRecord {
  payoutId: string;
  batchId: string;
  statementId: string;
  seq: number;
  amount: number;
  refPayoutId: string;
  pgPayoutId: string | null;
  status: PayoutStatus;
  errorCode: string | null;
  pgTransferId: string | null;
  transferCheck: 'MATCHED' | 'MISMATCH' | 'MISSING' | null;
  transferCheckedAt: Date | null;
  /** 이 지급 건을 예약한 지급일·실패 갈래·대신한 실패 지급 건·같은 줄기의 자동 재요청 수(payment 0029, ADR-0369 결정 8) */
  payoutDate: string;
  failureClass: PayoutFailureClass | null;
  retryOfPayoutId: string | null;
  autoRetryCount: number;
  /** 처음 보낸 요청의 멱등키와 시각(payment 0067, ADR-0568). 보낸 적이 없으면 비어 있다. 값이 있으면 지급일도 그 요청의 것이라 바꾸지 않는다 */
  sendKey?: string | null;
  sentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** 파트너·결제 상점의 토스 셀러 한 행(payment 0029 toss_seller, ADR-0369 결정 3). 계좌번호는 두지 않는다 */
export interface TossSellerRecord {
  promoterId: string;
  pgStore: PgStore;
  tossSellerId: string;
  refSellerId: string;
  status: TossSellerStatus;
  businessType: 'INDIVIDUAL_BUSINESS' | 'CORPORATE';
  registeredAt: Date;
  statusCheckedAt: Date;
  updatedAt: Date;
}

/** 지급 쪽 CS 처리함 건 요청(payment 0029 settlement_case_request). 원인 쓰기와 같은 트랜잭션에 넣고, 정산 일꾼이 보낸 뒤 requestedAt을 채운다 */
export interface SettlementCaseRequestRecord {
  eventKey: string;
  kind: SettlementCaseKind;
  sourceId: string;
  createdAt: Date;
  requestedAt: Date | null;
  /** 건 본문 글(선택, 1~2,000자, payment 0030). 다시 보낼 때 같은 글을 싣는다 */
  detail?: string | null;
  refusedCount?: number;
  failedAt?: Date | null;
  lastRefusal?: OpsRefusal | null;
}

/** 지급 건 재요청 기록(payment 0029 payout_retry_audit, 덧붙이기만) */
export interface PayoutRetryAuditRecord {
  auditId: string;
  payoutId: string;
  newPayoutId: string;
  oldSeq: number;
  newSeq: number;
  actor: string;
  reason: PayoutFailureClass | 'DATE_ERROR';
  createdAt: Date;
}

/** 결제사 잔액 대사 한 번(payment 0029 pg_balance_reconciliation, settlement §5.5, ADR-0369 결정 11) */
export interface PgBalanceReconciliationRecord {
  reconciliationId: string;
  pg: Pg;
  pgStore: PgStore;
  kind: 'MONTHLY' | 'BATCH';
  /** MONTHLY만. 그 달 1일('YYYY-MM-01') */
  periodMonth: string | null;
  /** BATCH만 */
  batchId: string | null;
  cutoffAt: Date;
  approvedAmount: number;
  refundedAmount: number;
  pgFeeAmount: number;
  paidOutAmount: number;
  peaketWithdrawnAmount: number;
  expectedAmount: number;
  observedAmount: number;
  diffAmount: number;
  severity: 'NONE' | 'CASE' | 'SEV3';
  createdAt: Date;
}

/** 보증 충당 한 건(payment 0026). 멱등 키가 유일하고, 같은 키 재요청은 이 행을 그대로 돌려준다. */
export interface GuaranteeCollectionRecord {
  collectionId: string;
  idempotencyKey: string;
  receivableId: string;
  promoterId: string;
  guaranteeKind: GuaranteeKind;
  /** 충당한 금액 */
  amount: number;
  /** 보증 한도를 계산한 기준(그 미수금 근거 정산서의 판매 대금) */
  basisAmount: number;
  guaranteeRateBp: number;
  actor: string;
  reason: string;
  createdAt: Date;
}

/** KYC 예고 한 건(settlement §6, J-T19). notice=false도 화면이 이유를 보일 수 있게 함께 답한다. */
export interface KycNotice {
  promoterId: string;
  sellerStatus: TossSellerStatus;
  from: string;
  to: string;
  amount: number;
  threshold: number;
  notice: boolean;
  /** 판매자 상호(seller_kyc 사본). 관제의 묶음 상세만 싣고, 아직 모르면 null이다 */
  promoterName?: string | null;
}

/** 관제에 보이는 정산서. 누구의 돈인지 알도록 판매자 상호(seller_kyc 사본)를 더한다. 파트너 응답에는 싣지 않는다 */
export interface OpsStatementView extends StatementView {
  promoterName: string | null;
}

/** SCR-049 묶음 상세. 묶인 정산서·지급 건·같은 지급일의 HELD 정산서·KYC 예고를 함께 준다. */
export interface PayoutBatchDetail {
  batch: ReturnType<typeof payoutBatchView>;
  statements: OpsStatementView[];
  payouts: PayoutRecord[];
  holds: OpsStatementView[];
  kycNotices: KycNotice[];
}

/** 지급 묶음 승인 감사(payment 0025). 돈이 움직이는 승인의 성공·거절을 배치와 같은 트랜잭션(성공)이나 따로 남긴다. */
export interface PayoutBatchAuditRecord {
  auditId: string;
  batchId: string;
  approvalId: string;
  event: 'APPROVED' | 'REJECTED' | 'EXPIRED';
  reason: string;
  requesterId: string | null;
  approverId: string | null;
  amount: number | null;
  currency: string;
  payeeDigest?: string | null;
  /** 만료 감사가 남긴 처음 미룬 지급일(F-06-3 S1a, 0041). 승인·거절 감사는 null */
  postponedPayoutDate?: string | null;
  createdAt: Date;
}

export interface StatementView {
  statementId: string;
  kind: StatementKind;
  eventId: string | null;
  pg: Pg;
  pgStore: PgStore;
  periodStart: string | null;
  periodEnd: string | null;
  grossAmount: number;
  refundAmount: number;
  commissionAmount: number;
  commissionVat: number;
  offsetAmount: number;
  /** 적용한 수기 조정의 합(부호 있음, 없으면 0). 지급액 = 판매 대금 − 환급 − 수수료 − 부가세 − 상계 + 조정 */
  adjustmentAmount: number;
  /** 판매자에게 주는 반품 배송비(없으면 0). 지급액에 더한다 */
  returnFeeAmount: number;
  payoutAmount: number;
  revision: number;
  supersedesId: string | null;
  excludedPayments: string[];
  status: StatementStatus;
  holdReason: HoldReason | null;
  disputeDueAt: string | null;
  payoutDate: string | null;
  payoutBankCode: string | null;
  payoutAccountLast4: string | null;
  payoutBatchId: string | null;
}

/** 파트너 회차 정산서에만 붙는 설명(ADR-0673) */
export interface PartnerStatementNotes {
  lastDispute: { reasonCode: DisputeReasonCode; submittedAt: string; result: DisputeRecord['result']; resolutionNote: string | null; resolvedAt: string | null } | null;
  offsets: { cause: ReceivableCause; count: number; amount: number }[];
}

/** 회차 하나의 배상 요약(openapi PartnerCompensationSummary) */
export interface CompensationSummary {
  count: number;
  totalAmount: number;
  offsetAmount: number;
  guaranteeAmount: number;
  collectedAmount: number;
  billedAmount: number;
  remainingAmount: number;
}

/**
 * 정산서 수기 조정 승인 브리프(F-06-3 S3, SCR-046, settlement §4.3·§9, d5 §7.7).
 * cs_lead·commander에게 보이는 여덟 칸만 고른다. 결제사(pg·pgStore)·계좌·묶음·대사 제외 결제·판본·기간은 복사하지 않는다.
 */
export interface SettlementApprovalBriefView {
  statementId: string;
  status: StatementStatus;
  grossAmount: number;
  refundAmount: number;
  commissionAmount: number;
  commissionVat: number;
  offsetAmount: number;
  payoutAmount: number;
}

/** 정산서 원본에서 승인 브리프 여덟 칸만 복사한다(0을 채우지 않는다. payoutAmount 음수는 그대로 둔다) */
export const settlementApprovalBriefView = (s: StatementRecord): SettlementApprovalBriefView => ({
  statementId: s.statementId,
  status: s.status,
  grossAmount: s.grossAmount,
  refundAmount: s.refundAmount,
  commissionAmount: s.commissionAmount,
  commissionVat: s.commissionVat,
  offsetAmount: s.offsetAmount,
  payoutAmount: s.payoutAmount,
});

/**
 * CS 처리함 '정산 이의' 건에 보일 정산서와 이의 하나(settlement §9, openapi CsCaseDetail.statementDispute).
 * 결제사(pg·pgStore)·계좌·묶음·대사 제외 결제와 이의를 낸 계정은 복사하지 않는다.
 */
export interface StatementDisputeCaseView {
  statementId: string;
  kind: StatementKind;
  eventId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  grossAmount: number;
  refundAmount: number;
  commissionAmount: number;
  commissionVat: number;
  offsetAmount: number;
  payoutAmount: number;
  status: StatementStatus;
  disputeDueAt: string | null;
  disputeId: string;
  disputeReasonCode: DisputeReasonCode;
  /** 파트너가 적은 설명. 비었으면 null */
  disputeDetail: string | null;
  disputedAt: string;
  disputeResult: DisputeRecord['result'];
}

export const statementDisputeCaseView = (s: StatementRecord, d: DisputeRecord): StatementDisputeCaseView => ({
  statementId: s.statementId,
  kind: s.kind,
  eventId: s.eventId,
  periodStart: s.periodStart,
  periodEnd: s.periodEnd,
  grossAmount: s.grossAmount,
  refundAmount: s.refundAmount,
  commissionAmount: s.commissionAmount,
  commissionVat: s.commissionVat,
  offsetAmount: s.offsetAmount,
  payoutAmount: s.payoutAmount,
  status: s.status,
  disputeDueAt: s.disputeDueAt?.toISOString() ?? null,
  disputeId: d.disputeId,
  disputeReasonCode: d.reasonCode,
  disputeDetail: d.detail === '' ? null : d.detail,
  disputedAt: d.submittedAt.toISOString(),
  disputeResult: d.result,
});

export const statementView = (s: StatementRecord): StatementView => ({
  statementId: s.statementId,
  kind: s.kind,
  eventId: s.eventId,
  pg: s.pg,
  pgStore: s.pgStore,
  periodStart: s.periodStart,
  periodEnd: s.periodEnd,
  grossAmount: s.grossAmount,
  refundAmount: s.refundAmount,
  commissionAmount: s.commissionAmount,
  commissionVat: s.commissionVat,
  offsetAmount: s.offsetAmount,
  adjustmentAmount: s.adjustmentAmount ?? 0,
  returnFeeAmount: s.returnFeeAmount ?? 0,
  payoutAmount: s.payoutAmount,
  revision: s.revision,
  supersedesId: s.supersedesId,
  excludedPayments: s.excludedPayments,
  status: s.status,
  holdReason: s.holdReason,
  disputeDueAt: s.disputeDueAt?.toISOString() ?? null,
  payoutDate: s.payoutDate,
  payoutBankCode: s.payoutBankCode,
  payoutAccountLast4: s.payoutAccountLast4,
  payoutBatchId: s.payoutBatchId,
});

/** 묶을 때 본 결제사 지급 가능 잔액(openapi PayoutBatch.pgBalance). 저장한 값이 없으면 칸을 두지 않는다 */
const pgBalanceView = (b: PayoutBatchRecord) =>
  b.pgBalanceKrw === null || b.pgBalanceSource === null
    ? {}
    : {
        pgBalance: {
          amount: b.pgBalanceKrw,
          ...(b.pgBalanceLedgerKrw === null ? {} : { ledgerAmount: b.pgBalanceLedgerKrw }),
          source: b.pgBalanceSource,
          ...(b.pgBalanceObservedAt ? { observedAt: b.pgBalanceObservedAt.toISOString() } : {}),
          ...(b.pgBalanceObservedBy ? { observedBy: b.pgBalanceObservedBy } : {}),
        },
      };

export const payoutBatchView = (b: PayoutBatchRecord) => ({
  batchId: b.batchId,
  pg: b.pg,
  pgStore: b.pgStore,
  payoutDate: b.payoutDate,
  totalAmount: b.totalAmount,
  statementCount: b.statementCount,
  status: b.status,
  payeeDigest: b.payeeDigest ?? null,
  approvalDueAt: payoutApprovalDueAt(b.payoutDate).toISOString(),
  createdAt: b.createdAt.toISOString(),
  lastSubmitError: b.lastSubmitError ?? null,
  nextSubmitAt: b.nextSubmitAt?.toISOString() ?? null,
  submitDeadlineAt: b.submitDeadlineAt?.toISOString() ?? null,
  ...pgBalanceView(b),
  ...(b.approvalId ? { approvalId: b.approvalId } : {}),
  ...(b.portoneBulkPayoutId ? { portoneBulkPayoutId: b.portoneBulkPayoutId } : {}),
});

export const dateOnly = (d: Date): string => d.toISOString().slice(0, 10);

/** 회차 정산 스케줄러의 Lease 이름. 리더 파드 하나만 하루 한 번 돈다. */
export const SETTLEMENT_DUE_LEASE_NAME = 'payment-settlement-due';

export interface EventCalculationInput {
  /** KST 공휴일(지급일을 세는 은행 영업일) */
  holidays: ReadonlySet<string>;
  promoterId: string;
  eventId: string;
  pg: Pg;
  pgStore: PgStore;
  commissionRateBp: number;
  payments: readonly PaymentFact[];
  kyc: KycRecord | undefined;
  account: PayoutAccountRecord | undefined;
  now: Date;
  /** 회차 종료 시각. 있으면 지급일은 종료일 +5영업일이다(정본 §4.1·§5.1, A1V-02). */
  eventEndsAt?: string;
  statementId: string;
  /** 다시 계산의 새 판(F-07-8 I-03, ADR-0380 결정 6). 판(기본 1)·대신한 옛 판·옮겨 올 조정 합·지급일 */
  revision?: number;
  supersedesId?: string | null;
  adjustmentAmount?: number;
  payoutDate?: string;
}

/** 결제 하나의 정산 환급(취소된 금액, 승인 뒤 전액 취소는 원금 전액)에서 PEAKET 부담분을 뺀 몫(settlement §4.1·§7, F-07-8 I-02) */
export function partnerRefundOf(p: PaymentFact): number {
  const refund = p.status === 'CANCELED' ? p.amount : Math.min(Math.max(0, p.cancelledAmount), p.amount);
  return Math.max(0, refund - Math.max(0, p.peaketBorneRefund ?? 0));
}

/**
 * 계산 뒤 환급의 미수금(settlement §7 '환불 미수금에서 수수료 몫을 뺀다', ADR-0197 결정 2, J-T11).
 * 수수료 몫 = ⌊환급액 × 수수료율 ÷ 10,000⌋, 부가세 = ⌊수수료 몫 × 10%⌋, 미수금 = 환급액 − 둘(계산과 같은 버림).
 */
export function refundReceivableOf(input: { refundAmount: number; commissionRateBp: number }): { commissionShare: number; commissionVatShare: number; amount: number } {
  const { refundAmount, commissionRateBp } = input;
  if (!Number.isSafeInteger(refundAmount) || refundAmount < 0) throw new SettlementProblem('invalid-body', 400, '요청 본문이 올바르지 않습니다');
  if (!Number.isSafeInteger(commissionRateBp) || commissionRateBp < 0 || commissionRateBp > 10_000) throw new SettlementProblem('invalid-body', 400, '요청 본문이 올바르지 않습니다');
  const commissionShare = Math.floor((refundAmount * commissionRateBp) / 10_000);
  const commissionVatShare = Math.floor(commissionShare / 10);
  return { commissionShare, commissionVatShare, amount: refundAmount - commissionShare - commissionVatShare };
}

/** 계산 뒤 환급 미수금의 근거(부분 유일 partner_receivable_source_ref_uidx로 한 행): refund:{정산서 ID}:{결제 ID}:{누적 환급액} */
export const refundSourceRef = (statementId: string, paymentId: string, cumulative: number): string => `refund:${statementId}:${paymentId}:${cumulative}`;

/**
 * 계산 뒤 환급 미수금 한 행. sourceId는 결제(회차 정산서)나 주문 항목·주문(상품 정산서의 항목 값·처음 배송비)이고,
 * cumulative는 이 행까지의 누적 환급액이다. 돌려받을 돈이 0이면 만들지 않는다
 */
export function refundReceivable(
  s: Pick<StatementRecord, 'statementId' | 'promoterId' | 'pg' | 'eventId'>,
  o: { receivableId: string; sourceId: string; refundAmount: number; cumulative: number; commissionRateBp: number; now: Date },
): ReceivableRecord | undefined {
  const parts = refundReceivableOf(o);
  if (parts.amount <= 0) return undefined;
  return {
    receivableId: o.receivableId,
    promoterId: s.promoterId,
    pg: s.pg,
    cause: 'REFUND_AFTER_PAYOUT',
    eventId: s.eventId,
    sourceRef: refundSourceRef(s.statementId, o.sourceId, o.cumulative),
    amount: parts.amount,
    remaining: parts.amount,
    status: 'OPEN',
    createdAt: o.now,
    updatedAt: o.now,
    statementId: s.statementId,
    commissionRateBp: o.commissionRateBp,
    refundAmount: o.refundAmount,
    commissionShare: parts.commissionShare,
    commissionVatShare: parts.commissionVatShare,
  };
}

/** 회차 정산서 한 판. 판매 대금은 승인 결제의 원금, 환급은 취소된 금액이다(settlement §4.1). */
export function calculateEventStatement(input: EventCalculationInput): { record: StatementRecord; sources: StatementSource[] } {
  if (!Number.isInteger(input.commissionRateBp) || input.commissionRateBp < 0 || input.commissionRateBp > 10000) {
    throw new SettlementProblem('settlement-commission-rate-invalid', 422, '수수료율이 맞지 않습니다');
  }
  // 승인된 결제만 센다. 승인 시각이 없는 CANCELED(승인된 적 없이 대사가 닫은 취소)는 후보에서 뺀다(RV-01)
  const candidates = input.payments.filter((p) => p.status === 'APPROVED' || p.status === 'PARTIAL_CANCELED' || (p.status === 'CANCELED' && p.approvedAt != null));
  const excludedPayments = candidates.filter((p) => p.excludedReason).map((p) => `${p.paymentId}:${p.excludedReason}`);
  const included = candidates.filter((p) => !p.excludedReason);
  // 판매 대금은 승인된 결제의 원금이고 취소·환불은 빼지 않는다. 환급은 따로 센다: 승인 뒤 전액 취소(CANCELED)는 원금 전액,
  // 그 밖은 취소 금액(원금을 넘지 않음). 같은 돈을 판매 대금과 환급에서 두 번 빼지 않는다(settlement §4.1, F-07-5 리뷰 RV-01)
  const grossOf = (p: PaymentFact): number => p.amount;
  // PEAKET 부담 환급(재량 면제분·시스템 잘못 환불, POL-038 ①②)은 정산 환급에 넣지 않는다(F-07-8 I-02)
  const refundOf = partnerRefundOf;
  const grossAmount = included.reduce((s, p) => s + grossOf(p), 0);
  const refundAmount = included.reduce((s, p) => s + refundOf(p), 0);
  const commissionAmount = Math.floor((Math.max(0, grossAmount - refundAmount) * input.commissionRateBp) / 10_000);
  const commissionVat = Math.floor(commissionAmount / 10);
  const offsetAmount = 0;
  const adjustmentAmount = input.adjustmentAmount ?? 0;
  const payoutAmount = payoutAmountOf({ grossAmount, refundAmount, commissionAmount, commissionVat, offsetAmount, adjustmentAmount });
  // 계산 때는 KYC·계좌로 보류하지 않고 지급액 0도 통지한다. 보류는 지급 묶음 때(T7), CARRIED_OVER는 확정 때(T6) 한다(ADR-0368 결정 1·10).
  const status: StatementStatus = 'CALCULATED';
  const holdReason: HoldReason | null = null;
  const sources: StatementSource[] = [];
  for (const p of included) {
    if (grossOf(p) > 0) sources.push({ statementId: input.statementId, sourceId: p.paymentId, kind: 'GROSS', paymentId: p.paymentId, amount: grossOf(p) });
    if (refundOf(p) > 0) sources.push({ statementId: input.statementId, sourceId: p.paymentId, kind: 'REFUND', paymentId: p.paymentId, amount: refundOf(p) });
  }
  return {
    record: {
      statementId: input.statementId,
      promoterId: input.promoterId,
      kind: 'EVENT',
      eventId: input.eventId,
      pg: input.pg,
      pgStore: input.pgStore,
      periodStart: null,
      periodEnd: null,
      grossAmount,
      refundAmount,
      commissionAmount,
      commissionVat,
      offsetAmount,
      payoutAmount,
      revision: input.revision ?? 1,
      supersedesId: input.supersedesId ?? null,
      excludedPayments,
      status,
      holdReason,
      // 이의 기한은 통지(같은 트랜잭션) 때 KST 공휴일 달력으로 정한다(business-calendar.ts)
      disputeDueAt: null,
      payoutDate: input.payoutDate ?? bankBusinessDaysAfter(input.eventEndsAt ? new Date(input.eventEndsAt) : input.now, 5, input.holidays),
      payoutBankCode: input.account?.bankCode ?? null,
      payoutAccountLast4: input.account?.accountLast4 ?? null,
      payoutBatchId: null,
      ...(input.adjustmentAmount !== undefined ? { adjustmentAmount } : {}),
      commissionRateBp: input.commissionRateBp,
      createdAt: input.now,
      updatedAt: input.now,
    },
    sources,
  };
}

export function validateDispute(reasonCode: string, detail: string | undefined): asserts reasonCode is DisputeReasonCode {
  const codes: readonly DisputeReasonCode[] = ['GROSS_AMOUNT', 'REFUND_AMOUNT', 'COMMISSION', 'OFFSET', 'OTHER'];
  if (!codes.includes(reasonCode as DisputeReasonCode)) throw new SettlementProblem('invalid-query', 400, '정산 이의 사유 코드가 맞지 않습니다');
  if (detail !== undefined && detail.length > 2000) throw new SettlementProblem('invalid-query', 400, '정산 이의 설명이 너무 깁니다');
  if (reasonCode === 'OTHER' && (!detail || detail.trim() === '')) throw new SettlementProblem('settlement-dispute-detail-required', 422, '기타 사유는 설명이 필요합니다');
}

export function validatePayoutAccount(body: { bankCode: string; accountNumber: string; holderName: string }): void {
  if (!/^[0-9A-Z]{2,10}$/.test(body.bankCode)) throw new SettlementProblem('invalid-query', 400, '은행 코드가 맞지 않습니다');
  if (!/^\d{8,20}$/.test(body.accountNumber)) throw new SettlementProblem('invalid-query', 400, '계좌번호가 맞지 않습니다');
  if (body.holderName.trim().length === 0 || body.holderName.length > 100) throw new SettlementProblem('invalid-query', 400, '예금주가 맞지 않습니다');
}

export const accountLast4 = (accountNumber: string): string => accountNumber.slice(-4);

/** core-svc shop이 넘기는 상품 정산 원천 한 줄(settlement §4.5). */
export interface ProductSettlementItem {
  itemId: string;
  orderId: string;
  promoterId: string;
  eventId: string | null;
  pg: Pg;
  pgStore: PgStore;
  productId: string;
  productName: string;
  quantity: number;
  grossAmount: number;
  refundedAmount: number;
  commissionRateBp: number;
  basisDate: string;
  returnStatus: string;
  eventEndsAt: string | null;
  /**
   * 처음 배송비. orderFee는 주문의 배송비, included는 그 가운데 grossAmount에 든 몫. 없으면(칸을 더하기 전의 core) grossAmount를 그대로 쓴다.
   * refunded는 그 주문에서 이미 돌려준 배송비다
   */
  shipping?: { orderFee: number; included: number; refunded?: number };
}

/** 끝난 환급이 있는 상품 주문의 지금까지의 환급(core-svc 내부 경로 product-settlement-refunds, ADR-0538 결정 4) */
export interface RefundedProductOrder {
  orderId: string;
  shippingRefunded: number;
  items: readonly { itemId: string; commissionRateBp: number; refundedAmount: number }[];
}

export interface RefundedProductOrderPage {
  /** 끝난 차례의 환급. 마지막 줄이 다음 쪽의 열쇠다 */
  refunds: readonly { refundId: string; refundedAt: Date }[];
  orders: readonly RefundedProductOrder[];
}

/** 상품 정산서의 한 줄(항목 값이나 처음 배송비)에서, 정산서의 환급과 미수금 어디에도 아직 들지 않은 환급. 판 금액을 넘는 환급은 세지 않는다 */
export function refundAfterProductStatement(o: { sold: number; refunded: number; inStatement: number; inReceivables: number }): number {
  return Math.max(0, Math.min(o.refunded, o.sold) - o.inStatement - o.inReceivables);
}

/** 정산 대기 금액의 원천: 한 주문의 남은 항목(환급을 뺀 금액)과 처음 배송비(core-svc 내부 경로 product-settlement-awaiting) */
export interface AwaitingProductOrder {
  orderId: string;
  shippingFee: number;
  items: readonly { itemId: string; amount: number }[];
}

/** 판매자에게 줄 반품 배송비 한 줄(core-svc 내부 경로 product-settlement-return-fees). 환급마다 하나다(ADR-0539) */
export interface ProductReturnFee {
  refundId: string;
  promoterId: string;
  pg: Pg;
  pgStore: PgStore;
  amount: number;
}

/** 이미 어떤 정산서에 든 상품 항목과, 처음 배송비를 이미 실은 주문 */
export interface SettledProducts {
  itemIds: ReadonlySet<string>;
  shippingOrderIds: ReadonlySet<string>;
}

export const settledProductsOf = (sources: readonly StatementSource[]): SettledProducts => ({
  itemIds: new Set(sources.filter((s) => s.kind === 'GROSS').map((s) => s.sourceId)),
  shippingOrderIds: new Set(sources.filter((s) => s.kind === 'SHIPPING').map((s) => s.sourceId)),
});

/**
 * 이번 상품 정산서에 실을 줄(ADR-0525 결정 4). 이미 정산서에 든 항목은 빼고, 주문의 배송비는 아직 싣지 않았을 때만 한 줄에 싣는다.
 * 남은 줄 가운데 core가 지금 배송비를 실어 준 줄이 있으면 그 줄이 싣는다. 수수료율이 항목마다 달라 싣는 줄이 바뀌면 수수료가 달라진다.
 */
export function productLinesToSettle(items: readonly ProductSettlementItem[], settled: SettledProducts): ProductSettlementItem[] {
  const remaining = items.filter((i) => !settled.itemIds.has(i.itemId));
  const carrierByOrder = new Map<string, string>();
  for (const i of remaining) if (!carrierByOrder.has(i.orderId) || (i.shipping?.included ?? 0) > 0) carrierByOrder.set(i.orderId, i.itemId);
  return remaining.map((i) => {
    if (i.shipping === undefined) return i;
    const { orderFee, included, refunded = 0 } = i.shipping;
    const carries = carrierByOrder.get(i.orderId) === i.itemId && !settled.shippingOrderIds.has(i.orderId);
    const fee = carries ? orderFee : 0;
    const feeRefunded = carries ? refunded : 0;
    return { ...i, grossAmount: i.grossAmount - included + fee, refundedAmount: i.refundedAmount + feeRefunded, shipping: { orderFee, included: fee, refunded: feeRefunded } };
  });
}

/** 정산 대기 금액: 아직 정산서에 들지 않은 항목의 합 + 그 주문의 아직 싣지 않은 배송비. 수수료를 빼기 전이다(ADR-0525 결정 1) */
export function awaitingSettlementAmount(orders: readonly AwaitingProductOrder[], settled: SettledProducts): number {
  let total = 0;
  for (const order of orders) {
    const remaining = order.items.filter((i) => !settled.itemIds.has(i.itemId));
    if (remaining.length === 0) continue;
    total += remaining.reduce((s, i) => s + i.amount, 0);
    if (!settled.shippingOrderIds.has(order.orderId)) total += order.shippingFee;
  }
  return total;
}

export interface ProductCalculationInput {
  /** KST 공휴일(지급일을 세는 은행 영업일) */
  holidays: ReadonlySet<string>;
  periodStart: string;
  periodEnd: string;
  items: readonly ProductSettlementItem[];
  /** 이 정산서에 실을 반품 배송비. items가 비어도 이것만으로 정산서를 만든다 */
  returnFees?: readonly ProductReturnFee[];
  kyc: KycRecord | undefined;
  account: PayoutAccountRecord | undefined;
  now: Date;
  statementId: string;
}

/**
 * 상품 정산서 한 판(settlement §4.5). 주문 항목마다 복사한 수수료율로 수수료를 계산하고,
 * 지급일은 계산일로부터 4영업일 뒤다(J-T18).
 */
export function calculateProductStatement(input: ProductCalculationInput): { record: StatementRecord; sources: StatementSource[] } {
  const grossAmount = input.items.reduce((s, i) => s + i.grossAmount, 0);
  const refundAmount = input.items.reduce((s, i) => s + i.refundedAmount, 0);
  const commissionAmount = input.items.reduce((s, i) => s + Math.floor((Math.max(0, i.grossAmount - i.refundedAmount) * i.commissionRateBp) / 10_000), 0);
  const commissionVat = Math.floor(commissionAmount / 10);
  const offsetAmount = 0;
  const returnFees = input.returnFees ?? [];
  const returnFeeAmount = returnFees.reduce((s, f) => s + f.amount, 0);
  const payoutAmount = payoutAmountOf({ grossAmount, refundAmount, commissionAmount, commissionVat, offsetAmount, returnFeeAmount });
  // 회차 정산서와 같이 계산 때는 보류하지 않는다(ADR-0368 결정 1)
  const status: StatementStatus = 'CALCULATED';
  const first = (input.items[0] ?? returnFees[0])!;
  // 배송비를 실은 사실은 따로 한 줄로 남긴다. 다음 계산이 이 줄을 보고 다시 싣지 않는다(GROSS + SHIPPING = 판매 대금).
  // 이 정산서가 센 환급도 남긴다. 계산 뒤 환급 미수금이 이 줄을 빼고 센다(REFUND 합 = 환급, ADR-0538 결정 4)
  const sources: StatementSource[] = input.items.flatMap((i) => {
    const shipping = i.shipping?.included ?? 0;
    const shippingRefunded = i.shipping?.refunded ?? 0;
    const line = (kind: StatementSource['kind'], sourceId: string, amount: number): StatementSource => ({ statementId: input.statementId, sourceId, kind, paymentId: i.itemId, amount });
    return [
      line('GROSS', i.itemId, i.grossAmount - shipping),
      ...[line('REFUND', i.itemId, i.refundedAmount - shippingRefunded), line('SHIPPING', i.orderId, shipping), line('REFUND', i.orderId, shippingRefunded)].filter((x) => x.amount > 0),
    ];
  });
  sources.push(...returnFees.map((f): StatementSource => ({ statementId: input.statementId, sourceId: f.refundId, kind: 'RETURN_FEE', paymentId: f.refundId, amount: f.amount })));
  return {
    record: {
      statementId: input.statementId,
      promoterId: first.promoterId,
      kind: 'PRODUCT',
      eventId: null,
      pg: first.pg,
      pgStore: first.pgStore,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      grossAmount,
      refundAmount,
      commissionAmount,
      commissionVat,
      offsetAmount,
      returnFeeAmount,
      payoutAmount,
      revision: 1,
      supersedesId: null,
      excludedPayments: [],
      status,
      holdReason: null,
      disputeDueAt: null,
      payoutDate: bankBusinessDaysAfter(input.now, 4, input.holidays),
      payoutBankCode: input.account?.bankCode ?? null,
      payoutAccountLast4: input.account?.accountLast4 ?? null,
      payoutBatchId: null,
      createdAt: input.now,
      updatedAt: input.now,
    },
    sources,
  };
}

// ---- 통지·이의·확정 사건(trade.settlements, docs/api/asyncapi.yaml SettlementEvent, ADR-0368 결정 3) ----

/** 이의 기간(통지 시각 + 2영업일)과 다시 알림 기간(1영업일). 사람이 일하는 기한이라 KST 공휴일 달력으로 센다(settlement §4.2) */
export const DISPUTE_WINDOW_BUSINESS_DAYS = 2;
export const RENOTIFY_WINDOW_BUSINESS_DAYS = 1;

export const TRADE_SETTLEMENTS_TOPIC = 'trade.settlements';

export type SettlementEventType =
  | 'STATEMENT_NOTIFIED'
  | 'STATEMENT_DISPUTED'
  | 'STATEMENT_CONFIRMED'
  | 'STATEMENT_CARRIED_OVER'
  | 'RECEIVABLE_OPENED'
  | 'RECEIVABLE_CLOSED'
  | 'PAYOUT_SCHEDULED'
  | 'PAYOUT_COMPLETED'
  | 'PAYOUT_FAILED'
  | 'PAYOUT_HELD';

/** 지급 사건 종류(03 §2.12 T7·T9·T11·T12·T13, ADR-0369 결정 6). 금액 칸(amount)을 싣는다 */
export type PayoutEventType = 'PAYOUT_SCHEDULED' | 'PAYOUT_COMPLETED' | 'PAYOUT_FAILED' | 'PAYOUT_HELD';

/** 정산서를 알린 까닭(asyncapi SettlementEvent.noticeReason, ADR-0517 결정 2). 첫 통지, 조정·다시 계산으로 바뀐 정산서, 이의 기각 뒤 같은 정산서 */
export type StatementNoticeReason = 'FIRST' | 'REVISED' | 'DISPUTE_DISMISSED';

/** asyncapi SettlementEvent의 칸(이 결정이 쓰는 종류만). 조건부 칸은 그 조건일 때만 싣는다 */
export interface SettlementEventValue {
  promoterId: string;
  statementId: string;
  kind: StatementKind;
  eventId?: string | null;
  pg: Pg;
  pgStore?: PgStore;
  periodStart?: string;
  periodEnd?: string;
  amount?: number;
  salesAmount?: number;
  refundAmount?: number;
  feeAmount?: number;
  revision?: number;
  supersedesId?: string | null;
  type: SettlementEventType;
  occurredAt: string;
  eventKey: string;
  /** STATEMENT_NOTIFIED에만 있다 */
  noticeReason?: StatementNoticeReason;
  /** STATEMENT_NOTIFIED에만 있다: 지급액과 이의 기한(파트너 웹훅 statement.notified, ADR-0564) */
  payoutAmount?: number;
  disputeDueAt?: string;
  /** 보류 상태로 간 PAYOUT_HELD에만 있다(ADR-0682) */
  holdReason?: NonNullable<StatementRecord['holdReason']>;
  /** 자동 전송 마감을 넘겼거나 묶음에 들지 못해 지급일을 미룬 PAYOUT_HELD에만 있다. 새 지급일(YYYY-MM-DD) */
  postponedTo?: string;
}

/** 내용에서 정한 UUID 꼴(sha256 앞 16바이트, 판 8·변형 RFC 4122). 같은 재료면 같은 값이라 다시 보내도 중복 제거된다 */
export function hashUuid(material: string): string {
  const b = createHash('sha256').update(material, 'utf8').digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 사건 중복 제거 키: sha256('<정산서 ID>:<사건 종류>:<전이 감사 ID>') 앞 16바이트(ADR-0368, F-07-5 계획 I-01) */
export const settlementEventKey = (statementId: string, type: SettlementEventType, auditId: string): string => hashUuid(`${statementId}:${type}:${auditId}`);

/** 정산서 상태 사건 한 건. 통지는 까닭이 있어야 하므로 statementNotifiedEvent로 만든다 */
export function statementEvent(s: StatementRecord, type: Exclude<SettlementEventType, 'STATEMENT_NOTIFIED' | 'RECEIVABLE_OPENED' | 'RECEIVABLE_CLOSED' | PayoutEventType>, at: Date, auditId: string): SettlementEventValue {
  return {
    promoterId: s.promoterId,
    statementId: s.statementId,
    kind: s.kind,
    ...(s.kind === 'EVENT' ? { eventId: s.eventId } : {}),
    pg: s.pg,
    ...(s.pg === 'TOSS' ? { pgStore: s.pgStore } : {}),
    ...(s.kind === 'PRODUCT' && s.periodStart !== null && s.periodEnd !== null ? { periodStart: s.periodStart, periodEnd: s.periodEnd } : {}),
    type,
    occurredAt: at.toISOString(),
    eventKey: settlementEventKey(s.statementId, type, auditId),
  };
}

/** 정산서 통지 사건 한 건. 판매 대금·환급·중개수수료·판본·옛 판과 알린 까닭을 싣는다 */
export function statementNotifiedEvent(s: StatementRecord, noticeReason: StatementNoticeReason, at: Date, auditId: string): SettlementEventValue {
  return {
    promoterId: s.promoterId,
    statementId: s.statementId,
    kind: s.kind,
    ...(s.kind === 'EVENT' ? { eventId: s.eventId } : {}),
    pg: s.pg,
    ...(s.pg === 'TOSS' ? { pgStore: s.pgStore } : {}),
    ...(s.kind === 'PRODUCT' && s.periodStart !== null && s.periodEnd !== null ? { periodStart: s.periodStart, periodEnd: s.periodEnd } : {}),
    salesAmount: s.grossAmount,
    refundAmount: s.refundAmount,
    feeAmount: s.commissionAmount,
    revision: s.revision,
    supersedesId: s.supersedesId,
    type: 'STATEMENT_NOTIFIED',
    occurredAt: at.toISOString(),
    eventKey: settlementEventKey(s.statementId, 'STATEMENT_NOTIFIED', auditId),
    noticeReason,
    payoutAmount: s.payoutAmount,
    ...(s.disputeDueAt ? { disputeDueAt: s.disputeDueAt.toISOString() } : {}),
  };
}

/** 확정 때 지급액이 0 아래인 정산서의 미수금(NEGATIVE_STATEMENT) 사건 */
export function receivableOpenedEvent(s: StatementRecord, amount: number, at: Date, auditId: string): SettlementEventValue {
  return {
    promoterId: s.promoterId,
    statementId: s.statementId,
    kind: s.kind,
    ...(s.kind === 'EVENT' ? { eventId: s.eventId } : {}),
    pg: s.pg,
    ...(s.pg === 'TOSS' ? { pgStore: s.pgStore } : {}),
    ...(s.kind === 'PRODUCT' && s.periodStart !== null && s.periodEnd !== null ? { periodStart: s.periodStart, periodEnd: s.periodEnd } : {}),
    amount,
    type: 'RECEIVABLE_OPENED',
    occurredAt: at.toISOString(),
    eventKey: settlementEventKey(s.statementId, 'RECEIVABLE_OPENED', auditId),
  };
}

/**
 * 지급 사건 한 건(PAYOUT_SCHEDULED·PAYOUT_COMPLETED·PAYOUT_FAILED·PAYOUT_HELD). 사건 키 재료는 전이 감사 ID(접수·보류)나 지급 건 ID(결과)다
 * (sha256('<정산서 ID>:<종류>:<재료>'), F-07-5 I-01과 같은 규칙)
 */
export function payoutEvent(s: StatementRecord, type: PayoutEventType, amount: number, at: Date, material: string): SettlementEventValue {
  return {
    promoterId: s.promoterId,
    statementId: s.statementId,
    kind: s.kind,
    ...(s.kind === 'EVENT' ? { eventId: s.eventId } : {}),
    pg: s.pg,
    ...(s.pg === 'TOSS' ? { pgStore: s.pgStore } : {}),
    ...(s.kind === 'PRODUCT' && s.periodStart !== null && s.periodEnd !== null ? { periodStart: s.periodStart, periodEnd: s.periodEnd } : {}),
    amount,
    type,
    occurredAt: at.toISOString(),
    eventKey: settlementEventKey(s.statementId, type, material),
    ...(type === 'PAYOUT_HELD' && s.status === 'HELD' && s.holdReason ? { holdReason: s.holdReason } : {}),
  };
}

/** 묶음 상계로 남은 금액이 0이 된 미수금 사건(RECEIVABLE_CLOSED, 금액 = 그 미수금 금액). 정산서는 그 미수금을 닫은 정산서다 */
export function receivableClosedEvent(s: StatementRecord, receivable: Pick<ReceivableRecord, 'receivableId' | 'amount'>, at: Date): SettlementEventValue {
  return {
    promoterId: s.promoterId,
    statementId: s.statementId,
    kind: s.kind,
    ...(s.kind === 'EVENT' ? { eventId: s.eventId } : {}),
    pg: s.pg,
    ...(s.pg === 'TOSS' ? { pgStore: s.pgStore } : {}),
    amount: receivable.amount,
    type: 'RECEIVABLE_CLOSED',
    occurredAt: at.toISOString(),
    eventKey: settlementEventKey(s.statementId, 'RECEIVABLE_CLOSED', receivable.receivableId),
  };
}

/** 확정 때의 0 이하 미수금 근거(부분 유일 partner_receivable_source_ref_uidx로 한 행) */
export const negativeStatementSourceRef = (statementId: string): string => `negative-statement:${statementId}`;

// ---- 회차 취소·연기 환급의 정산 다시 계산(F-07-8 I-03, ADR-0380, payment 0033 settlement_recalculation·settlement_refund_scan) ----

export type RecalculationKind = 'CANCEL' | 'POSTPONE';

/** 다시 계산 한 건의 새 판(옛 판 NEGATIVE_STATEMENT 미수금을 닫았으면 그 닫은 금액·돌려받은 금액) */
export interface RecalculatedStatement {
  oldStatementId: string;
  newStatementId: string;
  revision: number;
  negativeClosed: { receivableId: string; closedAmount: number; recoveredCredit: number } | null;
}

/** 보류 열기·완료의 답(내부 HTTP 본문 그대로) */
export interface EventRecalculationView {
  requestId: string;
  eventId: string;
  kind: RecalculationKind;
  state: 'PENDING' | 'DONE';
  held: readonly string[];
  skipped: readonly string[];
  retrying: readonly string[];
  recalculated: readonly RecalculatedStatement[];
}

/**
 * 회차 취소 요청 하나의 다시 계산 진행(payment 0033 settlement_recalculation). PENDING 동안 그 회차 정산서는 지급 묶음에서 보류되고 계산 뒤 환급 미수금을 만들지 않는다.
 * completedAt이 있으면 완료를 받았고, state가 PENDING이면 예약 취소를 다시 할 정산서(retryStatementIds)가 남았다(ADR-0380 결정 4)
 */
export interface SettlementRecalculationRecord {
  requestId: string;
  eventId: string;
  kind: RecalculationKind;
  state: 'PENDING' | 'DONE';
  confirmedAt: Date;
  openedAt: Date;
  completedAt: Date | null;
  partial: boolean;
  /** 보류 열기·다시 하기가 HELD(RECALCULATION)로 둔 정산서 */
  heldStatementIds: string[];
  /** 지급 건이 진행 중·끝나 다시 계산하지 않은 정산서(환급은 계산 뒤 환급 미수금) */
  skippedStatementIds: string[];
  /** 결제사 예약 취소가 실패해 다시 할 정산서 */
  retryStatementIds: string[];
  /** 완료 답(DONE일 때) */
  result: EventRecalculationView | null;
  updatedAt: Date;
}

/** 계산 뒤 환급 미수금 훑기의 읽은 자리(payment 0033 settlement_refund_scan). 결제 취소 끝난 시각·결제 ID 차례의 열쇠다 */
export interface RefundScanRecord {
  /** PRODUCT_REFUND는 상품 주문의 환급이다(0050, ADR-0538) */
  name: 'EVENT_REFUND' | 'PRODUCT_REFUND';
  readThrough: Date;
  /** 같은 시각의 결제를 나눠 읽을 때 마지막으로 본 결제 ID(빈 글은 그 시각 처음부터). 상품은 환급 ID다 */
  readThroughPaymentId?: string;
  updatedAt?: Date;
}

/** 계산 뒤 환급 훑기가 읽는 결제 한 건(그 결제의 지금 정산 환급 = PEAKET 부담을 뺀 누적 환급) */
export interface RefundFact {
  paymentId: string;
  eventId: string;
  pg: Pg;
  pgStore: PgStore;
  /** 지금 정산 환급(partnerRefundOf와 같은 식) */
  partnerRefund: number;
  refundedAt: Date;
}

/** 다시 계산이 만든 판인가(그 요청이 열린 뒤 만든 새 판). 보류·다시 계산 대상에서 뺀다 */
export const isRecalculatedBy = (rec: Pick<SettlementRecalculationRecord, 'openedAt'>, s: Pick<StatementRecord, 'supersedesId' | 'createdAt'>): boolean =>
  s.supersedesId !== null && s.createdAt.getTime() >= rec.openedAt.getTime();

export const recalculationView = (r: SettlementRecalculationRecord, recalculated: readonly RecalculatedStatement[] = []): EventRecalculationView => ({
  requestId: r.requestId,
  eventId: r.eventId,
  kind: r.kind,
  state: r.state,
  held: [...r.heldStatementIds],
  skipped: [...r.skippedStatementIds],
  retrying: [...r.retryStatementIds],
  recalculated: [...recalculated],
});
