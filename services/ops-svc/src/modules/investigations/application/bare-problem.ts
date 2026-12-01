// F-04-13 시험 계약: 이 묶음의 오류 본문 type은 접두사 없는 이름이다.
// 다른 경로의 ProblemError(type URI)를 바꾸지 않도록 이 오류만 따로 만든다.
import { ProblemError } from '@peaket/platform';

/** RFC 9457의 기본 type. 이름 붙일 수 없는 422(시간창 등)에 쓴다. */
export const ABOUT_BLANK = 'about:blank';

export class BareProblemError extends ProblemError {
  constructor(type: string, status: number, title: string) {
    // ProblemError는 케밥 이름만 받는다. about:blank만 이름 없이 그대로 내고, 그 밖의 틀린 이름은 그대로 막는다.
    super({ type: type === ABOUT_BLANK ? 'about-blank' : type, status, title });
    if (type === ABOUT_BLANK) {
      Object.defineProperty(this, 'type', { value: type, enumerable: true, configurable: true, writable: true });
      Object.defineProperty(this, 'slug', { value: type, enumerable: true, configurable: true, writable: true });
    }
  }
}

export const bareProblem = (type: string, status: number, title: string): BareProblemError => new BareProblemError(type, status, title);

/** 도메인의 평범한 { type, status, message } 오류를 이 묶음의 bare 오류로 바꾼다. */
export const asBareProblem = (e: unknown): unknown => {
  if (e instanceof ProblemError) return e;
  if (e && typeof e === 'object' && 'type' in e && 'status' in e) {
    const p = e as { type: string; status: number; message?: string };
    if (typeof p.type === 'string' && typeof p.status === 'number') return bareProblem(p.type, p.status, p.message ?? p.type);
  }
  return e;
};
