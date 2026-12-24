// 파드 메모리의 판매 일시정지(명령 3)·판매 중지 상태(F-02-1 OPS-300, ADR-0365 결정 7, ADR-0546). 받는 쪽 쓰기(SetSalePause·SetSaleSuspension)와
// 2초 [가정] 다시 맞춤(SaleControlReconciler)이 채우고, 결제 시도·결제 접수의 정지 확인과 구매 세션 저장소의 정지 구간이 읽는다.
// 판 번호가 지금보다 클 때만 바꾼다(종류마다 따로, ADR-0365 결정 6). 그래서 늦게 끝난 다시 맞춤이 방금 받은 제어를 되돌리지 못한다.
import type { SalePauseView } from '../domain/ports.js';
import { type ClosedPause, PAUSE_WINDOW_KEEP_MS, type SaleControlSnapshot } from '../domain/sale-control.js';

interface PauseCell {
  readonly paused: boolean;
  readonly revision: number;
  readonly changedAtMs?: number;
  /** 최근에 끝난 정지 구간 */
  readonly windows?: readonly ClosedPause[];
}

interface SuspensionCell {
  readonly suspended: boolean;
  readonly revision: number;
}

export class SaleControlMemory implements SalePauseView {
  readonly #pauses = new Map<string, PauseCell>();
  readonly #suspensions = new Map<string, SuspensionCell>();
  #platform: PauseCell | undefined;
  #loaded = false;

  constructor(private readonly now: () => number = Date.now) {}

  /** 원본을 한 번이라도 읽었는가 */
  get loaded(): boolean {
    return this.#loaded;
  }

  /** 명령 3을 반영한다(eventId가 없으면 전체 범위). 바꿨으면 참 */
  applyPause(eventId: string | undefined, cell: PauseCell): boolean {
    const cur = eventId === undefined ? this.#platform : this.#pauses.get(eventId);
    if (cur && cell.revision <= cur.revision) return false;
    const next: PauseCell = { paused: cell.paused, revision: cell.revision, ...(cell.changedAtMs !== undefined ? { changedAtMs: cell.changedAtMs } : {}), ...(cell.windows !== undefined ? { windows: cell.windows } : {}) };
    if (eventId === undefined) this.#platform = next;
    else this.#pauses.set(eventId, next);
    return true;
  }

  /** 판매 중지를 반영한다. 바꿨으면 참 */
  applySuspension(eventId: string, cell: SuspensionCell): boolean {
    const cur = this.#suspensions.get(eventId);
    if (cur && cell.revision <= cur.revision) return false;
    this.#suspensions.set(eventId, { suspended: cell.suspended, revision: cell.revision });
    return true;
  }

  /** 원본 전체를 반영한다(다시 맞춤 한 번) */
  load(s: SaleControlSnapshot): void {
    for (const row of s.events) {
      const pausedRevision = row.pausedRevision ?? 0;
      if (pausedRevision > 0) this.applyPause(row.eventId, { paused: row.paused, revision: pausedRevision, ...(row.pausedChangedAtMs !== undefined ? { changedAtMs: row.pausedChangedAtMs } : {}), ...(row.pausedWindows !== undefined ? { windows: row.pausedWindows } : {}) });
      this.applySuspension(row.eventId, { suspended: row.suspended, revision: row.revision });
    }
    if (s.platform && s.platform.pausedRevision > 0) {
      this.applyPause(undefined, { paused: s.platform.paused, revision: s.platform.pausedRevision, ...(s.platform.pausedChangedAtMs !== undefined ? { changedAtMs: s.platform.pausedChangedAtMs } : {}), ...(s.platform.pausedWindows !== undefined ? { windows: s.platform.pausedWindows } : {}) });
    }
    this.#loaded = true;
  }

  /** 회차·전체 판매 일시정지나 회차 판매 중지 가운데 하나라도 걸려 있으면 참(결제·접수를 거절하는 근거) */
  stopped(eventId: string): boolean {
    return this.#platform?.paused === true || this.#pauses.get(eventId)?.paused === true || this.#suspensions.get(eventId)?.suspended === true;
  }

  /** 최근에 일시정지한 범위가 하나라도 있는가(없으면 구매 세션 저장소가 좌석 Redis를 더 부르지 않는다) */
  any(): boolean {
    const since = this.now() - PAUSE_WINDOW_KEEP_MS;
    if (this.#platform && recent(this.#platform, since)) return true;
    for (const c of this.#pauses.values()) if (recent(c, since)) return true;
    return false;
  }

  /** 그 회차의 정지 구간: 회차·전체 범위를 합쳐 겹친 시간을 한 번만 센다(ADR-0546) */
  windowsOf(eventId: string): readonly { readonly startMs: number; readonly endMs?: number }[] {
    const all = [this.#pauses.get(eventId), this.#platform]
      .flatMap((c): (readonly [number, number])[] => (c === undefined ? [] : [...(c.windows ?? []), ...(c.paused && c.changedAtMs !== undefined ? [[c.changedAtMs, Infinity] as const] : [])]))
      .filter(([, end]) => end > this.now() - PAUSE_WINDOW_KEEP_MS)
      .sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const [start, end] of all) {
      const last = merged.at(-1);
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged.map(([startMs, endMs]) => (endMs === Infinity ? { startMs } : { startMs, endMs }));
  }
}

const recent = (c: PauseCell, sinceMs: number): boolean => c.paused || (c.windows ?? []).some(([, end]) => end > sinceMs);
