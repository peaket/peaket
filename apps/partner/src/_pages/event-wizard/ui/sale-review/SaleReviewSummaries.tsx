// SCR-021 5단계에서 읽기만 하는 조각: 입장 게이트가 빠진 구역, 회차 목록, 보내지 못한 까닭(고칠 칸).
import { routes } from '@/shared/config/routes';
import { commissionRateText, formatKst, gateZoneGapLine, saleReviewFieldId, type GateZoneGapLike, type SaleReviewIssue, type SaleReviewStatusLike } from '../../model/sale-review-live';

const SCALE_LABEL = { LARGE: '대형', MEDIUM: '중형', SMALL: '소형' } as const;
/** 줄로 보일 구역 수. 나머지는 수만 알린다 */
const SHOWN_GAPS = 10;

/** 게이트가 빠진 구역이 있으면 요청해도 거절된다(ADR-0554) */
export function GateZoneGaps({ productionId, gaps }: { productionId: string; gaps: readonly GateZoneGapLike[] }) {
  if (gaps.length === 0) return null;
  return (
    <div className="banner banner-warning" role="status" style={{ marginBottom: 12 }}>
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">입장 게이트를 채워야 승인을 요청할 수 있습니다</span>
        게이트가 하나뿐인 공연장도 이름을 하나 정해 주세요. 구역에 적으면 그 구역의 모든 좌석에 적용됩니다.
        <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          {gaps.slice(0, SHOWN_GAPS).map((g, i) => (
            <li key={`${g.name}-${i}`}>{gateZoneGapLine(g)}</li>
          ))}
        </ul>
        {gaps.length > SHOWN_GAPS ? <span className="t-xs muted">{`외 ${gaps.length - SHOWN_GAPS}개 구역`}</span> : null}
        <div className="row" style={{ marginTop: 8 }}>
          <a className="btn btn-outline btn-sm" href={routes.eventTab(productionId, 'seatmap')}>
            좌석맵 고치기
          </a>
        </div>
      </div>
    </div>
  );
}

export function SaleReviewRounds({ events }: Pick<SaleReviewStatusLike, 'events'>) {
  return (
    <section className="card pad-lg col" style={{ gap: 12, marginBottom: 16 }} aria-labelledby="sr-rounds">
      <div className="section-title">
        <h2 id="sr-rounds">회차</h2>
        <span className="t-xs muted">{events.length}개 회차</span>
      </div>
      {events.length === 0 ? (
        <p className="t-sm muted">등록된 회차가 없습니다. 등록 정보에서 회차를 먼저 더해 주세요.</p>
      ) : (
        <ul className="col" style={{ gap: 6 }}>
          {events.map((e) => (
            <li key={e.eventId} className="row between wrap" style={{ gap: 8 }}>
              <span className="t-sm">오픈 {formatKst(e.openAt)} · 시작 {formatKst(e.startsAt)}</span>
              <span className="badge">{e.scale ? SCALE_LABEL[e.scale] : '규모 미정'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 돈 조건이라 요청하기 전에 보인다(ADR-0060·0673) */
export function CommissionRate({ rateBp }: { rateBp: number }) {
  return (
    <section className="card pad-lg col" style={{ gap: 10 }} aria-labelledby="sr-commission">
      <div className="section-title">
        <h2 id="sr-commission">중개수수료율</h2>
      </div>
      <p className="t-md fw-b">{commissionRateText(rateBp)}</p>
      <p className="t-sm muted">부가세는 따로 붙습니다. 판매가 승인되면 이 공연에 고정되고, 그 뒤 계약이 바뀌어도 이 공연에는 적용되지 않습니다.</p>
    </section>
  );
}

export function SaleReviewIssues({ issues }: { issues: readonly SaleReviewIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="error-summary" role="alert" aria-labelledby="sr-err" style={{ marginBottom: 16 }}>
      <strong className="row" id="sr-err" style={{ gap: 6 }}>
        <i className="ic ic-alert-circle tx-danger" aria-hidden="true" />
        판매 승인 요청을 보내지 못했습니다 · 고칠 항목 {issues.length}건
      </strong>
      {issues.map((i) => (
        <a key={`${i.field}-${i.message}`} href={`#${saleReviewFieldId(i.field)}`}>
          {i.message}
        </a>
      ))}
    </div>
  );
}
