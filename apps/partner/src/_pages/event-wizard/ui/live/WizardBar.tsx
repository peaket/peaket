'use client';
// 위저드의 하단 실행 막대: 앞뒤 단계, 두 저장의 상태, [임시저장], 등록(ADR-0607 결정 10).
import { useStickyInset } from '@peaket/ds/sticky-inset';

const BAR = 'card row sticky bottom-3 z-10 max-md:hidden max-lg:bottom-0 max-lg:rounded-none';
const BAR_STYLE = { padding: '12px 16px', gap: 8, boxShadow: 'var(--shadow-sm)' } as const;

interface WizardBarProps {
  isFirst: boolean;
  isLast: boolean;
  isSubmitting: boolean;
  isSaving: boolean;
  autosaveText: string;
  accountText: string;
  onPrevious: () => void;
  onNext: () => void;
  onSave: () => void;
  onSubmit: () => void;
}

export function WizardBar({ isFirst, isLast, isSubmitting, isSaving, autosaveText, accountText, onPrevious, onNext, onSave, onSubmit }: WizardBarProps) {
  // 그려진 높이를 문서 스크롤 여백으로 넘긴다(docs/frontend.md §5.11, WCAG 2.4.11)
  const barInset = useStickyInset('bottom');
  return (
    <div className={BAR} style={BAR_STYLE} ref={barInset}>
      <button className="btn btn-outline" type="button" disabled={isFirst || isSubmitting} aria-describedby={isFirst ? 'l-prev-why' : undefined} onClick={onPrevious}>
        <i className="ic ic-arrow-left" aria-hidden="true" />
        이전
      </button>
      {isFirst ? (
        <span className="sr-only" id="l-prev-why">
          1단계라 이전 단계가 없습니다
        </span>
      ) : null}
      <span className="t-sm muted grow col" role="status" style={{ textAlign: 'right' }}>
        <span>{autosaveText}</span>
        <span>{accountText}</span>
      </span>
      <button className="btn btn-secondary" type="button" disabled={isSubmitting} aria-busy={isSaving || undefined} aria-disabled={isSaving || undefined} onClick={onSave}>
        임시저장
      </button>
      {isLast ? (
        <button className="btn btn-primary" type="button" aria-busy={isSubmitting || undefined} aria-disabled={isSubmitting || undefined} onClick={onSubmit}>
          {isSubmitting ? <span className="spinner" aria-hidden="true" /> : null}
          공연 등록
        </button>
      ) : (
        <button className="btn btn-primary" type="button" onClick={onNext}>
          다음
          <i className="ic ic-arrow-right" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
