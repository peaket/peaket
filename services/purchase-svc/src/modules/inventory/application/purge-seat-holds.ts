// 정비 일 seat-hold-purge: 판매가 끝난 지 90일 [가정]이 지난 회차의 홀드 원장을 지운다(docs/data.md §6 '홀드 원장', FR-044).
// 판매 종료 시각은 이 DB에 없어 회차 판(core-svc 판매 설정 사본)에서 읽는다. 읽지 못한 회차는 지우지 않고 다음 날 다시 본다.
import { type Clock, deleteInBatches, type MaintenanceTask } from '@peaket/platform';
import type { SeatMap } from '../domain/ports.js';
import type { ExpiredSeatHolds } from '../domain/seat-hold-retention.js';

const KEEP_AFTER_SALE_END_MS = 90 * 24 * 60 * 60_000;

export interface SeatHoldPurgeReport {
  readonly events: number;
  readonly deleted: number;
  /** 판매 종료를 읽지 못해 넘긴 회차 */
  readonly unknown: number;
}

export function seatHoldPurgeTask(d: {
  readonly store: ExpiredSeatHolds;
  readonly seatMap: Pick<SeatMap, 'config'>;
  readonly clock: Clock;
  readonly logger: { warn(obj: object, msg: string): void };
}): MaintenanceTask & { run(signal?: AbortSignal): Promise<SeatHoldPurgeReport> } {
  const saleEndOf = async (eventId: string): Promise<number | undefined> => {
    try {
      return (await d.seatMap.config(eventId))?.saleEndsAtMs;
    } catch {
      return undefined;
    }
  };
  return {
    name: 'seat-hold-purge',
    when: 'daily',
    async run(signal) {
      const endedBefore = d.clock.now() - KEEP_AFTER_SALE_END_MS;
      let [events, deleted, unknown] = [0, 0, 0];
      // 판매는 회차를 만든 뒤에 끝나므로 기한보다 늦게 만든 회차는 볼 것이 없다
      for (const eventId of await d.store.eventsCreatedBefore(endedBefore)) {
        if (signal?.aborted) break;
        const saleEndsAtMs = await saleEndOf(eventId);
        if (saleEndsAtMs === undefined) {
          unknown += 1;
          d.logger.warn({ kind: 'seat-hold-purge', eventId }, '판매 종료를 읽지 못해 홀드 원장을 지우지 않았다. 다음 정비가 다시 본다');
          continue;
        }
        if (saleEndsAtMs > endedBefore) continue;
        let first = true;
        const r = await deleteInBatches(
          d.clock,
          (limit) => {
            const batch = d.store.deleteBatch(eventId, limit, first);
            first = false;
            return batch;
          },
          { ignoreWindow: true, ...(signal ? { signal } : {}) },
        );
        if (r.deleted > 0) events += 1;
        deleted += r.deleted;
      }
      return { events, deleted, unknown };
    },
  };
}
