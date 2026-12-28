// SCR-037 현장 운영 주기 조회의 규칙(docs/frontend.md §4.4.6, ADR-0091). 묻고 나눠 쓰는 일은 서버 값 캐시가 한다.
// - 현황(gate-status)은 10초 [가정]마다, 숨긴 탭은 60초 [가정]마다 묻는다. 다시 보이면 바로 묻는 것은 캐시가 한다.
// - 이상 표시(flags)도 10초마다: 서버가 만든 표시가 10초 [가정] 안에 보여야 한다(offline-gate §7.2). '더 보기'로 여러 장을 편 동안에는 멈춘다.
// 실패해도 마지막 값을 지우지 않는다. 두 번 잇달아 실패하거나 30초 넘게 새 값이 없으면 '오래된 값'이다.
import { pollEvery } from '@peaket/api-client/query';

export const OPS_STATUS_INTERVAL_MS = 10_000;
export const OPS_STATUS_HIDDEN_INTERVAL_MS = 60_000;
/** 이상 표시(flags) 첫 장 주기 */
export const OPS_FLAGS_INTERVAL_MS = OPS_STATUS_INTERVAL_MS;
/** 이만큼 새 값이 없으면 '오래된 값' [가정: 현황 주기의 세 배] */
export const OPS_STALE_MS = 3 * OPS_STATUS_INTERVAL_MS;
/** 이만큼 잇달아 실패하면 '오래된 값' */
export const OPS_STALE_FAILURES = 2;

export interface OpsStatusState<T> {
  /** 마지막 성공 값. 조회가 실패해도 지우지 않는다 */
  data: T | null;
  error: string | null;
  failures: number;
  /** 첫 값을 아직 받지 못했다 */
  loading: boolean;
  /** 조회가 진행 중(수동 새로고침 잠금) */
  fetching: boolean;
  /** 마지막 성공 시각(ms) */
  updatedAt: number | null;
}

/** 현황 질의의 refetchInterval */
export const opsStatusPoll = (isVisible: boolean) => pollEvery(isVisible ? OPS_STATUS_INTERVAL_MS : OPS_STATUS_HIDDEN_INTERVAL_MS);

const flagsPoll = pollEvery(OPS_FLAGS_INTERVAL_MS);

/** 이상 표시 질의의 refetchInterval. '더 보기'로 여러 장을 폈으면 자동 교체가 읽던 자리를 흔들지 않게 멈춘다 */
export const opsFlagsPoll = (query: Parameters<typeof flagsPoll>[0] & { state: { data?: { pages: readonly unknown[] } | undefined } }): number | false =>
  (query.state.data?.pages.length ?? 0) > 1 ? false : flagsPoll(query);

/** 마지막 값이 오래됐거나 두 번 잇달아 실패했으면 '오래된 값'이다 */
export function opsStatusFreshnessOf(
  state: Pick<OpsStatusState<unknown>, 'updatedAt' | 'failures'>,
  nowMs: number,
  staleMs = OPS_STALE_MS,
): { stale: boolean; ageSeconds: number | null } {
  const ageMs = state.updatedAt === null ? null : Math.max(0, nowMs - state.updatedAt);
  const ageSeconds = ageMs === null ? null : Math.floor(ageMs / 1000);
  const stale = state.failures >= OPS_STALE_FAILURES || (ageMs !== null && ageMs > staleMs);
  return { stale, ageSeconds };
}
