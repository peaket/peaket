// 현장 스캐너 오류 수집의 첫 묶음 조각(F-01-12-sentry, FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8·§5.16, docs/observability.md §11).
// 오류를 바로 듣기 시작하고, SDK가 든 시작 모듈은 문서 load 뒤에 받는다. Vite는 VITE_*만 브라우저에 넣는다(서버 DSN과 섞지 않는다).
import { queueErrorsUntilLoaded } from '@peaket/telemetry/sentry-lazy';

// DSN이 없으면 Vite가 이 문장을 import()째 지워 SDK 덩어리도 만들지 않는다
if (import.meta.env.VITE_PEAKET_SENTRY_DSN) queueErrorsUntilLoaded(() => import('./sentry-start'));
