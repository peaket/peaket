'use client';
// SCR-072 머리: 제목 '알림' + 안 읽은 수 + [모두 읽음](d5 §5.36, d3 '항목 열: 제목·탭·칩·목록·모두 읽음').
// [모두 읽음]은 목록 위 작은 버튼이고, 안 읽은 알림이 없으면 누를 수 없다.
export interface NotificationsHeadProps {
  unread: number;
  /** 모두 읽음 저장 중 */
  busy?: boolean;
  onReadAll?: () => void;
}

export function NotificationsHead({ unread, busy = false, onReadAll }: NotificationsHeadProps) {
  return (
    <div className="row between items-center wrap gap-3">
      <h1 className="t-xl">
        알림
        {unread > 0 ? (
          <span className="badge badge-primary" style={{ marginLeft: 8, verticalAlign: 'middle' }}>
            안 읽음 {unread}
          </span>
        ) : null}
      </h1>
      <div className="row items-center gap-2">
        {onReadAll ? (
          <button
            className="btn btn-outline btn-sm"
            type="button"
            disabled={unread === 0 || busy}
            aria-busy={busy || undefined}
            onClick={onReadAll}
          >
            {busy ? '바꾸는 중' : '모두 읽음'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
