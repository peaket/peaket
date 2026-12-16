// 일괄 환불의 온세일 달력(GAT-120 잔여, ADR-0404, docs/devops.md §8.2 '배경 작업 미루기').
// core-svc 온세일 오픈 일정을 1분 [가정]마다 앞뒤 2시간 [가정] 범위로 읽어 프로세스 안에 들고 있고, 대형·중형 이어진 창을 판정한다.
// 읽지 못하면 마지막으로 읽은 일정으로 판정하고 degraded를 알린다(정본 '일정을 읽지 못하면 마지막으로 읽은 일정을 쓰고 SEV3'). 실패 뒤에도 1분 [가정] 안에는 다시 읽지 않는다.
// 한 번도 읽지 못했으면 창이 없는 것으로 본다(미루지 않는다 [가정]). 던지지 않는다.
import type { EventRefundOnsaleCalendar, OnsaleCalendarRead, OnsaleOpensSource } from '../domain/event-refund-ports.js';
import { onsaleWindowAt, type OnsaleOpen } from '../domain/onsale-deferral.js';

/** 일정을 다시 읽는 간격 1분 [가정](ADR-0334 결정 3의 읽기 간격과 같다) */
export const ONSALE_CALENDAR_REFRESH_MS = 60_000;
/** 읽는 범위: 지금 앞뒤 2시간 [가정](이어진 창의 시작을 찾고 앞으로 열릴 창을 미리 안다. core-svc 한 번 상한 200건 안) */
export const ONSALE_CALENDAR_RANGE_MS = 2 * 60 * 60_000;

/**
 * 온세일 일정을 기억해 두고, 지금 미뤄야 할 이어진 창을 판정한다.
 * 일정을 읽지 못해도 던지지 않는다. 마지막으로 읽은 일정이 있으면 그것으로 답하고 degraded를 세운다.
 * 한 번도 읽지 못했으면 known: false로 답해 부르는 쪽이 미루지 않게 한다.
 */
export class CachedOnsaleCalendar implements EventRefundOnsaleCalendar {
  #last: { readonly opens: readonly OnsaleOpen[]; readonly atMs: number } | undefined;
  #lastAttemptMs: number | undefined;
  #lastFailed = false;

  constructor(private readonly o: { readonly source: OnsaleOpensSource; readonly refreshMs?: number }) {}

  async windowAt(nowMs: number, exceptEventId: string): Promise<OnsaleCalendarRead> {
    const refreshMs = this.o.refreshMs ?? ONSALE_CALENDAR_REFRESH_MS;
    // 시계가 뒤로 가면(다른 시계로 읽은 값) 다시 읽는다
    const due = this.#lastAttemptMs === undefined || nowMs - this.#lastAttemptMs >= refreshMs || nowMs < this.#lastAttemptMs;
    if (due) {
      this.#lastAttemptMs = nowMs;
      try {
        const opens = await this.o.source.opensBetween(nowMs - ONSALE_CALENDAR_RANGE_MS, nowMs + ONSALE_CALENDAR_RANGE_MS);
        this.#last = { opens, atMs: nowMs };
        this.#lastFailed = false;
      } catch {
        this.#lastFailed = true;
      }
    }
    if (this.#last === undefined) return { degraded: true, known: false };
    const window = onsaleWindowAt(this.#last.opens, nowMs, exceptEventId);
    return { ...(window ? { window } : {}), degraded: this.#lastFailed, known: true };
  }
}
