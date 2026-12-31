// SCR-048 승인 목록: 상태 탭과 공연 고르기. 아래로 이어 받는다.
import { Link } from 'react-router';
import { countText } from '@/shared/lib/count';
import { kstDateTime } from '@/shared/lib/kst';
import { roundCountText, statusLabel, type SaleReviewFilter, type SaleReviewListItem } from '../model/sale-review';

const FILTERS: readonly { status: SaleReviewFilter; label: string; empty: string }[] = [
  { status: 'SUBMITTED', label: '승인 대기', empty: '승인 대기 공연이 없습니다' },
  { status: 'APPROVED', label: '승인됨', empty: '승인된 공연이 없습니다' },
  { status: 'REJECTED', label: '반려', empty: '반려한 공연이 없습니다' },
  { status: 'SUSPENDED', label: '판매 중지', empty: '판매 중지된 공연이 없습니다' },
];

export interface ReviewListProps {
  filter: SaleReviewFilter;
  onFilter(next: SaleReviewFilter): void;
  /** 아직 받지 못했으면 undefined */
  items: readonly SaleReviewListItem[] | undefined;
  isLoading: boolean;
  errorText: string | null;
  onRetry(): void;
  hasMore: boolean;
  isLoadingMore: boolean;
  onMore(): void;
  /** 확인 패널에 보이는 공연 */
  selectedId: string | null;
}

export function ReviewList({ filter, onFilter, items, isLoading, errorText, onRetry, hasMore, isLoadingMore, onMore, selectedId }: ReviewListProps) {
  return (
    <section className="widget" aria-labelledby="sr-list">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="sr-list">승인 목록</h2>
        <span className="badge">{hasMore ? `${items?.length ?? 0}건 이상` : countText(items !== undefined, items?.length ?? 0)}</span>
      </div>
      <div className="widget-body">
        <div className="seg" role="group" aria-label="판매 승인 상태">
          {FILTERS.map((f) => (
            <button key={f.status} type="button" className="seg-item" aria-pressed={filter === f.status} onClick={() => onFilter(f.status)}>
              {f.label}
            </button>
          ))}
        </div>
        {isLoading ? <p className="t-sm muted" role="status">목록을 불러오는 중…</p> : null}
        {errorText !== null ? (
          <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
            <p className="t-sm" role="alert">목록을 읽지 못했습니다. {errorText}</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>다시 시도</button>
          </div>
        ) : null}
        {items?.length === 0 ? <p className="t-sm muted" role="status">{FILTERS.find((f) => f.status === filter)?.empty}</p> : null}
        <ul className="sr-rows" aria-label="공연">
          {items?.map((item) => (
            <li key={item.productionId}>
              <Link to={`/sale-reviews/${item.productionId}?status=${filter}`} className="sr-row" aria-current={item.productionId === selectedId ? 'page' : undefined}>
                <span className="row between" style={{ gap: 6 }}>
                  <strong className="t-sm">{item.title || '이름 없는 공연'}</strong>
                  <span className="badge">{statusLabel(item.status, item.reapproval)}</span>
                </span>
                <span className="t-xs muted">{item.promoterName} · {roundCountText(item)}</span>
                <span className="t-xs muted">
                  {item.submittedAt ? `요청 ${kstDateTime(item.submittedAt)}` : `첫 오픈 ${kstDateTime(item.firstOpenAt)}`}
                </span>
                {item.reapproval || item.suspensionApprovalPending || item.gateZoneMissing ? (
                  <span className="row wrap" style={{ gap: 4 }}>
                    {item.reapproval && (item.status === 'SUBMITTED' || item.status === 'REJECTED') ? <span className="badge badge-warning">재승인</span> : null}
                    {item.suspensionApprovalPending ? <span className="badge badge-warning">{item.status === 'SUSPENDED' ? '판매 재개 승인 대기' : '판매 중지 승인 대기'}</span> : null}
                    {item.gateZoneMissing ? <span className="badge badge-danger">입장 게이트 없는 좌석</span> : null}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
        {hasMore ? (
          <button className="btn btn-outline btn-sm" type="button" onClick={onMore} disabled={isLoadingMore}>
            {isLoadingMore ? '불러오는 중…' : '더 보기'}
          </button>
        ) : null}
      </div>
    </section>
  );
}
