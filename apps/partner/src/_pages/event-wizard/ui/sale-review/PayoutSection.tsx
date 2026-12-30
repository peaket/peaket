'use client';
// SCR-021 5단계의 정산 계좌. 계좌번호는 요청 본문에만 싣고 화면에 저장하지 않는다. 서버는 결제사 등록에만 쓰고 끝 4자리만 남긴다(ADR-0370).
import Link from 'next/link';
import { REFUND_BANKS } from '@peaket/validation/refund-account';
import type { PartnerPayoutAccount } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import type { SaleReviewFormState } from '../../model/use-sale-review-form';
import { SaleReviewField } from './SaleReviewField';

const PAYOUT_FIELDS = [
  { key: 'bankCode', label: '은행 코드', maxLength: 10, inputMode: 'numeric' },
  { key: 'accountNumber', label: '계좌번호', maxLength: 30, inputMode: 'numeric' },
  { key: 'holderName', label: '예금주', maxLength: 60 },
] as const;

interface PayoutSectionProps {
  editor: SaleReviewFormState;
  /** 이미 등록한 정산 계좌. 있으면 다시 받지 않는다(ADR-0673) */
  registered: PartnerPayoutAccount | undefined;
  disabled: boolean;
}

export function PayoutSection({ editor, registered, disabled }: PayoutSectionProps) {
  const { form, change, hasIssue, asksPayout } = editor;
  if (registered && !asksPayout) return <RegisteredPayout account={registered} />;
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

function RegisteredPayout({ account }: { account: PartnerPayoutAccount }) {
  const bankName = REFUND_BANKS.find((b) => b.code === account.bankCode)?.label ?? `은행 ${account.bankCode}`;
  return (
    <section className="card pad-lg col" style={{ gap: 10 }} aria-labelledby="sr-payout">
      <div className="section-title">
        <h2 id="sr-payout">정산 계좌</h2>
      </div>
      <p className="t-sm">
        {bankName} <span aria-hidden="true">****</span>
        <span className="sr-only">끝 4자리 </span>
        {account.payoutAccountLast4}
      </p>
      <p className="t-sm muted">
        등록한 계좌로 정산금을 보냅니다. 다른 계좌로 받으려면{' '}
        <Link className="link" href={routes.settingsPayout()}>
          정산 계좌 화면
        </Link>
        에서 바꿔 주세요.
      </p>
    </section>
  );
}
