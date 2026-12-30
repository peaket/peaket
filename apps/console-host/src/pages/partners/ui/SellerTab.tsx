// SCR-065 판매자 정보 탭: 받은 신원정보와, 파트너가 낸 변경 요청의 검토(F-07-9).
import { StaffName } from '@/features/staff-name';
import { useLayout } from '@/shared/lib/layout';
import { formatKst } from '../model/contracts';
import type { PromoterDetail } from '../model/promoter-queries';
import { sellerChangeRows } from '../model/seller-review';
import type { BusinessVerification } from '../model/use-business-verification';
import type { SellerReview } from '../model/use-seller-review';
import { BusinessVerificationPanel } from './BusinessVerificationPanel';
import { SaleReviewHistory } from './SaleReviewHistory';
import { SellerReviewForm } from './SellerReviewForm';

export interface SellerTabProps {
  detail: PromoterDetail;
  /** operator·commander인가. CS는 읽기만 한다 */
  canDecide: boolean;
  review: SellerReview;
  verification: BusinessVerification;
}

export function SellerTab({ detail, canDecide, review, verification }: SellerTabProps) {
  return (
    <>
      <SellerIdentity detail={detail} />
      {canDecide && detail.seller && !detail.verifiedAt ? <BusinessVerificationPanel verification={verification} /> : null}
      <section className="col" style={{ gap: 10 }} aria-labelledby="h-seller-review">
        <h3 className="t-sm fw-b" id="h-seller-review">판매자 정보 변경 검토</h3>
        <SellerChangeReview seller={detail.seller} request={detail.pendingSellerChange} isVerified={detail.verifiedAt !== null} canDecide={canDecide} review={review} />
      </section>
      <SaleReviewHistory promoterId={detail.promoterId} />
    </>
  );
}

/** 있는 칸만 보이고 없는 칸은 '받지 않음'으로 둔다 */
function SellerIdentity({ detail }: Pick<SellerTabProps, 'detail'>) {
  if (!detail.seller) return <p className="t-sm muted">사업자 정보 없이 등록된 파트너사입니다. 파트너가 파트너 콘솔에서 판매자 정보 변경이나 판매 승인을 요청하면 채워집니다.</p>;
  return (
    <dl className="kv">
      <dt>상호</dt><dd>{detail.seller.legalName ?? detail.legalName}</dd>
      <dt>대표자</dt><dd>{detail.seller.representative ?? '받지 않음'}</dd>
      <dt>사업자등록번호</dt><dd>{detail.seller.businessRegNo ?? '받지 않음'}</dd>
      <dt>통신판매업 신고번호</dt><dd>{detail.seller.mailOrderReportNo ?? detail.seller.exemptionBasis ?? '없음(신고 면제이거나 받지 않음)'}</dd>
      <dt>주소</dt><dd>{detail.seller.address ?? '받지 않음'}</dd>
      <dt>전화</dt><dd>{detail.seller.phone ?? '받지 않음'}</dd>
      <dt>이메일</dt><dd>{detail.seller.email ?? '받지 않음'}</dd>
      <dt>사업자 확인</dt>
      <dd>
        {detail.verifiedAt ? formatKst(detail.verifiedAt) : '확인 전'}
        {detail.verifiedAt && detail.verifiedBy ? <> · <StaffName accountId={detail.verifiedBy} /></> : null}
      </dd>
    </dl>
  );
}

interface SellerChangeReviewProps extends Omit<SellerTabProps, 'detail' | 'verification'> {
  seller: PromoterDetail['seller'];
  request: PromoterDetail['pendingSellerChange'];
  /** 지금 사업자 확인이 되어 있는가 */
  isVerified: boolean;
}

function SellerChangeReview({ seller, request, isVerified, canDecide, review }: SellerChangeReviewProps) {
  const isPhone = useLayout() === 'phone';
  if (!request) return <p className="t-sm muted">검토할 판매자 정보 변경 요청이 없습니다.</p>;
  const isLocked = !canDecide || review.draft.busy;
  return (
    <>
      <div className="banner banner-warning" role="status">
        <div className="banner-body">
          <span className="banner-title">검토 중인 변경 요청</span>
          {formatKst(request.requestedAt)} 접수
          {request.identityReviewRequired ? ` · 상호·대표자·사업자등록번호 변경이라 판매자 정보를 다시 확인합니다${isVerified ? '. 승인하면 사업자 확인이 풀립니다' : ''}` : ''}
          {request.evidenceRef ? ` · 근거 서류: ${request.evidenceRef}` : ' · 근거 서류 참조 없음'}
        </div>
      </div>
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">검토 중인 판매자 정보 변경 요청의 현재 값과 바꿀 값</caption>
          <thead>
            <tr><th scope="col">항목</th><th scope="col">지금 값</th><th scope="col">바꿀 값</th></tr>
          </thead>
          <tbody>
            {sellerChangeRows(seller, request.changes).map((row) => (
              <tr key={row.field}>
                <th scope="row">{row.label}</th>
                <td>{row.from}</td>
                <td className="fw-b">{row.to}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {review.openDecision ? <SellerReviewForm decision={review.openDecision} review={review} /> : null}
      {/* 휴대폰에서는 보기만 한다. 까닭은 화면 위 안내가 적는다(d5 §3.9) */}
      {isPhone ? null : (
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button
          className="btn btn-primary"
          type="button"
          disabled={isLocked}
          aria-disabled={isLocked}
          onClick={() => review.begin('APPLIED')}
        >
          승인
        </button>
        <button
          className="btn btn-outline"
          type="button"
          disabled={isLocked}
          aria-disabled={isLocked}
          onClick={() => review.begin('REJECTED')}
        >
          반려
        </button>
      </div>
      )}
      {!canDecide && !isPhone ? <p className="hint">판매자 정보 검토는 운영자·총괄 책임자만 할 수 있습니다. CS는 읽기만 합니다.</p> : null}
    </>
  );
}
