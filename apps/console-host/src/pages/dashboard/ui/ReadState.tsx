// 대시보드 탭·리포트·결정 기록이 함께 쓰는 읽기 상태: 불러오는 중, 읽지 못함. data-slot-state는 첫 그림 표시(DashboardReadySignal)가 센다.
export function ReadPending({ text }: { text: string }) {
  return (
    <p className="t-sm muted" role="status" aria-busy="true" data-slot-state="loading">
      {text}
    </p>
  );
}

export function ReadFailed({ text, onRetry }: { text: string; onRetry(): void }) {
  return (
    <div className="banner banner-danger" role="alert" data-slot-state="fallback">
      <div className="banner-body">{text}</div>
      <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 시도
      </button>
    </div>
  );
}
