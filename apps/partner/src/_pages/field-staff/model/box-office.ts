// SCR-037 매표소 판매의 상태 글과 거절된 까닭의 글(ADR-0648, docs/features/box-office.md §2·§8.1). 마지막 판정은 서버가 한다.
import type { PartnerBoxOfficeStatus } from '@peaket/api-client/model';
import { isConflict, isForbidden, isNotFound, problemMessage, problemName } from '../../../shared/api/problem.ts';

export const BOX_OFFICE_ABOUT = '온라인 판매가 끝난 뒤 남은 좌석을 현장에서 팝니다. 카드 결제는 결제사로 바로 들어가고, 온라인 판매와 똑같이 정산합니다.';

export const BOX_OFFICE_VIEW: Record<PartnerBoxOfficeStatus, { label: string; badge: string; next: string }> = {
  DISABLED: { label: '꺼짐', badge: 'badge', next: '켜지 않으면 이 회차는 현장에서 팔지 않습니다.' },
  READY: {
    label: '열기 전',
    badge: 'badge badge-primary',
    next: '현장 책임자가 스캐너에서 매표소를 열면 팔기 시작합니다. 파는 사람은 [스태프]에서 매표 담당으로 초대해 주세요.',
  },
  OPEN: { label: '판매 중', badge: 'badge badge-success', next: '매표소에서 팔고 있습니다.' },
  CLOSED: { label: '마감', badge: 'badge', next: '매표소를 닫았습니다.' },
};

const OPENED_LOCK = '매표소를 연 회차는 끌 수 없습니다';

/** 매표소를 연 뒤라 켜고 끌 수 없는 까닭. 바꿀 수 있으면 null이다 */
export const openedLockText = (status: PartnerBoxOfficeStatus): string | null => (status === 'OPEN' || status === 'CLOSED' ? OPENED_LOCK : null);

/** 단말기 결제가 준비되지 않았다는 답인가. 503이지만 서버가 켜지 않은 것이 분명하다 */
export const isOnsitePaymentMissing = (e: unknown): boolean => problemName(e) === 'onsite-payment-unavailable';

/** 답을 잃은 것은 부르는 쪽이 먼저 가른다 */
export function boxOfficeRefusalText(e: unknown): string {
  if (isOnsitePaymentMissing(e)) return '단말기 결제가 아직 준비되지 않았습니다. PEAKET에 단말기 배정을 문의해 주세요.';
  if (isConflict(e)) return `${OPENED_LOCK}.`;
  if (isNotFound(e)) return '회차를 찾을 수 없습니다.';
  if (isForbidden(e)) return '파트너 관리자만 켜고 끌 수 있습니다.';
  return problemMessage(e, '매표소 판매 설정을 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}
