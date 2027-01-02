// 유스케이스 층: 이 모듈이 내는 이름 붙은 오류(openapi x-peaket-problem-types와 같은 status·title).
import { ProblemError } from '@peaket/platform';
import { SaleReviewProblem } from '../domain/sale-review.js';
import { SellerProfileProblem } from '../domain/seller-profile.js';

export const notFound = () => new ProblemError({ type: 'not-found' });
/** 공연은 있는데 좌석맵을 아직 만들지 않았다. 없는 공연과 이름으로 가른다(ADR-0617) */
export const seatmapNotCreated = () => new ProblemError({ type: 'seatmap-not-created' });
export const eventSuspended = () => new ProblemError({ type: 'event-suspended' });
export const eventScheduleInvalid = (eventIndex: number) =>
  new ProblemError({ type: 'event-schedule-invalid', extensions: { eventIndex } });
export const queueOrderInvalid = (eventIndex: number) =>
  new ProblemError({ type: 'queue-order-invalid', extensions: { eventIndex } });
export const openMaintenanceWindow = (eventIndex: number, suggestedOpenAt?: Date) =>
  new ProblemError({ type: 'open-maintenance-window', extensions: suggestion(eventIndex, suggestedOpenAt) });
export const openTooClose = (eventIndex: number, suggestedOpenAt?: Date) =>
  new ProblemError({ type: 'open-too-close', extensions: suggestion(eventIndex, suggestedOpenAt) });
export const partnerAdminRequired = () => new ProblemError({ type: 'partner-admin-required' });
/** 청소년 유해 공연은 받지 않는다(소유자 결정 2026-12-25, ADR-0584) */
export const productionYouthHarmful = () => new ProblemError({ type: 'production-youth-harmful' });
export const productionSuspended = () => new ProblemError({ type: 'production-suspended' });
/** 관제가 내린 적이 없는 그림은 되돌릴 것이 없다(ADR-0582 결정 6) */
export const productionImageNotTakenDown = () => new ProblemError({ type: 'production-image-not-taken-down' });
export const productionApprovedNotDeletable = () => new ProblemError({ type: 'production-approved-not-deletable' });
/** 지우기 전에 파트너가 먼저 정리할 것(ADR-0696) */
export type DeleteBlocker = 'LAST_ROUND' | 'SALE_POLICY' | 'LINKED_PRODUCTS' | 'ELIGIBILITY_LISTS';
export const productionDeleteBlocked = (reason: DeleteBlocker) => new ProblemError({ type: 'production-delete-blocked', extensions: { reason } });
export const wishLimit = () => new ProblemError({ type: 'wish-limit' });
export const invalidWishCursor = (detail: string) => new ProblemError({ type: 'invalid-query', detail });

function suggestion(eventIndex: number, at?: Date): Record<string, unknown> {
  return at ? { eventIndex, suggestedOpenAt: at.toISOString() } : { eventIndex };
}

// 공연 이미지·좌석맵 가져오기(ADR-0257). 제목은 계약 목록과 같다
export const imageTooLarge = () => new ProblemError({ type: 'image-too-large' });
export const imageTypeUnsupported = () => new ProblemError({ type: 'image-type-unsupported' });
export const imageLimitExceeded = () => new ProblemError({ type: 'image-limit-exceeded' });
export const imageSpecInvalid = (reason: 'PIXEL_LIMIT' | 'POSTER_SPEC' | 'DETAIL_SPEC' | 'MALWARE' | 'ALT_INVALID') =>
  new ProblemError({ type: 'image-spec-invalid', extensions: { reason } });
export const imageProcessingUnavailable = (retryAfterSeconds: number) => new ProblemError({ type: 'image-processing-unavailable', retryAfterSeconds });
/** 이 환경에서 아직 열지 않은 기능(D25-6). 기다려도 열리지 않으므로 Retry-After를 싣지 않는다.
 * 409인 까닭: 게이트웨이와 메시가 연속 5xx를 내는 파드를 빼므로(guidelines §8), 멀쩡한 파드가 빠지지 않게 5xx를 쓰지 않는다 */
export const featureOff = () => new ProblemError({ type: 'feature-off' });
export const posterNotDeletable = () => new ProblemError({ type: 'poster-not-deletable' });
export const preconditionFailed = () => new ProblemError({ type: 'precondition-failed' });
export const preconditionRequired = () => new ProblemError({ type: 'precondition-required' });
export const seatmapImportTooLarge = () => new ProblemError({ type: 'seatmap-import-too-large' });
export const seatmapImportRejected = (code: string) => new ProblemError({ type: 'seatmap-import-rejected', detail: code, extensions: { code } });
/** 작업 스레드의 줄이 찼다(ADR-0622) */
export const cpuTaskBusy = () => new ProblemError({ type: 'server-busy', retryAfterSeconds: 10 });
export const saleEligibilityReadFailed = () => new ProblemError({ type: 'dependency-unavailable', detail: '명단 파일을 끝까지 읽지 못했습니다', retryAfterSeconds: 10 });
export const seatmapWorkerUnavailable = () => new ProblemError({ type: 'seatmap-worker-unavailable', retryAfterSeconds: 10 });

// 공연용 배치본 저장(ADR-0260). 제목은 계약 목록과 같다
export const seatmapInvalid = (errors: { line: number; field: string; code: string }[]) =>
  new ProblemError({ type: 'seatmap-invalid', extensions: { result: { ok: false, errors, warnings: [] } } });
export const seatmapGeometryLocked = () => new ProblemError({ type: 'seatmap-geometry-locked' });
export const seatmapReplaceRequired = (existingSeatCount: number) =>
  new ProblemError({ type: 'seatmap-replace-required', extensions: { existingSeatCount } });
/** 도메인의 판매 승인 오류를 openapi problem type으로 바꾼다(도메인 층은 플랫폼 형을 모른다). 다른 오류는 그대로 돌려준다 */
export const saleReviewProblem = (err: unknown): unknown => {
  if (err instanceof SellerProfileProblem) return ProblemError.from(err);
  return err instanceof SaleReviewProblem ? ProblemError.from(err) : err;
};
/** 회차 입장 정책을 바꾸지 못하는 까닭: 구매자에게 불리한 변경, 입장이 시작된 뒤(ADR-0536) */
export type EntryPolicyLock = 'UNFAVORABLE' | 'ENTRY_STARTED';
export const entryPolicyLocked = (reason: EntryPolicyLock) => new ProblemError({ type: 'sale-setting-locked', extensions: { reason } });
export const saleSettingLocked = () => new ProblemError({ type: 'sale-setting-locked' });
export const seatmapPublishUnavailable = (retryAfterSeconds: number) => new ProblemError({ type: 'seatmap-publish-unavailable', retryAfterSeconds });

// 판매 정책 규칙·판매 자격 명단(ADR-0261). 제목은 계약 목록과 같다
export const salePolicyInvalid = (errors: { rule: number; path: string; code: string }[]) =>
  new ProblemError({ type: 'sale-policy-invalid', extensions: { errors: errors.slice(0, 50) } });
/** 계정마다 둘 수 있는 임시저장 수를 넘었다(ADR-0607 결정 3) */
export const partnerDraftLimit = () => new ProblemError({ type: 'partner-draft-limit' });
export const saleEligibilityListLimit = () => new ProblemError({ type: 'sale-eligibility-list-limit' });
export const saleEligibilityListLocked = () => new ProblemError({ type: 'sale-eligibility-list-locked' });
export const saleEligibilityUploadRejected = (reason: string) => new ProblemError({ type: 'sale-eligibility-upload-rejected', detail: reason });
export const saleEligibilityUploadLimited = (retryAfterSeconds: number) =>
  new ProblemError({ type: 'sale-eligibility-upload-limited', retryAfterSeconds });
export const saleEligibilityUploadTooLarge = () => new ProblemError({ type: 'sale-eligibility-upload-too-large' });
export const memberCodeLookupUnavailable = (retryAfterSeconds: number) => new ProblemError({ type: 'member-code-lookup-unavailable', retryAfterSeconds });
