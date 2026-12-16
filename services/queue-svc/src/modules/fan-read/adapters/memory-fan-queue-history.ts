// 팬 조회 대기 참여 이력의 메모리 구현(시험·local).
import { pageOf, sortKeyOf, type FanQueueHistory, type FanQueueHistoryEntry, type FanQueueStatus } from '../domain/fan-queue-history.js';

/** 시험·local용 저장소. 계정마다 회차 하나의 '끝나지 않은 참여'만 둔다: 진행 중에 다시 record해도 처음 시각을 지키고, 끝난 뒤의 record는 새 참여다 */
export class MemoryFanQueueHistory implements FanQueueHistory {
  readonly #byAccount = new Map<string, Map<string, FanQueueHistoryEntry>>();

  async record(i: { accountId: string; eventId: string; status: FanQueueStatus; atMs: number }): Promise<void> {
    const map = this.#byAccount.get(i.accountId) ?? new Map();
    this.#byAccount.set(i.accountId, map);
    const prev = map.get(i.eventId);
    if (prev && prev.endedAtMs === null) return;
    map.set(i.eventId, { eventId: i.eventId, status: i.status, enteredAtMs: i.atMs, endedAtMs: null });
  }

  async finish(i: { accountId: string; eventId: string; status: FanQueueStatus; atMs: number }): Promise<void> {
    const map = this.#byAccount.get(i.accountId);
    const prev = map?.get(i.eventId);
    if (!prev || prev.endedAtMs !== null) return;
    map!.set(i.eventId, { ...prev, status: i.status, endedAtMs: i.atMs });
  }

  async list(accountIds: readonly string[], q: { after: string | null; limit: number }) {
    const rows: (FanQueueHistoryEntry & { accountId: string })[] = [];
    for (const accountId of accountIds) {
      for (const entry of this.#byAccount.get(accountId)?.values() ?? []) rows.push({ ...entry, accountId });
    }
    rows.sort((a, b) => (sortKeyOf(a) < sortKeyOf(b) ? 1 : -1));
    return pageOf(rows, q.after, q.limit);
  }
}
