// SCR-065 계약 탭 위의 '이 계약의 사업자'(ADR-0656). 누구와 맺은 계약인지 조건보다 먼저 보인다.
import { hasBusinessIdentity } from '../model/business-info';
import { formatKst } from '../model/contracts';
import type { PromoterDetail } from '../model/promoter-queries';

export function ContractBusiness({ detail }: { detail: PromoterDetail }) {
  const { seller, verifiedAt } = detail;
  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="h-contract-business">
      <h3 className="t-sm fw-b" id="h-contract-business">이 계약의 사업자</h3>
      {hasBusinessIdentity(seller) ? null : (
        <div className="banner banner-warning">
          <div className="banner-body">
            <span className="banner-title">사업자 정보가 비어 있습니다</span>
            누구와 맺은 계약인지 확인할 수 없습니다. 파트너가 파트너 콘솔에서 판매자 정보 변경이나 판매 승인을 요청하면 채워집니다.
          </div>
        </div>
      )}
      <dl className="kv">
        <dt>상호</dt>
        <dd>{seller?.legalName ?? detail.legalName}</dd>
        <dt>사업자등록번호</dt>
        <dd>{seller?.businessRegNo ?? '받지 않음'}</dd>
        <dt>대표자</dt>
        <dd>{seller?.representative ?? '받지 않음'}</dd>
        <dt>사업자 확인</dt>
        <dd>{verifiedAt ? formatKst(verifiedAt) : '확인 전(판매자 정보 탭에서 확인합니다)'}</dd>
      </dl>
    </section>
  );
}
