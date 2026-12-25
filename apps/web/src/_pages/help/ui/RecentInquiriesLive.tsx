'use client';
// 고객센터(/help)의 최근 문의 목록. GET /v1/inquiries?limit=2로 읽고, 문의가 있을 때만 짧은 목록을 보인다.
// ?state= 미리보기는 HelpPage가 목업으로 그리고, 실제 경로만 이 부품을 쓴다.
import Link from 'next/link';
import { useLateQuery } from '@peaket/api-client/query/late';
import { InquiryStatusBadge, inquiryHref, inquiryProblem, inquiryTypeShort } from '@/entities/inquiry';

const loadRecent = async () => (await import('@/entities/inquiry/browser')).lateRecentInquiries();

export function RecentInquiriesLive() {
  const recent = useLateQuery('', loadRecent);
  if (recent.status === 'loading') return null;
  if (recent.status === 'error') {
    const p = inquiryProblem(recent.error, 'list');
    if (p.kind === 'auth') return null;
    return (
      <div className="col gap-2">
        <p className="t-sm muted" role="alert">
          {p.message}
        </p>
        {p.retry ? (
          <button className="link-more" type="button" onClick={recent.retry} style={{ alignSelf: 'flex-start', minHeight: 32 }}>
            다시 시도
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }
  const items = recent.data;
  if (items.length === 0) return null;
  return (
    <ul className="col">
      {items.map((q, i) => (
        <li key={q.id}>
          <Link
            className={i === items.length - 1 ? 'row items-start justify-between gap-3 py-2.5' : 'row items-start justify-between gap-3 border-b border-(--border) py-2.5'}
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
