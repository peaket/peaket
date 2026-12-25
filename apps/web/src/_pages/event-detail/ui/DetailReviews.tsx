'use client';
// ⑨ 후기(d5 §5.2 '관람 후기 섹션'): 같은 공연의 모든 회차 후기를 모은 평균 별점·후기 수, 최근 후기 2개 미리보기, [후기 n개 전체보기],
// 섹션 머리 오른쪽 [후기 쓰기](자격이 없어도 숨기지 않는다, POL-042). 요약은 브라우저가 공개 CDN 경로로 받는다
// (`GET /v1/events/{eventId}/review-summary`, 60초 캐시, docs/frontend.md §2.5. 상세의 정적 셸에는 싣지 않는다, ADR-0200 결정 2).
// 모달(SCR-016 후기 전체·쓰기·신고)은 주소 값으로 띄운다(widgets/reviews). api-client는 늦게 가져온다(첫 화면 JS 예산, §5.8).
import Link from 'next/link';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ReviewSummary } from '@peaket/api-client/model';
import { cx } from '@/shared/lib/cx';
import { lazyPart } from '@/shared/lib/lazy-part';
import { ReviewModalsFromUrl } from '@/widgets/reviews';
import { formatCount } from '@/shared/lib/won';
import { useDetailPersonal } from './DetailPersonal';
import { DetailModalTrigger } from './DetailModals';
import { useSelectedRound } from './round-context';

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; summary: ReviewSummary };

/** 별점과 최근 후기는 요약을 받은 뒤에만 그린다. 요약과 함께 받아 첫 화면 JS에서 뺀다(docs/frontend.md §5.8) */
const loadBody = () => import('./ReviewBody').then((m) => m.ReviewBody);
const ReviewBody = lazyPart(loadBody);

const SummaryContext = createContext<State>({ kind: 'loading' });

/** 후기 요약을 한 번 받아 히어로 별점 줄과 후기 섹션이 함께 쓴다 */
export function ReviewSummaryProvider({ eventId, children }: { eventId: string; children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [{ getEventReviewSummary }, api] = await Promise.all([import('@peaket/api-client/endpoints/reviews'), import('@/shared/api'), loadBody()]);
        api.ensureBrowserApi();
        const r = await getEventReviewSummary(eventId);
        if (live) setState({ kind: 'ready', summary: r.data });
      } catch {
        if (live) setState({ kind: 'error' });
      }
    })();
    return () => {
      live = false;
    };
  }, [eventId]);
  return <SummaryContext.Provider value={state}>{children}</SummaryContext.Provider>;
}

const useSharedSummary = (): State => useContext(SummaryContext);

/** 히어로의 '★ 4.6 · 후기 128개' 줄(후기가 있을 때만) */
export function HeroRating() {
  const s = useSharedSummary();
  if (s.kind !== 'ready' || !s.summary.count || s.summary.averageRating == null) return null;
  return (
    <a className="row t-sm self-start lg:order-4" href="#sec-review" style={{ gap: 4, color: 'inherit', minHeight: 32 }}>
      <i className="ic ic-star-fill ic-16" aria-hidden="true" style={{ color: 'var(--primary)' }} />
      <span className="fw-b num">{s.summary.averageRating.toFixed(1)}</span>
      <span className="muted">· 후기 {formatCount(s.summary.count)}개</span>
      <span className="sr-only">후기로 이동</span>
      <i className="ic ic-chevron-right ic-16 muted" aria-hidden="true" />
    </a>
  );
}

export function ReviewSection({ path: givenPath, sectionClass }: { path: string; sectionClass: string }) {
  // 후기 모달 주소는 고른 회차 주소에 붙인다(처음 회차 주소로 옮겨 가지 않게, ADR-0500)
  const path = useSelectedRound()?.path ?? givenPath;
  const s = useSharedSummary();
  const { status } = useDetailPersonal();
  const guest = status === 'guest';
  const write = guest ? (
    <DetailModalTrigger modal="revGuest" className="btn btn-outline btn-sm">
      <i className="ic ic-edit" aria-hidden="true" />
      후기 쓰기
    </DetailModalTrigger>
  ) : (
    <Link className="btn btn-outline btn-sm" href={`${path}?review=new`} scroll={false} aria-haspopup="dialog">
      <i className="ic ic-edit" aria-hidden="true" />
      후기 쓰기
    </Link>
  );
  let body;
  if (s.kind === 'loading') {
    body = (
      <div className="col" style={{ gap: 8 }} aria-busy="true">
        <span className="sr-only">후기를 불러오는 중</span>
        <span className="skel" style={{ height: 28, width: 180 }} />
        <span className="skel" style={{ height: 120 }} />
      </div>
    );
  } else if (s.kind === 'error') {
    body = <p className="t-sm muted">후기를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요</p>;
  } else {
    body = <ReviewBody summary={s.summary} path={path} />;
  }
  return (
    <section className={cx(sectionClass, 'gap-4')} id="sec-review" aria-labelledby="h-review">
      <div className="section-title">
        <h2 id="h-review">후기</h2>
        {write}
      </div>
      {/* 전자상거래법 제21조의4: 후기가 처음 보이는 화면에서 수집·처리 기준을 볼 수 있어야 한다 */}
      <p className="t-xs muted">
        그 회차 티켓을 결제한 분이 공연이 끝난 뒤에 쓴 후기입니다.{' '}
        <Link className="link" href="/policy/community#cp-5">
          후기 작성 자격·게시 기간·별점·삭제 기준
        </Link>
      </p>
      {body}
    </section>
  );
}

/** SCR-016 후기 모달(주소 값으로 띄움). 로그인 여부는 개인 값 요청의 401로 안다 */
export function DetailReviewModals({ eventId: givenId, title, rounds }: { eventId: string; title: string; rounds: readonly { value: string; label: string }[] }) {
  const eventId = useSelectedRound()?.detail.eventId ?? givenId;
  const { status } = useDetailPersonal();
  return <ReviewModalsFromUrl eventId={eventId} title={title} rounds={rounds} guest={status === 'guest'} />;
}
