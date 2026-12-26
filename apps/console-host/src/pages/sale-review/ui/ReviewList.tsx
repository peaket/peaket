// SCR-048 승인 목록: 상태 탭과 공연 고르기.
import { Link } from 'react-router';
import { countText } from '@/shared/lib/count';
import { formatKst, statusLabel, type SaleReviewFilter, type SaleReviewListItem } from '../model/sale-review';

const FILTERS: readonly { status: SaleReviewFilter; label: string }[] = [
  { status: 'SUBMITTED', label: '승인 대기' },
  { status: 'APPROVED', label: '승인됨' },
  { status: 'REJECTED', label: '반려' },
  { status: 'SUSPENDED', label: '판매 중지' },
];

export interface ReviewListProps {
  filter: SaleReviewFilter;
  onFilter(next: SaleReviewFilter): void;
  /** 아직 받지 못했으면 undefined */
  items: readonly SaleReviewListItem[] | undefined;
  isLoading: boolean;
  errorText: string | null;
  hasMore: boolean;
  /** 확인 패널에 보이는 공연 */
  selectedId: string | null;
}

export function ReviewList({ filter, onFilter, items, isLoading, errorText, hasMore, selectedId }: ReviewListProps) {
  return (
    <section className="widget span-4" aria-labelledby="sr-list">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="sr-list">승인 목록</h2>
        <span className="badge">{countText(items !== undefined, items?.length ?? 0)}</span>
      </div>
      <div className="widget-body col" style={{ padding: 12, gap: 10 }}>
        <div className="row wrap" role="tablist" aria-label="판매 승인 상태">
          {FILTERS.map((f) => (
            <button key={f.status} type="button" role="tab" aria-selected={filter === f.status} className={filter === f.status ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={() => onFilter(f.status)}>
              {f.label}
            </button>
          ))}
        </div>
        {isLoading ? <p className="t-sm muted" role="status">목록을 불러오는 중…</p> : null}
        {errorText !== null ? <p className="t-sm" role="alert">{errorText}</p> : null}
        {items?.length === 0 ? (
          <div className="state" role="status"><h3 className="t-md">{filter === 'SUBMITTED' ? '승인 대기 공연이 없습니다' : '해당 상태의 공연이 없습니다'}</h3></div>
        ) : null}
        <ul className="col" style={{ gap: 8 }}>
          {items?.map((item) => (
            <li key={item.productionId}>
              <Link
                to={`/sale-reviews/${item.productionId}?status=${filter}`}
                className="card-flat pad col"
                style={{ gap: 4, borderColor: item.productionId === selectedId ? 'var(--color-primary, #2563eb)' : undefined }}
                aria-current={item.productionId === selectedId ? 'page' : undefined}
              >
                <span className="row between wrap" style={{ gap: 6 }}>
                  <strong className="t-sm">{item.title || item.productionId}</strong>
                  <span className="badge">{statusLabel(item.status, item.reapproval)}</span>
                </span>
                <span className="t-xs muted">{item.promoterName} · 회차 {item.eventCount}개 · 제출 {formatKst(item.submittedAt)}</span>
                {item.reapproval ? <span className="badge badge-warning" style={{ alignSelf: 'flex-start' }}>재승인</span> : null}
                {item.gateZoneMissing ? <span className="badge badge-danger" style={{ alignSelf: 'flex-start' }}>입장 게이트 없는 좌석</span> : null}
              </Link>
            </li>
          ))}
        </ul>
        {hasMore ? <p className="t-xs muted">다음 장이 있습니다. 상태를 좁혀 주세요.</p> : null}
      </div>
    </section>
  );
}
