'use client';
// 내 문의 목록의 실제 화면(SCR-056): GET /v1/inquiries를 페이지로 읽는다(최근 순, 상태 필터, 20건씩).
// 칩을 바꾸면 첫 페이지를 다시 읽고, [더 보기]는 다음 페이지를 뒤에 붙인다. 401은 로그인, 5xx·오프라인은 [다시 시도]다.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { inquiryApiStatusesOf, inquiryProblem, type Inquiry, type InquiryFilterKey } from '@/entities/inquiry';
import { listInquiryPage } from '@/entities/inquiry/browser';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { InquiryFilter } from './InquiryFilter';
import { InquiryRows } from './InquiryRows';

const PAGE_LIMIT = 20;
const LOGIN_HREF = '/help/inquiries';

type Phase = 'loading' | 'ready' | 'login' | 'error';

/** 다음 페이지를 뒤에 붙인다. 페이지 경계에서 같은 문의가 겹쳐도 id로 걸러 한 번만 남긴다 */
function mergeItems(prev: readonly Inquiry[], next: readonly Inquiry[]): readonly Inquiry[] {
  const seen = new Set(prev.map((q) => q.id));
  return [...prev, ...next.filter((q) => !seen.has(q.id))];
}

export function InquiryListLive() {
  const [filter, setFilter] = useState<InquiryFilterKey>('all');
  const [items, setItems] = useState<readonly Inquiry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [phase, setPhase] = useState<Phase>('loading');
  const [failure, setFailure] = useState<{ text: string; retry: boolean }>({ text: '', retry: false });
  const [moreError, setMoreError] = useState<string | undefined>();
  const [appending, setAppending] = useState(false);
  // 요청마다 번호를 매겨 마지막 요청의 답만 반영한다(칩을 빠르게 바꿔 앞 응답이 늦게 와도 덮지 않는다).
  const run = useRef(0);

  const load = useCallback(async (key: InquiryFilterKey, pageNumber: number, append: boolean) => {
    const id = ++run.current;
    if (!append) setPhase('loading');
    setMoreError(undefined);
    setAppending(append);
    try {
      const statuses = inquiryApiStatusesOf(key);
      const data = await listInquiryPage({
        page: pageNumber,
        limit: PAGE_LIMIT,
        ...(statuses === undefined ? {} : { statuses }),
      });
      if (id !== run.current) return;
      setItems((prev) => (append ? mergeItems(prev, data.items) : data.items));
      setTotal(data.total);
      setPage(pageNumber);
      setPhase('ready');
    } catch (e) {
      if (id !== run.current) return;
      const p = inquiryProblem(e, 'list');
      if (p.kind === 'auth') {
        setPhase('login');
        return;
      }
      // 더 보기가 실패해도 이미 받은 줄은 그대로 두고 그 자리에서만 알린다
      if (append) {
        setMoreError(p.message);
        setPhase('ready');
        return;
      }
      setFailure({ text: p.message, retry: p.retry });
      setPhase('error');
    } finally {
      if (id === run.current) setAppending(false);
    }
  }, []);

  useEffect(() => {
    void load(filter, 1, false);
  }, [filter, load]);

  const changeFilter = (key: InquiryFilterKey) => {
    if (key === filter) return;
    // 칩을 바꾼 즉시 이전 필터의 줄을 지운다(새 응답까지 옛 목록이 남지 않게)
    run.current += 1;
    setItems([]);
    setTotal(0);
    setMoreError(undefined);
    setPhase('loading');
    setFilter(key);
  };

  const hasMore = items.length < total;

  return (
    <div className="col gap-4">
      <InquiryFilter value={filter} onChange={changeFilter} />

      {phase === 'login' ? (
        <p className="state">
          로그인한 뒤 다시 시도해 주세요.{' '}
          <Link href={loginHrefAfterRefresh(LOGIN_HREF)}>로그인</Link>
        </p>
      ) : null}

      {phase === 'error' ? (
        <div className="col gap-3">
          <p className="banner banner-warning" role="alert">
            {failure.text}
          </p>
          {failure.retry ? (
            <button className="btn btn-secondary btn-block" type="button" onClick={() => void load(filter, 1, false)}>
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
          {hasMore ? (
            <button
              className="btn btn-outline btn-block"
              type="button"
              aria-busy={appending ? true : undefined}
              disabled={appending}
              onClick={() => void load(filter, page + 1, true)}
            >
              {appending ? '불러오는 중' : '더 보기'}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
