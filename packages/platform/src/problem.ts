// RFC 9457 Problem Details(docs/api/guidelines.md §2, openspec 변경 add-service-template 결정 3, ADR-0723).
// 코드는 ProblemError를 던지고, 전역 필터(problem-filter.ts)가 application/problem+json 본문으로 바꾼다.
// 오류 이름마다 상태 코드와 제목이 하나라서 던지는 쪽은 이름과 이번 발생의 값만 넘긴다.
import { STATUS_CODES } from 'node:http';
import { isProblemType, type NamedProblem, type ProblemDetails, PROBLEM_TYPE_BASE, PROBLEM_TYPES, type ProblemType } from './named-problem.js';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** 이름 없는 오류의 표준 칸(RFC 9457 §4.2.1). 전역 필터를 거치지 않는 서버(수집기, 내부 웹훅 수신기)도 이것으로 답한다 */
export const namelessProblem = (status: number): { type: 'about:blank'; title: string; status: number } => ({ type: 'about:blank', title: STATUS_CODES[status] ?? 'Error', status });
/** 확장 필드가 덮으면 안 되는 칸(표준 칸과 공용 확장) */
export const RESERVED_PROBLEM_MEMBERS = ['type', 'title', 'status', 'detail', 'instance', 'traceId', 'debug'] as const;

export interface ProblemInit extends ProblemDetails {
  /** 오류 이름(케밥 표기, 예 seat-already-held). 계약의 목록(x-peaket-problem-types)에 있는 것만 받는다. type URI의 마지막 경로가 된다 */
  type: ProblemType;
  /** 업무상 정상 분기(예: 좌석 경합 409). 오류가 아니라 정상 분기 카운터로 센다(guidelines §2, NFR-003). 5xx에는 서버가 정상인데 정한 때까지 기다리게 하는 답에만 단다. 과부하와 의존성 장애에 달면 SLO가 실패를 보지 못한다 */
  normalBranch?: boolean;
}

export class ProblemError extends Error {
  readonly type: string;
  readonly slug: ProblemType;
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly normalBranch: boolean;
  readonly retryAfterSeconds?: number;

  constructor(init: ProblemInit) {
    // 형 검사를 지나지 않는 부름(JS, 바깥 값)도 목록 밖 이름은 막는다
    if (!isProblemType(init.type)) throw new Error(`계약의 오류 목록(x-peaket-problem-types)에 없는 이름이다: ${String(init.type)}`);
    const { status, title } = PROBLEM_TYPES[init.type];
    super(init.detail ?? title, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ProblemError';
    const extensions = { ...(init.extensions ?? {}) };
    for (const k of Object.keys(extensions)) {
      if ((RESERVED_PROBLEM_MEMBERS as readonly string[]).includes(k)) throw new Error(`확장 필드가 표준 칸을 덮는다: ${k}`);
    }
    if (init.retryAfterSeconds !== undefined && !(Number.isInteger(init.retryAfterSeconds) && init.retryAfterSeconds >= 0)) {
      throw new Error(`Retry-After는 0 이상의 정수(초)여야 한다: ${init.retryAfterSeconds}`);
    }
    this.slug = init.type;
    this.type = `${PROBLEM_TYPE_BASE}${init.type}`;
    this.status = status;
    this.title = title;
    this.detail = init.detail;
    this.extensions = Object.freeze(extensions);
    this.normalBranch = init.normalBranch === true;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }

  /** 도메인의 이름 붙은 오류를 응답으로 낼 오류로 바꾼다 */
  static from(problem: NamedProblem): ProblemError {
    return new ProblemError({
      type: problem.type,
      detail: problem.detail,
      extensions: problem.extensions,
      retryAfterSeconds: problem.retryAfterSeconds,
      cause: problem,
    });
  }
}

/** 남은 시간이 모자라 시작하지 않았다(guidelines §5, 결정 4) */
export function deadlineExceeded(): ProblemError {
  return new ProblemError({ type: 'deadline-exceeded' });
}

/**
 * 자기 과부하(연결 풀 대기 초과, 벌크헤드 가득)로 기다리지 않고 거절한다. 429와 Retry-After 1초 [가정].
 * 이상 파드 퇴출에 세어지지 않게 503을 쓰지 않는다(guidelines §2, architecture §5, 기술 검토 낮음-140)
 */
export function serverBusy(cause?: unknown): ProblemError {
  return new ProblemError({ type: 'server-busy', retryAfterSeconds: 1, cause });
}
