// 요청 검사 실패에서 어느 칸이 틀렸는지 적는 목록(RFC 9457 확장 필드 errors, docs/api/guidelines.md §2, ADR-0723 결정 3).
// - 받은 값과 검사기의 문구는 싣지 않는다. 까닭은 아래 목록의 것 가운데 하나이고 글은 여기에만 있다. 그래서 두 검사 길(Zod, Fastify 경로 스키마)의 본문이 같다
// - 본문 칸은 JSON 포인터의 URI 조각(RFC 6901 §6, 예 #/seatIds/0), 쿼리·경로 변수는 parameter, 머리는 header(소문자)로 가리킨다
import type { z } from 'zod';

export type RequestPart = 'params' | 'querystring' | 'headers' | 'body';

const VIOLATION_DETAILS = {
  missing: '꼭 필요한 값이 빠졌습니다',
  type: '값의 종류가 맞지 않습니다',
  range: '정한 범위를 벗어났습니다',
  format: '형식이 맞지 않습니다',
  choice: '고를 수 있는 값이 아닙니다',
  unknown: '정해지지 않은 항목이 있습니다',
  duplicate: '같은 값이 두 번 있습니다',
  json: 'JSON으로 읽을 수 없습니다',
  invalid: '값이 올바르지 않습니다',
} as const;

/** 틀린 까닭(프로그램이 읽는 값) */
export type ViolationCode = keyof typeof VIOLATION_DETAILS;

/** 틀린 자리. 셋 가운데 하나만 적는다. 계약에 없는 이름이 온 것처럼 가리킬 칸이 없으면 비운다 */
export type ViolationPlace = { pointer: string } | { parameter: string } | { header: string } | Record<never, never>;
export type RequestViolation = ViolationPlace & { code: ViolationCode };

/** 한 응답에 싣는 상한 [가정]. 아주 많이 틀린 본문 하나로 응답을 키우지 못하게 한다 */
export const MAX_VIOLATIONS = 20;

/** 본문 전체를 가리키는 포인터 */
export const BODY_ROOT = '#';

/** 이 밖의 글자가 든 이름은 요청이 만든 것일 수 있어 되비추지 않는다(그 앞까지만 가리킨다) */
const PLAIN_TOKEN = /^[\w.-]{1,64}$/;

/** 본문 안의 길 → JSON 포인터의 URI 조각(예 ['seatIds', 0] → #/seatIds/0) */
export function bodyPointer(path: readonly PropertyKey[]): string {
  let out = BODY_ROOT;
  for (const token of path) {
    const text = String(token);
    if (!PLAIN_TOKEN.test(text)) break;
    out += `/${text}`;
  }
  return out;
}

/** 그 부분(쿼리·경로·머리·본문)의 길 하나를 응답이 가리키는 자리로 바꾼다 */
function placeOf(part: RequestPart, path: readonly PropertyKey[]): ViolationPlace {
  if (part === 'body') return { pointer: bodyPointer(path) };
  const name = path.length > 0 ? String(path[0]) : '';
  if (!PLAIN_TOKEN.test(name)) return {};
  return part === 'headers' ? { header: name.toLowerCase() } : { parameter: name };
}

/** 응답에 싣는 errors. 같은 자리의 같은 까닭은 한 번만 싣는다 */
export function violationErrors(violations: readonly RequestViolation[]): (RequestViolation & { detail: string })[] {
  const unique = new Map(violations.map((v) => [JSON.stringify(v), v]));
  return [...unique.values()].slice(0, MAX_VIOLATIONS).map((v) => ({ ...v, detail: VIOLATION_DETAILS[v.code] }));
}

/** 검사한 값에서 그 길의 값을 읽는다(빠진 칸인지 가른다) */
function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let cur = input;
  for (const key of path) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  return cur;
}

const ZOD_CODES: Partial<Record<z.core.$ZodIssue['code'], ViolationCode>> = {
  invalid_type: 'type',
  too_small: 'range',
  too_big: 'range',
  not_multiple_of: 'range',
  invalid_format: 'format',
  invalid_value: 'choice',
  unrecognized_keys: 'unknown',
};

/** Zod가 찾은 문제들 → 틀린 자리 목록 */
export function zodViolations(part: RequestPart, input: unknown, error: z.ZodError): RequestViolation[] {
  return error.issues.slice(0, MAX_VIOLATIONS).map((issue) => {
    const value = valueAt(input, issue.path);
    // 본문이 아예 없으면 Fastify는 null로 준다
    const missing = value === undefined || (issue.path.length === 0 && value === null);
    return { ...placeOf(part, issue.path), code: missing ? 'missing' : (ZOD_CODES[issue.code] ?? 'invalid') };
  });
}

/** Ajv 오류에서 읽는 칸(Fastify의 error.validation도 같은 모양이다) */
interface SchemaIssue {
  keyword?: string;
  instancePath?: string;
  params?: Record<string, unknown>;
}

const SCHEMA_CODES: Record<string, ViolationCode> = {
  type: 'type',
  enum: 'choice',
  const: 'choice',
  format: 'format',
  pattern: 'format',
  additionalProperties: 'unknown',
  required: 'missing',
  multipleOf: 'range',
  minimum: 'range',
  maximum: 'range',
  exclusiveMinimum: 'range',
  exclusiveMaximum: 'range',
  minLength: 'range',
  maxLength: 'range',
  minItems: 'range',
  maxItems: 'range',
  uniqueItems: 'duplicate',
};

/** 경로 스키마(Ajv)가 찾은 문제들 → 틀린 자리 목록. 계약 Zod가 없는 경로만 쓴다 */
export function schemaViolations(part: RequestPart, issues: readonly SchemaIssue[]): RequestViolation[] {
  return issues.slice(0, MAX_VIOLATIONS).map((issue) => {
    const path = (issue.instancePath ?? '').split('/').slice(1).map((t) => t.replaceAll('~1', '/').replaceAll('~0', '~'));
    const missing = issue.keyword === 'required' ? issue.params?.missingProperty : undefined;
    return { ...placeOf(part, typeof missing === 'string' ? [...path, missing] : path), code: SCHEMA_CODES[issue.keyword ?? ''] ?? 'invalid' };
  });
}
