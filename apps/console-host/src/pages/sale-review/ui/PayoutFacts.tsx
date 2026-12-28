// SCR-048 확인 패널의 지급대행 등록(F-07-7). CS 두 역할이면 서버가 계좌를 주지 않는다.
import { formatKst, type PgRegistration, type SaleReviewDetail, SELLER_STORE_LABEL } from '../model/sale-review';

function portoneLabel({ portoneEnabled, portonePartnerRegistered }: PgRegistration): string {
  if (!portoneEnabled) return '꺼짐';
  return portonePartnerRegistered ? '파트너 등록됨' : '파트너 미등록';
}

export function PayoutFacts({ detail, isCs }: { detail: SaleReviewDetail; isCs: boolean }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h4 className="eyebrow">지급대행 등록</h4>
      {detail.payoutAccount ? (
        <dl className="t-sm grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-2">
          <dt className="muted">은행</dt><dd>{detail.payoutAccount.bankCode}</dd>
          <dt className="muted">계좌 끝 4자리</dt><dd>{detail.payoutAccount.last4}</dd>
          <dt className="muted">예금주 확인</dt><dd>{detail.payoutAccount.holderVerified ? '확인함' : '확인하지 못함'}</dd>
          <dt className="muted">보류 끝</dt><dd>{formatKst(detail.payoutAccount.holdUntil)}</dd>
        </dl>
      ) : (
        <p className="t-sm muted">{isCs ? 'CS 역할은 정산 계좌를 보지 않습니다.' : '정산 계좌를 읽지 못했습니다. 승인 판정은 서버가 다시 읽습니다.'}</p>
      )}
      {detail.pgRegistration ? (
        <p className="t-sm">
          토스페이먼츠 {detail.pgRegistration.tossEnabled ? '켜짐' : '꺼짐'}
          {detail.pgRegistration.tossSellers.length > 0 ? ` (${detail.pgRegistration.tossSellers.map((s) => `${SELLER_STORE_LABEL[s.pgStore]} ${s.status}`).join(', ')})` : ''}
          {' · '}포트원 {portoneLabel(detail.pgRegistration)}
        </p>
      ) : (
        <p className="t-sm muted">지급대행 등록을 읽지 못했습니다. 승인 판정은 서버가 다시 읽습니다.</p>
      )}
    </div>
  );
}
