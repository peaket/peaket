'use client';
// SCR-021 5단계의 정산 계좌. 계좌번호는 요청 본문에만 싣고 저장하지 않는다(지급대행 연동 전, LCH-110).
import type { SaleReviewFormState } from '../../model/use-sale-review-form';
import { SaleReviewField } from './SaleReviewField';

const PAYOUT_FIELDS = [
  { key: 'bankCode', label: '은행 코드', maxLength: 10, inputMode: 'numeric' },
  { key: 'accountNumber', label: '계좌번호', maxLength: 30, inputMode: 'numeric' },
  { key: 'holderName', label: '예금주', maxLength: 60 },
] as const;

export function PayoutSection({ editor, disabled }: { editor: SaleReviewFormState; disabled: boolean }) {
  const { form, change, hasIssue } = editor;
  return (
    <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="sr-payout">
      <div className="section-title">
        <h2 id="sr-payout">정산 계좌</h2>
        <span className="t-xs muted">지급대행 연동 전</span>
      </div>
      <p className="t-sm muted">계좌번호는 저장하지 않습니다. 지급대행 연동 전이라 예금주 확인은 하지 않으며, 판매 승인을 막지 않습니다(LCH-110).</p>
      <div className="grid grid-cols-3 gap-x-4 gap-y-[14px]">
        {PAYOUT_FIELDS.map(({ key, ...rest }) => (
          <SaleReviewField
            key={key}
            field={`payout.${key}`}
            {...rest}
            autoComplete="off"
            value={form.payout[key]}
            disabled={disabled}
            isInvalid={hasIssue(`payout.${key}`)}
            onChange={(value) => change((f) => ({ ...f, payout: { ...f.payout, [key]: value } }))}
          />
        ))}
      </div>
    </section>
  );
}
