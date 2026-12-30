// SCR-048 고른 공연 하나의 확인 패널 본문. 고르던 규모·연결, 쓰던 사유, 연 창이 모두 이 공연의 것이라, 부르는 쪽이 key={productionId}로 공연마다 새로 연다.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useChosenRole } from '@/features/preview-host';
import { BigScreenNote } from '@/features/screen-access';
import { kstDateTime } from '@/shared/lib/kst';
import { canAct, isDecidable, statusLabel, type DemandForecastSummary, type SaleReviewDetail, type SaleReviewStatus } from '../model/sale-review';
import { useApprovalDraft, type ReviewCheckKey } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import type { SentSuspension, suspensionPendingOf } from '../model/use-suspension-request';
import { ArtistSection } from './ArtistSection';
import { DecisionActions } from './DecisionActions';
import { DisplaySection } from './DisplaySection';
import { EventsSection } from './EventsSection';
import { PayoutFacts } from './PayoutFacts';
import { PlaceSection } from './PlaceSection';
import { ProductionNames } from './ProductionNames';
import { ReviewCheck } from './ReviewCheck';
import { SellerChangeNotice, SellerFacts } from './SellerFacts';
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
  canSeeForecast: boolean;
  isPhone: boolean;
  desk: ReviewDesk;
  suspensionPending: ReturnType<typeof suspensionPendingOf>;
  onSuspensionSent(sent: SentSuspension): void;
  onSuspensionReopen(): void;
}

export function ReviewWorkspace({ detail, readAt, staleIssue, forecasts, canSeeForecast, isPhone, desk, suspensionPending, onSuspensionSent, onSuspensionReopen }: ReviewWorkspaceProps) {
  const chosen = useChosenRole();
  const draft = useApprovalDraft({ detail, readAt, staleIssue });
  const canDecide = desk.write && isDecidable(detail.status);
  const check = (item: ReviewCheckKey) => <ReviewCheck item={item} isShown={canDecide} isDisabled={desk.busy} draft={draft} />;
  return (
    <>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">{detail.title}</h3>
          <span className="t-xs muted">
            {detail.promoterName}
            {detail.submittedAt ? ` · 요청 ${kstDateTime(detail.submittedAt)}` : ''}
          </span>
          {chosen === 'viewer' ? null : (
            <Link className="link-more t-xs" to={`/production-images/${detail.productionId}`}>
              공연 그림 보기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          )}
        </div>
        <div className="row" style={{ gap: 6 }}>
          {detail.reapproval && isDecidable(detail.status) ? <span className="badge badge-warning">재승인</span> : null}
          <span className={statusBadgeClass(detail.status)}>{statusLabel(detail.status, detail.reapproval)}</span>
        </div>
      </div>

      {isPhone && canAct(chosen) ? <BigScreenNote what="승인·반려와 판매 중지·재개" /> : <SuspensionActions detail={detail} pending={suspensionPending} onSent={onSuspensionSent} onReopen={onSuspensionReopen} desk={desk} />}

      {detail.rejectionReason ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">
            <span className="banner-title">반려 사유</span>
            {detail.rejectionReason}
          </div>
        </div>
      ) : null}

      <ReviewSection title="판매자 신원정보와 사업자 진위">
        <SellerChangeNotice detail={detail} canOpenPartner={chosen !== 'viewer'} />
        <SellerFacts detail={detail} />
        {check('seller')}
      </ReviewSection>
      <ReviewSection title="표시 사항">
        <DisplaySection detail={detail} />
        {check('display')}
      </ReviewSection>
      <ReviewSection title="아티스트·공연장 연결">
        <ArtistSection artists={detail.artists} draft={draft} canDecide={canDecide} desk={desk} />
        <PlaceSection detail={detail} draft={draft} canDecide={canDecide} desk={desk} />
        <ProductionNames key={detail.version} detail={detail} desk={desk} />
        {check('linkage')}
      </ReviewSection>
      <ReviewSection title="결제사 지급대행 등록">
        <PayoutFacts detail={detail} isCs={chosen === 'cs_agent' || chosen === 'cs_lead'} />
        {check('payout')}
      </ReviewSection>
      <ReviewSection title="회차·규모와 결제사 지정">
        <EventsSection detail={detail} forecasts={forecasts} canSeeForecast={canSeeForecast} draft={draft} desk={desk} />
        {check('pg')}
      </ReviewSection>
      <ReviewSection title="판매 정책 규칙(읽기 전용)">
        {detail.salePolicy.length === 0 ? (
          <p className="t-sm muted">파트너가 정한 판매 정책 규칙이 없습니다.</p>
        ) : (
          <pre className="t-xs" style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{JSON.stringify(detail.salePolicy, null, 2)}</pre>
        )}
        {check('policy')}
      </ReviewSection>

      {canDecide ? (
        <>
          <div className="divider" />
          <DecisionActions detail={detail} draft={draft} staleIssue={staleIssue} desk={desk} />
        </>
      ) : null}
      {canAct(chosen) ? null : <p className="t-sm muted">읽기 전용입니다. 승인·반려와 판매 중지·재개 요청은 운영자·총괄 책임자만 할 수 있습니다.</p>}
    </>
  );
}

function ReviewSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="sr-section" aria-label={title}>
      <h4 className="eyebrow">{title}</h4>
      {children}
    </section>
  );
}
