// SCR-021 등록 정보 고치기의 머리: 공연 이름과 승인 상태, 탭, 반려·판매 중지·재승인 대기 알림.
import Link from 'next/link';
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { SALE_REVIEW_BADGE, SALE_REVIEW_LABEL } from '@/shared/lib/sale-review';
import { EventTabs } from '@/widgets/event-context';
import { headerOf, pendingFieldsText, suspensionText } from '../../model/edit-live';

export interface EditHeaderProps {
  productionId: string;
  detail: PartnerProductionOverview;
}

export function EditHeader({ productionId, detail }: EditHeaderProps) {
  const head = headerOf(detail);
  const { review } = head;
  const pendingFields = pendingFieldsText(detail);
  return (
    <>
      <div className="col" style={{ gap: 8 }}>
        <nav className="breadcrumb max-lg:hidden" aria-label="위치">
          <Link href={routes.events()}>공연 관리</Link>
          <i className="ic ic-chevron-right" aria-hidden="true" />
          <span>{head.name}</span>
        </nav>
        <Link className="link-more lg:hidden" href={routes.events()} style={{ alignSelf: 'flex-start' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          공연 관리
        </Link>
        <div className="page-head max-md:gap-2">
          <h1>{head.name}</h1>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className={SALE_REVIEW_BADGE[review]}>{SALE_REVIEW_LABEL[review]}</span>
            {detail.hasPendingRevision && review !== 'RESUBMITTED' ? <span className="badge badge-warning">재승인 대기</span> : null}
          </div>
        </div>
        <p className="t-sm muted">{[detail.genre, head.firstOpenAt ? `첫 오픈 ${head.firstOpenAt}` : '오픈 일시 미정', `회차 ${detail.events.length}개`].join(' · ')}</p>
      </div>
      <EventTabs eventId={productionId} current="edit" />

      {review === 'REJECTED' || review === 'CHANGE_REJECTED' ? (
        <div className="banner banner-danger" role="alert" style={{ marginBottom: 16 }}>
          <i className="ic ic-x-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">판매 승인이 반려되었습니다</span>
            사유: {detail.rejectionReason ?? '확인 필요'}
          </div>
        </div>
      ) : null}

      {review === 'SUSPENDED' ? (
        <div className="banner banner-danger" role="alert" style={{ marginBottom: 16 }}>
          <i className="ic ic-ban" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">판매가 중지된 공연입니다</span>
            사유: {suspensionText(detail.suspensionReasonCode)}
          </div>
        </div>
      ) : null}

      {detail.hasPendingRevision ? (
        <div className="banner banner-warning" role="status" style={{ marginBottom: 16 }}>
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">재승인을 기다리는 변경이 있습니다</span>
            {pendingFields ? `바뀐 항목: ${pendingFields}. ` : ''}승인될 때까지 공개 중인 내용과 판매는 마지막 승인 내용 그대로입니다.
          </div>
        </div>
      ) : null}
    </>
  );
}
