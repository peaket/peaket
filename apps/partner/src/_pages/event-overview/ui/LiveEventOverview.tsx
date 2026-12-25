'use client';
// SCR-063 라이브 경로(F-07-12). UUID 공연+?state= 없음에서 공연과 판매자 정보를 따로 읽어 OverviewLiveView에 넘긴다.
// 한쪽이 실패해도 다른 쪽은 그리고, 실패한 것만 다시 읽는다(ADR-0520 결정 1). 이름·상태·탭은 공용 틀이 그린다.
import { SALE_REVIEW_BADGE, SALE_REVIEW_LABEL } from '@/shared/lib/sale-review';
import { performanceSellerNotice } from '@/shared/lib/seller-notice';
import { useQuery } from '@tanstack/react-query';
import type { PartnerSellerProfile } from '@/shared/api/partner-live';
import { sellerProfileQuery } from '@/shared/api/queries/account';
import { asyncReadOf, type AsyncRead } from '@/shared/ui/Async';
import { LiveEventFrame, useProductionDetail } from '@/widgets/event-context';
import { eventRowsOf, overviewModeOf, productionOfDetail, progressOf, reviewNoticeOf } from '../model/live';
import { OverviewLiveView, type OverviewLiveViewProps } from './live-view';

export function LiveEventOverview({ productionId }: { productionId: string }) {
  const production = useProductionDetail(productionId);
  const seller = asyncReadOf(useQuery(sellerProfileQuery));

  if (production.status !== 'ready') {
    return (
      <LiveEventFrame productionId={productionId} production={production} current="overview" hasRetry={false}>
        <OverviewLiveView hasOuterHead mode={production.status} onRetry={production.reload} />
      </LiveEventFrame>
    );
  }
  const detail = production.data;
  const p = productionOfDetail(detail);
  const meta = `${p.placeName ?? '공연장 미정'} · 회차 ${p.roundCount}개`;
  return (
    <LiveEventFrame productionId={productionId} production={production} current="overview" meta={meta}>
      <OverviewLiveView
        hasOuterHead
        mode="ready"
        production={{
          id: p.id,
          name: p.name,
          reviewLabel: SALE_REVIEW_LABEL[p.review],
          reviewBadge: SALE_REVIEW_BADGE[p.review],
          firstOpenText: p.firstOpenAt ?? '—',
          meta,
          roundCount: p.roundCount,
        }}
        reviewNotice={reviewNoticeOf(p)}
        needsReapproval={detail.hasApprovalHistory}
        progress={progressOf(detail)}
        rounds={eventRowsOf(detail.events)}
        seller={sellerViewOf(seller)}
        onRetrySeller={seller.reload}
      />
    </LiveEventFrame>
  );
}

function sellerViewOf(read: AsyncRead<PartnerSellerProfile>): OverviewLiveViewProps['seller'] {
  if (read.status === 'loading') return 'loading';
  if (read.status === 'error') return null;
  const { seller } = read.data;
  return {
    notice: performanceSellerNotice(seller.legalName),
    fields: [
      { label: '상호', value: seller.legalName },
      { label: '대표자', value: seller.representative ?? '—' },
      { label: '주소', value: seller.address ?? '—' },
      { label: '연락처', value: seller.phone ?? '—' },
      { label: '이메일', value: seller.email ?? '—' },
      { label: '사업자등록번호', value: seller.businessRegNo ?? '—' },
      { label: '통신판매업 신고번호', value: seller.mailOrderReportNo ?? '—' },
    ],
  };
}

/** 페이지가 목업 분기 전에 쓰는 값(테스트가 순수 함수로 본다). */
export const eventOverviewMode = overviewModeOf;
