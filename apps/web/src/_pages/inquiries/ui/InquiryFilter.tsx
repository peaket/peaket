'use client';
// 내 문의 목록의 답변 상태 칩(SCR-056). 고른 칩을 화면(model)과 서버(status) 필터가 함께 쓴다.
import type { InquiryFilterKey } from '@/entities/inquiry';

const FILTERS: readonly { key: InquiryFilterKey; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'waiting', label: '답변 기다리는 중' },
  { key: 'answered', label: '답변 완료' },
  { key: 'closed', label: '닫힘' },
];

export interface InquiryFilterProps {
  value: InquiryFilterKey;
  onChange: (key: InquiryFilterKey) => void;
}

export function InquiryFilter({ value, onChange }: InquiryFilterProps) {
  return (
    <div className="row wrap" role="group" aria-label="답변 상태로 거르기" style={{ gap: 8 }}>
      {FILTERS.map((f) => (
        <button key={f.key} className={f.key === value ? 'chip is-selected' : 'chip'} type="button" aria-pressed={f.key === value} onClick={() => onChange(f.key)}>
          {f.label}
        </button>
      ))}
    </div>
  );
}
