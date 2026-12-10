// 관제 콘솔 오류 수집 초기화(F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11).
// webpack DefinePlugin이 빌드 때 넣는 공개 값만 읽는다(환경 변수는 빌드 때만 읽는다).
// 서버 DSN(A)과 브라우저 공개 DSN(B)을 섞지 않고, 앱은 공용 잠금 모듈 하나만 든다.
import { startBrowserErrorReporting } from '@peaket/telemetry/sentry';

// webpack.config.mjs의 DefinePlugin 정의와 짝이다(빌드 값이 없으면 빈 글자)
declare const __CONSOLE_SENTRY_DSN__: string;
declare const __CONSOLE_ENV__: string;
declare const __CONSOLE_DPL__: string;

/** 경로 템플릿. 실제 주소·쿼리·조각은 싣지 않는다 */
const CONSOLE_ROUTES: readonly string[] = [
  '/',
  '/queue/[eventId]',
  '/events/[id]',
  '/purchase/[orderId]',
  '/incidents/[incidentId]',
  '/login',
];

export const consoleErrorReporting = startBrowserErrorReporting({
  app: 'console',
  dsn: __CONSOLE_SENTRY_DSN__ || undefined,
  environment: __CONSOLE_ENV__ || 'local',
  release: __CONSOLE_DPL__ || undefined,
  routes: CONSOLE_ROUTES,
});
