// 파트너 화면이 API 오류(application/problem+json)를 같은 규칙으로 읽는다.
// ApiError를 직접 가져오면 화면 첫 JS가 커지므로 모양만 보고 판별한다(docs/frontend.md §4.1 '오류 모양').

export interface ProblemShape {
  status: number;
  type?: string;
  title?: string;
  detail?: string;
  traceId?: string;
  extensions?: Record<string, unknown>;
}

export function isProblem(e: unknown): e is ProblemShape {
  return typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number';
}

export function problemType(e: unknown): string | undefined {
  return isProblem(e) && typeof e.type === 'string' ? e.type : undefined;
}

/** 오류 이름. ApiError.type은 끝 조각이지만 전체 주소로 와도 같은 이름으로 읽는다 */
export function problemName(e: unknown): string | undefined {
  const type = problemType(e);
  return type?.split('/').filter(Boolean).pop() ?? type;
}

export function isReauthRequired(e: unknown): boolean {
  return isProblem(e) && e.status === 403 && problemType(e) === 'reauth-required';
}

/** 역할이 모자랄 때의 이름. 공용 가드는 이름 없는 403(about:blank)을 준다(packages/platform auth.ts) */
const ROLE_REFUSALS: readonly (string | undefined)[] = ['partner-admin-required', 'forbidden', 'about:blank'];

/**
 * 관리자 전용 요청이 역할이 모자라 거절된 답인가. 재인증이 끝난 403(reauth-required) 등은 아니다.
 * about:blank는 역할 말고 다른 까닭으로도 오므로 관리자 전용 요청의 답에만 쓴다.
 */
export function isPartnerAdminRequired(e: unknown): boolean {
  return isProblem(e) && e.status === 403 && ROLE_REFUSALS.includes(problemType(e));
}

export function isNotFound(e: unknown): boolean {
  return isProblem(e) && e.status === 404;
}

export function isRetentionEnded(e: unknown): boolean {
  return isProblem(e) && e.status === 410 && problemType(e) === 'retention-ended';
}

export function isConflict(e: unknown): boolean {
  return isProblem(e) && e.status === 409;
}

export function isPreconditionFailed(e: unknown): boolean {
  return isProblem(e) && e.status === 412;
}

/** 같은 멱등 키의 앞 요청을 서버가 아직 처리하고 있다는 답인가 */
export function isStillProcessing(e: unknown): boolean {
  return isConflict(e) && problemName(e) === 'idempotency-request-in-progress';
}

/** 같은 멱등 키의 앞 요청은 처리됐지만 그 결과가 뒤에 바뀌었다는 답인가(ADR-0616 결정 3) */
export function isResultSuperseded(e: unknown): boolean {
  return isConflict(e) && problemName(e) === 'idempotent-result-superseded';
}

/**
 * 쓰기의 결과를 듣지 못했는가. 서버가 이미 처리했을 수 있으므로 '안 됐다'고 하지 않고, 다시 보낼 때는 처음 멱등 키를 쓴다.
 * 문제 응답이 아닌 것(연결 실패, 시간 초과)은 모두 듣지 못한 것이다. 오류의 종류로 가르면 시간 초과(DOMException)를 빠뜨린다.
 */
export function isAnswerLost(e: unknown): boolean {
  return !isProblem(e) || e.status >= 500 || isStillProcessing(e);
}

/** 재인증이 아닌 까닭으로 거절됐는가(역할이 모자람 등) */
export function isForbidden(e: unknown): boolean {
  return isProblem(e) && e.status === 403 && !isReauthRequired(e);
}

/** 화면에 보일 한 줄. 서버 title·detail 원문은 그대로 보이지 않고, 알려진 유형만 우리 문구로 바꾼다. */
export function problemMessage(e: unknown, fallback: string): string {
  if (isReauthRequired(e)) return '다시 인증해야 합니다. 비밀번호·인증 앱 코드와 패스키로 확인해 주세요.';
  // 이름 없는 403은 까닭을 단정하지 않고 부르는 쪽의 글(fallback)을 쓴다
  if (isPartnerAdminRequired(e) && problemType(e) !== 'about:blank') return '파트너 관리자만 할 수 있습니다.';
  if (isRetentionEnded(e)) return '보유 기간이 끝나 볼 수 없습니다.';
  if (isPreconditionFailed(e)) return '다른 사람이 먼저 고쳤습니다. 새로 고친 뒤 다시 시도해 주세요.';
  if (isConflict(e)) return '지금 상태에서는 할 수 없습니다. 새로 고친 뒤 다시 시도해 주세요.';
  if (isNotFound(e)) return '찾을 수 없습니다.';
  // 부른 서비스는 답했고, 그 서비스가 값을 읽는 곳(집계 저장소 등)에 닿지 못한 것이다
  if (isProblem(e) && e.status >= 500 && problemName(e) === 'dependency-unavailable') return '값을 모아 두는 저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  if (isProblem(e) && e.status >= 500) return '서버가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  if (e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError')) return '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  return fallback;
}
