'use client';
// 내 문의 목록의 줄(휴대폰·태블릿)과 표(데스크톱 lg). 미리보기와 실제 API 목록이 같은 모양을 쓴다(d5 §5.30).
import Link from 'next/link';
import { InquiryStatusBadge, inquiryHref, inquiryTypeShort, type Inquiry } from '@/entities/inquiry';

/** 값이 없을 때 표에 그리는 '—'. 화면 낭독기에는 label(예: '없음')을 읽어 준다 */
function None({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </>
  );
}

export interface InquiryRowsProps {
  items: readonly Inquiry[];
}

export function InquiryRows({ items }: InquiryRowsProps) {
  return (
    <>
      <ul className="col lg:hidden" aria-label={`내 문의 ${items.length}건`} style={{ borderTop: '1px solid var(--border)' }}>
        {items.map((q) => (
          <li key={q.id}>
            <Link
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-(--border) py-3.5 md:grid-cols-[minmax(0,1fr)_auto_auto] md:gap-5 md:px-1 md:py-4"
              href={inquiryHref(q.id)}
              style={{ color: 'inherit' }}
            >
              <span className="col min-w-0" style={{ gap: 6 }}>
                <span className="row wrap" style={{ gap: 6 }}>
                  <InquiryStatusBadge status={q.status} />
                  {q.newAnswer ? <span className="badge badge-solid">새 답변</span> : null}
                  <span className="t-xs muted">{inquiryTypeShort(q.type)}</span>
                </span>
                <span className="t-md fw-b ellipsis">{q.title}</span>
                <span className="t-sm muted md:hidden">
                  접수 <span className="num">{q.submittedDate}</span>
                  {q.answeredDate ? (
                    <>
                      {' '}
                      · 답변 <span className="num">{q.answeredDate}</span>
                    </>
                  ) : null}
                </span>
                {q.order ? <span className="t-sm muted ellipsis">{q.order.short}</span> : null}
              </span>
              <span className="col t-sm muted num hidden text-right md:flex" style={{ gap: 2 }}>
                <span>접수 {q.submittedDate}</span>
                {q.answeredDate ? <span>답변 {q.answeredDate}</span> : null}
              </span>
              <i className="ic ic-chevron-right" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
            </Link>
          </li>
        ))}
      </ul>

      <div className="table-wrap hidden lg:block">
        <table className="table">
          <caption className="sr-only">내 문의 {items.length}건. 최근에 접수한 순서입니다. 제목을 누르면 문의 상세로 갑니다</caption>
          <thead>
            <tr>
              <th scope="col" style={{ width: 176 }}>
                상태
              </th>
              <th scope="col" style={{ width: 180 }}>
                유형
              </th>
              <th scope="col">제목</th>
              <th scope="col" style={{ width: 200 }}>
                관련 주문
              </th>
              <th scope="col" style={{ width: 96 }}>
                접수
              </th>
              <th scope="col" style={{ width: 96 }}>
                답변
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((q) => (
              <tr key={q.id}>
                <td>
                  <span className="row wrap" style={{ gap: 6 }}>
                    <InquiryStatusBadge status={q.status} />
                    {q.newAnswer ? <span className="badge badge-solid">새 답변</span> : null}
                  </span>
                </td>
                <td>{inquiryTypeShort(q.type)}</td>
                <td>
                  <Link className="row" href={inquiryHref(q.id)} style={{ gap: 4, color: 'inherit', fontWeight: 700 }}>
                    {q.title}
                    <i className="ic ic-chevron-right ic-16" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
                  </Link>
                </td>
                <td className="muted">{q.order ? q.order.short : <None label="없음" />}</td>
                <td className="num nowrap">{q.submittedDate}</td>
                <td className={q.answeredDate ? 'num nowrap' : 'muted'}>{q.answeredDate ?? <None label="아직 없음" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
