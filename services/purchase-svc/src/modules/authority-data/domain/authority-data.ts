// 수사기관 자료 원천(purchase 몫)의 업무 규칙: 예매번호 → 계정 잇기, 예매 내역(BOOKINGS)·예매자 칸(BUYER_INFO) 행
// (docs/features/control-tower.md §9 '자료 추출·제출 승인', ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/purchase/v1/authority_data.proto,
// 계획 docs/review/plans/F-03-8-src-a.md §3·§4.2, 감독 결정 S-4·S-5).
// 숨기는 결정: 입력 검사 규칙(상한·모양), 기간 [from, to)의 뜻, 항목별 행 범위, 키셋 차례와 커서 모양, 예매번호를 맞추는 법.
// 프레임워크·저장소·계약을 모른다. 저장소는 이 파일의 포트(AuthorityOrderStore) 뒤에 붙는다.

/** 한 쪽 최대 행 수 [가정](control-tower §9, proto 머리 주석) */
export const AUTHORITY_PAGE_SIZE = 1000;
/** 셈·뽑기 계정 ID 상한 [가정](proto 머리 주석) */
export const AUTHORITY_MAX_ACCOUNT_IDS = 500;
/** 잇기 대상자 상한(정본 control-tower §9) */
export const AUTHORITY_MAX_SUBJECTS = 100;
/** 자료 요청 ID 길이 상한 [가정](감독 결정 S-5) */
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

export type AuthorityItem = 'BOOKINGS' | 'BUYER_INFO';
export type AuthoritySubjectKind = 'ORDER_NUMBER';

export interface AuthoritySubject {
  readonly kind: AuthoritySubjectKind;
  readonly value: string;
}

/**
 * 셈·뽑기 범위. 계정 ID 묶음, 주문 시각 기간 [fromUs, toUs)(마이크로초, 없으면 그쪽을 거르지 않음), 항목.
 * BUYER_INFO는 예매자 이름이나 전화가 있는 주문만이다(S-4 ⓑ). BOOKINGS는 상태와 상관없이 모든 주문이다(S-4 ⓐ)
 */
export interface OrderScope {
  readonly item: AuthorityItem;
  readonly accountIds: readonly string[];
  readonly fromUs?: number;
  readonly toUs?: number;
}

/** 키셋 차례(주문 시각 마이크로초, 주문 ID) 오름차순의 한 자리 */
export interface OrderKey {
  readonly createdAtUs: number;
  readonly id: string;
}

/** 주문 한 줄의 원천(두 항목이 같은 원천에서 필요한 칸을 고른다). 시각은 마이크로초(DB 정밀도 그대로) */
export interface OrderRecord extends OrderKey {
  readonly accountId: string;
  readonly bookingNo: string | null;
  readonly eventId: string;
  readonly status: string;
  readonly amount: number;
  readonly buyerName: string | null;
  readonly buyerPhone: string | null;
  /** 탈퇴한 회원의 정보를 옮겨 둔 보존 표에서 읽었는가(예매자 칸만) */
  readonly retained: boolean;
}

/** 저장소 호출 한 번의 선택지. statementTimeoutMs는 그 호출의 DB 문장 시간 상한이다 */
export interface AuthorityReadOptions {
  readonly statementTimeoutMs: number;
}

/** purchase DB를 읽는 포트(읽기만). 셈과 뽑기는 같은 범위 조건을 쓴다 */
export interface AuthorityOrderStore {
  /** 맞춘 예매번호 → 그 주문의 계정 ID(없는 번호는 빠진다) */
  accountsByBookingNo(bookingNos: readonly string[], o: AuthorityReadOptions): Promise<ReadonlyMap<string, string>>;
  countOrders(scope: OrderScope, o: AuthorityReadOptions): Promise<number>;
  /** 범위 안 주문을 키셋 차례로, after 뒤부터 limit개 */
  ordersAfter(scope: OrderScope, after: OrderKey | undefined, limit: number, o: AuthorityReadOptions): Promise<OrderRecord[]>;
}

/** 메모리 저장소가 DB와 같은 범위를 쓰도록 내보내는 판정(DB 구현은 같은 뜻을 SQL로 적는다) */
export function inOrderScope(r: Pick<OrderRecord, 'accountId' | 'createdAtUs' | 'buyerName' | 'buyerPhone'>, scope: OrderScope): boolean {
  if (!scope.accountIds.includes(r.accountId)) return false;
  if (scope.fromUs !== undefined && r.createdAtUs < scope.fromUs) return false;
  if (scope.toUs !== undefined && r.createdAtUs >= scope.toUs) return false;
  if (scope.item === 'BUYER_INFO' && !hasText(r.buyerName) && !hasText(r.buyerPhone)) return false;
  return true;
}

const hasText = (v: string | null): boolean => v !== null && v !== '';

/** 키셋 차례 비교(주문 시각, 주문 ID). ID는 소문자 UUID라 글자 차례가 DB uuid 차례와 같다 */
export function compareOrderKeys(x: OrderKey, y: OrderKey): number {
  return x.createdAtUs - y.createdAtUs || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
}

// ---- 입력 검사(모두 AuthorityInputError, 계획 §3.3) ----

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
 * 기간은 한쪽만 줘도 된다(S-4 ⓓ). 시작 = 끝이면 0행이고 오류가 아니다. 시작 > 끝은 오류다
 */
export function orderScopeOf(i: { item: AuthorityItem | undefined; accountIds: unknown; fromUs: number | undefined; toUs: number | undefined }): OrderScope {
  if (i.item === undefined) throw new AuthorityInputError('이 서비스가 맡지 않는 항목이다');
  const accountIds = accountIdsOf(i.accountIds);
  if (Number.isNaN(i.fromUs) || Number.isNaN(i.toUs)) throw new AuthorityInputError('기간 시각의 모양이 틀렸다');
  if (i.fromUs !== undefined && i.toUs !== undefined && i.fromUs > i.toUs) throw new AuthorityInputError('기간 시작이 끝보다 늦다');
  return { item: i.item, accountIds, ...(i.fromUs !== undefined ? { fromUs: i.fromUs } : {}), ...(i.toUs !== undefined ? { toUs: i.toUs } : {}) };
}

/** 대상자: 1~100개, 이 서비스가 받는 종류(ORDER_NUMBER)만(하나라도 다른 종류면 오류). 값의 모양은 보지 않는다(못 찾음일 뿐, S-5) */
export function subjectsOf(v: readonly { kind: AuthoritySubjectKind | undefined; value: unknown }[]): AuthoritySubject[] {
  if (v.length < 1 || v.length > AUTHORITY_MAX_SUBJECTS) throw new AuthorityInputError(`subjects는 1~${AUTHORITY_MAX_SUBJECTS}개여야 한다`);
  return v.map((s) => {
    if (s.kind === undefined) throw new AuthorityInputError('이 서비스가 맡지 않는 대상자 종류다');
    return { kind: s.kind, value: typeof s.value === 'string' ? s.value : '' };
  });
}

// ---- 커서(base64url JSON, 계획 §3.5. 시각은 DB 정밀도를 잃지 않게 마이크로초) ----

export function encodeOrderCursor(k: OrderKey): string {
  return Buffer.from(JSON.stringify({ v: 1, t: k.createdAtUs, id: k.id }), 'utf8').toString('base64url');
}

/** 빈 글이면 첫 쪽(undefined). 풀 수 없거나 모양이 틀리면 오류 */
export function decodeOrderCursor(v: unknown): OrderKey | undefined {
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

// ---- 데드라인(계획 §3.6) ----

/** 남은 호출 시간과 5초 [가정] 가운데 작은 값(1 이상 정수 ms). 남은 시간이 없으면 undefined(시작하지 않는다) */
export function statementBudgetMs(remainingMs: number): number | undefined {
  if (!(remainingMs >= 1)) return undefined;
  return Math.max(1, Math.min(AUTHORITY_CALL_TIMEOUT_MS, Math.floor(remainingMs)));
}

// ---- 잇기(계획 §4.2) ----

/** 공문의 예매번호에서 공백·'-'를 뗀 글 [가정]. 빈 글이면 찾지 않는다 */
export const bookingNoOf = (v: string): string => v.replace(/[\s-]/g, '');

/** 대상자마다(요청 차례) 이은 계정 ID들. 예매번호는 주문 하나라 계정 하나이고, 못 찾으면 빈 목록 */
export function resolvedAccountIds(subjects: readonly AuthoritySubject[], byBookingNo: ReadonlyMap<string, string>): string[][] {
  return subjects.map((s) => {
    const no = bookingNoOf(s.value);
    const accountId = no.length > 0 ? byBookingNo.get(no) : undefined;
    return accountId ? [accountId] : [];
  });
}
