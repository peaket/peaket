// 실제 값 대시보드의 머리: 고른 회차의 이름(회차 목록, ADR-0650)과 단계·판매 시각(GET /v1/ops/events/{eventId}/readiness).
import { Link } from 'react-router';
import { EventExtraOpen, EventName } from '@/features/event-picker';
import { stageLabelOf } from '@/features/preview-host';
import { useLayout } from '@/shared/lib/layout';
import { kstDateTime } from '@/shared/lib/kst';
import { detailConfigured, detailHref, NEW_TAB, recentRange } from '@/shared/lib/links';
import { useLiveHost } from '@/shared/model/live-host';

function EventSummary({ eventId }: { eventId: string }) {
  const info = useLiveHost((s) => s.eventInfo);
  const known = info?.eventId === eventId ? info : null;
  const { opensAt, saleEndsAt, entryOpensAt } = known?.schedule ?? {};
  return (
    <div className="row wrap t-sm" style={{ gap: '4px 10px' }} role="group" aria-label="회차 개요">
      <span className="fw-b">
        <EventName eventId={eventId} />
      </span>
      <span className="badge">{known ? (stageLabelOf(known.stage) ?? '지금 지켜볼 단계가 아님') : '단계 받지 못함'}</span>
      {opensAt ? <span className="muted">판매 시작 {kstDateTime(opensAt)}</span> : null}
      <EventExtraOpen eventId={eventId} />
      {saleEndsAt ? <span className="muted">판매 끝 {kstDateTime(saleEndsAt)}</span> : null}
      {entryOpensAt ? <span className="muted">입장 시작 {kstDateTime(entryOpensAt)}</span> : null}
    </div>
  );
}

/** 빌드에 Grafana 주소가 없으면 그리지 않는다(없는 곳으로 보내지 않는다) */
function ServiceLink({ eventId }: { eventId: string | null }) {
  if (!detailConfigured('grafana')) return null;
  const { fromMs, toMs } = recentRange();
  return (
    <a href={detailHref({ kind: 'grafana', panel: 'onsale', eventId, fromMs, toMs })} {...NEW_TAB} className="link-more">
      Grafana 서비스 대시보드
      <i className="ic ic-external" aria-hidden="true" />
    </a>
  );
}

export function LiveHeader({ eventId }: { eventId: string | null }) {
  const isPhone = useLayout() === 'phone';
  return (
    <div className="row between wrap" style={{ gap: '12px 24px', alignItems: 'flex-end' }}>
      <div className="col" style={{ gap: 6, minWidth: 0 }}>
        <h1 className={isPhone ? 't-lg' : 't-xl'}>중앙 관제 대시보드</h1>
        {eventId ? <EventSummary eventId={eventId} /> : <p className="t-sm muted">지켜볼 회차를 고르지 않았습니다. 아래에서 고르면 그 회차의 값이 보입니다.</p>}
      </div>
      <div className="row wrap" style={{ gap: 16 }}>
        <Link to={eventId ? `/audit?event=${eventId}` : '/audit'} className="link-more">
          감사 타임라인
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
        <ServiceLink eventId={eventId} />
      </div>
    </div>
  );
}
