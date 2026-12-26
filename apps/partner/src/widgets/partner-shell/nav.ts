// 파트너 셸의 메뉴 주소와 이름. 실제 셸(ShellFrame)과 시안 셸(PreviewShell)이 같이 쓴다
import type { PartnerNavKey } from '@peaket/ds/PartnerShell';
import { routes } from '@/shared/config/routes';

export function navKey(pathname: string): PartnerNavKey | null {
  if (pathname.startsWith('/events')) return 'events';
  if (pathname.startsWith('/products')) return 'products';
  if (pathname.startsWith('/settings/account')) return 'account';
  if (pathname.startsWith('/settings/seller')) return 'seller';
  if (pathname.startsWith('/settings/payout')) return 'payout';
  if (pathname.startsWith('/settings/team')) return 'team';
  if (pathname.startsWith('/settings/webhooks')) return 'webhooks';
  return null;
}

/** 유휴 만료 뒤 '보던 화면' 이름 */
export function screenName(key: PartnerNavKey | null): string {
  switch (key) {
    case 'events':
      return '공연 관리';
    case 'products':
      return '상품';
    case 'account':
      return '내 계정';
    case 'seller':
      return '판매자 정보';
    case 'payout':
      return '정산 계좌';
    case 'team':
      return '팀 계정';
    case 'webhooks':
      return '웹훅';
    default:
      return '이 화면';
  }
}

export const HREFS = {
  home: routes.home(),
  events: routes.events(),
  products: routes.products(),
  account: routes.settingsAccount(),
  seller: routes.settingsSeller(),
  payout: routes.settingsPayout(),
  team: routes.settingsTeam(),
  webhooks: routes.settingsWebhooks(),
  logout: routes.login(),
  inbox: routes.events(),
};
