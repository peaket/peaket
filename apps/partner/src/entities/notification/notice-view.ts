// 파트너 알림의 종류마다 보일 글과 가는 곳(ADR-0509 결정 3, docs/features/notify.md §4.17).
// 서버는 종류와 값만 준다. 사유와 공연 이름은 사람이 쓴 글이라 문자열로만 넘기고, 그리는 쪽이 글자로 그린다.
import type { PartnerNotification } from '@peaket/api-client/model';
import type { PartnerShellNotification } from '@peaket/ds/PartnerShell';
import { routes } from '@/shared/config/routes';
import { kstDayLong, kstStamp } from '@/shared/lib/kst';

interface NoticeText {
  title: string;
  /** 제목 아래에 시각 앞에 붙는 글 */
  details: readonly (string | undefined)[];
  href?: string;
}

function textOf({ kind, vars, targetId }: PartnerNotification): NoticeText {
  switch (kind) {
    case 'SALE_REVIEW_APPROVED':
      return {
        title: vars.reapproval ? '변경한 내용이 승인되었습니다' : '판매가 승인되었습니다',
        details: [vars.productionTitle],
        ...(targetId === null ? {} : { href: routes.event(encodeURIComponent(targetId)) }),
      };
    case 'SALE_REVIEW_REJECTED':
      return {
        title: vars.reapproval ? '변경 승인이 반려되었습니다' : '판매 승인이 반려되었습니다',
        details: [vars.productionTitle, vars.reason && `사유: ${vars.reason}`],
        ...(targetId === null ? {} : { href: routes.eventSaleReview(encodeURIComponent(targetId)) }),
      };
    case 'SELLER_CHANGE_DECIDED':
      return { title: vars.result === 'APPROVED' ? '판매자 정보 변경이 반영되었습니다' : '판매자 정보 변경이 반려되었습니다', details: [], href: routes.settingsSeller() };
    case 'WEBHOOK_DELIVERY_FAILED':
      return { title: '웹훅을 받지 못한 건이 있습니다', details: [vars.date && `${kstDayLong(vars.date)} 실패`], href: routes.settingsWebhooks() };
    case 'WEBHOOK_DISABLED':
      return { title: '계속 실패해 웹훅 보내기를 멈췄습니다', details: [], href: routes.settingsWebhooks() };
    case 'PAYOUT_POSTPONED':
      return { title: '정산 지급일이 바뀌었습니다', details: [vars.payoutDate && `새 지급일 ${kstDayLong(vars.payoutDate)}`], href: routes.settingsPayout() };
    default:
      // 이 화면보다 새 서버가 보낸 종류다. 건너뛰지 않고 온 것만 알린다
      return { title: '새 알림이 있습니다', details: [] };
  }
}

export function shellNoticeOf(n: PartnerNotification): PartnerShellNotification {
  const { title, details, href } = textOf(n);
  return {
    id: n.notificationId,
    title,
    meta: [...details, kstStamp(n.createdAt)].filter(Boolean).join(' · '),
    unread: n.readAt === null,
    ...(href === undefined ? {} : { href }),
  };
}
