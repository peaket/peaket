// 현장 스캐너 오류 수집 초기화(F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11).
// Vite는 VITE_*만 브라우저에 넣는다. 앱은 공용 잠금 모듈 하나만 들고, 서버 DSN과 섞지 않는다.
import { startBrowserErrorReporting } from '@peaket/telemetry/sentry';

/** 경로 템플릿. 실제 주소·쿼리·조각은 싣지 않는다 */
const SCANNER_ROUTES: readonly string[] = ['/scan', '/scan/[eventId]', '/', '/login'];

export const scannerErrorReporting = startBrowserErrorReporting({
  app: 'scanner',
  dsn: import.meta.env.VITE_PEAKET_SENTRY_DSN,
  environment: import.meta.env.VITE_PEAKET_ENV || 'local',
  release: import.meta.env.VITE_PEAKET_DPL,
  routes: SCANNER_ROUTES,
});
