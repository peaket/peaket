// 현장 스캐너 오류 SDK 시작 모듈(FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.16 '늦게 싣기', docs/observability.md §11).
// SDK와 공용 잠금 모듈은 이 파일에서만 가져온다. 첫 묶음 조각(sentry.ts)이 문서 load 뒤에 import()로 받는다.
import { startBrowserErrorReporting } from '@peaket/telemetry/sentry';
import type { TakeQueuedErrors } from '@peaket/telemetry/sentry-lazy';

/** 경로 템플릿. 실제 주소·쿼리·조각은 싣지 않는다 */
const SCANNER_ROUTES: readonly string[] = ['/', '/box-office', '/enroll', '/error', '/invitations', '/login', '/manage', '/paper-exchange', '/scan', '/setup', '/sync'];

export function start(take: TakeQueuedErrors): void {
  startBrowserErrorReporting({
    app: 'scanner',
    dsn: import.meta.env.VITE_PEAKET_SENTRY_DSN,
    environment: import.meta.env.VITE_PEAKET_ENV || 'local',
    release: import.meta.env.VITE_PEAKET_DPL,
    routes: SCANNER_ROUTES,
    queued: take,
  });
}
