// SCR-021 등록 정보 수정의 실제 API 값(openapi GET /v1/partner/productions/{productionId}, d5 §6.4).
// 순수 함수만 둔다. 실행부(partnerApi)는 부르는 쪽(LiveEditProduction)이 가져온다.
// 목업 공연은 지금 보드(?state= 미리보기)에만 쓰고, 소문자 UUID 실제 공연은 서버 값을 그린다.
import type { PartnerProductionOverview, PartnerProductionUpdateBody, ProductionGenre } from '@/shared/api/partner-live';
import { kstStamp, kstTime } from '../../../shared/lib/kst.ts';
import { PLACE_INCOMPLETE_TEXT } from './form.ts';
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
    doorsText: kstTime(e.entryOpensAt),
    endsText: kstTime(e.endsAt),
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

/* ---------- 저장(SCR-021 1단계 칸, openapi PartnerProductionUpdate) ---------- */

/** 계약 Genre 열거(openapi Genre). 위저드의 장르 목록과 같은 값이다 */
export const GENRE_OPTIONS = ['콘서트', '뮤지컬', '연극', '클래식', '페스티벌', '팬미팅', '기타'] as const;

/** 계약 PartnerProductionUpdate의 길이·개수 상한. 화면의 maxLength·개수 안내도 이 값을 쓴다 */
export const EDIT_LIMITS = {
  title: 100,
  ageRating: 30,
  runningMinutes: { min: 1, max: 1440 },
  artists: 20,
  artistName: 100,
  aliases: 5,
  alias: 100,
  placeName: 100,
  placeAddress: 200,
} as const;

/** PostgreSQL이 받지 못하는 글자(NUL, 짝이 깨진 서로게이트, ADR-0244) */
const UNSTORABLE = /\u0000|\p{Cs}/u;

const isGenre = (value: string): value is ProductionGenre => (GENRE_OPTIONS as readonly string[]).includes(value);

export interface EditPlacePicked {
  kind: 'picked';
  id: string;
  name: string;
}

export interface EditPlaceNew {
  kind: 'new';
  name: string;
  address: string;
}

export type EditPlace = EditPlacePicked | EditPlaceNew;

/** artistId가 없으면 새 이름 요청이다(등록 위저드와 같은 규칙) */
export interface EditArtist {
  artistId?: string;
  name: string;
}

/** 등록 정보 수정 폼의 값. 이미지와 회차 시각은 같은 화면의 다른 부품이 따로 저장하고, 좌석맵·판매 정책은 다른 화면이 맡는다(ADR-0198 결정 1, ADR-0507 결정 4) */
export interface EditDraft {
  title: string;
  genre: string;
  ageRating: string;
  runningMinutes: string;
  place: EditPlace | null;
  artists: EditArtist[];
  aliases: string[];
}

export type EditField = 'title' | 'genre' | 'ageRating' | 'runningMinutes' | 'place' | 'artists' | 'aliases' | 'form';

export interface EditFieldError {
  field: EditField;
  message: string;
}

/** 오류를 보일 칸의 요소 id. 폼 전체 오류(form)는 칸이 없다 */
export function editFieldId(field: EditField): string | undefined {
  return field === 'form' ? undefined : `e-${field}`;
}

/** GET 응답 → 처음 폼 값. 새 공연장 요청은 새 공연장 칸으로 옮긴다 */
export function draftOf(
  detail: Pick<PartnerProductionOverview, 'title' | 'genre' | 'ageRating' | 'runningMinutes' | 'place' | 'requestedPlace' | 'artists' | 'aliases'>,
): EditDraft {
  let place: EditPlace | null = null;
  if (detail.place) place = { kind: 'picked', id: detail.place.placeId, name: detail.place.name };
  else if (detail.requestedPlace) place = { kind: 'new', name: detail.requestedPlace.name, address: detail.requestedPlace.address };
  return {
    title: detail.title,
    genre: detail.genre,
    ageRating: detail.ageRating ?? '',
    runningMinutes: detail.runningMinutes === null || detail.runningMinutes === undefined ? '' : String(detail.runningMinutes),
    place,
    artists: detail.artists.map((a) => (a.artistId ? { artistId: a.artistId, name: a.name } : { name: a.name })),
    aliases: [...detail.aliases],
  };
}

function samePlace(a: EditPlace | null, b: EditPlace | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === 'picked' && b.kind === 'picked') return a.id === b.id;
  if (a.kind === 'new' && b.kind === 'new') return a.name.trim() === b.name.trim() && a.address.trim() === b.address.trim();
  return false;
}

function sameArtists(a: readonly EditArtist[], b: readonly EditArtist[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i]!;
    // 한쪽이라도 artistId가 있으면 ID로 견준다(고른 아티스트의 표시 이름은 서버가 정한다)
    if (x.artistId !== undefined || y.artistId !== undefined) return x.artistId === y.artistId;
    return x.name.trim() === y.name.trim();
  });
}

function sameAliases(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x.trim() === b[i]!.trim());
}

/** 바뀐 칸만 계약 본문으로 만든다(닫힌 객체). 같은 값만 있으면 빈 본문이다 */
export function changedFields(original: EditDraft, draft: EditDraft): { body: PartnerProductionUpdateBody; fields: EditField[] } {
  const body: PartnerProductionUpdateBody = {};
  const fields: EditField[] = [];
  const title = draft.title.trim();
  if (title !== original.title.trim()) {
    body.title = title;
    fields.push('title');
  }
  if (draft.genre !== original.genre && isGenre(draft.genre)) {
    body.genre = draft.genre;
    fields.push('genre');
  }
  const ageRating = draft.ageRating.trim();
  if (ageRating !== original.ageRating.trim()) {
    body.ageRating = ageRating === '' ? null : ageRating;
    fields.push('ageRating');
  }
  const runningMinutes = draft.runningMinutes.trim();
  if (runningMinutes !== original.runningMinutes.trim()) {
    body.runningMinutes = runningMinutes === '' ? null : Number(runningMinutes);
    fields.push('runningMinutes');
  }
  if (!samePlace(original.place, draft.place)) {
    if (draft.place?.kind === 'picked') body.placeId = draft.place.id;
    else if (draft.place?.kind === 'new') body.newPlace = { name: draft.place.name.trim(), address: draft.place.address.trim() };
    fields.push('place');
  }
  if (!sameArtists(original.artists, draft.artists)) {
    body.artists = draft.artists.map((a) => (a.artistId ? { artistId: a.artistId } : { name: a.name.trim() }));
    fields.push('artists');
  }
  if (!sameAliases(original.aliases, draft.aliases)) {
    body.aliases = draft.aliases.map((a) => a.trim());
    fields.push('aliases');
  }
  return { body, fields };
}

function textIssue(value: string, label: string, max: number): string | null {
  if (UNSTORABLE.test(value)) return `${label}에 저장할 수 없는 글자가 있습니다`;
  return value.trim().length > max ? `${label}은(는) ${max.toLocaleString('en-US')}자까지 적을 수 있습니다` : null;
}

/** 계약과 화면 규칙(1단계)으로 저장 전에 본다. 관람 연령·러닝타임은 계약이 null을 받아 비워도 된다 */
export function validateEditDraft(draft: EditDraft, opts: { placeLocked: boolean }): EditFieldError[] {
  const errors: EditFieldError[] = [];
  const add = (field: EditField, message: string) => errors.push({ field, message });
  const title = draft.title.trim();
  if (title === '') add('title', '공연명을 입력해 주세요');
  else {
    const issue = textIssue(title, '공연명', EDIT_LIMITS.title);
    if (issue) add('title', issue);
  }
  if (!isGenre(draft.genre)) add('genre', '장르를 골라 주세요');
  const ageRating = draft.ageRating.trim();
  if (ageRating !== '') {
    const issue = textIssue(ageRating, '관람 연령', EDIT_LIMITS.ageRating);
    if (issue) add('ageRating', issue);
  }
  const runningMinutes = draft.runningMinutes.trim();
  if (runningMinutes !== '') {
    const minutes = Number(runningMinutes);
    if (!/^[1-9]\d*$/.test(runningMinutes) || minutes < EDIT_LIMITS.runningMinutes.min || minutes > EDIT_LIMITS.runningMinutes.max) {
      add('runningMinutes', '러닝타임은 1~1,440분 사이의 정수로 적어 주세요');
    }
  }
  if (!opts.placeLocked) {
    if (draft.place === null) add('place', '공연장을 찾아 고르거나 직접 입력해 주세요');
    else if (draft.place.kind === 'new') {
      const name = draft.place.name.trim();
      const address = draft.place.address.trim();
      if (name === '' || address === '') add('place', PLACE_INCOMPLETE_TEXT);
      else {
        const issue = textIssue(name, '공연장 이름', EDIT_LIMITS.placeName) ?? textIssue(address, '공연장 주소', EDIT_LIMITS.placeAddress);
        if (issue) add('place', issue);
      }
    }
  }
  if (draft.artists.length === 0) add('artists', '아티스트를 한 명 이상 더해 주세요');
  else if (draft.artists.length > EDIT_LIMITS.artists) add('artists', `아티스트는 ${EDIT_LIMITS.artists}명까지 더할 수 있습니다`);
  else {
    const ids = draft.artists.flatMap((a) => (a.artistId ? [a.artistId] : []));
    if (new Set(ids).size !== ids.length) add('artists', '같은 아티스트를 두 번 더할 수 없습니다');
    else if (draft.artists.some((a) => !a.artistId && a.name.trim() === '')) add('artists', '아티스트 이름을 입력해 주세요');
    else {
      const issue = draft.artists.flatMap((a) => (a.artistId ? [] : [textIssue(a.name, '아티스트 이름', EDIT_LIMITS.artistName)])).find(Boolean);
      if (issue) add('artists', issue);
    }
  }
  if (draft.aliases.length > EDIT_LIMITS.aliases) add('aliases', `다른 이름은 ${EDIT_LIMITS.aliases}개까지 적을 수 있습니다`);
  else if (draft.aliases.some((a) => a.trim() === '')) add('aliases', '다른 이름을 입력해 주세요');
  else if (new Set(draft.aliases.map((a) => a.trim())).size !== draft.aliases.length) add('aliases', '같은 이름을 두 번 적을 수 없습니다');
  else {
    const issue = draft.aliases.map((a) => textIssue(a, '다른 이름', EDIT_LIMITS.alias)).find(Boolean);
    if (issue) add('aliases', issue);
  }
  return errors;
}

/**
 * 저장의 If-Match. GET이 준 강한 ETag("N")를 그대로 쓰고, 없으면 같은 판인 본문 version으로 만든다.
 * (지금 GET 처리기는 ETag를 싣지 않아 version으로 대신한다. 서버가 ETag를 싣기 시작하면 그 값이 이긴다.)
 */
export function ifMatchOf(etag: string | null, version: number): string {
  const strong = etag?.trim();
  return strong !== undefined && /^"\d{1,9}"$/.test(strong) ? strong : `"${version}"`;
}

export type EditSaveProblemKind =
  | 'precondition'
  | 'reload'
  | 'place-locked'
  | 'suspended'
  | 'conflict'
  | 'validation'
  | 'login'
  | 'forbidden'
  | 'notfound'
  | 'server'
  | 'unknown';

export interface EditSaveProblem {
  kind: EditSaveProblemKind;
  text: string;
  /** 5xx만 남긴다(문의 번호) */
  traceId?: string;
  /** 화면이 서버에서 다시 읽어야 하는가 */
  reload: boolean;
  /** 이 칸들에 오류를 표시한다(폼 전체면 form) */
  fields: EditField[];
}

/** 저장 실패를 화면 갈래로 바꾼다. 서버 title·detail 원문은 보이지 않는다 */
export function saveProblemOf(value: unknown, changed: readonly EditField[] = []): EditSaveProblem {
  const e = (typeof value === 'object' && value !== null ? value : {}) as { status?: unknown; type?: unknown; traceId?: unknown };
  const status = typeof e.status === 'number' ? e.status : 0;
  const type = typeof e.type === 'string' ? e.type : undefined;
  const traceId = status >= 500 && typeof e.traceId === 'string' && e.traceId ? e.traceId : undefined;
  const withTrace = (p: EditSaveProblem): EditSaveProblem => (traceId ? { ...p, traceId } : p);
  if (status === 412) return withTrace({ kind: 'precondition', text: '다른 사람이 먼저 저장했습니다. 다시 불러온 뒤 저장해 주세요.', reload: true, fields: [] });
  if (status === 428) return withTrace({ kind: 'reload', text: '지금 내용의 판(If-Match)을 보내지 못했습니다. 다시 불러온 뒤 저장해 주세요.', reload: true, fields: [] });
  if (status === 409) {
    if (type === 'sale-setting-locked') {
      return withTrace({ kind: 'place-locked', text: '판매 승인 기록이 있는 공연은 공연장을 바꿀 수 없습니다. 공연장을 되돌린 뒤 나머지 칸만 저장해 주세요.', reload: false, fields: ['place'] });
    }
    if (type === 'production-suspended') return withTrace({ kind: 'suspended', text: '판매가 중지된 공연은 저장할 수 없습니다. 파트너 지원에 문의해 주세요.', reload: true, fields: [] });
    return withTrace({ kind: 'conflict', text: '지금 상태에서는 저장할 수 없습니다. 다시 불러온 뒤 시도해 주세요.', reload: true, fields: [] });
  }
  if (status === 400) {
    return withTrace({ kind: 'validation', text: '입력한 값을 서버가 받아들이지 않았습니다. 표시된 칸을 고친 뒤 다시 저장해 주세요.', reload: false, fields: changed.length > 0 ? [...changed] : ['form'] });
  }
  if (status === 401) return withTrace({ kind: 'login', text: '로그인이 필요합니다. 다시 로그인한 뒤 저장해 주세요.', reload: false, fields: [] });
  if (status === 403) return withTrace({ kind: 'forbidden', text: '이 공연의 등록 정보를 고칠 권한이 없습니다.', reload: false, fields: [] });
  if (status === 404) return withTrace({ kind: 'notfound', text: '공연 또는 고른 공연장·아티스트를 찾지 못했습니다. 다시 불러온 뒤 시도해 주세요.', reload: true, fields: [] });
  if (status >= 500) return withTrace({ kind: 'server', text: '서버가 응답하지 못해 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: true, fields: [] });
  return withTrace({ kind: 'unknown', text: '저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false, fields: [] });
}

export function pendingFieldsText(detail: Pick<PartnerProductionOverview, 'pendingRevisionFields'>): string {
  return (detail.pendingRevisionFields ?? []).join(', ');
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
