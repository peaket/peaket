// 수사기관 자료 원천(identity 몫)의 업무 규칙: 대상자 → 계정 잇기와 통신이용자정보 행(docs/features/control-tower.md §9 '자료 추출·제출 승인',
// ADR-0430 결정 2~5, 계약 docs/api/proto/peaket/identity/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-src-a.md §3·§4.1).
// 숨기는 결정: 입력 검사 규칙(상한·모양), 커서 모양, 대상자 값을 맞추는 법(전화 숫자만·이메일 소문자), 병합 묶음을 펴는 법.
// 프레임워크·저장소·계약을 모른다. 저장소는 이 파일의 포트(AuthorityAccountStore) 뒤에 붙는다.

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

export type AccountStatus = 'ACTIVE' | 'WITHDRAWAL_PENDING' | 'MERGED' | 'DELETED';
export type AuthoritySubjectKind = 'ACCOUNT_ID' | 'PHONE' | 'EMAIL';
export type AuthorityItem = 'SUBSCRIBER_INFO';

export interface AuthoritySubject {
  readonly kind: AuthoritySubjectKind;
  readonly value: string;
}

/** 통신이용자정보 한 줄의 원천(계정 하나). 시각은 마이크로초(DB 정밀도 그대로) */
export interface SubscriberRecord {
  readonly accountId: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly joinedAtUs: number;
  readonly savedBookerName: string | null;
}

/** 저장소 호출 한 번의 선택지. statementTimeoutMs는 그 호출의 DB 문장 시간 상한이다 */
export interface AuthorityReadOptions {
  readonly statementTimeoutMs: number;
}

/** 잇기에서 저장소가 찾을 값(이미 맞춘 값) */
export interface SubjectLookup {
  readonly accountIds: readonly string[];
  readonly phoneDigits: readonly string[];
  readonly emails: readonly string[];
}

export interface MergeLink {
  readonly primaryAccountId: string;
  readonly mergedAccountId: string;
}

/**
 * 저장소가 찾은 것. byPhone·byEmail은 찾을 값 → 계정 ID들(상태 무관).
 * links는 lookup.accountIds와 전화·이메일로 찾은 계정이 속한 병합 묶음의 병합 줄 전부(대표 기준)다.
 */
export interface SubjectMatches {
  readonly byPhone: ReadonlyMap<string, readonly string[]>;
  readonly byEmail: ReadonlyMap<string, readonly string[]>;
  readonly links: readonly MergeLink[];
}

/** identity DB를 읽는 포트(읽기만) */
export interface AuthorityAccountStore {
  matchSubjects(lookup: SubjectLookup, o: AuthorityReadOptions): Promise<SubjectMatches>;
  /** 요청 계정 가운데 account 행이 있는 계정 수(상태 무관) */
  countSubscribers(accountIds: readonly string[], o: AuthorityReadOptions): Promise<number>;
  /** 요청 계정 가운데 행이 있는 계정을 id 오름차순으로, afterId 뒤부터 limit개 */
  subscribersAfter(accountIds: readonly string[], afterId: string | undefined, limit: number, o: AuthorityReadOptions): Promise<SubscriberRecord[]>;
}

/** 셈·뽑기 범위. 통신이용자정보는 기간을 보지 않으므로 기간은 검사만 하고 담지 않는다(control-tower §9 ⓑ) */
export interface SubscriberScope {
  readonly item: AuthorityItem;
  readonly accountIds: readonly string[];
}

export interface SubscriberCursor {
  readonly afterId: string;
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
 * 기간 검사. 받는 층이 Timestamp를 마이크로초(없음 undefined, 모양이 틀림 NaN)로 옮겨 넘긴다.
 * 통신이용자정보는 기간으로 거르지 않지만 모양이 틀리거나 시작 > 끝이면 공통 규칙대로 오류다(계획 §3.3 감독 바로잡음)
 */
export function assertPeriod(fromUs: number | undefined, toUs: number | undefined): void {
  if (Number.isNaN(fromUs) || Number.isNaN(toUs)) throw new AuthorityInputError('기간 시각의 모양이 틀렸다');
  if (fromUs !== undefined && toUs !== undefined && fromUs > toUs) throw new AuthorityInputError('기간 시작이 끝보다 늦다');
}

export function subscriberScopeOf(i: { item: AuthorityItem | undefined; accountIds: unknown; fromUs: number | undefined; toUs: number | undefined }): SubscriberScope {
  if (i.item === undefined) throw new AuthorityInputError('이 서비스가 맡지 않는 항목이다');
  const accountIds = accountIdsOf(i.accountIds);
  assertPeriod(i.fromUs, i.toUs);
  return { item: i.item, accountIds };
}

/** 대상자: 1~100개, 이 서비스가 받는 종류만(하나라도 다른 종류면 오류). 값의 모양은 보지 않는다(못 찾음일 뿐, S-5) */
export function subjectsOf(v: readonly { kind: AuthoritySubjectKind | undefined; value: unknown }[]): AuthoritySubject[] {
  if (v.length < 1 || v.length > AUTHORITY_MAX_SUBJECTS) throw new AuthorityInputError(`subjects는 1~${AUTHORITY_MAX_SUBJECTS}개여야 한다`);
  return v.map((s) => {
    if (s.kind === undefined) throw new AuthorityInputError('이 서비스가 맡지 않는 대상자 종류다');
    return { kind: s.kind, value: typeof s.value === 'string' ? s.value : '' };
  });
}

// ---- 커서(base64url JSON, 계획 §3.5) ----

export function encodeSubscriberCursor(c: SubscriberCursor): string {
  return Buffer.from(JSON.stringify({ v: 1, id: c.afterId }), 'utf8').toString('base64url');
}

/** 빈 글이면 첫 쪽(undefined). 풀 수 없거나 모양이 틀리면 오류 */
export function decodeSubscriberCursor(v: unknown): SubscriberCursor | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > MAX_CURSOR_LENGTH) throw new AuthorityInputError('커서를 풀 수 없다');
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(v, 'base64url').toString('utf8'));
  } catch {
    throw new AuthorityInputError('커서를 풀 수 없다');
  }
  const o = parsed as { v?: unknown; id?: unknown } | null;
  if (typeof o !== 'object' || o === null || Array.isArray(o) || Object.keys(o).length !== 2 || o.v !== 1 || typeof o.id !== 'string' || !UUID.test(o.id)) {
    throw new AuthorityInputError('커서를 풀 수 없다');
  }
  return { afterId: o.id };
}

// ---- 데드라인(계획 §3.6) ----

/** 남은 호출 시간과 5초 [가정] 가운데 작은 값(1 이상 정수 ms). 남은 시간이 없으면 undefined(시작하지 않는다) */
export function statementBudgetMs(remainingMs: number): number | undefined {
  if (!(remainingMs >= 1)) return undefined;
  return Math.max(1, Math.min(AUTHORITY_CALL_TIMEOUT_MS, Math.floor(remainingMs)));
}

// ---- 잇기(계획 §4.1, D-10 ③) ----

const phoneDigitsOf = (v: string): string => v.replace(/[^0-9]/g, '');
const emailOf = (v: string): string => v.trim().toLowerCase();
const accountIdOf = (v: string): string | undefined => {
  const id = v.trim().toLowerCase();
  return UUID.test(id) ? id : undefined;
};

/** 대상자들을 저장소가 찾을 값으로 맞춘다(빈 값·모양이 틀린 계정 ID는 찾지 않는다) */
export function lookupOf(subjects: readonly AuthoritySubject[]): SubjectLookup {
  const accountIds = new Set<string>();
  const phoneDigits = new Set<string>();
  const emails = new Set<string>();
  for (const s of subjects) {
    if (s.kind === 'ACCOUNT_ID') {
      const id = accountIdOf(s.value);
      if (id) accountIds.add(id);
    } else if (s.kind === 'PHONE') {
      const d = phoneDigitsOf(s.value);
      if (d.length > 0) phoneDigits.add(d);
    } else {
      const e = emailOf(s.value);
      if (e.length > 0) emails.add(e);
    }
  }
  return { accountIds: [...accountIds], phoneDigits: [...phoneDigits], emails: [...emails] };
}

/**
 * 대상자마다(요청 차례) 이은 계정 ID들(정렬·중복 없음). 못 찾으면 빈 목록.
 * ACCOUNT_ID는 계정 행이 없어도 그 값을 늘 넣는다(탈퇴 뒤 주문을 찾게). 찾은 계정마다 병합 묶음(대표와 그 흡수 계정 전부)을 더한다
 */
export function resolvedAccountIds(subjects: readonly AuthoritySubject[], m: SubjectMatches): string[][] {
  const primaryOf = new Map<string, string>();
  const mergedOf = new Map<string, string[]>();
  for (const l of m.links) {
    primaryOf.set(l.mergedAccountId, l.primaryAccountId);
    mergedOf.set(l.primaryAccountId, [...(mergedOf.get(l.primaryAccountId) ?? []), l.mergedAccountId]);
  }
  const familyOf = (id: string): string[] => {
    const primary = primaryOf.get(id) ?? id;
    return [primary, ...(mergedOf.get(primary) ?? [])];
  };
  return subjects.map((s) => {
    let seeds: readonly string[] = [];
    if (s.kind === 'ACCOUNT_ID') {
      const id = accountIdOf(s.value);
      seeds = id ? [id] : [];
    } else if (s.kind === 'PHONE') {
      const d = phoneDigitsOf(s.value);
      seeds = d.length > 0 ? (m.byPhone.get(d) ?? []) : [];
    } else {
      const e = emailOf(s.value);
      seeds = e.length > 0 ? (m.byEmail.get(e) ?? []) : [];
    }
    return [...new Set(seeds.flatMap(familyOf))].sort();
  });
}
