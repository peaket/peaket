// SCR-048 판매자 고지 미리보기(CMP-058 detail): 팬이 공연 상세에서 볼 판매자 정보와 중개자 고지를 그대로 보인다.
import type { SaleReviewDetail } from '../model/sale-review';

/** POL-037 공연용 중개자 고지 원문. 법정 고지라 바꾸지 않는다 */
const BROKER_NOTICE = 'PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다';

export function SellerNoticePreview({ seller }: { seller: SaleReviewDetail['seller'] }) {
  if (!seller) return null;
  const rows = [
    ['상호', seller.legalName],
    ['대표자', seller.representative],
    ['주소', seller.address],
    ['전화', seller.phone],
    ['전자우편', seller.email],
    ['사업자등록번호', seller.businessRegNo],
    ['통신판매업 신고번호', seller.mailOrderReportNo ?? (seller.exemptionBasis ? `신고 면제: ${seller.exemptionBasis}` : null)],
  ] as const;
  const missing = rows.filter(([, value]) => !value).map(([label]) => label);
  return (
    <details>
      <summary className="t-sm fw-b">판매자 고지 미리보기(팬에게 이렇게 보입니다)</summary>
      <div className="col" style={{ gap: 8, paddingTop: 8 }}>
        <p className="t-sm">
          {rows
            .filter(([, value]) => value)
            .map(([label, value]) => `${label} ${value}`)
            .join(' · ')}
        </p>
        <p className="t-sm">{seller.legalName ? `판매자: ${seller.legalName}. ${BROKER_NOTICE}` : BROKER_NOTICE}</p>
        {missing.length > 0 ? <p className="error-msg">비어 있는 항목: {missing.join(', ')}. 일곱 항목을 모두 보여야 합니다.</p> : null}
      </div>
    </details>
  );
}
