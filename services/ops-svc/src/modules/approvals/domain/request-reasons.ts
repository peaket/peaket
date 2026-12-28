// 사람이 만드는 승인 업무의 사유 코드(POL-038 ①~③·⑧). POL-038 글의 사유를 코드로 옮긴 것이고 ADR-0651 결정 4가 확정했다.
// 화면의 이름표(apps/console-host/src/entities/approval/reason.ts)와 같은 값·차례다. 두 곳을 함께 고친다(그쪽 시험이 견준다).
import type { LifecycleKind } from './approval-lifecycle.js';

export const REQUEST_REASON_CODES: Readonly<Record<LifecycleKind, readonly string[]>> = {
  SYSTEM_FAULT_REFUND: ['DUPLICATE_PAYMENT', 'TICKET_NOT_ISSUED', 'ENTRY_FAILED', 'PAYMENT_STATUS_CONFIRMED', 'OTHER'],
  DISCRETIONARY_WAIVER: ['ILLNESS', 'BEREAVEMENT', 'OTHER'],
  TRANSFER_RECLAIM: ['ACCOUNT_TAKEOVER'],
  MINOR_CONTRACT_CANCEL: ['MINOR_REQUEST', 'GUARDIAN_REQUEST'],
};
