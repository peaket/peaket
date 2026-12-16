// 팬 조회(SCR-066, F-06-5)의 대기 참여 이력. queue-svc가 진입·로비 참가 때 Redis에 남기고 ops-svc만 읽는다.
// 순번·위험 점수·판정 근거는 남기지 않는다. 계정 ID는 조회 키일 뿐 응답에 싣지 않는다.
export type FanQueueStatus = 'LOBBY' | 'WAITING' | 'BATCHING' | 'ADMITTED' | 'LEFT';

export interface FanQueueHistoryEntry {
  readonly eventId: string;
  readonly status: FanQueueStatus;
  readonly enteredAtMs: number;
  readonly endedAtMs: number | null;
}

export interface FanQueueHistory {
  /** 진입·로비 참가를 남긴다. 같은 회차의 끝나지 않은 참여가 있으면 처음 시각을 지킨다 */
  record(i: { readonly accountId: string; readonly eventId: string; readonly status: FanQueueStatus; readonly atMs: number }): Promise<void>;
  /** 끝난 참여(입장·취소·배치)를 표시한다. 그 회차의 마지막 끝나지 않은 참여만 바꾼다 */
  finish(i: { readonly accountId: string; readonly eventId: string; readonly status: FanQueueStatus; readonly atMs: number }): Promise<void>;
  /** 계정 묶음의 참여 이력을 최신순으로 준다 */
  list(accountIds: readonly string[], q: { readonly after: string | null; readonly limit: number }): Promise<{ readonly items: readonly (FanQueueHistoryEntry & { readonly accountId: string })[]; readonly nextCursor: string | null }>;
}

export const FAN_QUEUE_HISTORY = Symbol('queue.FanQueueHistory');
export const FAN_PAGE_LIMIT_MAX = 100;
export const FAN_PAGE_LIMIT_DEFAULT = 50;

/** 다음 쪽 커서: 정렬 키를 담은 base64url JSON(v:1). 클라이언트에는 불투명한 문자열이다 */
export function encodeCursor(key: string): string {
  return Buffer.from(JSON.stringify({ v: 1, k: key }), 'utf8').toString('base64url');
}

/** 잘못된 커서는 undefined(INVALID_ARGUMENT). 빈 값은 null(첫 쪽) */
export function decodeCursor(raw: string | undefined): string | null | undefined {
  if (raw === undefined || raw === '') return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { v?: unknown; k?: unknown };
    if (v.v !== 1 || typeof v.k !== 'string' || v.k.length === 0) return undefined;
    return v.k;
  } catch {
    return undefined;
  }
}

/** 시각은 16자리로 채워 글자 비교가 숫자 비교와 같게 한다(밀리초는 13자리, 여유를 둔다) */
export const sortKeyOf = (e: FanQueueHistoryEntry): string => `${String(e.enteredAtMs).padStart(16, '0')}|${e.eventId}`;

/** 커서 뒤(키가 더 작은) 한 쪽을 자른다. 같은 정렬 키는 eventId로 가른다 */
export function pageOf<T extends FanQueueHistoryEntry>(rows: readonly T[], after: string | null, limit: number): { items: T[]; nextCursor: string | null } {
  const rest = after === null ? [...rows] : rows.filter((r) => sortKeyOf(r) < after);
  const items = rest.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rest.length > limit && last ? encodeCursor(sortKeyOf(last)) : null };
}
