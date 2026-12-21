// 좌석 선택·홀드·결제 세션의 탭/로컬 저장값 도우미. 예매 세션 TTL(25분)은 입장 토큰 첫 사용 때 한 번 정하고,
// 세션이 끝나면 같은 회차의 재입장 대기표(`resume`)와 세션 시한을 함께 지운다(docs/frontend.md §3.12).

/** 예매 세션의 절대 TTL(25분). 홀드 취소·재선점으로 초기화되지 않는다 */
export const SELECTION_BUDGET_MS = 25 * 60_000;
/** 결제 화면 진입 3분(세션당 1회). 좌석 화면으로 돌아왔을 때 남은 시간이 이 값 이하이면 세션을 끝낸다 */
export const CHECKOUT_GRACE_MS = 3 * 60_000;

const selectionKey = (eventId: string): string => `peaket.selection.${eventId}`;
const resumeKey = (eventId: string): string => `peaket.queue.${eventId}.resume`;

export function writeSelectionDeadline(
  eventId: string,
  admissionToken: string,
  deadlineMs: number,
  storage: Pick<Storage, 'setItem'> | null,
): void {
  try {
    storage?.setItem(selectionKey(eventId), JSON.stringify({ token: admissionToken, deadline: Math.round(deadlineMs) }));
  } catch {
    // 저장소를 못 써도 이 화면에서는 남은 시간을 보여 준다
  }
}

/**
 * 이 탭에서 이 입장 토큰의 세션 시한(보정한 서버 시각 ms)을 읽거나 새로 정한다.
 * 같은 입장 토큰이면 저장된 시한을 그대로 쓰고, 다른 입장 토큰이면 25분을 새로 시작한다.
 */
export function selectionDeadlineMs(
  eventId: string,
  admissionToken: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  now: number,
): number {
  try {
    const raw = JSON.parse(storage?.getItem(selectionKey(eventId)) ?? 'null') as { token?: unknown; deadline?: unknown } | null;
    if (raw && raw.token === admissionToken && typeof raw.deadline === 'number' && Number.isFinite(raw.deadline) && raw.deadline > 0) return raw.deadline;
  } catch {
    // 저장소를 못 읽으면 이번에 새로 정한다
  }
  const deadline = Math.round(now + SELECTION_BUDGET_MS);
  writeSelectionDeadline(eventId, admissionToken, deadline, storage);
  return deadline;
}

export function clearSelectionDeadline(eventId: string, storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(selectionKey(eventId));
  } catch {
    /* 저장소를 못 쓰면 지울 것도 없다 */
  }
}

/** 입장한 뒤 닫힌 탭에서 돌아올 때 쓰는 대기표(localStorage `peaket.queue.{eventId}.resume`)를 지운다 */
export function clearQueueResume(eventId: string, storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(resumeKey(eventId));
  } catch {
    /* 저장소를 못 쓰면 지울 것도 없다 */
  }
}
