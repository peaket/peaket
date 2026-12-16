// 사전 모의(PreviewControl)를 위한 admission-ctrl 리더 주기 값(F-02-5 OPS-300, ADR-0365 결정 11·16, C-T6 ①).
// 리더가 회차마다 주기 끝에 남긴 마지막 값을 메모리에 둔다. 읽기 전용이고, 리더가 아니면 답하지 않는다.
import type { PreviewUnavailable } from '../domain/preview-types.js';

/** 사전 모의 응답 counts가 돌려줄 수 있는 key. 목록 밖 이름은 unknown-key로 답한다 */
export const ADMISSION_PREVIEW_KEYS = ['currentTarget', 'slotsUsed', 'soonAdmitted', 'inFlight', 'admitRatio', 'avgDwellSeconds', 'servingRateCap', 'servingRate'] as const;
/** 한 요청이 물을 수 있는 key 수 상한(제어 서버도 같은 수를 넘으면 INVALID_ARGUMENT로 거절한다) */
export const PREVIEW_MAX_KEYS = 16;
/** servingRate를 재는 창(정본 '최근 10초', ADR-0365 결정 11) */
export const SERVING_RATE_WINDOW_MS = 10_000;

/** serving 표본 한 점. atMs는 파드의 벽시계(epoch ms)이고 serving은 그때의 입장 번호다 */
export interface ServingSample {
  readonly atMs: number;
  readonly serving: number;
}

/** 최근 10초 창의 serving 증가 속도(초당). 표본이 2개 미만이거나 창이 0초면 undefined(no-source) */
export function servingRateOf(samples: readonly ServingSample[], nowMs: number): number | undefined {
  const window = samples.filter((s) => s.atMs >= nowMs - SERVING_RATE_WINDOW_MS && s.atMs <= nowMs);
  if (window.length < 2) return undefined;
  const first = window[0]!;
  const last = window[window.length - 1]!;
  const seconds = (last.atMs - first.atMs) / 1_000;
  if (seconds <= 0) return undefined;
  return Math.max(0, (last.serving - first.serving) / seconds);
}

interface Cycle {
  readonly atMs: number;
  readonly values: Readonly<Record<string, number>>;
}

/** 회차마다 마지막 리더 주기 값(파드 메모리). 리더가 바뀌면 새 파드는 이 값을 갖지 않는다(no-cycle) */
export class LeaderCycleSnapshots {
  readonly #latest = new Map<string, Cycle>();

  /** 그 주기의 값을 덮어쓴다(회차마다 마지막 주기만 남긴다) */
  record(eventId: string, atMs: number, values: Readonly<Record<string, number>>): void {
    this.#latest.set(eventId, { atMs, values: { ...values } });
  }

  latest(eventId: string): Cycle | undefined {
    return this.#latest.get(eventId);
  }

  forget(eventId: string): void {
    this.#latest.delete(eventId);
  }
}

export type PreviewLeaderResult =
  | { readonly status: 'OK'; readonly counts: readonly { key: string; value: number; source: string; measuredAtMs: number }[]; readonly unavailable: readonly PreviewUnavailable[] }
  | { readonly status: 'NOT_LEADER' };

/** 리더만 답하는 읽기 전용 사전 모의 */
export class PreviewLeader {
  constructor(private readonly deps: { readonly elector: { isLeader(): boolean }; readonly snapshots: LeaderCycleSnapshots }) {}

  run(q: { readonly scope: string; readonly keys: readonly string[] }): PreviewLeaderResult {
    if (!this.deps.elector.isLeader()) return { status: 'NOT_LEADER' };
    const cycle = this.deps.snapshots.latest(q.scope);
    const counts: { key: string; value: number; source: string; measuredAtMs: number }[] = [];
    const unavailable: PreviewUnavailable[] = [];
    for (const key of q.keys) {
      if (!(ADMISSION_PREVIEW_KEYS as readonly string[]).includes(key)) {
        unavailable.push({ key, reason: 'unknown-key' });
        continue;
      }
      if (!cycle) {
        unavailable.push({ key, reason: 'no-cycle' });
        continue;
      }
      const value = cycle.values[key];
      if (value === undefined) unavailable.push({ key, reason: 'no-source' });
      else counts.push({ key, value, source: 'leader-cycle', measuredAtMs: cycle.atMs });
    }
    return { status: 'OK', counts, unavailable };
  }
}
