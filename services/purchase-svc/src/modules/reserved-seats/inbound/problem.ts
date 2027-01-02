// 유보석과 초대권의 거절 → HTTP 문제 응답.
import { ProblemError } from '@peaket/platform';
import { BoxOfficeProblem, PaperTicketsUnavailable } from '../../box-office/index.js';
import { SeatStoreUnavailable } from '../../inventory/index.js';
import { ReservedSeatProblem } from '../domain/problems.js';

/** 이 모듈의 거절이면 문제 응답으로 바꿔 던지고, 그 밖의 오류는 그대로 던진다 */
export async function answered<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    const problem = problemOf(err);
    if (!problem) throw err;
    throw ProblemError.from(problem);
  }
}

function problemOf(err: unknown): ReservedSeatProblem | undefined {
  if (err instanceof ReservedSeatProblem) return err;
  if (err instanceof SeatStoreUnavailable) return new ReservedSeatProblem('seat-store-unavailable');
  // 회차 주인을 읽는 어댑터와 티켓 클라이언트는 매표소와 함께 쓴다
  if (err instanceof PaperTicketsUnavailable || (err instanceof BoxOfficeProblem && err.type === 'dependency-unavailable')) return new ReservedSeatProblem('dependency-unavailable');
  return undefined;
}
