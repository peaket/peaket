'use client';
// 고객센터(/help)의 최근 문의 목록. GET /v1/inquiries?limit=2로 읽고, 문의가 있을 때만 짧은 목록을 보인다.
// ?state= 미리보기는 HelpPage가 목업으로 그리고, 실제 경로만 이 부품을 쓴다.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { InquiryStatusBadge, inquiryHref, inquiryProblem, inquiryTypeShort, type Inquiry } from '@/entities/inquiry';
import { listInquiryPage } from '@/entities/inquiry/browser';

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

  if (load.kind !== 'ready') {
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
    return null;
  }
  if (load.items.length === 0) return null;
  return (
    <ul className="col">
      {load.items.map((q, i) => (
        <li key={q.id}>
          <Link
            className={i === load.items.length - 1 ? 'row items-start justify-between gap-3 py-2.5' : 'row items-start justify-between gap-3 border-b border-(--border) py-2.5'}
            href={inquiryHref(q.id)}
            style={{ color: 'inherit' }}
          >
            <span className="col min-w-0 grow" style={{ gap: 2 }}>
              <span className="t-sm fw-b ellipsis">{q.title}</span>
              <span className="t-xs muted">
                {inquiryTypeShort(q.type)} · 접수 <span className="num">{q.submittedDate}</span>
              </span>
            </span>
            <span className="row flex-none" style={{ gap: 4 }}>
              <InquiryStatusBadge status={q.status} />
              {q.newAnswer ? <span className="badge badge-solid">새 답변</span> : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
