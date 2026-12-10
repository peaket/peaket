// F-04-13 시험 계약: 이 묶음의 오류 본문 type은 접두사 없는 이름이다.
// 다른 경로의 ProblemError(type URI)를 바꾸지 않도록 이 오류만 따로 만든다.
import { ProblemError } from '@peaket/platform';

/** RFC 9457의 기본 type. 이름 붙일 수 없는 422(시간창 등)에 쓴다. */
export const ABOUT_BLANK = 'about:blank';

export class BareProblemError extends ProblemError {
  constructor(type: string, status: number, title: string, retryAfterSeconds?: number) {
    // ProblemError는 케밥 이름만 받는다. about:blank만 이름 없이 그대로 내고, 그 밖의 틀린 이름은 그대로 막는다.
    super({ type: type === ABOUT_BLANK ? 'about-blank' : type, status, title, ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) });
    // 이 모듈의 '맨' 오류는 계약(openapi) 밖이라 응답 type을 짧은 이름 그대로 낸다(기존 동작).
    // ProblemError가 만든 URI를 덮어쓰지 않으면 이 모듈 시험과 화면의 오류 비교가 모두 어긋난다(2026-12-02).
    Object.defineProperty(this, 'type', { value: type, enumerable: true, configurable: true, writable: true });
    Object.defineProperty(this, 'slug', { value: type, enumerable: true, configurable: true, writable: true });
  }
}

export const bareProblem = (type: string, status: number, title: string, retryAfterSeconds?: number): BareProblemError =>
  new BareProblemError(type, status, title, retryAfterSeconds);

/** 도메인의 평범한 { type, status, message } 오류를 이 묶음의 bare 오류로 바꾼다. */
export const asBareProblem = (e: unknown): unknown => {
  if (e instanceof ProblemError) return e;
  if (e && typeof e === 'object' && 'type' in e && 'status' in e) {
    const p = e as { type: string; status: number; message?: string };
    if (typeof p.type === 'string' && typeof p.status === 'number') return bareProblem(p.type, p.status, p.message ?? p.type);
  }
  return e;
};
