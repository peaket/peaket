// 문제 본문(application/problem+json, RFC 9457) 응답
import { HttpResponse, type HttpResponseResolver, type PathParams } from 'msw';
import { PROBLEM_TYPE_BASE, PROBLEM_TYPES, type ProblemType } from '@peaket/api-client/problem-types';
import { Rejection } from './rejection.ts';

type Init = { status: number; title: string; headers?: Record<string, string>; detail?: Record<string, unknown> };
/** 요청 검사 실패. 실제 서버는 틀린 칸(errors)도 함께 준다 */
export const badRequest = () => respond(`${PROBLEM_TYPE_BASE}validation-failed`, PROBLEM_TYPES['validation-failed']);
export const unauthorized = () => respond('about:blank', { status: 401, title: 'Unauthorized' });
/** 이름 없는 문제 */
export const plainProblem = (status: number, title: string, headers?: Record<string, string>) => respond('about:blank', { status, title, headers });

/**
 * 이 기능이 내는 문제를 이름으로 답하는 함수를 만든다. 상태 코드와 제목은 계약의 오류 목록에서 온다.
 * names의 값은 Retry-After 초이고, 없는 문제는 null이다
 */
export function problemsFrom(names: Partial<Record<ProblemType, number | null>>) {
  return (name: string, detail?: Record<string, unknown>, retryAfterOverride?: number) => {
    if (!isListed(name) || names[name] === undefined) throw new Error(`이 기능이 내지 않는 문제 이름: ${name}`);
    const seconds = retryAfterOverride ?? names[name];
    return respond(`${PROBLEM_TYPE_BASE}${name}`, { ...PROBLEM_TYPES[name], detail, headers: seconds === null ? undefined : { 'retry-after': String(seconds) } });
  };
}
const isListed = (name: string): name is ProblemType => Object.hasOwn(PROBLEM_TYPES, name);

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
