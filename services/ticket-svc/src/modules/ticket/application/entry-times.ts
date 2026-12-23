// 회차 시각을 core-svc 판매 설정에서 채우고 고친다(ADR-0531). 파트너가 승인 뒤 입장 시작을 바꾸면 여기로 들어온다.
import type { Clock } from '@peaket/platform';
import type { EntryTimeStore } from '../domain/ports.js';
import { ENTRY_FREEZE_FALLBACK_MS } from '../domain/transfer.js';

/** 빈 칸이 있는 회차를 다시 묻는 간격 1분 [가정], 다 아는 회차는 5분 [가정] */
const INCOMPLETE_EVERY_MS = 60_000;
const COMPLETE_EVERY_MS = 5 * 60_000;
/** 한 번에 묻는 회차 수 [가정] */
const BATCH = 50;

export interface CoreEventTimes {
  get(eventId: string): Promise<{ readonly startsAtMs?: number; readonly entryOpensAtMs?: number } | undefined>;
}

export class EntryTimes {
  constructor(private readonly d: { readonly store: EntryTimeStore; readonly core: CoreEventTimes; readonly clock: Clock }) {}

  /** 물을 때가 된 회차를 묻고 고친다. 답하지 못한 회차는 저장된 값을 두고 다음 차례에 다시 묻는다. 고친 수를 돌려준다 */
  async refresh(): Promise<number> {
    const nowMs = this.d.clock.now();
    const events = await this.d.store.claimStale({
      nowMs,
      endedBeforeMs: nowMs - ENTRY_FREEZE_FALLBACK_MS,
      incompleteBeforeMs: nowMs - INCOMPLETE_EVERY_MS,
      completeBeforeMs: nowMs - COMPLETE_EVERY_MS,
      limit: BATCH,
    });
    let refreshed = 0;
    for (const eventId of events) {
      const core = await this.d.core.get(eventId);
      if (core === undefined) continue;
      await this.d.store.refresh(eventId, {
        ...(core.startsAtMs === undefined ? {} : { eventStartsAtMs: core.startsAtMs }),
        ...(core.entryOpensAtMs === undefined ? {} : { entryOpensAtMs: core.entryOpensAtMs }),
      });
      refreshed += 1;
    }
    return refreshed;
  }
}
