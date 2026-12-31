// SCR-021 등록 정보 수정에서 읽은 공연을 보이는 값(openapi GET /v1/partner/productions/{productionId}, d5 §6.4).
// 순수 함수만 둔다. 고친 값을 견주고 저장하는 규칙은 edit-draft.ts가 맡는다.
// 목업 공연은 지금 보드(?state= 미리보기)에만 쓰고, 소문자 UUID 실제 공연은 서버 값을 그린다.
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { kstStamp, kstTimeBeside } from '../../../shared/lib/kst.ts';
import type { SaleReview } from '../../../shared/lib/sale-review.ts';

const PRODUCTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type EditMode = 'live' | 'preview';

/** 실제 공연(소문자 UUID)이고 ?state=가 없을 때만 API로 간다. 목업 ID·미리보기 상태는 지금 보드를 그린다(공연 개요와 같은 규칙). */
export function editModeOf(productionId: string, state: string | undefined): EditMode {
  return PRODUCTION_ID.test(productionId) && state === undefined ? 'live' : 'preview';
}

/** 승인 이력으로 재승인 대기·변경 반려를 가른다(ADR-0198 결정 3). */
export function reviewOf(detail: Pick<PartnerProductionOverview, 'saleReview' | 'hasApprovalHistory'>): SaleReview {
  if (detail.saleReview === 'SUBMITTED' && detail.hasApprovalHistory) return 'RESUBMITTED';
  if (detail.saleReview === 'REJECTED' && detail.hasApprovalHistory) return 'CHANGE_REJECTED';
  return detail.saleReview;
}

const SUSPENSION_TEXT: Record<string, string> = {
  SELLER_IDENTITY: '판매자 신원 확인 필요',
  LEGAL_REQUEST: '법적 요청',
  FRAUD_SUSPECTED: '부정 판매 의심',
  OTHER: '기타',
};

export function suspensionText(code: string | null | undefined): string {
  return code ? (SUSPENSION_TEXT[code] ?? '판매가 중지되었습니다') : '';
}

export interface EditHeader {
  id: string;
  name: string;
  review: SaleReview;
  firstOpenAt: string | null;
}

/** 실제 등록 값으로 만드는 머리. 목업 공연 객체를 빌리지 않고 화면이 쓰는 네 값만 고른다. */
export function headerOf(detail: PartnerProductionOverview): EditHeader {
  const first = detail.events[0];
  return {
    id: detail.productionId,
    name: detail.title,
    review: reviewOf(detail),
    firstOpenAt: first ? kstStamp(first.openAt) : null,
  };
}

const EVENT_STATUS: Record<string, string> = { SCHEDULED: '예정', CANCELLED: '취소됨', POSTPONED: '연기됨' };
const EVENT_SALE: Record<string, string> = {
  UPCOMING: '오픈 예정',
  ON_SALE: '판매 중',
  ALL_HELD: '일시 매진',
  SOLD_OUT: '매진',
  ENDED: '판매 종료',
};

export interface EditRoundRow {
  eventId: string;
  version: number;
  pending: boolean;
  startsText: string;
  doorsText: string;
  endsText: string;
  openText: string;
  lobbyText: string;
  limitText: string;
  statusText: string;
  saleText: string;
  rateText: string;
}

/** 회차 표의 값. 바뀐 칸은 서버가 준 version을 함께 보여 If-Match의 근거를 남긴다. */
export function roundRowsOf(detail: Pick<PartnerProductionOverview, 'events'>): EditRoundRow[] {
  return detail.events.map((e) => ({
    eventId: e.eventId,
    version: e.version,
    pending: e.pending,
    startsText: kstStamp(e.startsAt),
    doorsText: kstTimeBeside(e.entryOpensAt, e.startsAt),
    endsText: kstTimeBeside(e.endsAt, e.startsAt),
    openText: kstStamp(e.openAt),
    lobbyText: e.lobbyMinutes === undefined ? '—' : `${e.lobbyMinutes}분`,
    limitText: e.perPersonLimit === undefined ? '—' : `${e.perPersonLimit}매`,
    statusText: EVENT_STATUS[e.status] ?? e.status,
    saleText: e.saleStatus ? (EVENT_SALE[e.saleStatus] ?? e.saleStatus) : '—',
    rateText: e.soldPercent === null || e.soldPercent === undefined ? '—' : `${e.soldPercent}%`,
  }));
}

export function placeText(detail: Pick<PartnerProductionOverview, 'place' | 'requestedPlace'>): string {
  if (detail.place) return detail.place.name;
  if (detail.requestedPlace) return `요청: ${detail.requestedPlace.name} (${detail.requestedPlace.address})`;
  return '공연장 미정';
}

/** 서버의 pendingRevisionFields가 쓰는 이름과 화면 이름 */
const PENDING_FIELD_TEXT: ReadonlyMap<string, string> = new Map([
  ['addedEvents', '더한 회차'],
  ['eventChanges', '회차 일정·설정'],
  ['salePolicy', '판매 정책'],
]);

/** 재승인을 기다리는 항목. 모르는 이름은 코드 이름을 보이지 않으려고 뺀다 */
export function pendingFieldsText(detail: Pick<PartnerProductionOverview, 'pendingRevisionFields'>): string {
  return (detail.pendingRevisionFields ?? []).flatMap((field) => PENDING_FIELD_TEXT.get(field) ?? []).join(', ');
}

export type EditProblemKind = 'notfound' | 'login' | 'forbidden' | 'locked' | 'error';

export interface EditProblem {
  kind: EditProblemKind;
  text: string;
  traceId?: string;
}

const NOT_FOUND_TEXT = '없는 공연이거나 다른 파트너의 공연입니다.';
const LOGIN_TEXT = '로그인이 필요합니다. 다시 로그인한 뒤 시도해 주세요.';
const FORBIDDEN_TEXT = '이 공연의 등록 정보를 볼 권한이 없습니다.';
const LOCKED_TEXT = '판매가 중지된 공연이라 등록 정보를 고칠 수 없습니다.';
const ERROR_TEXT = '공연 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.';

/** ApiError(또는 같은 모양)를 화면 갈래로 바꾼다. 서버 title·detail은 쓰지 않고 5xx만 traceId를 남긴다(frontend §4.1). */
export function problemOf(value: unknown): EditProblem {
  const e = (typeof value === 'object' && value !== null ? value : {}) as { status?: unknown; type?: unknown; traceId?: unknown };
  const status = typeof e.status === 'number' ? e.status : 0;
  const traceId = status >= 500 && typeof e.traceId === 'string' && e.traceId ? e.traceId : undefined;
  const withTrace = (p: EditProblem): EditProblem => (traceId ? { ...p, traceId } : p);
  if (status === 404) return withTrace({ kind: 'notfound', text: NOT_FOUND_TEXT });
  if (status === 401) return withTrace({ kind: 'login', text: LOGIN_TEXT });
  if (status === 403) return withTrace({ kind: 'forbidden', text: FORBIDDEN_TEXT });
  if (status === 409) return withTrace({ kind: 'locked', text: LOCKED_TEXT });
  return withTrace({ kind: 'error', text: ERROR_TEXT });
}
