'use client';
// SCR-054 알림 신청 탭의 상태별 화면(F-05-8). 목록은 useAlertFeed가 실제 API로 읽고,
// 여기서는 첫 그리기·로그인 안내·5xx(문의 번호·재시도)·오프라인·빈 목록을 그린다.
import Link from 'next/link';
import type { AlertFeed } from './use-alert-feed';
import { AlertsPanel } from './AlertsPanel';

export function AlertsLive({ feed }: { feed: AlertFeed }) {
  if (feed.screen === 'guest') {
    return (
      <div className="state" style={{ padding: '56px 16px' }}>
        <span className="state-icon">
          <i className="ic ic-bell" aria-hidden="true" />
        </span>
        <h2 className="t-lg">로그인하면 신청한 알림을 볼 수 있습니다</h2>
        <Link className="btn btn-secondary" href="/login">
          로그인
        </Link>
      </div>
    );
  }
  if (feed.screen === 'error') {
    return (
      <div className="state" role="alert" style={{ padding: '56px 16px' }}>
        <span className={feed.offline ? 'state-icon' : 'state-icon is-danger'}>
          <i className={feed.offline ? 'ic ic-wifi-off' : 'ic ic-alert-circle'} aria-hidden="true" />
        </span>
        <h2 className="t-lg">{feed.offline ? '인터넷 연결이 없습니다' : '알림 신청을 불러오지 못했습니다'}</h2>
        <p className="t-sm muted">
          {feed.offline ? '연결을 확인한 뒤 다시 시도해 주세요.' : '잠시 뒤 다시 시도해 주세요. 계속되면 고객센터에 문의해 주세요.'}
        </p>
        {feed.traceId ? <p className="t-xs muted">문의 번호 {feed.traceId}</p> : null}
        <button className="btn btn-secondary" type="button" onClick={feed.retry}>
          <i className="ic ic-refresh" aria-hidden="true" />
          다시 시도
        </button>
      </div>
    );
  }
  if (feed.screen === 'loading') {
    return (
      <div className="state" aria-busy="true" style={{ padding: '56px 16px' }}>
        <span className="state-icon">
          <i className="ic ic-bell" aria-hidden="true" />
        </span>
        <h2 className="t-lg">알림 신청을 불러오는 중입니다</h2>
      </div>
    );
  }
  return (
    <>
      {feed.offline ? (
        <div className="banner banner-offline" role="status" style={{ marginBottom: 12 }}>
          <i className="ic ic-wifi-off" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">인터넷 연결이 없습니다</span>
            연결된 뒤 알림 신청을 다시 시도해 주세요.
          </div>
        </div>
      ) : null}
      <AlertsPanel items={feed.cards} busyIds={feed.busyIds} locked={feed.locked} onToggle={feed.toggle} onNightPush={feed.setNightPush} />
    </>
  );
}
