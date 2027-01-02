// 매표소의 거절 → HTTP 문제 응답.
import { ProblemError } from '@peaket/platform';
import { SeatStoreUnavailable } from '../../inventory/index.js';
import { BOOKER_FAILURE_WINDOW_MS } from '../domain/paper-exchange.js';
import { BoxOfficeProblem } from '../domain/problems.js';

/** 예매자 확인을 여러 번 틀렸을 때 기다릴 시간(초) */
const BOOKER_RETRY_AFTER_SECONDS = BOOKER_FAILURE_WINDOW_MS / 1_000;

/** 매표소의 거절이면 문제 응답으로 바꿔 던지고, 그 밖의 오류는 그대로 던진다 */
export async function answered<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    const problem = e instanceof SeatStoreUnavailable ? new BoxOfficeProblem('seat-store-unavailable') : e;
    if (!(problem instanceof BoxOfficeProblem)) throw e;
    throw problem.type === 'booker-check-limited' ? new ProblemError({ type: problem.type, retryAfterSeconds: BOOKER_RETRY_AFTER_SECONDS }) : ProblemError.from(problem);
  }
}
