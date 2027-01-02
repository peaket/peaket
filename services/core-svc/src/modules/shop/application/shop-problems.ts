// 도메인 거절(ShopProblem·ShopRequestInvalid) → 플랫폼 Problem 응답
import { ProblemError, RequestValidationError } from '@peaket/platform';
import { ShopProblem, ShopRequestInvalid } from '../domain/merch-order.js';

export function toPlatformProblem(e: unknown): unknown {
  if (e instanceof ShopRequestInvalid) return new RequestValidationError(e.reason);
  return e instanceof ShopProblem ? ProblemError.from(e) : e;
}

/** 받는 층이 유스케이스를 이것으로 감싼다 */
export async function shopGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toPlatformProblem(e);
  }
}
