// 관제 콘솔 오류 SDK 시작 모듈(FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.16 '늦게 싣기', docs/observability.md §11).
// SDK와 공용 잠금 모듈은 이 파일에서만 가져온다. 첫 묶음 조각(sentry.ts)이 문서 load 뒤에 import()로 받는다.
// webpack DefinePlugin이 빌드 때 넣는 공개 값만 읽는다. 서버 DSN(A)과 브라우저 공개 DSN(B)을 섞지 않는다.
import { startBrowserErrorReporting } from '@peaket/telemetry/sentry';
import type { TakeQueuedErrors } from '@peaket/telemetry/sentry-lazy';

// webpack.config.mjs의 DefinePlugin 정의와 짝이다(빌드 값이 없으면 빈 글자)
declare const __CONSOLE_SENTRY_DSN__: string;
declare const __CONSOLE_ENV__: string;
declare const __CONSOLE_DPL__: string;

/** 경로 템플릿. 실제 주소·쿼리·조각은 싣지 않는다 */
const CONSOLE_ROUTES: readonly string[] = [
  '/',
  '/accounts',
  '/accounts/[accountId]',
  '/audit',
  '/bot-review',
  '/cancellations',
  '/cancellations/[requestId]',
  '/commands',
  '/commands/[commandId]',
  '/compliance',
  '/cs/approvals',
  '/cs/approvals/[approvalId]',
  '/cs/inbox',
  '/cs/inbox/[caseId]',
  '/customers',
  '/customers/[accountId]',
  '/dashboard',
  '/dashboard/decisions',
  '/investigations',
  '/investigations/[caseId]',
  '/invite',
  '/login',
  '/me',
  '/notices',
  '/notifications/templates',
  '/notifications/templates/[templateId]',
  '/partners',
  '/partners/[promoterId]',
  '/preview',
  '/production-images',
  '/production-images/[productionId]',
  '/research-exports',
  '/sale-reviews',
  '/sale-reviews/[productionId]',
  '/scanner-devices',
  '/search-names',
  '/settlements',
  '/unlock',
];

export function start(take: TakeQueuedErrors): void {
  startBrowserErrorReporting({
    app: 'console',
    dsn: __CONSOLE_SENTRY_DSN__ || undefined,
    environment: __CONSOLE_ENV__ || 'local',
    release: __CONSOLE_DPL__ || undefined,
    routes: CONSOLE_ROUTES,
    queued: take,
  });
}
