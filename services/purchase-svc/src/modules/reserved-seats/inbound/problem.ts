// 유보석과 초대권의 거절 → HTTP 문제 응답(openapi x-peaket-problem-types의 상태와 제목).
import { ProblemError } from '@peaket/platform';
import { BoxOfficeProblem, PaperTicketsUnavailable } from '../../box-office/index.js';
import { SeatStoreUnavailable } from '../../inventory/index.js';
import { ReservedSeatProblem, type ReservedSeatProblemType } from '../domain/problems.js';

const PROBLEMS: Readonly<Record<ReservedSeatProblemType, { status: number; title: string }>> = {
  'not-found': { status: 404, title: '찾을 수 없습니다' },
  'reserved-seats-closed': { status: 409, title: '이 회차는 좌석을 유보할 수 없습니다' },
  'seat-not-reservable': { status: 409, title: '유보할 수 없는 좌석이 있습니다' },
  'reserved-seat-invited': { status: 409, title: '초대권이 나간 좌석입니다' },
  'restricted-view-not-marked': { status: 409, title: '좌석맵에 시야 제한을 적지 않은 좌석이 있습니다' },
  'reserved-seat-state-conflict': { status: 409, title: '이미 풀렸거나 이 회차의 유보석이 아닙니다' },
  'reserved-seat-schedule-invalid': { status: 422, title: '자동으로 풀 시각이 올바르지 않습니다' },
  'invitation-not-allowed': { status: 409, title: '초대권으로 쓸 수 없는 좌석입니다' },
  'invitation-limit-exceeded': { status: 422, title: '이 회차에 발행할 수 있는 초대권 수를 넘었습니다' },
  'invitation-not-reclaimable': { status: 409, title: '거둘 수 없는 초대권입니다' },
  'invitation-state-conflict': { status: 409, title: '지금 상태에서는 표를 뽑을 수 없습니다' },
  'seat-store-unavailable': { status: 503, title: '좌석 정보를 잠시 쓸 수 없습니다' },
  'dependency-unavailable': { status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' },
};

/** 이 모듈의 거절이면 문제 응답으로 바꿔 던지고, 그 밖의 오류는 그대로 던진다 */
export async function answered<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    const problem = problemOf(err);
    if (!problem) throw err;
    throw new ProblemError({ type: problem.type, ...PROBLEMS[problem.type], ...(problem.detail ? { detail: problem.detail } : {}) });
  }
}

function problemOf(err: unknown): ReservedSeatProblem | undefined {
  if (err instanceof ReservedSeatProblem) return err;
  if (err instanceof SeatStoreUnavailable) return new ReservedSeatProblem('seat-store-unavailable');
  // 회차 주인을 읽는 어댑터와 티켓 클라이언트는 매표소와 함께 쓴다
  if (err instanceof PaperTicketsUnavailable || (err instanceof BoxOfficeProblem && err.type === 'dependency-unavailable')) return new ReservedSeatProblem('dependency-unavailable');
  return undefined;
}
