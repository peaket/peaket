'use client';
// 고객센터(/help)의 '내 문의' 최근 두 건. GET /v1/inquiries?limit=2로 읽는다(최근 순).
// ?state= 미리보기는 HelpPage가 목업으로 그리고, 실제 경로만 이 부품을 쓴다. 401은 로그인 안내다.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { InquiryStatusBadge, inquiryHref, inquiryProblem, inquiryTypeShort, type Inquiry } from '@/entities/inquiry';
import { listInquiryPage } from '@/entities/inquiry/browser';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';

type Load =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'error'; text: string; retry: boolean }
  | { kind: 'ready'; items: readonly Inquiry[] };

export function RecentInquiriesLive() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  const fetchRecent = useCallback(async () => {
    setLoad({ kind: 'loading' });
    try {
      const data = await listInquiryPage({ page: 1, limit: 2 });
      setLoad({ kind: 'ready', items: data.items });
    } catch (e) {
      const p = inquiryProblem(e, 'list');
      setLoad(p.kind === 'auth' ? { kind: 'login' } : { kind: 'error', text: p.message, retry: p.retry });
    }
  }, []);

  useEffect(() => {
    void fetchRecent();
  }, [fetchRecent]);

  if (load.kind === 'loading') return <p className="t-sm muted">문의를 불러오는 중입니다</p>;
  if (load.kind === 'login') {
    return (
      <p className="t-sm muted">
        <Link href={loginHrefAfterRefresh('/help')}>로그인</Link>한 뒤 내 문의를 볼 수 있습니다
      </p>
    );
  }
  if (load.kind === 'error') {
    return (
      <div className="col gap-2">
        <p className="t-sm muted" role="alert">
          {load.text}
        </p>
        {load.retry ? (
          <button className="link-more" type="button" onClick={() => void fetchRecent()} style={{ alignSelf: 'flex-start', minHeight: 32 }}>
            다시 시도
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }
  if (load.items.length === 0) {
    return (
      <p className="t-sm muted">
        문의한 내역이 없습니다.{' '}
        <Link className="link-more" href="/help/inquiries/new">
          문의하기
        </Link>
      </p>
    );
  }
  return (
    <ul className="col">
      {load.items.map((q, i) => (
        <li key={q.id}>
          <Link
            className={i === load.items.length - 1 ? 'col gap-1.5 border-b border-(--border) py-3.5 md:border-b-0 md:pb-0 lg:pt-3' : 'col gap-1.5 border-b border-(--border) py-3.5 lg:py-3'}
            href={inquiryHref(q.id)}
            style={{ color: 'inherit' }}
          >
            <span className="row wrap" style={{ gap: 6 }}>
              <InquiryStatusBadge status={q.status} />
              {q.newAnswer ? <span className="badge badge-solid">새 답변</span> : null}
              <span className="t-xs muted">{inquiryTypeShort(q.type)}</span>
            </span>
            <span className="t-md fw-b ellipsis">{q.title}</span>
            <span className="t-sm muted">
              접수 <span className="num">{q.submittedDate}</span>
              {q.answeredDate ? (
                <>
                  {' '}
                  · 답변 <span className="num">{q.answeredDate}</span>
                </>
              ) : null}
              {/* 휴대폰은 관련 공연도 한 줄에(보드 SCR-056-m) */}
              {q.order ? <span className="md:hidden"> · {q.order.short}</span> : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
