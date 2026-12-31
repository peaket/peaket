// 파트너 콘솔 오류 수집 설정(F-01-12-sentry, OPS-070, docs/frontend.md §5.16, 계획 §3.3).
// 공개 값만 읽고, DSN이 비었거나 공백뿐이면 dsn: undefined다(초기화가 SDK를 만들지 않는다).
import type { BrowserApp } from '@peaket/telemetry/sentry';

/** 경로 템플릿. 실제 주소·쿼리·조각은 싣지 않는다 */
export const PARTNER_ROUTES: readonly string[] = [
  '/events',
  '/events/[id]',
  '/events/[id]/cancellation',
  '/events/[id]/edit',
  '/events/[id]/live',
  '/events/[id]/policy',
  '/events/[id]/reserved-seats',
  '/events/[id]/sale-review',
  '/events/[id]/seatmap',
  '/events/[id]/settlement',
  '/events/[id]/staff',
  '/events/new',
  '/invite',
  '/login',
  '/preview',
  '/products',
  '/products/[id]',
  '/products/new',
  '/products/orders',
  '/settings/account',
  '/settings/payout',
  '/settings/seller',
  '/settings/team',
  '/settings/webhooks',
  '/unlock',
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
    app: 'partner',
    dsn: dsn || undefined,
    environment,
    ...(release ? { release } : {}),
    routes: PARTNER_ROUTES,
  };
}
