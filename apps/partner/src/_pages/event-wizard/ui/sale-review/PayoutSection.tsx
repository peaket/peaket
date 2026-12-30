'use client';
// SCR-021 5단계의 정산 계좌. 계좌번호는 요청 본문에만 싣고 화면에 저장하지 않는다. 서버는 결제사 등록에만 쓰고 끝 4자리만 남긴다(ADR-0370).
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
      </div>
      <p className="t-sm muted">예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다. 계좌번호는 결제사에 등록할 때만 쓰고, 끝 4자리만 남깁니다.</p>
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
