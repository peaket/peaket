// SCR-065 고른 파트너 하나의 작업대. 쓰던 계약 변경과 검토 초안이 모두 이 파트너의 것이라, 부르는 쪽이 key={파트너 ID}로 파트너마다 새로 연다.
import { useQuery } from '@tanstack/react-query';
import { contractTermsQuery, promoterDetailQuery } from '../model/promoter-queries';
import { failureOf } from '@/shared/api/ops-read';
import { useBusinessVerification } from '../model/use-business-verification';
import { useContractChange } from '../model/use-contract-change';
import type { PromoterDesk } from '../model/use-promoter-desk';
import { useSellerReview } from '../model/use-seller-review';
import { ContractTab } from './ContractTab';
import { KopisReportsTab } from './KopisReportsTab';
import { PgRegistrationTab } from './PgRegistrationTab';
import { SellerTab } from './SellerTab';

export type PromoterTab = 'contract' | 'seller' | 'pg' | 'kopis';

const TABS: readonly { id: PromoterTab; label: string }[] = [
  { id: 'contract', label: '계약' },
  { id: 'seller', label: '판매자 정보' },
  { id: 'pg', label: '결제사 등록' },
  { id: 'kopis', label: '공연정보 전송' },
];

export interface PromoterWorkspaceProps {
  promoterId: string;
  /** 상세를 읽는 동안 제목에 쓸 목록의 상호 */
  listedName: string | undefined;
  /** 다른 파트너를 골라도 보던 탭에 머물도록 화면이 든다 */
  tab: PromoterTab;
  onTab(tab: PromoterTab): void;
  canWrite: boolean;
  canDecide: boolean;
  isCs: boolean;
  desk: PromoterDesk;
}

export function PromoterWorkspace({ promoterId, listedName, tab, onTab, canWrite, canDecide, isCs, desk }: PromoterWorkspaceProps) {
  const detailRead = useQuery({ ...promoterDetailQuery(promoterId) });
  const terms = useQuery({ ...contractTermsQuery(promoterId) });
  const detail = detailRead.data;
  const change = useContractChange(promoterId, desk);
  const review = useSellerReview({ promoterId, requestId: detail?.pendingSellerChange?.requestId ?? null, desk });
  const verification = useBusinessVerification(detail, desk);

  return (
    <section className="widget" role="region" aria-labelledby="h-detail">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-detail">{detail?.legalName ?? listedName ?? '파트너사'}</h2>
      </div>
      <div className="tabs tabs-sm" role="tablist" aria-label="파트너 상세" style={{ padding: '0 14px' }}>
        {TABS.map(({ id, label }) => (
          <button key={id} className={`tab ${tab === id ? 'is-active' : ''}`} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="widget-body" style={{ gap: 14 }}>
        {detailRead.isLoadingError ? (
          <div className="row wrap" role="alert" style={{ gap: 8 }}>
            <p className="t-sm">{failureOf(detailRead.error).status === 404 ? '파트너사를 찾을 수 없습니다. 목록에서 골라 주세요.' : '파트너사 상세를 불러오지 못했습니다.'}</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void detailRead.refetch()}>다시 시도</button>
          </div>
        ) : null}
        {detailRead.isPending ? <p className="t-sm muted" role="status">파트너사 정보를 불러오는 중…</p> : null}
        {detail && tab === 'contract' ? <ContractTab detail={detail} terms={terms} canWrite={canWrite} change={change} /> : null}
        {detail && tab === 'seller' ? <SellerTab detail={detail} canDecide={canDecide} review={review} verification={verification} /> : null}
        {detail && tab === 'pg' ? <PgRegistrationTab detail={detail} isCs={isCs} onRetry={() => void detailRead.refetch()} /> : null}
        {detail && tab === 'kopis' ? <KopisReportsTab promoterId={promoterId} /> : null}
      </div>
    </section>
  );
}
