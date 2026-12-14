// 지급 승인 감사 기록의 공통 모양. 승인·반려(payout-approvals)와 15시 만료(payout-expiry)가 같은 칸을 쓴다.
import type { AuditRecord } from '../../audit/audit.js';
import type { PayoutApprovalRecord } from '../domain/payout-approval.js';

export const auditRecord = (recordType: string, recordId: string, payload: Record<string, unknown>, nowMs: number): AuditRecord => ({ recordType, recordId, payload, nowMs });

/** 지급 승인 감사에 원본 대조용 고정 값(묶음·결제사·금액·요청자) */
export const payoutBase = (r: PayoutApprovalRecord): Record<string, unknown> => ({
  batchId: r.batchId,
  pg: r.pg,
  pgStore: r.pgStore,
  payoutDate: r.payoutDate,
  amount: r.amount,
  statementCount: r.statementCount,
  requesterId: r.requesterId,
});
