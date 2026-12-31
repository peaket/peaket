// 매표소의 거절 → HTTP 문제 응답(openapi x-peaket-problem-types의 상태와 제목).
import { ProblemError } from '@peaket/platform';
import { SeatStoreUnavailable } from '../../inventory/index.js';
import { BOOKER_FAILURE_WINDOW_MS } from '../domain/paper-exchange.js';
import { BoxOfficeProblem, type BoxOfficeProblemType } from '../domain/problems.js';

const PROBLEMS: Readonly<Record<BoxOfficeProblemType, { status: number; title: string; retryAfterSeconds?: number }>> = {
  'not-found': { status: 404, title: '찾을 수 없습니다' },
  'box-office-closed': { status: 409, title: '매표소가 열려 있지 않습니다' },
  'box-office-disabled': { status: 409, title: '이 회차는 매표소 판매를 켜지 않았습니다' },
  'box-office-not-ready': { status: 409, title: '온라인 판매가 아직 끝나지 않아 매표소를 열 수 없습니다' },
  'box-office-unsettled': { status: 409, title: '결과를 확인하지 못한 판매가 남아 있습니다' },
  'onsite-payment-unavailable': { status: 503, title: '현장 단말기 결제를 잠시 쓸 수 없습니다' },
  'seat-store-unavailable': { status: 503, title: '좌석 정보를 잠시 쓸 수 없습니다' },
  'dependency-unavailable': { status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' },
  'purchase-limit-exceeded': { status: 422, title: '1인 구매 한도를 넘었습니다' },
  'idempotency-key-reused': { status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' },
  'walkup-sale-in-progress': { status: 409, title: '진행 중인 판매를 먼저 끝내 주세요' },
  'walkup-sale-not-cancellable': { status: 409, title: '취소할 수 없는 판매입니다' },
  'walkup-sale-state-conflict': { status: 409, title: '지금 상태에서는 할 수 없습니다' },
  'booker-not-matched': { status: 404, title: '예매번호나 예매자 정보가 맞지 않습니다' },
  'booker-check-limited': { status: 429, title: '예매자 확인을 여러 번 틀렸습니다. 잠시 뒤 다시 해 주세요', retryAfterSeconds: BOOKER_FAILURE_WINDOW_MS / 1_000 },
  'paper-exchange-not-available': { status: 409, title: '종이 표로 바꿀 수 없는 표가 있습니다' },
  'paper-receipt-mismatch': { status: 422, title: '영수증의 금액이나 결제 시각이 판매 기록과 다릅니다' },
  'paper-claim-not-available': { status: 409, title: '이 표로 접수할 수 있는 일이 아닙니다' },
  'approval-self-not-allowed': { status: 403, title: '접수한 사람은 계좌를 넣을 수 없습니다' },
  'compensation-not-account-pending': { status: 409, title: '배상 계좌를 기다리는 건이 아닙니다' },
  'compensation-transfer-failed': { status: 422, title: '배상금 송금이 실패했습니다' },
  'compensation-transfer-unavailable': { status: 503, title: '지금은 배상금을 보낼 수 없습니다' },
  'walkup-seat-unavailable': { status: 409, title: '다른 창구에서 고른 좌석이거나 팔 수 없는 좌석입니다' },
};

/** 매표소의 거절이면 문제 응답으로 바꿔 던지고, 그 밖의 오류는 그대로 던진다 */
export async function answered<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    const problem = e instanceof SeatStoreUnavailable ? new BoxOfficeProblem('seat-store-unavailable') : e;
    if (!(problem instanceof BoxOfficeProblem)) throw e;
    throw new ProblemError({ type: problem.type, ...PROBLEMS[problem.type], ...(problem.detail ? { detail: problem.detail } : {}) });
  }
}
