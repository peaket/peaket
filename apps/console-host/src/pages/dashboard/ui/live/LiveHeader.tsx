// 실제 값 화면의 대시보드 머리와 '종료 후' 자리. 보드의 공연 이름·공연장·결제사·오픈 시각은 견본이라 실제 화면에서는 서버가 준 것만 적는다.
// 회차 이름을 주는 서버 값이 아직 없어 회차 ID와 단계·판매 시각(GET /v1/ops/events/{eventId}/readiness)을 보인다.
import { Link } from 'react-router';
import { EVENT_PICK_HREF, stageLabelOf } from '@/features/preview-host';
import { detailConfigured, detailHref, NEW_TAB, recentRange } from '@/shared/lib/links';
import { useLiveHost } from '@/shared/model/live-host';
import { PendingBadge } from '../source-marks';

/** 'YYYY-MM-DD HH:MM KST'. 읽지 못하면 null */
function kstMinute(iso: string | undefined): string | null {
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + 9 * 3_600_000).toISOString();
  return `${d.slice(0, 10)} ${d.slice(11, 16)} KST`;
}

export function LiveEventHeader({ eventId }: { eventId: string | null }) {
  const info = useLiveHost((s) => s.eventInfo);
  if (!eventId) {
    return (
      <div className="row wrap t-sm" style={{ gap: '4px 10px' }} role="group" aria-label="회차 개요">
        <span className="muted">회차를 고르지 않았습니다. 회차마다 다른 값은 고른 뒤에 보입니다.</span>
        <Link className="link-more" to={EVENT_PICK_HREF}>
          판매 승인에서 회차 고르기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </div>
    );
  }
  const known = info && info.eventId === eventId ? info : null;
  const opens = kstMinute(known?.schedule?.opensAt);
  const ends = kstMinute(known?.schedule?.saleEndsAt);
  const entry = kstMinute(known?.schedule?.entryOpensAt);
  return (
    <div className="row wrap t-sm" style={{ gap: '4px 10px' }} role="group" aria-label="회차 개요">
      <span className="fw-b">
        회차 <span className="mono">{eventId}</span>
      </span>
      <span className="badge">{known ? (stageLabelOf(known.stage) ?? '지금 지켜볼 단계가 아님') : '단계 받지 못함'}</span>
      {opens ? <span className="muted">판매 시작 {opens}</span> : null}
      {ends ? <span className="muted">판매 끝 {ends}</span> : null}
      {entry ? <span className="muted">입장 시작 {entry}</span> : null}
    </div>
  );
}

/** 머리 오른쪽의 서비스 대시보드 링크. 빌드에 주소가 없으면 그리지 않는다(없는 곳으로 보내지 않는다) */
export function LiveServiceLink({ eventId }: { eventId: string | null }) {
  if (!detailConfigured('grafana')) return null;
  const r = recentRange();
  return (
    <a href={detailHref({ kind: 'grafana', panel: 'onsale', eventId, fromMs: r.fromMs, toMs: r.toMs })} {...NEW_TAB} className="link-more">
      Grafana 서비스 대시보드
      <i className="ic ic-external" aria-hidden="true" />
    </a>
  );
}

/** 서버가 '활성 회차 아님'(stage none)이라고 한 회차의 자리 */
export function LiveIdlePanel() {
  return (
    <section className="widget" role="region" aria-labelledby="w-empty" data-slot-state="value">
      <div className="state" style={{ padding: '56px 24px' }}>
        <span className="state-icon">
          <i className="ic ic-chart" aria-hidden="true" />
        </span>
        <h2 className="t-lg" id="w-empty">
          이 회차는 지금 지켜볼 단계가 아닙니다
        </h2>
        <p className="t-sm muted">판매 시작 30분 전부터 단계가 정해집니다. 위 탭으로 단계마다의 값을 열어 볼 수 있습니다.</p>
      </div>
    </section>
  );
}

/** '종료 후' 탭: 공연 리포트를 화면에 잇기 전이라 판정·지표를 그리지 않고 그 사실만 적는다 */
export function LiveAfterPanel() {
  return (
    <div role="tabpanel" id="panel-after" aria-labelledby="tab-after" data-live-board="after">
      <section className="widget" role="region" aria-labelledby="w-rep" data-source="pending" data-slot-state="fallback">
        <div className="widget-head wrap">
          <h2 className="t-sm fw-b" id="w-rep">
            공연 리포트
          </h2>
          <PendingBadge />
        </div>
        <div className="widget-body" style={{ gap: 6 }}>
          <p className="t-sm">공연 리포트와 결정 기록을 아직 이 화면에 연결하지 않았습니다.</p>
          <p className="t-xs muted">매진 시각, 결정 규칙 판정, 핵심 지표는 연결한 뒤에 실제 값으로 보입니다. 그 전에는 숫자를 그리지 않습니다.</p>
        </div>
      </section>
    </div>
  );
}
