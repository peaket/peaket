// 명령 요청의 문제 응답 → 우리 글(F-03-4). 서버 title·detail 원문은 보이지 않는다(docs/frontend.md §4.1 '오류 모양').
// 예외: 422 command-out-of-range는 걸린 안전 한계(확장 필드 limit, 영문 식별자)를 우리 글로 바꿔 덧붙인다(openapi createOpsCommand 설명).
// 공통 403·500 글은 d5 §9.2, 재인증 글은 d5 §9.2 403 reauth-required.

export interface CommandProblem {
  status: number;
  type: string;
  /** 걸린 안전 한계의 이름(422 command-out-of-range) */
  limit?: unknown;
}

/** 걸린 안전 한계(ops-svc SAFETY_LIMITS와 접수 검사의 이름) → 어떻게 고칠지 */
const LIMITS: Record<string, string> = {
  admissionTargetMax: '목표는 8,000명까지 정할 수 있습니다',
  admissionTargetMin: '목표는 1,000명보다 낮게 정할 수 없습니다',
  blockMaxEntries: '대역과 통신망 번호는 합쳐 100개까지 넣을 수 있습니다',
  blockExpiresAt: '만료 시각을 정해 주세요',
  blockMaxTtlMs: '만료 시각은 지금부터 24시간 안이어야 합니다',
  degradedExpiresAt: '만료 시각은 지금부터 24시간 안이어야 합니다',
  onsaleWindow: '판매 시작 10분 전부터 60분 뒤까지는 결제사를 바꿀 수 없습니다',
};

/**
 * 명령 3·11 사후 검토 보고서의 문제 응답 → 우리 글(F-03-7).
 * 서버 title·detail 원문은 보이지 않는다. 403·404·409·422·503을 서로 다른 글로 가른다.
 */
export function postReviewProblemMessage(p: CommandProblem): string {
  const { status, type } = p;
  if (status === 0) return '연결이 끊겨 사후 검토 보고서를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요';
  if (status === 403 && type === 'post-review-not-executor') return '명령을 실행한 총괄 책임자만 보고서를 제출할 수 있습니다';
  if (status === 403 && type === 'post-review-self-confirm') return '실행한 분은 검토할 수 없습니다. 다른 총괄 책임자가 검토합니다';
  if (status === 403) return '이 작업을 할 권한이 없습니다. 역할과 명령 종류를 확인해 주세요';
  if (status === 404 && type !== 'post-review-not-open') return '명령을 찾을 수 없습니다. 목록을 새로 고쳐 주세요';
  if (status === 404) return '사후 검토 보고서 할 일을 찾을 수 없습니다. 명령이 처음 전파된 뒤에 열립니다';
  if (status === 409 && type === 'post-review-conflict') return '이미 제출했거나 검토를 마쳤거나, 지금 상태에서는 할 수 없습니다. 보고서를 다시 불러와 주세요';
  if (status === 409) return '사후 검토 상태가 바뀌었습니다. 보고서를 다시 불러와 주세요';
  if (status === 422 && type === 'post-review-invalid') return '사후 검토 보고서 값이 올바르지 않습니다. 계기·설명·글자 수를 확인해 주세요';
  if (status === 422 || status === 400) return '사후 검토 보고서 값이 맞지 않습니다. 칸을 다시 확인해 주세요';
  if (status === 503 && type === 'admin-account-unavailable') return '관리 계정 서비스에 닿지 못해 검토하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 503) return '지금은 사후 검토 보고서를 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 401) return '로그인이 만료되었습니다. 다시 로그인해 주세요';
  return '사후 검토 보고서를 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

export function commandProblemMessage(p: CommandProblem): string {
  const { status, type } = p;
  // 답을 듣지 못했다. 서버가 이미 받았을 수 있어 '보내지 못했다'고 적지 않는다(같은 값으로 다시 접수하면 멱등 키가 같다)
  if (status === 0) return '연결이 끊겨 처리되었는지 알 수 없습니다. 명령 기록을 확인한 뒤 다시 시도해 주세요';
  if (status === 403 && type === 'reauth-required') return '다시 로그인한 확인이 만료되었거나 이미 쓰였습니다. 다시 인증해 주세요';
  if (status === 503 && type === 'reauth-unavailable') return '지금은 다시 로그인한 확인을 하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 403 && type === 'command-requester-cannot-approve') return '요청자 본인은 승인할 수 없습니다';
  if (status === 403) return '이 작업을 할 권한이 없습니다. 역할과 명령 종류를 확인해 주세요';
  if (status === 401) return '로그인이 만료되었습니다. 다시 로그인해 주세요';
  if (status === 404) return '명령을 찾을 수 없습니다. 목록을 새로 고쳐 주세요';
  if (status === 422 && type === 'command-out-of-range') {
    const limit = typeof p.limit === 'string' ? LIMITS[p.limit] : undefined;
    return `이 값은 안전 한계 밖입니다${limit ? `. ${limit}` : ''}`;
  }
  if (status === 422 && type === 'pg-fallback-same-provider') return '대체 결제사가 기본 결제사와 같은 회사를 거칩니다. 다른 결제사를 골라 주세요';
  if (status === 422 || status === 400) return '명령 값이 맞지 않습니다. 칸을 다시 확인해 주세요';
  if (status === 409 && type === 'command-not-pending') return '이미 처리되었거나 승인 기한이 지났습니다. 명령 상태를 다시 확인해 주세요';
  if (status === 409 && type === 'command-not-failed') return '실패한 명령이 아니어서 다시 시도할 수 없습니다';
  if (status === 409 && type === 'command-not-revertible') return '지금은 되돌릴 수 없는 명령입니다. 명령 상태를 다시 확인해 주세요';
  if (status === 409 && type === 'command-not-executable') return '이미 끝났거나 연장할 수 없는 명령입니다. 명령 상태를 다시 확인해 주세요';
  if (status === 409 && type === 'idempotency-request-in-progress') return '앞서 보낸 같은 명령을 처리하고 있습니다. 잠시 뒤 명령 기록을 확인해 주세요';
  if (status === 409 && type === 'event-cancelled') return '취소된 회차에는 명령을 낼 수 없습니다';
  if (status === 409) return '명령 상태가 바뀌었습니다. 다시 확인해 주세요';
  if (status === 502 && type === 'command-dispatch-failed') return '받는 서버에 전하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 503) return '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return '일시적인 오류입니다. 잠시 후 다시 시도해 주세요';
}
