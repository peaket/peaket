// 분석 도우미가 내는 이름 붙은 오류(docs/api/openapi.yaml x-peaket-problem-types).
import { ProblemError } from '@peaket/platform';

export const notFound = (): ProblemError => new ProblemError({ type: 'not-found' });
export const emptyQuestion = (): ProblemError => new ProblemError({ type: 'invalid-body', detail: '질문을 적어 주세요' });
export const emptySettings = (): ProblemError => new ProblemError({ type: 'invalid-body', detail: '바꿀 설정을 하나 이상 보내 주세요' });
export const assistantClosed = (): ProblemError => new ProblemError({ type: 'analysis-assistant-closed' });
export const limitReached = (): ProblemError => new ProblemError({ type: 'analysis-limit-reached' });
export const questionRunning = (): ProblemError => new ProblemError({ type: 'analysis-question-running' });
export const pinLimit = (): ProblemError => new ProblemError({ type: 'analysis-pin-limit' });
export const wrongReviewStep = (): ProblemError => new ProblemError({ type: 'analysis-review-state' });
export const versionMissing = (): ProblemError => new ProblemError({ type: 'precondition-required' });
export const settingsChanged = (): ProblemError => new ProblemError({ type: 'precondition-failed' });
export const settingsNotReady = (): ProblemError => new ProblemError({ type: 'analysis-settings-not-ready' });
export const notReviewer = (): ProblemError => new ProblemError({ type: 'analysis-review-not-assigned' });
export const storeUnavailable = (): ProblemError => new ProblemError({ type: 'dependency-unavailable', detail: '잠시 뒤 다시 시도해 주세요' });
