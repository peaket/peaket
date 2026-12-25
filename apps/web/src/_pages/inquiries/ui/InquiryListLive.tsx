'use client';
// 내 문의 목록의 실제 화면(SCR-056): GET /v1/inquiries를 페이지로 읽는다(최근 순, 상태 필터, 20건씩).
// 칩마다 따로 받아 두고, [더 보기]는 다음 페이지를 뒤에 붙인다. 401은 로그인, 5xx·오프라인은 [다시 시도]다.
import Link from 'next/link';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { inquiryProblem, type InquiryFilterKey } from '@/entities/inquiry';
import { inquiryListQuery } from '@/entities/inquiry/browser';
import { WebQueryProvider } from '@/shared/api/query-client';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { InquiryFilter } from './InquiryFilter';
import { InquiryRows } from './InquiryRows';

const LOGIN_HREF = '/help/inquiries';

export function InquiryListLive() {
  return (
    <WebQueryProvider>
      <InquiryList />
    </WebQueryProvider>
  );
}

function InquiryList() {
  const [filter, setFilter] = useState<InquiryFilterKey>('all');
  const { data, error, isFetching, isFetchingNextPage, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery(inquiryListQuery(filter));
  const { items, total } = data ?? { items: [], total: 0 };
  const failure = error ? inquiryProblem(error, 'list') : null;
  const phase = failure?.kind === 'auth' ? 'login' : data ? 'ready' : isFetching ? 'loading' : 'error';
  // 더 보기가 실패해도 이미 받은 줄은 그대로 두고 그 자리에서만 알린다
  const moreError = isFetchNextPageError ? failure?.message : undefined;

  return (
    <div className="col gap-4">
      <InquiryFilter value={filter} onChange={setFilter} />

      {phase === 'login' ? (
        <p className="state">
          로그인한 뒤 다시 시도해 주세요.{' '}
          <Link href={loginHrefAfterRefresh(LOGIN_HREF)}>로그인</Link>
        </p>
      ) : null}

      {phase === 'error' ? (
        <div className="col gap-3">
          <p className="banner banner-warning" role="alert">
            {failure?.message}
          </p>
          {failure?.retry ? (
            <button className="btn btn-secondary btn-block" type="button" onClick={() => void refetch()}>
              다시 시도
            </button>
          ) : null}
        </div>
      ) : null}

      {phase === 'loading' ? <PageLoadingSkeleton label="문의를 불러오는 중" lines={3} /> : null}

      {phase === 'ready' && items.length === 0 ? (
        filter === 'all' ? (
          <div className="card state gap-3.5 px-5 py-10 lg:gap-4 lg:px-8 lg:py-16">
            <span className="state-icon">
              <i className="ic ic-inbox" aria-hidden="true" />
            </span>
            <p className="t-lg">문의한 내역이 없습니다</p>
            <Link className="btn btn-primary btn-lg lg:min-w-[240px]" href="/help/inquiries/new">
              문의하기
            </Link>
          </div>
        ) : (
          <p className="t-sm muted" role="status" style={{ padding: '24px 0', borderTop: '1px solid var(--border)' }}>
            이 상태의 문의가 없습니다
          </p>
        )
      ) : null}

      {phase === 'ready' && items.length > 0 ? (
        <>
          <InquiryRows items={items} />
          <p className="t-xs muted num" role="status" aria-live="polite">
            전체 {total}건 중 {items.length}건을 봤습니다
          </p>
          {moreError !== undefined ? (
            <p className="banner banner-warning" role="alert">
              {moreError}
            </p>
          ) : null}
          {hasNextPage ? (
            <button
              className="btn btn-outline btn-block"
              type="button"
              aria-busy={isFetchingNextPage ? true : undefined}
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              {isFetchingNextPage ? '불러오는 중' : '더 보기'}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
