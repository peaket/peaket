// 분석 도우미가 내는 이름 붙은 오류(docs/api/openapi.yaml x-peaket-problem-types).
import { ProblemError } from '@peaket/platform';

export const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
export const emptyQuestion = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail: '질문을 적어 주세요' });
export const emptySettings = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail: '바꿀 설정을 하나 이상 보내 주세요' });
export const assistantClosed = (): ProblemError => new ProblemError({ type: 'analysis-assistant-closed', status: 503, title: '분석 도우미를 아직 켜지 않았습니다' });
export const limitReached = (): ProblemError => new ProblemError({ type: 'analysis-limit-reached', status: 429, title: '분석 도우미에 물을 수 있는 횟수를 다 썼습니다' });
export const questionRunning = (): ProblemError => new ProblemError({ type: 'analysis-question-running', status: 409, title: '앞 질문의 답을 만들고 있습니다' });
export const pinLimit = (): ProblemError => new ProblemError({ type: 'analysis-pin-limit', status: 409, title: '고정한 차트가 너무 많습니다' });
export const wrongReviewStep = (): ProblemError => new ProblemError({ type: 'analysis-review-state', status: 409, title: '지금은 할 수 없는 확인 단계입니다' });
export const versionMissing = (): ProblemError => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
export const settingsChanged = (): ProblemError => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
export const settingsNotReady = (): ProblemError => new ProblemError({ type: 'analysis-settings-not-ready', status: 422, title: '여는 조건을 채우지 못했습니다' });
export const notReviewer = (): ProblemError => new ProblemError({ type: 'analysis-review-not-assigned', status: 403, title: '확인 담당자가 아닙니다' });
export const storeUnavailable = (): ProblemError => new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail: '잠시 뒤 다시 시도해 주세요' });
