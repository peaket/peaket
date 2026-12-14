'use client';
// 파트너 콘솔 오류 수집의 첫 묶음 조각(F-01-12-sentry, FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8·§5.16, docs/observability.md §11).
// 모듈 평가 때 한 번 오류를 듣기 시작하고, SDK가 든 시작 모듈은 문서 load 뒤에 받는다. useEffect에 기대면 첫 그리기 전 오류를 놓친다.
// 화면은 그리지 않는다(null). 공개 DSN이 없는 빌드는 이 파일 대신 browser-error-reporting-absent.tsx를 싣는다(build-alias.mjs).
import { queueErrorsUntilLoaded } from '@peaket/telemetry/sentry-lazy';

// 서버 렌더링(Node)에서는 듣지 않는다. 브라우저 묶음이 평가될 때 한 번 건다
if (typeof window !== 'undefined') queueErrorsUntilLoaded(() => import('./browser-error-start'));

export function BrowserErrorReporting(): null {
  return null;
}
