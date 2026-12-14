// 관제 콘솔 오류 수집의 첫 묶음 조각(F-01-12-sentry, FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8·§5.16, docs/observability.md §11).
// 오류를 바로 듣기 시작하고, SDK가 든 시작 모듈은 문서 load 뒤에 받는다.
import { queueErrorsUntilLoaded } from '@peaket/telemetry/sentry-lazy';

// webpack.config.mjs의 DefinePlugin 정의와 짝이다(빌드 값이 없으면 빈 글자)
declare const __CONSOLE_SENTRY_DSN__: string;

// DSN이 빈 글자면 webpack이 이 문장을 import()째 지워 SDK 덩어리도 만들지 않는다
if (__CONSOLE_SENTRY_DSN__) queueErrorsUntilLoaded(() => import(/* webpackChunkName: "error-sdk" */ './sentry-start'));
