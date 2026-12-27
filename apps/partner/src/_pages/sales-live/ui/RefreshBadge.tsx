'use client';
import { LIVE_STALE_AFTER_MS } from '../model/live-poll';
import { ageTextOf } from '../model/live';

/** '마지막 갱신 n초 전' 표시등. 두 번 잇달아 실패하거나 3분 넘게 지난 값이면 경고다(d5 §6.9) */
export function RefreshBadge({ loading, stale, ageSeconds }: { loading: boolean; stale: boolean; ageSeconds: number | null }) {
  if (loading) {
    return (
      <span className="badge badge-outline" role="status">
        <i className="ic ic-refresh" aria-hidden="true" />
        첫 집계를 불러오는 중
      </span>
    );
  }
  if (stale) {
    const longStale = ageSeconds !== null && ageSeconds > LIVE_STALE_AFTER_MS / 1000;
    return (
      <span className="badge badge-warning max-md:whitespace-normal max-md:py-0.5" role="status">
        <i className="ic ic-alert" aria-hidden="true" />
        {longStale ? '마지막 갱신 3분 넘게 전 · 다시 확인하는 중' : '조회가 이어 실패해 다시 확인하는 중'}
      </span>
    );
  }
  if (ageSeconds === null) {
    return (
      <span className="badge badge-outline" role="status">
        <i className="ic ic-refresh" aria-hidden="true" />
        첫 집계를 기다리는 중
      </span>
    );
  }
  return (
    <span className="badge badge-success">
      <i className="ic ic-refresh" aria-hidden="true" />
      마지막 갱신 {ageTextOf(ageSeconds)}
    </span>
  );
}
