'use client';
// 파트너 콘솔 오류 수집 조각(F-01-12-sentry, OPS-070, docs/frontend.md §5.16, docs/observability.md §11).
// 모듈 평가 때 한 번 초기화한다. useEffect에 기대면 첫 그리기 전 오류를 놓친다. 화면은 그리지 않는다(null).
// DSN이 비면 공용 모듈이 SDK를 만들지 않고 네트워크 호출도 없다.
import { startBrowserErrorReporting } from '@peaket/telemetry/sentry';
import { browserErrorConfig } from './config';
import { browserErrorEnv } from './env';

const config = browserErrorConfig(browserErrorEnv);

// 서버 렌더링(Node)에서는 SDK를 띄우지 않는다. 브라우저 묶음이 평가될 때 한 번 켠다
if (typeof window !== 'undefined') {
  startBrowserErrorReporting({
    app: config.app,
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    routes: config.routes,
  });
}

export function BrowserErrorReporting(): null {
  return null;
}
