// 판매 중지·재개 승인 대기 조회 포트(F-07-4, ADR-0123, transfer-refund §2.1 확인 항목 4).
// 관제 판매 승인 목록·상세의 suspensionApprovalPending을 채운다. 원천은 ops-svc 명령 기록(SALE_STOP·SALE_RESUME의 PENDING_APPROVAL)이고,
// 읽지 못하면 부르는 쪽이 false로 닫아 200을 유지한다(승인 대기 표시 하나 때문에 상세를 503으로 막지 않는다).
export interface SaleSuspensionPendingLookup {
  /** 그 회차들 가운데 SALE_STOP·SALE_RESUME가 PENDING_APPROVAL인 회차 ID. 회차 ID 목록 한 번으로 묶어 읽는다 */
  pending(eventIds: readonly string[]): Promise<readonly string[]>;
}

export const SALE_SUSPENSION_PENDING = Symbol('SALE_SUSPENSION_PENDING');
