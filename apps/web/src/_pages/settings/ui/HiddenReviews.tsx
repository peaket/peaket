'use client';
// 내 후기 가운데 가려진 글과 까닭(GET /v1/reviews?status=HIDDEN, POL-024·044, ADR-0591).
// 가려진 글은 남의 목록에서 빠지므로, 글쓴이가 까닭을 보고 이의를 낼 곳이 여기다. 신고한 사람과 신고 내용은 서버가 주지 않는다.
import { useInfiniteQuery } from '@tanstack/react-query';
import { hiddenReviewsQuery } from '@/entities/review/browser';
import { hiddenReasonText, hiddenUntilText } from '../model/hidden-reviews';

export function HiddenReviews() {
  const { data: reviews, isFetching, isFetchingNextPage, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery(hiddenReviewsQuery);

  if (!reviews) {
    return isFetching ? (
      <p className="t-sm muted" role="status">
        가려진 후기를 확인하고 있습니다
      </p>
    ) : (
      <p className="t-sm">
        가려진 후기를 불러오지 못했습니다{' '}
        <button className="btn btn-text btn-sm" type="button" onClick={() => void refetch()}>
          다시 시도
        </button>
      </p>
    );
  }
  if (reviews.length === 0) return <p className="t-sm muted">가려진 후기가 없습니다</p>;
  return (
    <>
      <ul className="col" style={{ gap: 12 }}>
        {reviews.map((r) => {
          const until = hiddenUntilText(r.noticeUntil);
          return (
            <li key={r.reviewId} className="col" style={{ gap: 4 }}>
              <strong className="t-sm fw-b">{r.productionTitle ?? '공연'}</strong>
              <p className="t-sm">{r.body}</p>
              <p className="t-sm muted">
                {hiddenReasonText(r.hiddenReason)}
                {until ? ` (${until}까지)` : null}
              </p>
            </li>
          );
        })}
      </ul>
      {isFetchNextPageError ? (
        <p className="t-sm" role="alert">
          다음 후기를 불러오지 못했습니다. 다시 눌러 주세요
        </p>
      ) : null}
      {hasNextPage ? (
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          더 보기
        </button>
      ) : null}
      <p className="t-sm muted">
        가린 것이 잘못되었다고 생각하면 고객 문의에서 &apos;게시물 조치 이의&apos;를 골라 알려 주세요.{' '}
        <a className="link" href="/help/inquiries/new">
          문의하기
        </a>
      </p>
    </>
  );
}
