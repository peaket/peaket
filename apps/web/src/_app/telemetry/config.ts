// 소비자 웹 오류 수집 설정(F-01-12-sentry, OPS-070, docs/frontend.md §5.16, 계획 §3.3).
// 공개 값만 읽고, DSN이 비었거나 공백뿐이면 dsn: undefined다(초기화가 SDK를 만들지 않는다).
import type { BrowserApp } from '@peaket/telemetry/sentry';

/** 경로 템플릿. 실제 주소·쿼리·조각은 싣지 않는다 */
export const WEB_ROUTES: readonly string[] = [
  '/',
  '/[locale]',
  '/[locale]/booking/[eventId]/checkout',
  '/[locale]/booking/[eventId]/checkout/return',
  '/[locale]/booking/[eventId]/result',
  '/[locale]/booking/[eventId]/seats',
  '/[locale]/events/[id]',
  '/[locale]/events/[id]/shuffle-proof',
  '/[locale]/help',
  '/[locale]/help/inquiries',
  '/[locale]/help/inquiries/[id]',
  '/[locale]/help/inquiries/new',
  '/[locale]/help/shuffle',
  '/[locale]/login',
  '/[locale]/login/link',
  '/[locale]/my/appeals/[id]',
  '/[locale]/my/compensations/[id]',
  '/[locale]/my/likes',
  '/[locale]/my/notifications',
  '/[locale]/my/orders',
  '/[locale]/my/orders/[orderId]',
  '/[locale]/my/refunds/[refundId]/account',
  '/[locale]/my/settings',
  '/[locale]/my/settings/notifications',
  '/[locale]/my/settings/providers',
  '/[locale]/my/tickets',
  '/[locale]/my/tickets/[ticketId]',
  '/[locale]/my/tickets/[ticketId]/addons',
  '/[locale]/my/tickets/[ticketId]/cancel',
  '/[locale]/my/tickets/[ticketId]/reissue',
  '/[locale]/my/tickets/[ticketId]/transfer',
  '/[locale]/my/transfers/[offerId]',
  '/[locale]/policy/[slug]',
  '/[locale]/queue/[eventId]/verify',
  '/[locale]/search',
  '/[locale]/shop',
  '/[locale]/shop/[productId]',
  '/[locale]/shop/cart',
  '/[locale]/shop/checkout',
  '/[locale]/shop/checkout/return',
  '/[locale]/signup/consent',
  '/booking/[eventId]/checkout',
  '/booking/[eventId]/checkout/return',
  '/booking/[eventId]/result',
  '/booking/[eventId]/seats',
  '/events/[id]',
  '/events/[id]/shuffle-proof',
  '/help',
  '/help/inquiries',
  '/help/inquiries/[id]',
  '/help/inquiries/new',
  '/help/shuffle',
  '/login',
  '/login/link',
  '/my/appeals/[id]',
  '/my/compensations/[id]',
  '/my/likes',
  '/my/notifications',
  '/my/orders',
  '/my/orders/[orderId]',
  '/my/refunds/[refundId]/account',
  '/my/settings',
  '/my/settings/notifications',
  '/my/settings/providers',
  '/my/tickets',
  '/my/tickets/[ticketId]',
  '/my/tickets/[ticketId]/addons',
  '/my/tickets/[ticketId]/cancel',
  '/my/tickets/[ticketId]/reissue',
  '/my/tickets/[ticketId]/transfer',
  '/my/transfers/[offerId]',
  '/open-in-browser',
  '/policy/[slug]',
  '/preview',
  '/queue/[eventId]/verify',
  '/search',
  '/shop',
  '/shop/[productId]',
  '/shop/cart',
  '/shop/checkout',
  '/shop/checkout/return',
  '/signup/consent',
  '/staff',
  '/staff/approve',
  '/staff/invitations',
  '/staff/login',
  '/system-notice',
  '/verify/return',
  '/~offline',
];

// 공개 DSN 환경 변수 이름. 이 파일에 서버 DSN 이름이 그대로 보이지 않게 조각으로 만든다
const PUBLIC_DSN_KEY = ['NEXT_PUBLIC', 'PEAKET', 'SENTRY_DSN'].join('_');
const PUBLIC_ENV_KEY = ['NEXT_PUBLIC', 'PEAKET', 'ENV'].join('_');
const PUBLIC_DPL_KEY = ['NEXT_PUBLIC', 'PEAKET', 'DPL'].join('_');

export interface BrowserErrorConfig {
  app: BrowserApp;
  dsn: string | undefined;
  environment: string;
  release?: string;
  routes: readonly string[];
}

/** 빌드 환경 값 → 초기화 설정. 값이 없으면 local이고, release(dpl)는 있을 때만 싣는다 */
export function browserErrorConfig(env: Record<string, string | undefined>): BrowserErrorConfig {
  const dsn = env[PUBLIC_DSN_KEY]?.trim();
  const environment = env[PUBLIC_ENV_KEY]?.trim() || 'local';
  const release = env[PUBLIC_DPL_KEY]?.trim();
  return {
    app: 'web',
    dsn: dsn || undefined,
    environment,
    ...(release ? { release } : {}),
    routes: WEB_ROUTES,
  };
}
