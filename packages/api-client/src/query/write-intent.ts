// 멱등 키가 있는 쓰기(docs/frontend.md §3.1.1 '쓰기', §4.1 '멱등키'). 사람 동작 하나에 키 하나이고, 답을 듣지 못해 다시 누르면 처음 키를 쓴다.
// useMutation을 쓰는 화면은 키를 mutate의 변수로 넘긴다(시도마다 새 키가 생기지 않게).

export interface WriteIntent<B> {
  body: B;
  idempotencyKey: string;
}

/** 보낼 본문과 그 멱등 키. previous(답을 듣지 못한 앞 시도)와 본문이 같으면 그 키를 그대로 쓰고, 본문이 바뀌었으면 새 동작이다 */
export function writeIntent<B>(body: B, previous?: WriteIntent<B> | null): WriteIntent<B> {
  if (previous && JSON.stringify(previous.body) === JSON.stringify(body)) return previous;
  return { body, idempotencyKey: crypto.randomUUID() };
}

/** 쓰기의 결과를 듣지 못했는가(연결 끊김·시간 초과·5xx·아직 처리 중). 서버가 이미 처리했을 수 있어 처음 키를 남겨 둔다 */
export function isOutcomeUnknown(error: unknown): boolean {
  const { status, type } = (typeof error === 'object' && error !== null ? error : {}) as { status?: unknown; type?: unknown };
  if (typeof status !== 'number') return true;
  return status >= 500 || (status === 409 && type === 'idempotency-request-in-progress');
}
