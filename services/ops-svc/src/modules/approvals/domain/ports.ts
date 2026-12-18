// 승인 업무 저장소와 core 계약 적용 클라이언트의 포트(BAT-615 LCH-070, ADR-0320).
import type { AuditRecord } from '../../audit/audit.js';
import type { ApprovalReauthVerifier } from '../../payouts/index.js';
import type { ApprovalFailureCases } from '../../cases/index.js';
import type { ContractApprovalRecord, SettlementAdjustmentApprovalRecord } from './approval.js';
import type {
  PaymentOpsAction,
  PaymentOpsApprovalRecord,
  PaymentOpsDomain,
  PaymentOpsKind,
  PaymentOpsPg,
} from './payment-ops.js';

export interface ApprovalVote {
  approvalId: string;
  approverId: string;
  requesterId: string;
  approvedAt: Date;
  reason: string | null;
}

export interface ContractApprovalStore {
  /** 승인 업무와 계약 변경 값을 한 트랜잭션에 넣는다. 같은 승인 ID가 있으면 그 행을 그대로 돌려준다(멱등). 그 파트너에 열린 변경이 있으면 'conflict' */
  insert(record: ContractApprovalRecord, audit?: AuditRecord): Promise<{ record: ContractApprovalRecord; created: boolean } | 'conflict'>;
  find(approvalId: string): Promise<ContractApprovalRecord | undefined>;
  /** 그 파트너에 열린 변경(없으면 undefined). 부분 유일 인덱스와 같은 규칙이다 */
  findOpenByPromoter(promoterId: string): Promise<ContractApprovalRecord | undefined>;
  /** 상태·버전을 조건부로 쓴다. 투표는 승인이 끝났을 때만 같은 트랜잭션에 넣는다 */
  save(record: ContractApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean>;
  list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; promotorId?: string | undefined; limit: number }): Promise<ContractApprovalRecord[]>;
}

/** ops-svc가 core-svc에 계약 승인을 적용하거나 예약을 푼다. 같은 승인 ID 재호출은 같은 답이다 */
export interface CoreContractClient {
  apply(input: { promoterId: string; approvalId: string; commissionRateBp?: number; guaranteeRateBp?: number; guaranteeKind?: string; approvedAt: Date; approverId: string }): Promise<void>;
  cancel(input: { promoterId: string; approvalId: string; reason?: string }): Promise<void>;
}

export interface ContractApprovalDeps {
  readonly store: ContractApprovalStore;
  readonly core: CoreContractClient;
  readonly reauth: ApprovalReauthVerifier;
  readonly clock: import('@peaket/platform').Clock;
  /** 실행 실패 때 CS '승인 업무 실행 실패' 건을 열고 다시 실행이 성공하면 닫는다(F-06-2 ADR-0364 결정 6). 없으면 부르지 않는다 */
  readonly failureCases?: ApprovalFailureCases;
}

/** 정산서 수기 조정 승인 업무 저장소(approval_request kind SETTLEMENT_ADJUSTMENT·approval_vote) */
export interface SettlementAdjustmentApprovalStore {
  /** 같은 승인 ID가 있으면 그 행(created=false). 감사는 같은 트랜잭션에 쓴다 */
  insert(record: SettlementAdjustmentApprovalRecord, audit?: AuditRecord): Promise<{ record: SettlementAdjustmentApprovalRecord; created: boolean }>;
  find(approvalId: string): Promise<SettlementAdjustmentApprovalRecord | undefined>;
  /** 버전 조건부. 투표가 있으면 같은 트랜잭션에 넣는다(같은 승인자 한 번) */
  save(record: SettlementAdjustmentApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean>;
  list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<SettlementAdjustmentApprovalRecord[]>;
}

/** 운영 결제 도구 승인 업무 저장소(approval_request·approval_vote·payment_ops_action) */
export interface PaymentOpsApprovalStore {
  /** 같은 승인 ID가 있으면 그 행(created=false). 같은 대상의 열린 요청이 있으면 'open-conflict' */
  insert(record: PaymentOpsApprovalRecord, audit?: AuditRecord): Promise<{ record: PaymentOpsApprovalRecord; created: boolean } | 'open-conflict'>;
  find(approvalId: string): Promise<PaymentOpsApprovalRecord | undefined>;
  /** 버전 조건부. 승인 투표·감사를 같은 트랜잭션에 쓴다 */
  save(record: PaymentOpsApprovalRecord, audit?: AuditRecord, vote?: ApprovalVote): Promise<boolean>;
  list(filter: { status?: readonly string[] | undefined; requesterId?: string | undefined; awaitingApprover?: string | undefined; limit: number }): Promise<PaymentOpsApprovalRecord[]>;
}

export interface PaymentToolCheckInput {
  readonly action: PaymentOpsAction;
  readonly domain: PaymentOpsDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}

export interface PaymentLedgerCorrectionInput {
  readonly approvalId: string;
  readonly domain: PaymentOpsDomain;
  readonly targetId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}

/** payment-svc 내부 결제 도구 경로 클라이언트. 모든 호출에 내부 토큰과 x-peaket-caller: ops-svc를 싣는다 */
export interface PaymentToolsClient {
  lookup(input: { orderId?: string; paymentId?: string }): Promise<unknown>;
  refundResendCheck(input: PaymentToolCheckInput): Promise<unknown>;
  ledgerCorrectionCheck(input: PaymentToolCheckInput): Promise<unknown>;
  ledgerCorrection(input: PaymentLedgerCorrectionInput): Promise<unknown>;
}

export interface RefundOpsCheckInput extends PaymentToolCheckInput {}
export interface RefundOpsResendInput {
  readonly domain: PaymentOpsDomain;
  readonly targetId: string;
  readonly approvalId: string;
  readonly orderId: string;
  readonly cancellationId: string;
  readonly attempt: number;
  readonly amount: number;
}
export interface RefundOpsConfirmInput extends RefundOpsResendInput {
  readonly requestedBy: string;
  readonly approvedBy: string;
}

/** purchase-svc·core-svc 내부 환불 도구 경로 클라이언트 */
export interface RefundOpsClient {
  check(input: RefundOpsCheckInput): Promise<unknown>;
  resend(input: RefundOpsResendInput): Promise<unknown>;
  confirm(input: RefundOpsConfirmInput): Promise<unknown>;
}

export const APPROVAL_STORE = Symbol('APPROVAL_STORE');
export const SETTLEMENT_ADJUSTMENT_APPROVAL_STORE = Symbol('SETTLEMENT_ADJUSTMENT_APPROVAL_STORE');
export const CORE_CONTRACT_CLIENT = Symbol('CORE_CONTRACT_CLIENT');
export const APPROVAL_REAUTH = Symbol('APPROVAL_REAUTH');
