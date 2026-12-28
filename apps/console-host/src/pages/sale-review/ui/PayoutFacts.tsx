// SCR-048 확인 패널의 지급대행 등록(F-07-7). CS 두 역할이면 서버가 계좌를 주지 않는다.
import { bankName } from '@/shared/lib/bank-name';
import { kstDateTime } from '@/shared/lib/kst';
import { mayNeedKyc, sellerStatusLabel } from '../model/labels';
import { type PgRegistration, type SaleReviewDetail, SELLER_STORE_LABEL } from '../model/sale-review';

function tossText({ tossEnabled, tossSellers }: PgRegistration): string {
  if (!tossEnabled) return '연동 전';
  if (tossSellers.length === 0) return '셀러 등록 전';
  return tossSellers.map((s) => `${s.pgStore === null ? '알 수 없는' : SELLER_STORE_LABEL[s.pgStore]} 상점 ${sellerStatusLabel(s.status)}`).join(' · ');
}

function portoneText({ portoneEnabled, portonePartnerRegistered }: PgRegistration): string {
  if (!portoneEnabled) return '연동 전';
  return portonePartnerRegistered ? '파트너 등록됨' : '파트너 등록 전';
}

export function PayoutFacts({ detail, isCs }: { detail: SaleReviewDetail; isCs: boolean }) {
  const { payoutAccount, pgRegistration } = detail;
  return (
    <>
      <dl className="sr-facts t-sm">
        {payoutAccount ? (
          <>
            <dt>정산 계좌</dt><dd>{bankName(payoutAccount.bankCode)} · 끝 4자리 {payoutAccount.last4}</dd>
            <dt>예금주 일치</dt><dd>{payoutAccount.holderVerified ? '확인함' : '확인하지 못함'}</dd>
            {payoutAccount.holdUntil ? (
              <>
                <dt>계좌 변경 보류</dt><dd>{kstDateTime(payoutAccount.holdUntil)}까지</dd>
              </>
            ) : null}
          </>
        ) : null}
        {pgRegistration ? (
          <>
            <dt>토스페이먼츠</dt><dd>{tossText(pgRegistration)}</dd>
            <dt>포트원</dt><dd>{portoneText(pgRegistration)}</dd>
          </>
        ) : null}
      </dl>
      {payoutAccount ? null : <p className="t-sm muted">{isCs ? 'CS 역할은 정산 계좌를 보지 않습니다.' : '등록된 정산 계좌가 없거나 읽지 못했습니다. 승인할 때 서버가 다시 확인합니다.'}</p>}
      {pgRegistration ? null : <p className="t-sm muted">지급대행 등록을 읽지 못했습니다. 승인할 때 서버가 다시 확인합니다.</p>}
      {mayNeedKyc(detail) ? (
        <div className="banner banner-info" role="note">
          <div className="banner-body">주 1천만 원 이상 첫 지급에서 KYC 때문에 지급이 늦어질 수 있습니다</div>
        </div>
      ) : null}
    </>
  );
}
