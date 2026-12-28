// 문제 본문(application/problem+json, RFC 9457) 응답
import { HttpResponse, type HttpResponseResolver, type PathParams } from 'msw';
import { Rejection } from './rejection.ts';

type Init = { status: number; title: string; headers?: Record<string, string>; detail?: Record<string, unknown> };
/** 오류 이름 → [상태 코드, 제목, Retry-After 초]. 이름은 계약의 오류 목록에 있는 것만 쓴다 */
export type ProblemTable = Record<string, readonly [status: number, title: string, retryAfter?: number]>;

export const badRequest = () => respond('about:blank', { status: 400, title: 'Bad Request' });
export const unauthorized = () => respond('about:blank', { status: 401, title: 'Unauthorized' });
/** 이름 없는 문제 */
export const plainProblem = (status: number, title: string, headers?: Record<string, string>) => respond('about:blank', { status, title, headers });

/** 표에 있는 문제를 이름으로 답하는 함수를 만든다 */
export function problemsFrom(table: ProblemTable) {
  return (name: string, detail?: Record<string, unknown>, retryAfterOverride?: number) => {
    const entry = table[name];
    if (!entry) throw new Error(`문제 표에 없는 이름: ${name}`);
    const [status, title, retryAfter = undefined] = entry;
    const seconds = retryAfterOverride ?? retryAfter;
    return respond(`https://peaket.example/problems/${name}`, { status, title, detail, headers: seconds === undefined ? undefined : { 'retry-after': String(seconds) } });
  };
}

/** 규칙이 던진 거절을 그 이름의 문제로 답한다 */
export function answeringRejections<Params extends PathParams>(problem: ReturnType<typeof problemsFrom>, resolver: HttpResponseResolver<Params>): HttpResponseResolver<Params> {
  return async (info) => {
    try {
      return await resolver(info);
    } catch (error) {
      if (error instanceof Rejection) return problem(error.reason, error.detail);
      throw error;
    }
  };
}

function respond(type: string, { status, title, headers, detail }: Init) {
  return HttpResponse.json({ type, title, status, ...detail }, { status, headers: { ...headers, 'content-type': 'application/problem+json' } });
}
