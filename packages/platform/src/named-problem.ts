// 이름 붙은 오류의 이름과 그 이름을 담아 던지는 예외(ADR-0723 결정 1·2).
// 도메인 층도 쓰므로(@peaket/platform/named-problem) Node·Nest·Fastify를 가져오지 않는다. 가져오는 것은 계약에서 만든 표뿐이다.
import { PROBLEM_TYPE_BASE, PROBLEM_TYPES } from './gen/problem-types.js';

export { PROBLEM_TYPE_BASE, PROBLEM_TYPES };

/** 계약의 오류 이름(openapi x-peaket-problem-types) */
export type ProblemType = keyof typeof PROBLEM_TYPES;

/** 이번 발생에만 해당하는 것. 상태 코드와 제목은 이름이 정하므로 받지 않는다 */
export interface ProblemDetails {
  /** 이번에 무슨 일이 있었는지(사람이 읽는 글). 5xx면 응답에 싣지 않고 로그에만 남긴다 */
  detail?: string;
  /** 그 응답에만 싣는 확장 필드(openapi의 Problem 확장 칸). 프로그램이 쓸 값은 detail 문장이 아니라 여기에 둔다 */
  extensions?: Readonly<Record<string, unknown>>;
  /** Retry-After 머리(초, guidelines §2·§5) */
  retryAfterSeconds?: number;
  cause?: unknown;
}

export const isProblemType = (name: unknown): name is ProblemType => typeof name === 'string' && Object.hasOwn(PROBLEM_TYPES, name);

/**
 * 다른 서비스가 준 오류 본문의 이름. 목록에 있는 이름일 때만 준다.
 * 상태 코드와 제목은 그쪽 글을 옮기지 않고 목록에서 읽는다
 */
export function problemTypeOf(body: unknown): ProblemType | undefined {
  const type = (body as { type?: unknown } | null | undefined)?.type;
  if (typeof type !== 'string') return undefined;
  const name = type.startsWith(PROBLEM_TYPE_BASE) ? type.slice(PROBLEM_TYPE_BASE.length) : type;
  return isProblemType(name) ? name : undefined;
}

/** 다른 서비스가 준 오류 본문에서 옮겨 실을 detail의 상한(글자) */
const RELAYED_DETAIL_MAX = 200;

/** 다른 서비스가 준 오류 본문의 detail. 글이 아니거나 비었으면 없다 */
export function problemDetailOf(body: unknown): string | undefined {
  const detail = (body as { detail?: unknown } | null | undefined)?.detail;
  return typeof detail === 'string' && detail !== '' ? detail.slice(0, RELAYED_DETAIL_MAX) : undefined;
}

/**
 * 도메인·유스케이스가 던지는 이름 붙은 오류. 받는 층이 ProblemError.from으로 바꿔 응답을 낸다.
 * 컨텍스트마다 이것을 이어받은 이름을 두어 어디서 난 오류인지 가른다
 */
export class NamedProblem<T extends ProblemType = ProblemType> extends Error {
  readonly type: T;
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly retryAfterSeconds?: number;

  constructor(type: T, o: ProblemDetails = {}) {
    const { status, title } = PROBLEM_TYPES[type];
    super(o.detail ?? title, o.cause === undefined ? undefined : { cause: o.cause });
    this.name = new.target.name;
    this.type = type;
    this.status = status;
    this.title = title;
    if (o.detail !== undefined) this.detail = o.detail;
    if (o.extensions !== undefined) this.extensions = o.extensions;
    if (o.retryAfterSeconds !== undefined) this.retryAfterSeconds = o.retryAfterSeconds;
  }
}
