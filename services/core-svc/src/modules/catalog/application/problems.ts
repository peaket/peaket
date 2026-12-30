// 유스케이스 층: 이 모듈이 내는 이름 붙은 오류(openapi x-peaket-problem-types와 같은 status·title).
import { ProblemError } from '@peaket/platform';
import { SaleReviewProblem } from '../domain/sale-review.js';
import { SellerProfileProblem } from '../domain/seller-profile.js';

export const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
/** 공연은 있는데 좌석맵을 아직 만들지 않았다. 없는 공연과 이름으로 가른다(ADR-0617) */
export const seatmapNotCreated = () => new ProblemError({ type: 'seatmap-not-created', status: 404, title: '아직 만든 좌석맵이 없습니다' });
export const eventSuspended = () => new ProblemError({ type: 'event-suspended', status: 410, title: '판매가 중지된 공연입니다' });
export const eventScheduleInvalid = (eventIndex: number) =>
  new ProblemError({ type: 'event-schedule-invalid', status: 422, title: '회차 일정이 맞지 않습니다', extensions: { eventIndex } });
export const queueOrderInvalid = (eventIndex: number) =>
  new ProblemError({ type: 'queue-order-invalid', status: 422, title: '로비 셔플과 오픈 직후 묶음을 둘 다 끌 수는 없습니다', extensions: { eventIndex } });
export const openMaintenanceWindow = (eventIndex: number, suggestedOpenAt?: Date) =>
  new ProblemError({ type: 'open-maintenance-window', status: 409, title: '정비 시간에는 오픈할 수 없습니다', extensions: suggestion(eventIndex, suggestedOpenAt) });
export const openTooClose = (eventIndex: number, suggestedOpenAt?: Date) =>
  new ProblemError({ type: 'open-too-close', status: 409, title: '다른 공연과 오픈 시각이 5분 안입니다', extensions: suggestion(eventIndex, suggestedOpenAt) });
export const partnerAdminRequired = () => new ProblemError({ type: 'partner-admin-required', status: 403, title: '파트너 관리자만 할 수 있습니다' });
/** 청소년 유해 공연은 받지 않는다(소유자 결정 2026-12-25, ADR-0584) */
export const productionYouthHarmful = () => new ProblemError({ type: 'production-youth-harmful', status: 422, title: '청소년 유해 공연은 등록할 수 없습니다' });
export const productionSuspended = () => new ProblemError({ type: 'production-suspended', status: 409, title: '판매 중지 중에는 바꿀 수 없습니다' });
/** 관제가 내린 적이 없는 그림은 되돌릴 것이 없다(ADR-0582 결정 6) */
export const productionImageNotTakenDown = () => new ProblemError({ type: 'production-image-not-taken-down', status: 409, title: '내린 적이 없는 그림은 되돌릴 수 없습니다' });
export const productionApprovedNotDeletable = () => new ProblemError({ type: 'production-approved-not-deletable', status: 409, title: '판매 승인을 받은 적이 있어 지울 수 없습니다' });
/** 지우기 전에 파트너가 먼저 정리할 것(ADR-0696) */
export type DeleteBlocker = 'LAST_ROUND' | 'SALE_POLICY' | 'LINKED_PRODUCTS' | 'ELIGIBILITY_LISTS';
export const productionDeleteBlocked = (reason: DeleteBlocker) => new ProblemError({ type: 'production-delete-blocked', status: 409, title: '먼저 정리할 것이 있어 지울 수 없습니다', extensions: { reason } });
export const wishLimit = () => new ProblemError({ type: 'wish-limit', status: 422, title: '찜 수를 넘었습니다' });
export const invalidWishCursor = (detail: string) => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail });

function suggestion(eventIndex: number, at?: Date): Record<string, unknown> {
  return at ? { eventIndex, suggestedOpenAt: at.toISOString() } : { eventIndex };
}

// 공연 이미지·좌석맵 가져오기(ADR-0257). 제목은 계약 목록과 같다
export const imageTooLarge = () => new ProblemError({ type: 'image-too-large', status: 413, title: '한 장에 10MB까지 올릴 수 있습니다' });
export const imageTypeUnsupported = () => new ProblemError({ type: 'image-type-unsupported', status: 415, title: 'JPEG, PNG, WebP 이미지만 올릴 수 있습니다' });
export const imageLimitExceeded = () => new ProblemError({ type: 'image-limit-exceeded', status: 409, title: '포스터 1장과 상세 이미지 10장까지 올릴 수 있습니다' });
export const imageSpecInvalid = (reason: 'PIXEL_LIMIT' | 'POSTER_SPEC' | 'DETAIL_SPEC' | 'MALWARE' | 'ALT_INVALID') =>
  new ProblemError({ type: 'image-spec-invalid', status: 422, title: '이미지 기준에 맞지 않습니다', extensions: { reason } });
export const imageProcessingUnavailable = (retryAfterSeconds: number) => new ProblemError({ type: 'image-processing-unavailable', status: 503, title: '이미지를 잠시 확인할 수 없습니다', retryAfterSeconds });
/** 이 환경에서 아직 열지 않은 기능(D25-6). 기다려도 열리지 않으므로 Retry-After를 싣지 않는다.
 * 409인 까닭: 게이트웨이와 메시가 연속 5xx를 내는 파드를 빼므로(guidelines §8), 멀쩡한 파드가 빠지지 않게 5xx를 쓰지 않는다 */
export const featureOff = () => new ProblemError({ type: 'feature-off', status: 409, title: '아직 열지 않은 기능입니다' });
export const posterNotDeletable = () => new ProblemError({ type: 'poster-not-deletable', status: 409, title: '포스터는 지우지 않고 바꿉니다' });
export const preconditionFailed = () => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
export const preconditionRequired = () => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
export const seatmapImportTooLarge = () => new ProblemError({ type: 'seatmap-import-too-large', status: 413, title: '좌석맵 파일은 10MB까지 올릴 수 있습니다' });
export const seatmapImportRejected = (code: string) => new ProblemError({ type: 'seatmap-import-rejected', status: 422, title: '좌석맵 파일을 읽지 않았습니다', detail: code, extensions: { code } });
/** 작업 스레드의 줄이 찼다(ADR-0622) */
export const cpuTaskBusy = () => new ProblemError({ type: 'server-busy', status: 429, title: '요청이 많아 잠시 처리하지 못했습니다', retryAfterSeconds: 10 });
export const saleEligibilityReadFailed = () => new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail: '명단 파일을 끝까지 읽지 못했습니다', retryAfterSeconds: 10 });
export const seatmapWorkerUnavailable = () => new ProblemError({ type: 'seatmap-worker-unavailable', status: 503, title: '좌석맵 파일을 잠시 확인할 수 없습니다', retryAfterSeconds: 10 });

// 공연용 배치본 저장(ADR-0260). 제목은 계약 목록과 같다
export const seatmapInvalid = (errors: { line: number; field: string; code: string }[]) =>
  new ProblemError({ type: 'seatmap-invalid', status: 422, title: '좌석맵에 고칠 곳이 있습니다', extensions: { result: { ok: false, errors, warnings: [] } } });
export const seatmapGeometryLocked = () => new ProblemError({ type: 'seatmap-geometry-locked', status: 409, title: '판매가 시작되어 좌석 배치는 바꿀 수 없습니다' });
export const seatmapReplaceRequired = (existingSeatCount: number) =>
  new ProblemError({ type: 'seatmap-replace-required', status: 409, title: '좌석이 있는 좌석맵은 바꾸기로만 가져올 수 있습니다', extensions: { existingSeatCount } });
/** 도메인의 판매 승인 오류를 openapi problem type으로 바꾼다(도메인 층은 플랫폼 형을 모른다). 다른 오류는 그대로 돌려준다 */
export const saleReviewProblem = (err: unknown): unknown => {
  if (err instanceof SellerProfileProblem) return new ProblemError({ type: err.type, status: err.status, title: err.title, ...(err.detail !== undefined ? { detail: err.detail } : {}) });
  return err instanceof SaleReviewProblem ? new ProblemError({ type: err.type, status: err.status, title: err.title, ...(err.extensions !== undefined ? { extensions: err.extensions } : {}) }) : err;
};
/** 회차 입장 정책을 바꾸지 못하는 까닭: 구매자에게 불리한 변경, 입장이 시작된 뒤(ADR-0536) */
export type EntryPolicyLock = 'UNFAVORABLE' | 'ENTRY_STARTED';
export const entryPolicyLocked = (reason: EntryPolicyLock) => new ProblemError({ type: 'sale-setting-locked', status: 409, title: '지금은 바꿀 수 없는 항목입니다', extensions: { reason } });
export const saleSettingLocked = () => new ProblemError({ type: 'sale-setting-locked', status: 409, title: '지금은 바꿀 수 없는 항목입니다' });
export const seatmapPublishUnavailable = (retryAfterSeconds: number) => new ProblemError({ type: 'seatmap-publish-unavailable', status: 503, title: '좌석맵 파일을 잠시 게시할 수 없습니다', retryAfterSeconds });

// 판매 정책 규칙·판매 자격 명단(ADR-0261). 제목은 계약 목록과 같다
export const salePolicyInvalid = (errors: { rule: number; path: string; code: string }[]) =>
  new ProblemError({ type: 'sale-policy-invalid', status: 422, title: '판매 정책 규칙에 고칠 곳이 있습니다', extensions: { errors: errors.slice(0, 50) } });
/** 계정마다 둘 수 있는 임시저장 수를 넘었다(ADR-0607 결정 3) */
export const partnerDraftLimit = () => new ProblemError({ type: 'partner-draft-limit', status: 409, title: '임시저장은 20개까지 둘 수 있습니다' });
export const saleEligibilityListLimit = () => new ProblemError({ type: 'sale-eligibility-list-limit', status: 409, title: '판매 자격 명단은 공연마다 10개까지 둘 수 있습니다' });
export const saleEligibilityListLocked = () => new ProblemError({ type: 'sale-eligibility-list-locked', status: 409, title: '판매 자격 명단이 잠겨 바꿀 수 없습니다' });
export const saleEligibilityUploadRejected = (reason: string) => new ProblemError({ type: 'sale-eligibility-upload-rejected', status: 422, title: '명단 파일을 읽지 않았습니다', detail: reason });
export const saleEligibilityUploadLimited = (retryAfterSeconds: number) =>
  new ProblemError({ type: 'sale-eligibility-upload-limited', status: 429, title: '명단을 너무 자주 올렸습니다. 잠시 뒤 다시 올려 주세요', retryAfterSeconds });
export const saleEligibilityUploadTooLarge = () => new ProblemError({ type: 'sale-eligibility-upload-too-large', status: 413, title: '명단 파일은 8MB까지 올릴 수 있습니다' });
export const memberCodeLookupUnavailable = (retryAfterSeconds: number) => new ProblemError({ type: 'member-code-lookup-unavailable', status: 503, title: '회원 코드를 잠시 확인할 수 없습니다', retryAfterSeconds });
