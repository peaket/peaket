'use client';
// SCR-054 ③ 알림 신청 카드 목록(d5 §5.28). 목업 보드와 실서버 목록이 같은 마크업을 쓴다.
// 콜백이 있으면 실제 API(끄기·다시 신청·밤 웹 푸시)에 연결하고, 없으면 보드용으로 화면 안에서만 바꾼다.
import { AlertActionButton, PermissionSettingsButton } from './LikesClient';
import type { AlertCard } from '../model/alerts';

export function AlertsPanel({
  items,
  busyIds,
  locked,
  onToggle,
  onNightPush,
}: {
  items: readonly AlertCard[];
  /** 지금 서버에 보내는 중인 카드 id. 연타를 막고 버튼을 잠근다 */
  busyIds?: readonly string[];
  /** 한 요청이 끝날 때까지 모든 카드의 조작을 잠근다(서로 다른 카드의 되돌림이 겹치지 않게) */
  locked?: boolean;
  /** 끄기·다시 신청. 없으면 미리보기 보드다 */
  onToggle?: (item: AlertCard) => void;
  /** 밤 웹 푸시 설정. 없으면 미리보기 보드다 */
  onNightPush?: (item: AlertCard, next: boolean) => void;
}) {
  if (items.length === 0) return <AlertsEmpty />;
  return (
    <div className="col" style={{ gap: 16 }}>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 lg:gap-x-6">
        {items.map((a) => {
          const busy = locked === true || (busyIds?.includes(a.id) ?? false);
          return (
            <li key={a.id} className="card flex items-center gap-3 px-4 py-3.5 lg:gap-4 lg:px-5 lg:py-4">
              <div className="col grow" style={{ gap: 4 }}>
                <p className="t-md fw-b">{a.title}</p>
                <p className="t-sm muted">{a.when}</p>
                <div className="row wrap" style={{ gap: '4px 8px' }}>
                  <span className={a.endedText ? 'badge' : 'badge badge-primary'}>
                    <i className={`ic ic-${a.kindIcon}`} aria-hidden="true" />
                    {a.kindLabel}
                  </span>
                  {a.endedText ? <span className="badge">끝남</span> : <span className="t-xs muted">{a.channel}</span>}
                </div>
                {a.endedText ? (
                  <p className="t-xs">{a.endedText}</p>
                ) : (
                  <label className="check-row">
                    {onNightPush ? (
                      <input
                        className="cb"
                        type="checkbox"
                        checked={a.nightPush}
                        disabled={busy}
                        onChange={(e) => onNightPush(a, e.target.checked)}
                      />
                    ) : (
                      <input className="cb" type="checkbox" defaultChecked={a.nightPush} />
                    )}
                    <span className="t-xs">
                      밤(21:00~08:00)에도 웹 푸시 받기<span className="sr-only"> ({a.srLabel})</span>
                    </span>
                  </label>
                )}
              </div>
              {!a.endedText || a.resubscribe ? (
                onToggle ? (
                  <button className="btn btn-outline btn-sm" type="button" disabled={busy} aria-busy={busy || undefined} onClick={() => onToggle(a)}>
                    {a.endedText ? '다시 신청' : '끄기'}
                    <span className="sr-only"> {a.srLabel}</span>
                  </button>
                ) : (
                  <AlertActionButton srLabel={a.srLabel} kindLabel={a.kindLabel} ended={Boolean(a.endedText)} />
                )
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="t-xs muted">밤(21:00~08:00)에는 &apos;밤에도 웹 푸시 받기&apos;를 켠 신청만 웹 푸시로 알리고, 끈 신청은 이메일로만 알립니다.</p>
      <PermissionSettingsButton />
    </div>
  );
}

export function AlertsEmpty() {
  return (
    <div className="state" style={{ padding: '56px 16px' }}>
      <span className="state-icon">
        <i className="ic ic-bell" aria-hidden="true" />
      </span>
      <h2 className="t-lg">신청한 알림이 없습니다</h2>
    </div>
  );
}
