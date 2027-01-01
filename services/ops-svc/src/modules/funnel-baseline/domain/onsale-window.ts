// 대형·중형 온세일 윈도우 게이지(F-01-11-close 계획 §3.3, docs/observability.md §5 '자원 누수 의심 신호', docs/features/control-tower.md §8).
// 정본 §5: 대형·중형 온세일 윈도우 안에 한도에 닿을 자원 누수 의심은 SEV2, 그 밖(평시)은 SEV3다.
// 온세일 윈도우는 판매 시작(opens_at) T−10분부터 T+60분까지다: 반열린 [opensAt − 10분, opensAt + 60분).
// ops-svc는 60초 [가정]마다 core에서 오픈 시각이 [지금 − 70분, 지금 + 24시간 + 70분 + 1ms)인 회차를 읽어
// onsale_window_active(지금 진행 중), onsale_window_upcoming(지금부터 24시간 안에 창이 시작)을 0/1로 낸다.
// ClickHouse 없이 PEAKET_CORE_HTTP_URL만 있으면 돈다(기준선 갱신과 분리). 규모 LARGE·MEDIUM만 보고 scale=null·SMALL은 무시한다.
import { ONSALE_WINDOW_AFTER_MS, ONSALE_WINDOW_BEFORE_MS } from '@peaket/onsale-window';
import type { BaselineOnsaleOpen } from './funnel-baseline.js';

// 창 시작 전 여유(T−10분)와 창 끝 여유(T+60분)의 정의는 공용 패키지 @peaket/onsale-window 한 곳에 둔다(ADR-0442).
// 끝 정각은 반열린 구간이라 창 밖이다. 이 파일은 F-01-11 게이지가 쓰는 이름으로 재수출만 한다.
export { ONSALE_WINDOW_AFTER_MS, ONSALE_WINDOW_BEFORE_MS };
/** 게이지를 다시 맞추는 주기([가정] 60초) */
export const ONSALE_WINDOW_TICK_MS = 60_000;
/** 다가올 창을 보는 지평(24시간 [가정]) */
export const ONSALE_WINDOW_UPCOMING_MS = 24 * 60 * 60_000;

/** 게이지 포트(라벨 없음, 0/1) */
export interface OnsaleWindowGauge {
  set(active: 0 | 1, upcoming: 0 | 1): void;
  /** 티켓 오픈이 진행 중인지와 그것을 읽은 시각. 경보를 호출로 보낼지 가른다(ADR-0721). 읽은 시각이 낡으면 규칙이 호출하는 쪽으로 본다 */
  setOpen(active: 0 | 1, checkedAtMs: number): void;
}

export interface OnsaleWindowState {
  readonly active: 0 | 1;
  readonly upcoming: 0 | 1;
}

/** 창 시작 시각(opensAt − 10분) */
export const onsaleWindowStartMs = (opensAtMs: number): number => opensAtMs - ONSALE_WINDOW_BEFORE_MS;

/** 지금이 어느 대형·중형 회차의 반열린 창 [T−10분, T+60분) 안인가. scale=null·SMALL은 보지 않는다 */
export function isOnsaleWindowActive(opens: readonly BaselineOnsaleOpen[], nowMs: number): boolean {
  return isTicketOpenInProgress(opens.filter((o) => o.scale === 'LARGE' || o.scale === 'MEDIUM'), nowMs);
}

/** 지금이 어느 회차의 오픈·추가 오픈 창 안인가. 작은 회차도 결제와 입장이 막히면 사람이 바로 봐야 해서 규모를 가리지 않는다(ADR-0721) */
export function isTicketOpenInProgress(opens: readonly BaselineOnsaleOpen[], nowMs: number): boolean {
  return opens.some((o) => nowMs >= onsaleWindowStartMs(o.opensAtMs) && nowMs < o.opensAtMs + ONSALE_WINDOW_AFTER_MS);
}

/**
 * 지금부터 24시간 안에 창이 시작하는 대형·중형 회차가 있는가. 창 시작이 지금과 같은 순간이면 아직 '다가올'이 아니다:
 * 그 순간은 active가 맡는다(⑧-2 첫 사례). 24시간 정각은 포함하고 1ms 뒤는 뺀다(⑧-3).
 */
export function isOnsaleWindowUpcoming(opens: readonly BaselineOnsaleOpen[], nowMs: number): boolean {
  for (const o of opens) {
    if (o.scale !== 'LARGE' && o.scale !== 'MEDIUM') continue;
    const start = onsaleWindowStartMs(o.opensAtMs);
    if (start > nowMs && start <= nowMs + ONSALE_WINDOW_UPCOMING_MS) return true;
  }
  return false;
}

export function onsaleWindowState(opens: readonly BaselineOnsaleOpen[], nowMs: number): OnsaleWindowState {
  return {
    active: isOnsaleWindowActive(opens, nowMs) ? 1 : 0,
    upcoming: isOnsaleWindowUpcoming(opens, nowMs) ? 1 : 0,
  };
}
