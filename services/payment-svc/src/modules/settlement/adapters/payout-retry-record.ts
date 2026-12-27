// 실패한 지급 건을 대신하는 새 지급 건의 값(ADR-0369 결정 8). 메모리·Drizzle 저장소가 함께 쓴다: 한쪽만 고치면 시험이 운영과 다른 답을 낸다.
import type { PayoutRetrySpec } from '../domain/ports.js';
import type { PayoutRecord } from '../domain/settlement.js';

/** 옛 건의 금액·받는 곳은 그대로 두고 결제사 답·보낸 흔적을 비운 새 건. seq는 그 정산서의 가장 큰 순번 + 1이다 */
export function retriedPayoutRecord(old: PayoutRecord, r: Pick<PayoutRetrySpec, 'newPayoutId' | 'payoutDate' | 'autoRetryCount' | 'at'>, seq: number): PayoutRecord {
  return {
    ...old,
    payoutId: r.newPayoutId,
    seq,
    refPayoutId: `${old.statementId}-${seq}`,
    pgPayoutId: null,
    status: 'REQUESTED',
    errorCode: null,
    pgTransferId: null,
    transferCheck: null,
    transferCheckedAt: null,
    payoutDate: r.payoutDate,
    failureClass: null,
    retryOfPayoutId: old.payoutId,
    autoRetryCount: r.autoRetryCount,
    sendKey: null,
    sentAt: null,
    createdAt: r.at,
    updatedAt: r.at,
  };
}
