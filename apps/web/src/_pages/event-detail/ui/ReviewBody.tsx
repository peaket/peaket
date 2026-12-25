'use client';
// ⑨ 후기 섹션의 별점과 최근 후기 2개(d5 §5.2 '관람 후기 섹션'). 후기 요약을 받은 뒤에만 그린다(DetailReviews.tsx).
import Link from 'next/link';
import type { ReviewSummary } from '@peaket/api-client/model';
import { kstParts, parseTime } from '@/shared/lib/kst';
import { formatCount } from '@/shared/lib/won';

/** 관람 회차 '10월 25일 18:00 관람'(d5 §5.2 ⑨) */
function attendedText(ms: number): string {
  const k = kstParts(ms);
  return `${k.m}월 ${k.d}일 ${k.hh}:${k.mm} 관람`;
}

/** 쓴 날 '10/25 작성' */
function writtenText(ms: number): string {
  const k = kstParts(ms);
  return `${k.m}/${k.d} 작성`;
}

function Stars({ n, size = 16 }: { n: number; size?: number }) {
  return (
    <span className="row" style={{ gap: 1 }} aria-hidden="true">
      {[1, 2, 3, 4, 5].map((k) => (
        <i
          key={k}
          className={`ic ${k <= n ? 'ic-star-fill' : 'ic-star'}`}
          style={{ width: size, height: size, color: k <= n ? 'var(--primary)' : 'var(--text-disabled)' }}
        />
      ))}
    </span>
  );
}

export function ReviewBody({ summary, path }: { summary: ReviewSummary; path: string }) {
  if (!summary.count)
    return (
      <div className="state card-flat" style={{ padding: '32px 16px' }}>
        <span className="state-icon">
          <i className="ic ic-star" aria-hidden="true" />
        </span>
        <p className="t-md fw-b">아직 후기가 없습니다</p>
      </div>
    );
    const avg = summary.averageRating ?? 0;
    const count = summary.count;
    const recent = (summary.recent ?? []).filter((r) => r.reviewId && r.status !== 'HIDDEN');
    return (
      <>
        <div className="row" style={{ gap: 8 }}>
          <Stars n={Math.round(avg)} />
          <strong className="t-lg num">{avg.toFixed(1)}</strong>
          <span className="t-sm muted">후기 {formatCount(count)}개</span>
          <span className="sr-only">평균 별점 5점 만점에 {avg.toFixed(1)}점</span>
        </div>
        {recent.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4" aria-label={`최근 후기 ${recent.length}개`}>
            {recent.map((r) => {
              const attended = parseTime(r.attendedStartsAt);
              const written = parseTime(r.createdAt);
              const rating = r.rating ?? 0;
              const photos = r.images ?? [];
              return (
                <li key={r.reviewId}>
                  {/* 카드 전체를 누르면 그 후기의 본문 전체와 사진을 크게 본다(카드는 줄임, 2026-12-21 소유자 피드백).
                      덮개 링크는 카드 뒤에 깔고, 사진·신고 링크는 그 위(z-index)에 둬 따로 눌린다 */}
                  <article className="card col relative h-full gap-2 p-4 transition-colors hover:border-(--text-muted) lg:p-[18px]">
                    <Link
                      className="absolute inset-0 rounded-[inherit]"
                      href={`${path}?reviews=all&review=${encodeURIComponent(r.reviewId!)}`}
                      scroll={false}
                      aria-haspopup="dialog"
                      aria-label={`${r.authorDisplay ?? '익명'}의 후기 자세히 보기`}
                    />
                    <div className="row wrap" style={{ gap: '4px 8px' }}>
                      <strong className="t-sm fw-b">{r.authorDisplay ?? '익명'}</strong>
                      {attended !== undefined ? <span className="t-xs muted">{attendedText(attended)}</span> : null}
                      {written !== undefined ? <span className="t-xs muted num">{writtenText(written)}</span> : null}
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <Stars n={rating} />
                      <span className="t-xs fw-b">5점 만점에 {rating}점</span>
                    </div>
                    <p className="t-sm mb-auto shrink-0 line-clamp-3">{r.body}</p>
                    {photos.length > 0 ? (
                      <ul className="row relative z-[1] self-start" style={{ gap: 8 }} aria-label={`${r.authorDisplay ?? '익명'}의 후기 사진 ${photos.length}장`}>
                        {photos.map((ph, k) => (
                          <li key={ph.imageId ?? k}>
                            <Link
                              className="center h-[72px] w-[72px] overflow-hidden rounded-(--r-md)"
                              href={`${path}?reviews=all&review=${encodeURIComponent(r.reviewId!)}&photo=${k + 1}`}
                              scroll={false}
                              aria-haspopup="dialog"
                              aria-label={`${r.authorDisplay ?? '익명'}의 후기 사진 ${k + 1}/${photos.length} 크게 보기`}
                              style={{ background: 'var(--fill-weak)', color: 'var(--text-muted)' }}
                            >
                              {ph.thumbnailUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element -- 후기 사진 목록 파생본을 CDN에서 바로 받는다
                                <img src={ph.thumbnailUrl} alt="" width={72} height={72} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                              ) : (
                                <i className="ic ic-image ic-24" aria-hidden="true" />
                              )}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <Link
                      className="btn btn-ghost btn-sm relative z-[1] self-start"
                      href={`${path}?report=${encodeURIComponent(r.reviewId!)}`}
                      scroll={false}
                      aria-haspopup="dialog"
                      aria-label={`${r.authorDisplay ?? '익명'}의 후기 신고`}
                      style={{ marginLeft: -12 }}
                    >
                      <i className="ic ic-flag" aria-hidden="true" />
                      신고
                    </Link>
                  </article>
                </li>
              );
            })}
          </ul>
        ) : null}
        <Link
          className="btn btn-secondary btn-lg btn-block lg:inline-flex lg:w-auto lg:min-w-[360px] lg:self-center"
          href={`${path}?reviews=all`}
          scroll={false}
          aria-haspopup="dialog"
        >
          후기 {formatCount(count)}개 전체보기
        </Link>
      </>
    );
}
