// 요청 검사 실패(400 validation-failed)가 가리킨 칸을 화면의 칸으로 바꾼다(docs/api/guidelines.md §2, ADR-0723 결정 3·6).
// 오류 객체의 종류가 아니라 모양만 본다: ApiError를 가져오지 않는 화면도 쓴다.

/** 틀린 칸 하나(openapi ProblemFieldError). 본문 칸은 pointer, 쿼리·경로 변수는 parameter, 머리는 header다 */
export interface ProblemFieldError {
  readonly pointer?: string;
  readonly parameter?: string;
  readonly header?: string;
  /** 틀린 까닭(missing·type·range·format·choice·unknown·duplicate·json·invalid). 늘어날 수 있다 */
  readonly code?: string;
}

const isFieldError = (v: unknown): v is ProblemFieldError => typeof v === 'object' && v !== null;

/** 오류 본문의 errors. 다른 오류이거나 모양이 다르면 빈 목록이다 */
export function fieldErrorsOf(e: unknown): readonly ProblemFieldError[] {
  const problem = e as { type?: unknown; extensions?: { errors?: unknown } } | null | undefined;
  if (typeof problem?.type !== 'string' || !problem.type.endsWith('validation-failed')) return [];
  const errors = problem.extensions?.errors;
  return Array.isArray(errors) ? errors.filter(isFieldError) : [];
}

/**
 * 서버가 틀렸다고 한 화면 칸들. places는 본문 포인터 → 화면 칸이다(예 { '#/title': 'title' }).
 * 목록이나 안쪽 객체의 한 칸(#/options/0/name)이 틀리면 그것을 품은 칸(#/options)으로 본다
 */
export function refusedFields<F extends string>(e: unknown, places: Readonly<Record<string, F>>): readonly F[] {
  const refused = new Set<F>();
  for (const { pointer } of fieldErrorsOf(e)) {
    if (pointer === undefined) continue;
    for (const [place, field] of Object.entries(places)) {
      if (pointer === place || pointer.startsWith(`${place}/`)) refused.add(field);
    }
  }
  return [...refused];
}
