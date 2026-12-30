// SCR-065 판매자 정보 탭의 판매 승인 이력: 이 파트너사가 판매 승인을 요청한 공연과 그 결과(ADR-0679).
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { ListOpsSaleReviewsStatusItem } from '@peaket/api-client/model';
import { promoterSaleReviewsQuery } from '@/shared/api/sale-reviews-query';
import { kstDateTime } from '@/shared/lib/kst';

const STATUS: Readonly<Record<ListOpsSaleReviewsStatusItem, { text: string; tone: string }>> = {
  SUBMITTED: { text: '승인 대기', tone: 'badge-warning' },
  APPROVED: { text: '승인됨', tone: 'badge-success' },
  REJECTED: { text: '반려됨', tone: 'badge-neutral' },
  SUSPENDED: { text: '판매 중지', tone: 'badge-danger' },
};

export function SaleReviewHistory({ promoterId }: { promoterId: string }) {
  const read = useInfiniteQuery(promoterSaleReviewsQuery(promoterId));
  const rows = read.data ?? [];
  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="h-sale-history">
      <h3 className="t-sm fw-b" id="h-sale-history">
        판매 승인 이력
      </h3>
      {read.isPending ? (
        <p className="t-sm muted" role="status">
          판매 승인 이력을 불러오는 중…
        </p>
      ) : null}
      {read.isLoadingError ? (
        <div className="row wrap" role="alert" style={{ gap: 8 }}>
          <p className="t-sm">판매 승인 이력을 읽지 못했습니다</p>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {read.data && rows.length === 0 ? <p className="t-sm muted">판매 승인을 요청한 공연이 없습니다.</p> : null}
      {rows.length > 0 ? (
        <ul className="col" style={{ gap: 6 }}>
          {rows.map((r) => (
            <li key={r.productionId} className="row wrap" style={{ gap: 8 }}>
              {r.status ? <span className={`badge ${STATUS[r.status].tone}`}>{STATUS[r.status].text}</span> : null}
              <Link className="link" to={`/sale-reviews/${r.productionId}`}>
                {r.title}
              </Link>
              <span className="t-xs muted">{r.submittedAt ? `${kstDateTime(r.submittedAt)} 요청` : '요청 시각 없음'}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {read.hasNextPage ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={read.isFetchingNextPage} onClick={() => void read.fetchNextPage()}>
          {read.isFetchingNextPage ? '불러오는 중…' : '판매 승인 더 보기'}
        </button>
      ) : null}
    </section>
  );
}
