'use client';
// 내 문의 목록 미리보기(?state=내 문의 내역·문의 없음): 목업 4건을 화면 안에서 상태로 거른다.
// 실제 경로(/help/inquiries)는 InquiryListLive가 GET /v1/inquiries로 읽는다. 줄 모양은 둘이 InquiryRows를 함께 쓴다.
import { useState } from 'react';
import { inquiryDisplayStatusesOf, type Inquiry, type InquiryFilterKey } from '@/entities/inquiry';
import { InquiryFilter } from './InquiryFilter';
import { InquiryRows } from './InquiryRows';

export interface InquiryListProps {
  items: readonly Inquiry[];
}

export function InquiryList({ items }: InquiryListProps) {
  const [filter, setFilter] = useState<InquiryFilterKey>('all');
  const match = inquiryDisplayStatusesOf(filter);
  const rows = items.filter((q) => match.includes(q.status));

  return (
    <div className="col" style={{ gap: 16 }}>
      <InquiryFilter value={filter} onChange={setFilter} />

      {rows.length === 0 ? (
        // 칩으로 걸러 0건일 때의 글은 추천안(보드에 없음)
        <p className="t-sm muted" role="status" style={{ padding: '24px 0', borderTop: '1px solid var(--border)' }}>
          이 상태의 문의가 없습니다
        </p>
      ) : (
        <InquiryRows items={rows} />
      )}

      <nav className="pager" aria-label="문의 목록 페이지" style={{ justifyContent: 'center', gap: 4 }}>
        <span className="pg" aria-disabled="true" style={{ display: 'inline-flex', gap: 2, padding: '0 8px', minHeight: 44, color: 'var(--text-disabled)', cursor: 'not-allowed' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          이전
        </span>
        <a className="pg" href="#main" aria-current="page" style={{ minHeight: 44, minWidth: 36 }}>
          <span className="sr-only">페이지 </span>1
        </a>
        <span className="pg" aria-disabled="true" style={{ display: 'inline-flex', gap: 2, padding: '0 8px', minHeight: 44, color: 'var(--text-disabled)', cursor: 'not-allowed' }}>
          다음
          <i className="ic ic-chevron-right ic-16" aria-hidden="true" />
        </span>
      </nav>
    </div>
  );
}
