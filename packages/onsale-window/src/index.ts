// 온세일 윈도우 미루기 판정의 공용 정의(ADR-0442, ADR-0404, ADR-0433 결정 7, ADR-0069 결정 10, POL-028, docs/devops.md §8.2 '배경 작업 미루기').
// purchase-svc 일괄 환불과 core-svc 공연예술통합전산망 재전송이 같은 규칙을 쓴다. 대형·중형 온세일 윈도우 [오픈 − 10분, 오픈 + 60분)에는
// 새 묶음을 시작하지 않는다. 소형·규모 없는 회차는 미루지 않는다(ADR-0334 결정 3과 같은 규칙).
// 겹치거나 맞닿은 창은 하나로 잇고, 미루는 시간은 요청마다 이어서 최대 70분이다(겹친 창이 이어져도 그 뒤에는 보낸다 [가정]).
// 순수 함수만 둔다(시계·원천은 부르는 쪽이 준다).

/** 창은 오픈 10분 전에 열린다(POL-028 'T-10분') */
export const ONSALE_WINDOW_BEFORE_MS = 10 * 60_000;
/** 창은 오픈 60분 뒤에 닫힌다(POL-028 'T+60분') */
export const ONSALE_WINDOW_AFTER_MS = 60 * 60_000;
/** 미루는 시간의 상한 70분(ADR-0069 결정 10 '미루는 시간은 최대 70분') */
export const ONSALE_DEFERRAL_MAX_MS = 70 * 60_000;

export type OnsaleScale = 'LARGE' | 'MEDIUM' | 'SMALL';

/** 회차 하나의 판매 오픈(core-svc 온세일 일정). 규모가 없으면 null이고 소형으로 본다 */
export interface OnsaleOpen {
  readonly eventId: string;
  readonly opensAtMs: number;
  readonly scale: OnsaleScale | null;
}

/** 이어진 창 하나 [startMs, endMs) */
export interface OnsaleWindow {
  readonly startMs: number;
  readonly endMs: number;
}

/** 요청에 남긴 미룸(event_cancellation_request.onsale_deferred_since·until). untilMs에 다시 본다 */
export interface OnsaleDeferral {
  readonly sinceMs: number;
  readonly untilMs: number;
}

export type OnsaleDeferralDecision = { readonly defer: true; readonly deferral: OnsaleDeferral } | { readonly defer: false; readonly capped: boolean };

/** 창을 두는 규모인가: 대형·중형만 미루고 소형·규모 없음은 미루지 않는다(ADR-0334 결정 3과 같은 규칙) */
const defers = (scale: OnsaleScale | null): boolean => scale === 'LARGE' || scale === 'MEDIUM';

/**
 * nowMs를 품은 이어진 창. 대형·중형 오픈의 창을 겹치거나 맞닿으면 하나로 이은 뒤 nowMs가 든 것을 준다. 없으면 undefined.
 * exceptEventId(취소한 그 회차 자신)의 오픈은 창으로 보지 않는다 [가정]
 */
export function onsaleWindowAt(opens: readonly OnsaleOpen[], nowMs: number, exceptEventId?: string): OnsaleWindow | undefined {
  const windows = opens
    .filter((o) => defers(o.scale) && o.eventId !== exceptEventId && Number.isFinite(o.opensAtMs))
    .map((o) => ({ startMs: o.opensAtMs - ONSALE_WINDOW_BEFORE_MS, endMs: o.opensAtMs + ONSALE_WINDOW_AFTER_MS }))
    .sort((a, b) => a.startMs - b.startMs);
  let current: { startMs: number; endMs: number } | undefined;
  for (const w of windows) {
    if (current && w.startMs <= current.endMs) {
      current.endMs = Math.max(current.endMs, w.endMs);
      continue;
    }
    if (current && current.startMs <= nowMs && nowMs < current.endMs) break;
    current = { ...w };
  }
  return current && current.startMs <= nowMs && nowMs < current.endMs ? { startMs: current.startMs, endMs: current.endMs } : undefined;
}

/**
 * 새 묶음을 미룰지. 창 밖이면 미루지 않는다. 창 안이면 지난 미룸이 이 창에 이어질 때(지난 끝 ≥ 창 시작) 그 시작을, 아니면 지금을 시작으로 삼고
 * 끝은 min(창 끝, 시작 + 70분)이다. 끝이 지금 이하면 상한에 닿은 것이라 보낸다(capped)
 */
export function onsaleDeferralOf(prev: OnsaleDeferral | undefined, window: OnsaleWindow | undefined, nowMs: number): OnsaleDeferralDecision {
  if (window === undefined) return { defer: false, capped: false };
  const sinceMs = prev !== undefined && prev.untilMs >= window.startMs && prev.sinceMs <= nowMs ? prev.sinceMs : nowMs;
  const untilMs = Math.min(window.endMs, sinceMs + ONSALE_DEFERRAL_MAX_MS);
  if (untilMs <= nowMs) return { defer: false, capped: true };
  return { defer: true, deferral: { sinceMs, untilMs } };
}
