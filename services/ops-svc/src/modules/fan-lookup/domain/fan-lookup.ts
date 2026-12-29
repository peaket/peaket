// SCR-066 팬 조회의 값·가림·사유·커서·오류(F-06-5).
// 정본: docs/api/openapi.yaml OpsFanSummary·OpsFanDetail·OpsFanUnmasking·OpsFan*Page,
// docs/design/d5-screen-blueprint.md §7.14, docs/features/transfer-refund.md §7.3,
// docs/planning/03-policies-glossary.md §3 '팬 조회' 행, docs/security/authz-matrix.md §4.1·§4.3.
// 이름·전화·이메일 원문은 이 모듈 밖으로 나가지 않는다. 가린 값은 서버가 만들고, 원문은 사유를 남긴 열람 응답에만 싣는다.
export type FanStatus = 'ACTIVE' | 'WITHDRAWAL_PENDING' | 'MERGED' | 'DELETED';
export type UnmaskField = 'NAME' | 'PHONE' | 'EMAIL';
export type FanOrderKind = 'TICKET' | 'MERCH';
export type FanTransferDirection = 'SENT' | 'RECEIVED';

/** 계정 하나를 가리키는 값으로 찾기의 칸 이름(정확히 하나) */
export type FanLookupKey = 'orderNo' | 'reservationNo' | 'memberCode';
/** 여러 계정이 같은 값일 수 있는 찾기의 칸 이름(정확히 하나, ADR-0657) */
export type FanSearchKey = 'name' | 'phone' | 'email';

export const UNMASK_FIELDS: readonly UnmaskField[] = ['NAME', 'PHONE', 'EMAIL'];
export const REASON_MIN = 5;
export const REASON_MAX = 500;
export const PAGE_LIMIT_MAX = 100;
export const PAGE_LIMIT_DEFAULT = 50;
/** 계정 하나를 하루에 여는 횟수 상한 [가정](openapi createOpsFanUnmasking) */
export const UNMASK_DAILY_MAX = 200;
/** 팬 찾기 요청 상한. 계정당이 아니라 부른 관리 계정당 분당 60회 [가정] */
export const LOOKUP_PER_MINUTE_MAX = 60;
/** 이름·전화·이메일로 찾은 계정을 한 번에 보이는 수 [가정](openapi OpsFanSearchResult) */
export const SEARCH_RESULT_MAX = 20;
/** 대량 조회 점검(FR-064): 5분 안에 이만큼 넘게 찾으면 경고 로그를 남긴다 [가정] */
export const BULK_LOOKUP_WINDOW_MS = 5 * 60_000;
export const BULK_LOOKUP_THRESHOLD = 20;

export interface FanSummary {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: FanStatus;
  mergedIntoAccountId: string | null;
}

/** 찾는 값 하나. 저장 값과 견줄 꼴로 맞춘 글이다 */
export interface FanSearchTerm {
  readonly by: FanSearchKey;
  readonly value: string;
}

/** 이름·전화·이메일로 찾은 계정 한 줄(가린 값만) */
export interface FanSearchHit {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: FanStatus;
  nameMasked: string | null;
  phoneMasked: string | null;
  emailMasked: string | null;
}

export interface FanSearchResult {
  items: FanSearchHit[];
  /** SEARCH_RESULT_MAX명을 넘었다 */
  hasMore: boolean;
}

export interface FanBookingRestriction {
  reasonCode: string;
  startsAt: string;
  endsAt: string;
  appealDueAt: string;
}

export interface FanMergeHistory {
  absorbedAccountId: string;
  mergedAt: string;
}

export interface FanDetail {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: FanStatus;
  nameMasked: string | null;
  phoneMasked: string | null;
  emailMasked: string | null;
  identityVerifiedAt: string | null;
  loginProviders: string[];
  mergeHistory: FanMergeHistory[];
  bookingRestriction: FanBookingRestriction | null;
  selfRequestCaseIds: string[];
}

export interface FanUnmasking {
  name: string | null;
  phone: string | null;
  email: string | null;
  reason: string;
  unmaskedAt: string;
}

export interface FanOrder {
  orderId: string;
  orderNo: string;
  reservationNo: string | null;
  kind: FanOrderKind;
  eventId: string | null;
  title: string;
  status: string;
  amount: number;
  orderedAt: string;
  buyerNameMasked: string | null;
  buyerPhoneMasked: string | null;
}

/** 주문 하나의 남은 환급액(openapi OpsFanOrderRefundBasis) */
export interface FanOrderRefundBasis {
  orderId: string;
  refundableAmount: number;
  entryRecorded: boolean;
  entryStartsAt: string | null;
}

export interface FanTicket {
  ticketId: string;
  orderId: string;
  eventId: string;
  title: string;
  seatLabel: string;
  status: string;
  transferLocked: boolean;
  holderIsPayer: boolean;
}

export interface FanTransfer {
  offerId: string;
  ticketId: string;
  direction: FanTransferDirection;
  counterpartNicknameMasked: string | null;
  status: string;
  createdAt: string;
  closedAt: string | null;
}

export interface FanQueueEntry {
  eventId: string;
  title: string;
  status: string;
  enteredAt: string;
  endedAt: string | null;
}

/** 그 팬의 문의·CS 처리함 건(openapi CsCase와 같은 칸, 가린 값만) */
export interface FanCase {
  caseId: string;
  kind: string;
  targetRef: string;
  progressDueAt?: string;
  resultDueAt?: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  category: string;
  assignee: string | null;
  version: number;
  dueState: 'ON_TRACK' | 'DUE_SOON' | 'OVERDUE' | 'NONE';
  createdAt: string;
  resolvedAt?: string;
  resultNote?: string | null;
}

export interface FanPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** 부른 관리 계정. 권한 판정의 재료는 역할 하나다 */
export interface FanActor {
  readonly accountId: string;
  readonly role: string;
}

export type FanLookupProblemType =
  | 'invalid-body'
  | 'invalid-query'
  | 'invalid-cursor'
  | 'not-found'
  | 'fan-list-forbidden'
  | 'fan-queue-forbidden'
  | 'reason-required'
  | 'reason-too-short'
  | 'reason-too-long'
  | 'field-not-on-order'
  | 'retention-ended'
  | 'fan-lookup-limited'
  | 'fan-unmask-limited'
  | 'fan-lookup-unavailable'
  | 'fan-access-log-unavailable';

/** 포트·유스케이스가 던지는 문제. 받는 층이 ProblemError로 옮긴다 */
export class FanLookupProblem extends Error {
  constructor(
    readonly type: FanLookupProblemType,
    readonly status: number,
    readonly title: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(title);
    this.name = 'FanLookupProblem';
  }
}

export const problem = (type: FanLookupProblemType, status: number, title: string, retryAfterSeconds?: number): FanLookupProblem =>
  new FanLookupProblem(type, status, title, retryAfterSeconds);

/** 이름 가림: 첫 글자와 끝 글자만 남긴다(두 글자면 끝을 가린다) */
export function maskName(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const chars = [...value.trim()];
  if (chars.length === 0) return null;
  if (chars.length === 1) return '*';
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/** 휴대폰 번호 가림: 끝 네 자리만 남긴다 */
export function maskPhone(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length < 4) return '****';
  return `****${digits.slice(-4)}`;
}

/** 이메일 가림: 아이디 첫 글자만 남기고 도메인은 그대로 둔다(도메인으로 사람을 찾지는 않는다) */
export function maskEmail(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0) return maskName(value);
  const local = [...value.slice(0, at)];
  const domain = value.slice(at + 1);
  return `${local[0]}${'*'.repeat(Math.min(3, Math.max(1, local.length - 1)))}@${domain}`;
}

/** 닉네임 가림(양도 상대). 첫 글자만 남긴다 */
export function maskNickname(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const chars = [...value.trim()];
  return chars.length === 0 ? null : `${chars[0]}***`;
}

/** 열람 사유를 NFC로 바꾸고 앞뒤 빈 칸을 지운다. 글자 수는 코드 포인트로 센다 */
export function normalizeReason(raw: string): string {
  return raw.normalize('NFC').trim();
}

export function reasonProblem(raw: string): FanLookupProblem | null {
  const reason = normalizeReason(raw);
  const length = [...reason].length;
  if (length === 0) return problem('reason-required', 422, '열람 사유를 적어 주세요');
  if (length < REASON_MIN) return problem('reason-too-short', 422, `열람 사유는 ${REASON_MIN}자 이상 적어 주세요`);
  if (length > REASON_MAX) return problem('reason-too-long', 422, `열람 사유는 ${REASON_MAX}자까지 적을 수 있습니다`);
  return null;
}

// ---------- 커서(불투명, guidelines §3) ----------

interface CursorBody {
  readonly v: 1;
  /** 마지막으로 준 줄의 정렬 키(내림차순 비교) */
  readonly k: string;
}

export function encodeCursor(key: string): string {
  return Buffer.from(JSON.stringify({ v: 1, k: key } satisfies CursorBody), 'utf8').toString('base64url');
}

/** 잘못된 커서는 400이다. 빈 커서는 null(첫 쪽)이다 */
export function decodeCursor(cursor: string | undefined): string | null {
  if (cursor === undefined || cursor === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<CursorBody>;
    if (parsed.v !== 1 || typeof parsed.k !== 'string' || parsed.k.length === 0) throw new Error('shape');
    return parsed.k;
  } catch {
    throw problem('invalid-cursor', 400, '커서가 올바르지 않습니다');
  }
}

/** 내림차순으로 정렬한 줄에서 커서 뒤(키가 더 작은) 한 쪽을 자른다 */
export function pageOf<T>(rows: readonly T[], keyOf: (row: T) => string, after: string | null, limit: number): FanPage<T> {
  const rest = after === null ? rows : rows.filter((row) => keyOf(row) < after);
  const items = rest.slice(0, limit);
  const next = rest.length > limit ? encodeCursor(keyOf(items[items.length - 1]!)) : null;
  return { items: [...items], nextCursor: next };
}

/** 정렬 키는 값과 ID를 함께 써 같은 값이 겹쳐도 빠지지 않게 한다 */
export function sortKey(value: string, id: string): string {
  return `${value}|${id}`;
}

/** 경로 accountId는 계약이 UUID로 묶지 않았다. 빈 값만 막는다 */
export function validAccountId(value: string): boolean {
  return value.trim().length > 0 && value.length <= 64;
}

/** 본문에서 찾는 값은 정확히 하나다(openapi: 둘 이상이면 400) */
export function lookupKeyOf(body: Record<string, unknown>): FanLookupKey {
  const keys = (['orderNo', 'reservationNo', 'memberCode'] as const).filter((k) => body[k] !== undefined);
  if (keys.length !== 1) throw problem('invalid-body', 400, '주문번호·예매번호·회원 코드 가운데 하나만 보내 주세요');
  return keys[0]!;
}

/** 화면이 보낸 찾는 값을 그대로 쓰지 않는다(앞뒤 공백·빈 값) */
export function lookupValue(body: Record<string, unknown>, key: FanLookupKey): string {
  const raw = body[key];
  if (typeof raw !== 'string' || raw.trim().length === 0 || raw.length > 40) throw problem('invalid-body', 400, '찾는 값이 올바르지 않습니다');
  return raw.trim();
}

const lengthWithin = (value: string, min: number, max: number): boolean => {
  const length = [...value].length;
  return min <= length && length <= max;
};

/**
 * 이름·전화·이메일 찾기 본문을 찾는 값 하나로 바꾼다(정확히 한 칸, ADR-0657). 이름은 빈칸을 떼고 NFC로, 전화는 숫자만, 이메일은 소문자로 맞춘다.
 * 오류 글에는 찾은 값을 싣지 않는다.
 */
export function searchTermOf(body: Partial<Record<FanSearchKey, string>>): FanSearchTerm {
  const keys = (['name', 'phone', 'email'] as const).filter((k) => body[k] !== undefined);
  const by = keys[0];
  if (by === undefined || keys.length > 1) throw problem('invalid-body', 400, '이름·휴대폰 번호·이메일 가운데 하나만 보내 주세요');
  const raw = body[by] ?? '';
  switch (by) {
    case 'name': {
      const value = raw.trim().normalize('NFC');
      if (!lengthWithin(value, 2, 60)) throw problem('invalid-body', 400, '이름은 2자 이상 60자까지 보내 주세요');
      return { by, value };
    }
    case 'phone': {
      const value = raw.replace(/[^0-9]/g, '');
      if (!lengthWithin(value, 9, 11)) throw problem('invalid-body', 400, '휴대폰 번호는 숫자 9~11자리로 보내 주세요');
      return { by, value };
    }
    case 'email': {
      const value = raw.trim().toLowerCase();
      if (!lengthWithin(value, 3, 254)) throw problem('invalid-body', 400, '이메일은 3자 이상 254자까지 보내 주세요');
      return { by, value };
    }
  }
}
