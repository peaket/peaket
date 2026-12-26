// SCR-048 확인 패널의 판매자 정보.
import type { SellerInfo } from '../model/sale-review';

export function SellerFacts({ seller }: { seller: SellerInfo | null }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h4 className="eyebrow">판매자 정보</h4>
      {seller ? (
        <dl className="t-sm grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-2">
          <dt className="muted">상호</dt><dd>{seller.legalName || '—'}</dd>
          <dt className="muted">대표자</dt><dd>{seller.representative ?? '—'}</dd>
          <dt className="muted">주소</dt><dd>{seller.address ?? '—'}</dd>
          <dt className="muted">전화</dt><dd>{seller.phone ?? '—'}</dd>
          <dt className="muted">전자우편</dt><dd>{seller.email ?? '—'}</dd>
          <dt className="muted">사업자등록번호</dt><dd>{seller.businessRegNo ?? '—'}</dd>
          <dt className="muted">통신판매업</dt><dd>{seller.mailOrderReportNo ?? seller.exemptionBasis ?? '—'}</dd>
        </dl>
      ) : <p className="t-sm muted">판매자 정보가 아직 없습니다.</p>}
    </div>
  );
}
