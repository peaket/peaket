// 재전송의 온세일 윈도우 미루기 판정(ADR-0433 결정 7, ADR-0069 결정 10, POL-028, docs/devops.md §8.2 '배경 작업 미루기').
// 규칙 값은 purchase-svc refund/domain/onsale-deferral.ts(ADR-0404)와 같다. 서비스끼리 원본을 가져오지 않아 같은 순수 함수를 여기 둔다(남긴 몫 G-4).
// 대형·중형 오픈의 창 [오픈 − 10분, 오픈 + 60분)에는 시도한 적 있는 날의 재전송 묶음을 시작하지 않는다. 겹치거나 맞닿은 창은 하나로 잇고,
// 미루는 시간은 날짜마다 첫 미룸 시작부터 이어서 최대 70분이다.

export const KOPIS_ONSALE_BEFORE_MS = 10 * 60_000;
export const KOPIS_ONSALE_AFTER_MS = 60 * 60_000;
export const KOPIS_DEFERRAL_MAX_MS = 70 * 60_000;

/** 회차 하나의 판매 오픈(catalog 판매 오픈 목록 listOnsaleOpens와 같은 모양). 규모가 없으면 소형으로 본다 */
export interface KopisOnsaleOpen {
  readonly eventId: string;
  readonly opensAtMs: number;
  readonly scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null;
}

/** 이어진 창 하나 [startMs, endMs) */
export interface KopisOnsaleWindow {
  readonly startMs: number;
  readonly endMs: number;
}

export interface KopisDeferral {
  readonly sinceMs: number;
  readonly untilMs: number;
}

export type KopisDeferralDecision = { readonly defer: true; readonly deferral: KopisDeferral } | { readonly defer: false; readonly capped: boolean };

const defers = (scale: KopisOnsaleOpen['scale']): boolean => scale === 'LARGE' || scale === 'MEDIUM';

/** nowMs를 품은 이어진 창. 없으면 undefined */
export function kopisOnsaleWindowAt(opens: readonly KopisOnsaleOpen[], nowMs: number): KopisOnsaleWindow | undefined {
  const windows = opens
    .filter((o) => defers(o.scale) && Number.isFinite(o.opensAtMs))
    .map((o) => ({ startMs: o.opensAtMs - KOPIS_ONSALE_BEFORE_MS, endMs: o.opensAtMs + KOPIS_ONSALE_AFTER_MS }))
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
 * 재전송 묶음을 미룰지. 창 밖이면 미루지 않는다. 창 안이면 지난 미룸이 이 창에 이어질 때(지난 끝 ≥ 창 시작) 그 시작을, 아니면 지금을 시작으로 삼고
 * 끝은 min(창 끝, 시작 + 70분)이다. 끝이 지금 이하면 상한에 닿은 것이라 보낸다(capped)
 */
export function kopisDeferralOf(prev: KopisDeferral | undefined, window: KopisOnsaleWindow | undefined, nowMs: number): KopisDeferralDecision {
  if (window === undefined) return { defer: false, capped: false };
  const sinceMs = prev !== undefined && prev.untilMs >= window.startMs && prev.sinceMs <= nowMs ? prev.sinceMs : nowMs;
  const untilMs = Math.min(window.endMs, sinceMs + KOPIS_DEFERRAL_MAX_MS);
  if (untilMs <= nowMs) return { defer: false, capped: true };
  return { defer: true, deferral: { sinceMs, untilMs } };
}
