// SCR-048 확인 패널의 판매자 정보.
import { kstDateTime } from '@/shared/lib/kst';
import type { SaleReviewDetail } from '../model/sale-review';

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
