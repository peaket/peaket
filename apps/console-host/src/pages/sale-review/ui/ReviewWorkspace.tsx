// SCR-048 고른 공연 하나의 확인 패널 본문. 고르던 규모·연결, 쓰던 사유, 연 창이 모두 이 공연의 것이라, 부르는 쪽이 key={productionId}로 공연마다 새로 연다.
import { Link } from 'react-router';
import { useChosenRole } from '@/features/preview-host';
import { formatKst, statusLabel, type DemandForecastSummary, type SaleReviewDetail, type SaleReviewStatus } from '../model/sale-review';
import { useApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import type { SentSuspension, suspensionPendingOf } from '../model/use-suspension-request';
import { ArtistSection } from './ArtistSection';
import { DecisionActions } from './DecisionActions';
import { EventsSection } from './EventsSection';
import { PayoutFacts } from './PayoutFacts';
import { PlaceSection } from './PlaceSection';
import { SellerFacts } from './SellerFacts';
import { SuspensionActions } from './SuspensionActions';

function statusBadgeClass(status: SaleReviewStatus): string {
  if (status === 'APPROVED') return 'badge badge-success';
  if (status === 'REJECTED' || status === 'SUSPENDED') return 'badge badge-danger';
  return 'badge badge-primary';
}

export interface ReviewWorkspaceProps {
  detail: SaleReviewDetail;
  readAt: number;
  staleIssue: string | null;
  forecasts: Record<string, DemandForecastSummary | null>;
  desk: ReviewDesk;
  suspensionPending: ReturnType<typeof suspensionPendingOf>;
  onSuspensionSent(sent: SentSuspension): void;
  onSuspensionReopen(): void;
}

export function ReviewWorkspace({ detail, readAt, staleIssue, forecasts, desk, suspensionPending, onSuspensionSent, onSuspensionReopen }: ReviewWorkspaceProps) {
  const chosen = useChosenRole();
  const draft = useApprovalDraft({ detail, readAt, staleIssue });
  return (
    <>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">{detail.title}</h3>
          <span className="t-xs muted">{detail.promoterName} · 제출 {formatKst(detail.submittedAt)}</span>
          {chosen === 'viewer' ? null : (
            <Link className="link-more t-xs" to={`/production-images/${detail.productionId}`}>
              공연 그림 보기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          )}
        </div>
        <div className="row" style={{ gap: 6 }}>
          {detail.reapproval ? <span className="badge badge-warning">재승인</span> : null}
          <span className={statusBadgeClass(detail.status)}>{statusLabel(detail.status, detail.reapproval)}</span>
        </div>
      </div>

      <SuspensionActions detail={detail} pending={suspensionPending} onSent={onSuspensionSent} onReopen={onSuspensionReopen} desk={desk} />

      {detail.rejectionReason ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">
            <span className="banner-title">반려 사유</span>
            {detail.rejectionReason}
          </div>
        </div>
      ) : null}

      <div className="divider" />
      <SellerFacts seller={detail.seller} />

      <div className="divider" />
      <ArtistSection artists={detail.artists} draft={draft} desk={desk} />

      <div className="divider" />
      <PlaceSection detail={detail} draft={draft} desk={desk} />

      <div className="divider" />
      <PayoutFacts detail={detail} isCs={chosen === 'cs_agent' || chosen === 'cs_lead'} />

      <div className="divider" />
      <EventsSection detail={detail} forecasts={forecasts} draft={draft} desk={desk} />

      <div className="divider" />
      <div className="col" style={{ gap: 6 }}>
        <h4 className="eyebrow">판매 정책 미리보기(읽기 전용)</h4>
        {detail.salePolicy.length === 0 ? (
          <p className="t-sm muted">파트너가 정한 판매 정책 규칙이 없습니다.</p>
        ) : (
          <pre className="t-xs" style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{JSON.stringify(detail.salePolicy, null, 2)}</pre>
        )}
      </div>

      <DecisionActions detail={detail} draft={draft} staleIssue={staleIssue} desk={desk} />
    </>
  );
}
