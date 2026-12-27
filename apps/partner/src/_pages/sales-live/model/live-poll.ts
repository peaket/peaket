// SCR-026 판매 현황 주기 조회의 규칙(docs/frontend.md §4.4.3, ADR-0091). 묻고 나눠 쓰는 일은 서버 값 캐시가 하고, 여기서는 언제 다시 묻는지와 '갱신 늦음'만 정한다.
// 다음 집계 시각에 0~5초 [가정]를 더한 때 묻는다. 숨긴 탭은 5분 [가정]마다 묻는다(다시 보이면 바로 묻는 것은 캐시가 한다).
// 조회가 실패해도 마지막 값을 그대로 두고, 두 번 잇달아 실패하거나 asOf가 3분 [가정]보다 오래되면 '갱신 늦음'이다.
import { pollEvery } from '@peaket/api-client/query';
import type { PartnerHomeEvent, PartnerLiveSnapshot } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';

/** 집계 간격. 다음 집계 시각을 모르거나 믿을 수 없을 때(실패, 이미 지난 시각, 시계가 어긋난 기기)의 조회 간격이다 */
export const LIVE_POLL_INTERVAL_MS = 60_000;
/** 숨긴 탭의 조회 간격 [가정] */
export const LIVE_HIDDEN_INTERVAL_MS = 5 * 60_000;
/** 집계 시각 뒤로 흩는 최대 시간 [가정] */
export const LIVE_SPREAD_MS = 5_000;
/** 이만큼 오래된 값이면 '갱신 늦음' [가정] */
export const LIVE_STALE_AFTER_MS = 3 * 60_000;
/** 이만큼 잇달아 실패하면 '갱신 늦음' [가정] */
export const LIVE_STALE_FAILURES = 2;

export interface LivePollError {
  status?: number;
  /** 화면에 보일 한 줄(서버 원문을 그대로 쓰지 않는다, shared/api/problem.ts) */
  message: string;
}

export interface LivePollState {
  /** 마지막 성공 값. 조회가 실패해도 지우지 않는다 */
  snapshot: PartnerLiveSnapshot | null;
  error: LivePollError | null;
  failures: number;
  /** 첫 집계 전이면 참 */
  loading: boolean;
  /** 조회가 진행 중(수동 새로고침 잠금) */
  fetching: boolean;
}

export function livePollErrorOf(e: unknown): LivePollError {
  const status = (e as { status?: unknown } | null)?.status;
  return {
    ...(typeof status === 'number' ? { status } : {}),
    message: problemMessage(e, '실시간 집계를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
  };
}

/** 질의에서 보는 칸 */
type PolledQuery = Parameters<ReturnType<typeof pollEvery>>[0] & { state: { data?: PartnerLiveSnapshot | undefined; dataUpdatedAt: number } };

/** 서버가 준 다시 올 때(Retry-After)까지의 시간. 없으면 0이다 */
const retryFloorOf = pollEvery(0);

/** 이 탭이 집계 시각 뒤로 미루는 시간. 여러 탭이 같은 때 몰리지 않게 탭마다 다르다 */
const TAB_SPREAD_MS = Math.random() * LIVE_SPREAD_MS;

/** 받은 때부터 다음 집계까지. 그리는 때의 시각으로 세면 그릴 때마다 타이머가 처음부터 다시 돈다 */
function untilNextTally({ status, data, dataUpdatedAt }: PolledQuery['state']): number {
  const wait = status === 'error' || data === undefined ? Number.NaN : Date.parse(data.nextUpdateAt) - dataUpdatedAt;
  return wait > 0 && wait <= LIVE_POLL_INTERVAL_MS ? wait : LIVE_POLL_INTERVAL_MS;
}

/** 판매 현황 질의의 refetchInterval */
export const livePollDelay =
  (isVisible: boolean, spreadMs = TAB_SPREAD_MS) =>
  (query: PolledQuery): number => {
    const wait = isVisible ? untilNextTally(query.state) : LIVE_HIDDEN_INTERVAL_MS;
    return Math.round(Math.max(wait + spreadMs, retryFloorOf(query)));
  };

/** 오픈을 기다리는 동안 공연을 다시 묻는 가장 긴 간격. 브라우저 타이머는 25일보다 긴 시간을 세지 못한다 [가정] */
const OPEN_WAIT_MAX_MS = 60 * 60_000;

/**
 * 공연 상세 질의의 refetchInterval. 회차의 판매 상태는 집계가 아니라 공연 상세에 있어, 오픈 시각이 지나면 다시 읽는다.
 * 오픈 시각이 지나도 서버가 아직 오픈 전이라고 하면 집계 간격으로 다시 묻고, 오픈을 기다리는 회차가 없으면 묻지 않는다
 */
export const saleOpenPoll =
  (nowMs: () => number = Date.now, spreadMs = TAB_SPREAD_MS) =>
  (query: { state: { data?: { detail: { events: readonly Pick<PartnerHomeEvent, 'openAt' | 'saleStatus'>[] } } | undefined } }): number | false => {
    const waits = (query.state.data?.detail.events ?? []).filter((e) => e.saleStatus === 'UPCOMING').map((e) => Date.parse(e.openAt) - nowMs());
    if (waits.length === 0) return false;
    const wait = Math.min(...waits);
    return Math.round((wait > 0 ? Math.min(wait, OPEN_WAIT_MAX_MS) : LIVE_POLL_INTERVAL_MS) + spreadMs);
  };

/** 마지막 값이 3분 넘게 오래됐거나 두 번 잇달아 실패했으면 '갱신 늦음'이다 */
export function freshnessOf(
  snapshot: Pick<PartnerLiveSnapshot, 'asOf'> | null,
  nowMs: number,
  failures: number,
): { stale: boolean; ageSeconds: number | null } {
  if (snapshot === null) return { stale: failures >= LIVE_STALE_FAILURES, ageSeconds: null };
  const at = Date.parse(snapshot.asOf);
  const ageSeconds = Number.isFinite(at) ? Math.max(0, Math.floor((nowMs - at) / 1000)) : null;
  const stale = failures >= LIVE_STALE_FAILURES || (ageSeconds !== null && ageSeconds > LIVE_STALE_AFTER_MS / 1000);
  return { stale, ageSeconds };
}
