// SCR-048 확인 패널의 판매자 정보.
import { Link } from 'react-router';
import { kstDateTime } from '@/shared/lib/kst';
import { sellerFieldLabel } from '@/shared/lib/seller-field';
import type { SaleReviewDetail } from '../model/sale-review';

/** 파트너가 바꾸려는 값을 모른 채 승인하지 않도록 알린다. 검토와 판매 승인은 서로 기다리지 않는다(ADR-0665) */
export function SellerChangeNotice({ detail: { promoterId, sellerChangeFields }, canOpenPartner }: { detail: SaleReviewDetail; canOpenPartner: boolean }) {
  if (sellerChangeFields.length === 0) return null;
  return (
    <div className="banner banner-warning" role="note">
      <div className="banner-body">
        판매자 정보 변경을 검토하고 있습니다: {sellerChangeFields.map(sellerFieldLabel).join(' · ')}. 아래는 바뀌기 전 값입니다.{' '}
        {canOpenPartner ? (
          <Link to={`/partners/${promoterId}?tab=seller`} className="link-more">
            변경 내용 보기
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export function SellerFacts({ detail: { seller, verifiedAt } }: { detail: SaleReviewDetail }) {
  if (!seller) return <p className="t-sm muted">판매자 정보가 아직 없습니다.</p>;
  return (
    <dl className="sr-facts t-sm">
      <dt>상호</dt><dd>{seller.legalName || '—'}</dd>
      <dt>대표자</dt><dd>{seller.representative ?? '—'}</dd>
      <dt>주소</dt><dd>{seller.address ?? '—'}</dd>
      <dt>전화</dt><dd>{seller.phone ?? '—'}</dd>
      <dt>전자우편</dt><dd>{seller.email ?? '—'}</dd>
      <dt>사업자등록번호</dt><dd>{seller.businessRegNo ?? '—'}</dd>
      <dt>통신판매업</dt><dd>{seller.mailOrderReportNo ?? (seller.exemptionBasis ? `신고 면제: ${seller.exemptionBasis}` : '—')}</dd>
      <dt>사업자 진위 확인</dt><dd>{verifiedAt ? kstDateTime(verifiedAt) : '아직 확인한 기록이 없습니다'}</dd>
    </dl>
  );
}
