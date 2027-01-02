// 전역 예외 필터: 모든 오류를 RFC 9457 Problem 본문으로 바꾼다(docs/api/guidelines.md §2, ADR-0723, openspec 변경 add-service-template 결정 3).
// - 이름 붙은 오류(ProblemError)는 type URI·표준 칸·확장 필드를 싣는다. 5xx면 detail은 싣지 않고 로그에만 남긴다.
// - 요청 검사 실패(RequestValidationError, 깨진 JSON 포함)는 validation-failed와 틀린 칸 목록(errors)을 싣는다.
// - 이름 없는 HTTP 오류(Nest 예외, 없는 경로 등)는 about:blank와 상태 문구만 싣는다(RFC 9457 §4.2.1).
// - 예상하지 못한 오류는 500·about:blank·일반 문구만 내고, 원본은 그 요청의 정규 로그 줄 err에 남긴다
//   (ASVS v5.0.0-16.5.1·16.3.4, openspec 변경 add-service-logging 결정 2).
// - 모든 오류에 instance(urn:uuid:…)와 traceId를 싣고 같은 값을 그 요청의 정규 로그 줄에 남긴다.
import { randomUUID } from 'node:crypto';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { newTraceId } from './context.js';
import type { ErrorReporting } from './error-reporting.js';
import type { HotPathMetrics } from './hot-path.js';
import { requestState } from './http-hooks.js';
import { namelessProblem, PROBLEM_CONTENT_TYPE, ProblemError } from './problem.js';
import { RequestValidationError } from './request-checks.js';
import { errorInfoOf, queryErrorInfo } from './request-log.js';
import { violationErrors } from './request-violations.js';

export interface ProblemFilterOptions {
  debugErrors: boolean;
  /** 핫패스 구간 진단(BAT-028). 없으면 계측하지 않는다 */
  hotPath?: HotPathMetrics;
  /** 서버 오류 수집(ADR-0356 결정 4). 이름 없는 5xx(예상하지 못한 오류)만 보낸다. 없으면 보내지 않는다 */
  errorReporting?: ErrorReporting;
}

/** 503을 낸 곳이 다시 시도 시각을 적지 않았을 때의 Retry-After(초) [가정](ADR-0615) */
const DEFAULT_RETRY_AFTER_SECONDS = 1;

const isErrorStatus = (code: unknown): code is number => typeof code === 'number' && Number.isInteger(code) && code >= 400 && code <= 599;

/**
 * 응답 상태로 믿는 것: HTTP 예외의 4xx·5xx와 Fastify 자체 오류(code가 FST_로 시작, 본문 해석·크기 등)의 상태.
 * 그 밖의 오류가 단 statusCode(다른 서비스를 부른 HTTP 클라이언트 오류 등)는 믿지 않고 500으로 본다(코드 리뷰, 2026-11-01)
 */
export const statusOf = (exception: unknown): number | undefined => {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    return isErrorStatus(status) ? status : undefined;
  }
  const e = exception as { statusCode?: unknown; code?: unknown } | null;
  return typeof e?.code === 'string' && e.code.startsWith('FST_') && isErrorStatus(e.statusCode) ? e.statusCode : undefined;
};

const stackLines = (stack: string | undefined) => (stack ?? '').split('\n').slice(1, 11).map((l) => l.trim());
// 쿼리 오류는 매개변수 값을 빼고 싣는다(로컬·CI 디버그에서도 값을 되비추지 않는다)
const debugOf = (exception: unknown) => {
  if (exception instanceof DrizzleQueryError) {
    const q = queryErrorInfo(exception);
    return { name: q.type, message: q.message, stack: stackLines(q.stack) };
  }
  return exception instanceof Error
    ? { name: exception.name, message: exception.message, stack: stackLines(exception.stack) }
    : { name: typeof exception, message: String(exception), stack: [] as string[] };
};

/** 오류 한 건의 번호. 요청 경로가 아니라 이번 발생을 가리킨다(RFC 9457 §3.1.5) */
const newInstance = (): string => `urn:uuid:${randomUUID()}`;

/** 이름 붙은 오류의 본문. 5xx의 detail은 서버 안 사정이라 싣지 않는다(원래 글은 정규 로그 줄 err에 남는다) */
function namedProblem(e: ProblemError, instance: string, traceId: string): Record<string, unknown> {
  const detail = e.status < 500 && e.detail !== undefined ? { detail: e.detail } : {};
  return { type: e.type, title: e.title, status: e.status, ...detail, instance, traceId, ...e.extensions };
}

/**
 * Fastify 라우터가 처리기를 찾기 전에 낸 오류(FST_ERR_BAD_URL 등, frameworkErrors). Nest 필터와 onRequest 훅을 지나지 않는다.
 * 요청 경로는 잘못된 값 그대로라 싣지 않는다(되비침 방지). 지표에는 맞는 경로 없음(unmatched)으로 넣는다
 */
export function frameworkErrorProblem(error: unknown, debugErrors: boolean): { status: number; body: Record<string, unknown> } {
  const status = statusOf(error) ?? 400;
  const body: Record<string, unknown> = { ...namelessProblem(status), instance: newInstance(), traceId: newTraceId() };
  if (debugErrors) body.debug = debugOf(error);
  return { status, body };
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly options: ProblemFilterOptions) {}

  catch(thrown: unknown, host: ArgumentsHost): void {
    const done = this.options.hotPath?.start('http.problem');
    try {
    // Drizzle은 드라이버 오류를 쿼리 오류로 감싼다. 풀 대기 초과(429 server-busy)처럼 안에 든 Problem은 그것으로 답한다
    const exception = thrown instanceof DrizzleQueryError && thrown.cause instanceof ProblemError ? thrown.cause : thrown;
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const state = requestState(request);
    const traceId = state?.ctx.traceId ?? newTraceId();
    const instance = newInstance();

    let body: Record<string, unknown>;
    let status: number;
    if (exception instanceof ProblemError) {
      status = exception.status;
      body = namedProblem(exception, instance, traceId);
      if (exception.retryAfterSeconds !== undefined) void reply.header('retry-after', String(exception.retryAfterSeconds));
      if (state && exception.normalBranch) state.normalBranch = true;
    } else if (exception instanceof RequestValidationError) {
      const errors = violationErrors(exception.violations);
      const problem = new ProblemError({ type: 'validation-failed', ...(errors.length > 0 ? { extensions: { errors } } : {}) });
      status = problem.status;
      body = namedProblem(problem, instance, traceId);
    } else {
      status = statusOf(exception) ?? 500;
      body = { ...namelessProblem(status), instance, traceId };
    }
    // 503은 Retry-After가 필수다(guidelines §2·§12). 낸 곳이나 처리기가 적은 값이 있으면 그것을 쓴다
    if (status === 503 && !reply.hasHeader('retry-after')) void reply.header('retry-after', String(DEFAULT_RETRY_AFTER_SECONDS));
    // 정규 로그 줄의 err(5xx는 이름·메시지·스택, 4xx는 종류와 상태 문구만)
    if (state) {
      state.error = errorInfoOf(exception, status);
      state.ctx.log.problemInstance = instance;
    }
    // 오류 수집: 이름 없는 5xx만(4xx·정상 분기 거절·이름 붙은 Problem은 보내지 않는다, ADR-0356 결정 4). 사건 ID를 정규 로그 줄에 남겨 traceId와 잇는다(ADR-0552)
    if (status >= 500 && !(exception instanceof ProblemError) && this.options.errorReporting?.enabled) {
      const errorEventId = this.options.errorReporting.capture(exception, { ...(state ? { route: state.ctx.route } : {}) });
      if (state && errorEventId) state.ctx.log.errorEventId = errorEventId;
    }
    if (this.options.debugErrors) body.debug = debugOf(exception);
    void reply.status(status).header('content-type', PROBLEM_CONTENT_TYPE).send(JSON.stringify(body));
    } finally {
      done?.();
    }
  }
}
