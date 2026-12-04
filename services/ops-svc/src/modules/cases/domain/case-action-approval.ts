// 건 처리 행동이 만드는 환불 승인 업무의 고정 승인 ID(PRF-175-FIX D1·D2·D3·D8, ADR-0423 결정 1).
// 건마다 승인 업무는 하나다: 승인 ID를 건 ID에서 정해, 해결된 건의 다시 요청·두 요청의 겨룸·승인 저장 뒤 건 해결 실패의 다시 누름 모두
// 같은 ID로 저장을 시도하고(approval_request 기본 키가 한 번만 받는다) 이미 있으면 그 승인 업무로 건을 마저 해결한다.
// UUID 버전 8(SHA-256(씨앗)의 앞 16바이트, RFC 9562 §5.8)이고 통보 조치 결과서 문서 ID(compliance takedown-report.ts)와 같은 계산이다.
import { createHash } from 'node:crypto';

/** 승인 업무를 만드는 건 처리 행동: system-refund(TICKET_NOT_ISSUED·CHARGED_ON_CLOSED_ORDER), cancellation-decision REFUND(FLAGGED) */
export type CaseRefundAction = 'case-system-refund' | 'case-cancellation-refund';

/** 그 건·그 처리 행동의 승인 ID: UUID 버전 8(SHA-256('ApprovalRequest:' + 처리 행동 + ':' + 건 ID)의 앞 16바이트) */
export function caseActionApprovalId(action: CaseRefundAction, caseId: string): string {
  const b = Buffer.from(createHash('sha256').update(`ApprovalRequest:${action}:${caseId}`).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
