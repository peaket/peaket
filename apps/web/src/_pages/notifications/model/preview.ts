// SCR-072 알림함의 ?state= 미리보기 보드(d5 §5.36). 실서버 모드에서는 이 파일의 목업을 쓰지 않는다.
// 개인정보가 섞이지 않게 실제 계정·주문·주소가 아니라 화면 모양을 보여 줄 문구만 둔다.
import { notificationItems, type NotificationItem, type NotificationRow } from './inbox.ts';

export const NOTIFICATION_PREVIEW_STATES = ['기본', '빈 화면', '읽지 않음 없음', '에러', '로그인 필요', '오프라인'] as const;
export type NotificationPreviewState = (typeof NOTIFICATION_PREVIEW_STATES)[number];

/** 화면 모양을 보여 줄 목업 행. 시각은 now에서 거꾸로 세어 '10분 전'·'어제'가 나오게 한다 */
export function previewNotificationRows(now: number, allRead = false): NotificationRow[] {
  const ago = (ms: number): string => new Date(now - ms).toISOString();
  const readAt = allRead ? ago(0) : null;
  return [
    {
      notificationId: 'preview-booking',
      category: 'BOOKING',
      kind: 'BOOKING_CONFIRMED',
      title: 'LUMEN 콘서트 예매가 확정되었습니다',
      body: 'R석 2매 · 마이 티켓에서 확인하세요.',
      url: '/my/orders',
      createdAt: ago(10 * 60_000),
      readAt,
    },
    {
      notificationId: 'preview-cancel',
      category: 'CANCEL_REFUND',
      kind: 'REFUNDED',
      title: '회차가 취소되어 환급을 진행합니다',
      body: '환급은 결제한 수단으로 3영업일 안에 돌아갑니다.',
      url: '/my/orders',
      createdAt: ago(26 * 60 * 60_000),
      readAt: allRead ? ago(0) : ago(25 * 60 * 60_000),
    },
    {
      notificationId: 'preview-security',
      category: 'SECURITY',
      kind: 'LOGIN_METHOD_LINKED',
      title: '새 기기에서 로그인했습니다',
      body: '본인이 아니라면 계정 설정에서 로그인한 기기를 확인하세요.',
      url: '/my/settings',
      createdAt: ago(4 * 24 * 60 * 60_000),
      readAt: allRead ? ago(0) : ago(3 * 24 * 60 * 60_000),
    },
    {
      notificationId: 'preview-entry',
      category: 'ENTRY',
      kind: 'OPEN_VERIFY',
      title: '입장 확인이 곧 시작됩니다',
      body: '공연 당일 입장 확인을 미리 마치면 현장에서 빠르게 들어갈 수 있습니다.',
      url: null,
      createdAt: ago(6 * 24 * 60 * 60_000),
      readAt: allRead ? ago(0) : null,
    },
    {
      notificationId: 'preview-ad',
      category: 'AD',
      kind: 'AD',
      title: '이번 주 새로 열리는 공연을 만나 보세요',
      body: '관심 있는 공연을 찜하면 오픈 알림을 받을 수 있습니다.',
      url: '/my/likes',
      createdAt: ago(9 * 24 * 60 * 60_000),
      readAt: allRead ? ago(0) : ago(8 * 24 * 60 * 60_000),
    },
  ];
}

/** 목업 행을 화면 부품이 쓰는 알림 항목으로 바꾼다(시각은 now 기준 상대 표기) */
export function previewNotificationItems(now: number, allRead = false): NotificationItem[] {
  return notificationItems(previewNotificationRows(now, allRead), now);
}
