// SCR-021 등록 정보 수정의 폼 값과 저장(1단계 칸, openapi PATCH /v1/partner/productions/{productionId} PartnerProductionUpdate).
// 순수 함수만 둔다: 처음 폼 값, 바뀐 칸만 담은 본문, 저장 전 검사, If-Match, 저장 실패의 갈래.
import type { PartnerProductionOverview, PartnerProductionUpdateBody, ProductionGenre } from '@/shared/api/partner-live';
import { isAnswerLost } from '../../../shared/api/problem.ts';
import { fromLexical, type PeaketDoc, toLexical } from '../../../features/rich-text/doc.ts';
import { descriptionIssue, PLACE_INCOMPLETE_TEXT } from './form.ts';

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
  producer: 200,
  notice: 1000,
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
  /** 기획사·제작사. 전산망으로 보내는 필수 칸이라 비워 저장하지 못한다 */
  producer: string;
  notice: string;
  /** 공연 설명 구조 문서. 글자가 없으면 null */
  description: PeaketDoc | null;
}

export type EditField = 'title' | 'genre' | 'ageRating' | 'runningMinutes' | 'place' | 'artists' | 'aliases' | 'producer' | 'notice' | 'description' | 'form';

export interface EditFieldError {
  field: EditField;
  message: string;
}

/** 오류를 보일 칸의 요소 id. 폼 전체 오류(form)는 칸이 없다 */
export function editFieldId(field: EditField): string | undefined {
  return field === 'form' ? undefined : `e-${field}`;
}

/** 편집기가 돌려주는 모양으로 맞춘 문서. 서버가 준 문서는 칸의 차례가 달라, 맞추지 않으면 손대지 않은 글도 고친 것으로 보인다 */
function editorDoc(doc: unknown): PeaketDoc | null {
  const state = toLexical(doc);
  return state && fromLexical(state);
}

/** GET 응답 → 처음 폼 값. 새 공연장 요청은 새 공연장 칸으로 옮긴다 */
export function draftOf(
  detail: Pick<PartnerProductionOverview, 'title' | 'genre' | 'ageRating' | 'runningMinutes' | 'place' | 'requestedPlace' | 'artists' | 'aliases' | 'description' | 'kopisFields'>,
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
    producer: detail.kopisFields?.producer ?? '',
    notice: detail.kopisFields?.notice ?? '',
    description: editorDoc(detail.description),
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
  const producer = draft.producer.trim();
  const notice = draft.notice.trim();
  const isProducerChanged = producer !== original.producer.trim();
  const isNoticeChanged = notice !== original.notice.trim();
  if (isProducerChanged || isNoticeChanged) {
    body.kopisFields = { ...(isProducerChanged ? { producer } : {}), ...(isNoticeChanged ? { notice: notice === '' ? null : notice } : {}) };
  }
  if (isProducerChanged) fields.push('producer');
  if (isNoticeChanged) fields.push('notice');
  if (JSON.stringify(original.description) !== JSON.stringify(draft.description)) {
    body.description = draft.description;
    fields.push('description');
  }
  return { body, fields };
}

function textIssue(value: string, label: string, max: number): string | null {
  if (UNSTORABLE.test(value)) return `${label}에 저장할 수 없는 글자가 있습니다`;
  return value.trim().length > max ? `${label}은(는) ${max.toLocaleString('en-US')}자까지 적을 수 있습니다` : null;
}

/** 계약과 화면 규칙(1단계)으로 저장 전에 본다. 관람 연령·러닝타임은 계약이 null을 받아 비워도 된다 */
export function validateEditDraft(draft: EditDraft, { placeLocked, changed = [] }: { placeLocked: boolean; changed?: readonly EditField[] }): EditFieldError[] {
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
  if (!placeLocked) {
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
  // 이 칸이 생기기 전에 등록한 공연은 비어 있을 수 있다. 손대지 않았으면 다른 칸의 저장을 막지 않는다
  if (changed.includes('producer')) {
    const issue = draft.producer.trim() === '' ? '기획사·제작사를 입력해 주세요' : textIssue(draft.producer, '기획사·제작사', EDIT_LIMITS.producer);
    if (issue) add('producer', issue);
  }
  const noticeIssue = textIssue(draft.notice, '안내 사항', EDIT_LIMITS.notice);
  if (noticeIssue) add('notice', noticeIssue);
  const docIssue = draft.description ? descriptionIssue(draft.description) : null;
  if (docIssue) add('description', docIssue);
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
  | 'lost'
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

/** 답을 잃은 저장 뒤의 412. 남의 고침인지 내 저장인지 화면은 모른다 */
export const MAYBE_MINE_TEXT = '앞서 보낸 저장이 들어갔거나 다른 사람이 먼저 저장했습니다. 적은 값은 그대로 있습니다. 저장된 내용을 다시 불러오면 적은 값은 사라집니다.';

/** 저장 실패를 화면 갈래로 바꾼다. 서버 title·detail 원문은 보이지 않는다. wasLost는 앞서 보낸 저장의 답을 잃은 적이 있는가다 */
export function saveProblemOf(value: unknown, changed: readonly EditField[] = [], wasLost = false): EditSaveProblem {
  const e = (typeof value === 'object' && value !== null ? value : {}) as { status?: unknown; type?: unknown; traceId?: unknown };
  const status = typeof e.status === 'number' ? e.status : 0;
  const type = typeof e.type === 'string' ? e.type : undefined;
  const traceId = status >= 500 && typeof e.traceId === 'string' && e.traceId ? e.traceId : undefined;
  const withTrace = (p: EditSaveProblem): EditSaveProblem => (traceId ? { ...p, traceId } : p);
  if (isAnswerLost(value)) return withTrace({ kind: 'lost', text: '답을 받지 못했습니다. 이미 저장됐을 수 있습니다. 적은 값은 그대로 있으니 잠시 뒤 다시 저장해 주세요.', reload: true, fields: [] });
  if (status === 412) return withTrace({ kind: 'precondition', text: wasLost ? MAYBE_MINE_TEXT : '다른 사람이 먼저 저장했습니다. 다시 불러온 뒤 저장해 주세요.', reload: true, fields: [] });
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
  return withTrace({ kind: 'unknown', text: '저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false, fields: [] });
}
