// 수사기관 자료 추출의 원천 포트와 순수 규칙(F-03-8-ops, control-tower §9 '자료 추출·제출 승인' ①④·P7, ADR-0430 결정 1~8,
// 계획 docs/review/plans/F-03-8-ops.md §3.2~§3.5, 감독 결정 O-3·O-4·O-7).
// - 원천은 자료 주인 넷(identity·purchase·payment·core gRPC)과 접속기록 DB(ClickHouse)다. 어댑터가 받은 행에 항목 꼬리표(kind)를 붙인다.
// - 한 번 더 보기: 받은 행이 꼬리표·대상 계정 묶음·유효 기간 [시작, 끝) 안인지 ops-svc가 다시 본다. 하나라도 밖이면 뽑기 실패다(행을 버리고 계속하지 않는다).
// - 오류 글에는 결과·항목만 싣고 대상자 값·행 값·원천의 오류 글을 싣지 않는다.
import type { DataItemKind, DataRequestRecord, DataRequestSubject } from './data-request.js';

/** 한 항목의 파일 행 상한(정본 §9 ④ [가정]). 셈은 이 값과 상관없이 센 값을 돌려준다(O-7) */
export const AUTHORITY_ROW_LIMIT = 100_000;
/** 원천 호출 한 번에 보내는 계정 ID 수(계약 머리 주석 상한 500 [가정]) */
export const AUTHORITY_ACCOUNT_BATCH = 500;
/** 결제 메타 호출 한 번에 보내는 주문 ID 수(payment 계약 상한 1,000 [가정]) */
export const AUTHORITY_ORDER_BATCH = 1_000;
/** 잇기 호출 한 번에 보내는 대상자 수(계약·요청서 대상자 상한 100) */
export const AUTHORITY_SUBJECT_BATCH = 100;
/** 요청 밖에서 한 번 셈·뽑기 전체에 쓰는 시간(O-9 [가정] 60초). HTTP 요청 안이면 플랫폼이 남은 시간으로 더 줄인다 */
export const AUTHORITY_TOTAL_BUDGET_MS = 60_000;
/**
 * 다시 뽑기의 선점 창(F-03-8-ops-retry 감독 결정 R-1·R-2, 2분 [가정]). 마지막으로 바뀐 뒤 이만큼 지난 APPROVED 건만 정비 작업이 집는다.
 * 한 번 뽑기 전체 예산(AUTHORITY_TOTAL_BUDGET_MS 60초)보다 길어야 한다: 승인 요청 안 바로 뽑기나 먼저 선점한 파드가 예산 안에 끝나기 전에
 * 다른 파드가 같은 건을 집지 않고, 선점한 파드가 죽으면 창이 지난 뒤 다른 파드가 이어 간다.
 */
export const DATA_REQUEST_EXTRACT_CLAIM_MS = 120_000;
/** 정비 작업 한 바퀴에 집는 APPROVED 건 수(제출 기한 이른 차례, 감독 결정 R-2 [가정]) */
export const DATA_REQUEST_RETRY_BATCH = 20;
/** 정비 작업 주기(control-tower §9 P7 5분 [가정]) */
export const DATA_REQUEST_RETRY_INTERVAL_MS = 5 * 60_000;

/** 원천이 돌려주는 행. 꼬리표 kind는 어댑터가 계약의 oneof 칸 이름으로 붙인다 */
export type AuthorityRow =
  | {
      readonly kind: 'SUBSCRIBER_INFO';
      readonly accountId: string;
      readonly phone: string;
      readonly email: string;
      readonly joinedAtMs: number;
      /** 계정에 저장된 예매자 성명. 저장하지 않았으면 빈 글 */
      readonly savedBookerName: string;
    }
  | {
      readonly kind: 'BOOKINGS';
      readonly accountId: string;
      readonly orderId: string;
      readonly bookingNo: string;
      readonly eventId: string;
      readonly status: string;
      readonly amountKrw: number;
      readonly orderedAtMs: number;
    }
  | { readonly kind: 'BUYER'; readonly accountId: string; readonly orderId: string; readonly bookingNo: string; readonly buyerName: string; readonly buyerPhone: string }
  | { readonly kind: 'PAYMENT_META'; readonly orderId: string; readonly method: string; readonly amountKrw: number; readonly status: string; readonly approvedAtMs: number | null }
  | { readonly kind: 'POSTS'; readonly accountId: string; readonly reviewId: string; readonly eventId: string; readonly body: string; readonly status: string; readonly createdAtMs: number }
  | { readonly kind: 'ACCESS_LOGS'; readonly accountId: string; readonly atMs: number; readonly clientIp: string; readonly userAgent: string };

export type AuthorityRowKind = AuthorityRow['kind'];

/** 원천 질의. ids는 계정 ID(결제 메타만 주문 ID), 기간은 [시작, 끝) */
export interface AuthorityQuery {
  readonly dataRequestId: string;
  readonly ids: readonly string[];
  readonly item: DataItemKind;
  readonly periodFromMs?: number;
  readonly periodToMs?: number;
}

export interface AuthorityPage {
  readonly rows: readonly AuthorityRow[];
  /** 다음 쪽 표시. 끝이면 빈 글 */
  readonly nextCursor: string;
}

/** 공문의 대상자를 계정 ID 묶음으로 잇는다. 대상자 자리마다 계정 ID 목록(못 찾으면 빈 목록) */
export interface AuthoritySubjectSource {
  resolve(q: { readonly dataRequestId: string; readonly subjects: readonly DataRequestSubject[] }): Promise<readonly (readonly string[])[]>;
}

/** 항목 행을 세고 쪽으로 읽는다. 실패는 던진다 */
export interface AuthorityRowSource {
  count(q: AuthorityQuery): Promise<number>;
  page(q: AuthorityQuery, cursor: string): Promise<AuthorityPage>;
}

/** 원천 다섯. 배선되지 않은 원천의 항목은 '원천 없음'으로 실패한다(값을 지어내지 않는다) */
export interface AuthoritySources {
  /** identity: ACCOUNT_ID·PHONE·EMAIL 잇기, SUBSCRIBER_INFO */
  readonly accounts?: AuthoritySubjectSource & AuthorityRowSource;
  /** purchase: ORDER_NUMBER 잇기, BOOKINGS·BUYER_INFO */
  readonly orders?: AuthoritySubjectSource & AuthorityRowSource;
  /** payment: BUYER_INFO의 결제 메타(ids는 주문 ID) */
  readonly payments?: AuthorityRowSource;
  /** core: POSTS */
  readonly posts?: AuthorityRowSource;
  /** 접속기록 DB: ACCESS_LOGS */
  readonly accessLogs?: AuthorityRowSource;
}

/** 로그 포트. 대상자 값·계정 ID·행 값·원천 오류 글을 싣지 않는다(asvs control-tower 16.2.5) */
export interface AuthorityExtractionLog {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export type AuthorityExtractionResult = 'source-error' | 'out-of-scope' | 'over-limit';

/** 셈·뽑기 실패. 결과·항목만 싣는다. code는 원천의 gRPC 상태 번호·HTTP 상태·오류 이름뿐이다 */
export class AuthorityExtractionFailed extends Error {
  constructor(
    readonly result: AuthorityExtractionResult,
    readonly item?: DataItemKind,
    readonly code?: string | number,
  ) {
    super(`수사기관 자료 뽑기 실패: ${result}${item ? `(${item})` : ''}`);
    this.name = 'AuthorityExtractionFailed';
  }
}

/** 원천 어댑터가 응답 모양·상태로 실패를 알릴 때(code는 'http-503'·'malformed-row'처럼 값이 없는 표지) */
export class AuthoritySourceError extends Error {
  constructor(readonly code: string) {
    super(`수사기관 자료 원천 실패: ${code}`);
    this.name = 'AuthoritySourceError';
  }
}

/** 유효 기간. 한쪽이 없으면 그쪽은 열려 있다 */
export interface AuthorityPeriod {
  readonly fromMs?: number;
  readonly toMs?: number;
}

/** 뽑는 기간 = 요청서 기간 ∩ 추출 기간(O-4). 빈 쪽은 다른 쪽 값 */
export function effectivePeriod(request: Pick<DataRequestRecord, 'periodFromMs' | 'periodToMs'>, extraction: { readonly periodFromMs?: number; readonly periodToMs?: number }): AuthorityPeriod {
  const defined = (xs: (number | undefined)[]): number[] => xs.filter((x): x is number => x !== undefined);
  const froms = defined([request.periodFromMs, extraction.periodFromMs]);
  const tos = defined([request.periodToMs, extraction.periodToMs]);
  return { ...(froms.length > 0 ? { fromMs: Math.max(...froms) } : {}), ...(tos.length > 0 ? { toMs: Math.min(...tos) } : {}) };
}

export const hasPeriod = (p: AuthorityPeriod): boolean => p.fromMs !== undefined || p.toMs !== undefined;

/** [시작, 끝) 안인가. 끝 경계와 같은 시각은 밖이다 */
export const inPeriod = (atMs: number, p: AuthorityPeriod): boolean =>
  Number.isFinite(atMs) && (p.fromMs === undefined || atMs >= p.fromMs) && (p.toMs === undefined || atMs < p.toMs);

/** 질의의 기간 칸(없는 쪽은 싣지 않는다) */
export const periodFieldsOf = (p: AuthorityPeriod): { periodFromMs?: number; periodToMs?: number } => ({
  ...(p.fromMs !== undefined ? { periodFromMs: p.fromMs } : {}),
  ...(p.toMs !== undefined ? { periodToMs: p.toMs } : {}),
});

/** n개씩 나눈다(빈 목록이면 빈 목록) */
export function chunksOf<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** 대상 계정 묶음의 비교 꼴(소문자) */
export const accountKey = (id: string): string => id.toLowerCase();

/** 한 번 더 보기에 쓰는 범위 */
export interface AuthorityScope {
  /** 대상 계정 묶음(소문자) */
  readonly accounts: ReadonlySet<string>;
  readonly period: AuthorityPeriod;
}

/** 예매자 칸·결제 메타를 볼 때 쓰는 내부 잇기 표(BOOKINGS를 기간 없이 읽은 것, O-3) */
export type AuthorityOrderIndex = ReadonlyMap<string, { readonly accountId: string; readonly orderedAtMs: number }>;

/**
 * 받은 행이 물은 꼬리표이고 범위 안인가(계획 §3.5 표).
 * - expect: 물은 꼬리표. BOOKINGS 내부 잇기는 period를 비워 부른다.
 * - orders: BUYER 행의 주문이 내부 잇기 표에 있고 계정이 같으며 주문 시각이 기간 안인지 보는 표
 * - sentOrderIds: 결제 메타 질의에 보낸 주문 ID
 */
export function rowInScope(
  row: AuthorityRow,
  expect: AuthorityRowKind,
  scope: AuthorityScope,
  extra: { readonly orders?: AuthorityOrderIndex; readonly sentOrderIds?: ReadonlySet<string> } = {},
): boolean {
  if (row.kind !== expect) return false;
  const mine = (accountId: string): boolean => scope.accounts.has(accountKey(accountId));
  switch (row.kind) {
    case 'SUBSCRIBER_INFO':
      return mine(row.accountId);
    case 'BOOKINGS':
      return mine(row.accountId) && inPeriod(row.orderedAtMs, scope.period);
    case 'BUYER': {
      const order = extra.orders?.get(row.orderId);
      return mine(row.accountId) && order !== undefined && accountKey(order.accountId) === accountKey(row.accountId) && inPeriod(order.orderedAtMs, scope.period);
    }
    case 'PAYMENT_META':
      if (!extra.sentOrderIds?.has(row.orderId)) return false;
      return !hasPeriod(scope.period) || (row.approvedAtMs !== null && inPeriod(row.approvedAtMs, scope.period));
    case 'POSTS':
      return mine(row.accountId) && inPeriod(row.createdAtMs, scope.period);
    case 'ACCESS_LOGS':
      return mine(row.accountId) && inPeriod(row.atMs, scope.period);
  }
}

/** 같은 항목에서 두 번 오면 안 되는 행 열쇠. 접속기록은 같은 줄이 실제로 둘일 수 있어 없다 */
export function rowKeyOf(row: AuthorityRow): string | undefined {
  switch (row.kind) {
    case 'SUBSCRIBER_INFO':
      return accountKey(row.accountId);
    case 'BOOKINGS':
    case 'BUYER':
    case 'PAYMENT_META':
      return row.orderId;
    case 'POSTS':
      return row.reviewId;
    case 'ACCESS_LOGS':
      return undefined;
  }
}
