'use client';
// SCR-037 실제 경로의 갱신 줄: 배치를 바꾼 결과, 마지막 갱신·오래된 값·[새로고침], 새 값을 받지 못한 까닭.

export interface OpsStatusBarProps {
  /** 방금 배치를 바꾼 결과 */
  placedText: string | null;
  updatedText: string;
  isStale: boolean;
  /** 마지막 조회가 실패한 까닭 */
  error: string | null;
  isFetching: boolean;
  onRefresh: () => void;
}

export function OpsStatusBar({ placedText, updatedText, isStale, error, isFetching, onRefresh }: OpsStatusBarProps) {
  return (
    <>
      {placedText ? (
        <div className="banner banner-success" role="status">
          <i className="ic ic-check-circle" aria-hidden="true" />
          <div className="banner-body">{placedText}</div>
        </div>
      ) : null}
      <div className="row between wrap" role="group" aria-label="현장 값 갱신" style={{ gap: 8 }}>
        <span className="row wrap t-xs muted" style={{ gap: 8 }}>
          <span>
            마지막 갱신 <span className="num">{updatedText}</span>
          </span>
          {isStale ? <span className="badge badge-warning">오래된 값</span> : <span className="badge badge-outline">10초마다 갱신</span>}
        </span>
        <button className="btn btn-outline btn-sm" type="button" onClick={onRefresh} disabled={isFetching} aria-busy={isFetching}>
          <i className="ic ic-refresh" aria-hidden="true" />
          새로고침
        </button>
      </div>
      <OldValueNotice error={error} isStale={isStale} />
    </>
  );
}

function OldValueNotice({ error, isStale }: { error: string | null; isStale: boolean }) {
  if (error === null && !isStale) return null;
  return (
    <div className="banner banner-warning" role="status">
      <i className="ic ic-clock" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">{error === null ? '30초 넘게 새 값을 받지 못했습니다' : '지금 값을 읽지 못해 마지막으로 읽은 값을 보여 줍니다'}</span>
        {error ?? '10초마다 다시 확인합니다. 값이 계속 비어 있으면 새로고침을 눌러 주세요.'}
      </div>
    </div>
  );
}
