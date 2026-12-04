// 수사기관 자료 원천(core 몫)의 업무 규칙: 관련 게시물(POSTS) = 대상 계정이 쓴 관람 후기 [가정] 행
// (docs/features/control-tower.md §9 '자료 추출·제출 승인', ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/core/v1/authority_data.proto,
// 계획 docs/review/plans/F-03-8-src-b.md §3·§4.2, 공통 규칙 docs/review/plans/F-03-8-src-a.md §3, 감독 결정 T-2).
// 숨기는 결정: 입력 검사 규칙(상한·모양), 기간 [from, to)의 뜻(작성 시각), 행 범위(상태 무관), 키셋 차례와 커서 모양.
// 신고(신고 계정·신고 내용)·운영 조치(조치 사유)·사진은 행에 없다(ADR-0173 결정 6).
// 프레임워크·저장소·계약을 모른다. 저장소는 이 파일의 포트(AuthorityPostStore) 뒤에 붙는다.

/** 한 쪽 최대 행 수 [가정](control-tower §9, proto 머리 주석) */
export const AUTHORITY_PAGE_SIZE = 1000;
/** 셈·뽑기 계정 ID 상한 [가정](proto 머리 주석) */
export const AUTHORITY_MAX_ACCOUNT_IDS = 500;
/** 자료 요청 ID 길이 상한 [가정](F-03-8-src-a 감독 결정 S-5) */
export const AUTHORITY_MAX_REQUEST_ID_LENGTH = 64;
/** 자료 주인 호출 한 번의 DB 문장 시간 상한 [가정](control-tower §9 '자료 주인 호출 한 번 5초') */
export const AUTHORITY_CALL_TIMEOUT_MS = 5_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 커서 글 길이 상한(풀기 전에 자른다). 정상 커서는 100자 안팎이다 */
const MAX_CURSOR_LENGTH = 256;

/** 입력이 규칙 밖이다(INVALID_ARGUMENT). 글은 고정 문구이고 입력 값을 싣지 않는다 */
export class AuthorityInputError extends Error {
  override readonly name = 'AuthorityInputError';
}

/** 저장소 문장이 시간 상한을 넘었다(DEADLINE_EXCEEDED). 원인 오류는 싣지 않는다(글에 값이 섞일 수 있다) */
export class AuthorityReadTimeout extends Error {
  override readonly name = 'AuthorityReadTimeout';
  readonly code = 'STATEMENT_TIMEOUT';
  constructor() {
    super('자료 읽기가 시간 상한을 넘었다');
  }
}

/** 이 서비스가 맡는 항목: 관련 게시물 */
export type AuthorityItem = 'POSTS';

/**
 * 셈·뽑기 범위. 계정 ID 묶음, 작성 시각 기간 [fromUs, toUs)(마이크로초, 없으면 그쪽을 거르지 않음).
 * 상태(VISIBLE·HIDDEN·DELETED)와 상관없이 그 계정이 쓴 후기 전부다(T-2, 지운 후기도 계정 ID가 남아 있으면 남은 본문 그대로)
 */
export interface PostScope {
  readonly item: AuthorityItem;
  readonly accountIds: readonly string[];
  readonly fromUs?: number;
  readonly toUs?: number;
}

/** 키셋 차례(작성 시각 마이크로초, 후기 ID) 오름차순의 한 자리 */
export interface PostKey {
  readonly createdAtUs: number;
  readonly id: string;
}

/** 후기 한 줄의 원천. 시각은 마이크로초(DB 정밀도 그대로) */
export interface PostRecord extends PostKey {
  readonly accountId: string;
  readonly eventId: string;
  readonly body: string;
  readonly status: string;
}

/** 저장소 호출 한 번의 선택지. statementTimeoutMs는 그 호출의 DB 문장 시간 상한이다 */
export interface AuthorityReadOptions {
  readonly statementTimeoutMs: number;
}

/** core DB의 review 표를 읽는 포트(읽기만). 셈과 뽑기는 같은 범위 조건을 쓴다 */
export interface AuthorityPostStore {
  countPosts(scope: PostScope, o: AuthorityReadOptions): Promise<number>;
  /** 범위 안 후기를 키셋 차례로, after 뒤부터 limit개 */
  postsAfter(scope: PostScope, after: PostKey | undefined, limit: number, o: AuthorityReadOptions): Promise<PostRecord[]>;
}

/** 메모리 저장소가 DB와 같은 범위를 쓰도록 내보내는 판정(DB 구현은 같은 뜻을 SQL로 적는다) */
export function inPostScope(r: Pick<PostRecord, 'accountId' | 'createdAtUs'>, scope: PostScope): boolean {
  if (!scope.accountIds.includes(r.accountId)) return false;
  if (scope.fromUs !== undefined && r.createdAtUs < scope.fromUs) return false;
  if (scope.toUs !== undefined && r.createdAtUs >= scope.toUs) return false;
  return true;
}

/** 키셋 차례 비교(작성 시각, 후기 ID). ID는 소문자 UUID라 글자 차례가 DB uuid 차례와 같다 */
export function comparePostKeys(x: PostKey, y: PostKey): number {
  return x.createdAtUs - y.createdAtUs || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
}

// ---- 입력 검사(모두 AuthorityInputError, 공통 규칙 §3.3) ----

export function requestIdOf(v: unknown): string {
  const id = typeof v === 'string' ? v.trim() : '';
  if (id.length < 1 || id.length > AUTHORITY_MAX_REQUEST_ID_LENGTH) throw new AuthorityInputError(`data_request_id는 1~${AUTHORITY_MAX_REQUEST_ID_LENGTH}자여야 한다`);
  return id;
}

/** 계정 ID 묶음: 1~500개, 모두 UUID(소문자로 맞춤), 중복은 하나로(S-5) */
export function accountIdsOf(v: unknown): string[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > AUTHORITY_MAX_ACCOUNT_IDS) throw new AuthorityInputError(`account_ids는 1~${AUTHORITY_MAX_ACCOUNT_IDS}개여야 한다`);
  const ids = new Set<string>();
  for (const raw of v) {
    const id = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!UUID.test(id)) throw new AuthorityInputError('account_ids는 모두 UUID여야 한다');
    ids.add(id);
  }
  return [...ids];
}

/**
 * 범위 검사. 받는 층이 Timestamp를 마이크로초(없음 undefined, 모양이 틀림 NaN)로 옮겨 넘긴다.
 * 기간은 한쪽만 줘도 된다. 시작 = 끝이면 0행이고 오류가 아니다. 시작 > 끝은 오류다
 */
export function postScopeOf(i: { item: AuthorityItem | undefined; accountIds: unknown; fromUs: number | undefined; toUs: number | undefined }): PostScope {
  if (i.item === undefined) throw new AuthorityInputError('이 서비스가 맡지 않는 항목이다');
  const accountIds = accountIdsOf(i.accountIds);
  if (Number.isNaN(i.fromUs) || Number.isNaN(i.toUs)) throw new AuthorityInputError('기간 시각의 모양이 틀렸다');
  if (i.fromUs !== undefined && i.toUs !== undefined && i.fromUs > i.toUs) throw new AuthorityInputError('기간 시작이 끝보다 늦다');
  return { item: i.item, accountIds, ...(i.fromUs !== undefined ? { fromUs: i.fromUs } : {}), ...(i.toUs !== undefined ? { toUs: i.toUs } : {}) };
}

// ---- 커서(base64url JSON, 공통 규칙 §3.5. 시각은 DB 정밀도를 잃지 않게 마이크로초) ----

export function encodePostCursor(k: PostKey): string {
  return Buffer.from(JSON.stringify({ v: 1, t: k.createdAtUs, id: k.id }), 'utf8').toString('base64url');
}

/** 빈 글이면 첫 쪽(undefined). 풀 수 없거나 모양이 틀리면 오류 */
export function decodePostCursor(v: unknown): PostKey | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > MAX_CURSOR_LENGTH) throw new AuthorityInputError('커서를 풀 수 없다');
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(v, 'base64url').toString('utf8'));
  } catch {
    throw new AuthorityInputError('커서를 풀 수 없다');
  }
  const o = parsed as { v?: unknown; t?: unknown; id?: unknown } | null;
  if (
    typeof o !== 'object' ||
    o === null ||
    Array.isArray(o) ||
    Object.keys(o).length !== 3 ||
    o.v !== 1 ||
    typeof o.t !== 'number' ||
    !Number.isSafeInteger(o.t) ||
    typeof o.id !== 'string' ||
    !UUID.test(o.id)
  ) {
    throw new AuthorityInputError('커서를 풀 수 없다');
  }
  return { createdAtUs: o.t, id: o.id };
}

// ---- 데드라인(공통 규칙 §3.6) ----

/** 남은 호출 시간과 5초 [가정] 가운데 작은 값(1 이상 정수 ms). 남은 시간이 없으면 undefined(시작하지 않는다) */
export function statementBudgetMs(remainingMs: number): number | undefined {
  if (!(remainingMs >= 1)) return undefined;
  return Math.max(1, Math.min(AUTHORITY_CALL_TIMEOUT_MS, Math.floor(remainingMs)));
}
