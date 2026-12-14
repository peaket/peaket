// 파트너 콘솔 오류 SDK 시작 모듈(FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.16 '늦게 싣기').
// SDK·공용 잠금 모듈·경로 틀은 이 파일에서만 가져온다. 첫 묶음 조각(browser-error-reporting.tsx)이 문서 load 뒤에 import()로 받는다.
import { startBrowserErrorReporting } from '@peaket/telemetry/sentry';
import type { TakeQueuedErrors } from '@peaket/telemetry/sentry-lazy';
import { browserErrorConfig } from './config';
import { browserErrorEnv } from './env';

export function start(take: TakeQueuedErrors): void {
  startBrowserErrorReporting({ ...browserErrorConfig(browserErrorEnv), queued: take });
}
