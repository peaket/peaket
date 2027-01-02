// SCR-066 팬 조회 화면의 값·표기·찾기 계획·열람 검사·오류 글(F-06-5).
// API 값을 화면이 쓰는 값으로 바꾸는 순수 함수만 둔다. 실제 호출은 fans-api.ts가 한다.
// 정본: docs/api/openapi.yaml OpsFanSummary·OpsFanDetail·OpsFanUnmasking·OpsFan*Page, docs/design/d5-screen-blueprint.md §7.14,
// docs/planning/03 §3 '팬 조회' 행. 서버가 가린 값만 주므로 화면은 다시 가리지 않는다(가리는 것은 통제로 세지 않는다).
export type UnmaskField = 'NAME' | 'PHONE' | 'EMAIL';
export type FanTab = 'orders' | 'tickets' | 'transfers' | 'queue' | 'cases';
export type OpsRole = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead' | string;

export interface FanSummary {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: string;
  mergedIntoAccountId: string | null;
}

export interface FanRestriction {
  reasonCode: string;
  startsAt: string;
  endsAt: string;
  appealDueAt: string;
}

export interface FanDetail {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: string;
  nameMasked: string | null;
  phoneMasked: string | null;
  emailMasked: string | null;
  identityVerifiedAt: string | null;
  loginProviders: string[];
  mergeHistory: { absorbedAccountId: string; mergedAt: string }[];
  bookingRestriction: FanRestriction | null;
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
  kind: string;
  title: string;
  status: string;
  amount: number;
  orderedAt: string;
  buyerNameMasked: string | null;
  buyerPhoneMasked: string | null;
}

export interface FanTicket {
  ticketId: string;
  orderId: string;
  title: string;
  seatLabel: string;
  status: string;
  transferLocked: boolean;
  holderIsPayer: boolean;
}

export interface FanTransfer {
  offerId: string;
  ticketId: string;
  direction: string;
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

export interface FanCase {
  caseId: string;
  kind: string;
  status: string;
  category: string;
  dueState: string;
  createdAt: string;
  resultDueAt?: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** 이름·전화·이메일로 찾은 계정 한 줄(서버가 가린 값) */
export interface FanHit {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: string;
  nameMasked: string | null;
  phoneMasked: string | null;
  emailMasked: string | null;
}

/** 찾기 한 번. lookup은 계정 하나를 가리키는 값이고, search는 여러 계정이 같은 값일 수 있어 목록을 받는다(ADR-0657) */
export type LookupStep =
  | { kind: 'lookup'; body: { orderNo: string } | { reservationNo: string } | { memberCode: string }; label: string }
  | { kind: 'search'; body: { name: string } | { phone: string } | { email: string }; label: string };

/** 회원 코드(예 PK7-42Q9) */
const MEMBER_CODE = /^[0-9A-Z]{3}-[0-9A-Z]{4}$/i;
const PHONE_CHARS = /^0[0-9\s-]*$/;
/** 한글이 있거나, 글자와 이름에 쓰는 부호로만 된 값. 주문번호와 예매번호에는 한글이 없고 숫자가 있다 */
const NAME_LIKE = /\p{Script=Hangul}|^[\p{L}\p{M}\s.'-]+$/u;

const isPhone = (value: string): boolean => {
  const digits = value.replace(/[^0-9]/g, '').length;
  return PHONE_CHARS.test(value) && 9 <= digits && digits <= 11;
};

/** 찾기 입력 하나를 모양으로 갈라 가장 그럴듯한 것부터 보낼 순서대로 바꾼다. 찾을 수 없는 값이면 빈 목록이다 */
export function lookupPlan(input: string): LookupStep[] {
  const value = input.normalize('NFC').trim();
  if (value.length === 0) return [];
  if (value.includes('@')) return [{ kind: 'search', body: { email: value }, label: '이메일' }];
  if (MEMBER_CODE.test(value)) return [{ kind: 'lookup', body: { memberCode: value.toUpperCase() }, label: '회원 코드' }];
  if (NAME_LIKE.test(value)) return [...value].length >= 2 ? [{ kind: 'search', body: { name: value }, label: '이름' }] : [];
  // 주문번호와 예매번호는 날짜(20…)나 M으로 시작해 0으로 시작하는 전화번호와 겹치지 않는다
  if (isPhone(value)) return [{ kind: 'search', body: { phone: value }, label: '휴대폰 번호' }];
  return [
    { kind: 'lookup', body: { orderNo: value }, label: '주문번호' },
    { kind: 'lookup', body: { reservationNo: value }, label: '예매번호' },
  ];
}

const UNMASK_REASON_MIN = 5;
export const UNMASK_REASON_MAX = 500;

/** 열람 사유와 칸을 서버 본문으로 바꾼다. 화면에서 먼저 막고 서버가 다시 막는다 */
export function unmaskPlan(i: { fields: readonly UnmaskField[]; reason: string; orderId?: string }):
  | { ok: true; body: { fields: UnmaskField[]; reason: string; orderId?: string } }
  | { ok: false; message: string } {
  const fields = [...new Set(i.fields)];
  if (fields.length === 0) return { ok: false, message: '열 칸을 하나 이상 골라 주세요' };
  if (i.orderId !== undefined && fields.includes('EMAIL')) return { ok: false, message: '주문에는 이메일이 없습니다. 계정의 이메일은 주문 없이 열어 주세요' };
  const reason = i.reason.normalize('NFC').trim();
  const length = [...reason].length;
  if (length === 0) return { ok: false, message: '열람 사유를 적어 주세요' };
  if (length < UNMASK_REASON_MIN) return { ok: false, message: `열람 사유는 ${UNMASK_REASON_MIN}자 이상 적어 주세요` };
  if (length > UNMASK_REASON_MAX) return { ok: false, message: `열람 사유는 ${UNMASK_REASON_MAX}자까지 적을 수 있습니다` };
  return { ok: true, body: { fields, reason, ...(i.orderId !== undefined ? { orderId: i.orderId } : {}) } };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nstr = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const bool = (v: unknown): boolean => v === true;

export function summaryOf(raw: unknown): FanSummary | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.accountId !== 'string' || v.accountId.length === 0) return null;
  return {
    accountId: v.accountId,
    memberCode: str(v.memberCode),
    nickname: str(v.nickname),
    status: str(v.status) || 'ACTIVE',
    mergedIntoAccountId: nstr(v.mergedIntoAccountId),
  };
}

export function hitOf(raw: unknown): FanHit | null {
  const summary = summaryOf(raw);
  if (!summary) return null;
  const { accountId, memberCode, nickname, status } = summary;
  const v = raw as Record<string, unknown>;
  return { accountId, memberCode, nickname, status, nameMasked: nstr(v.nameMasked), phoneMasked: nstr(v.phoneMasked), emailMasked: nstr(v.emailMasked) };
}

export function detailOf(raw: unknown): FanDetail | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.accountId !== 'string' || v.accountId.length === 0) return null;
  const restriction = (v.bookingRestriction ?? null) as Record<string, unknown> | null;
  return {
    accountId: v.accountId,
    memberCode: str(v.memberCode),
    nickname: str(v.nickname),
    status: str(v.status) || 'ACTIVE',
    nameMasked: nstr(v.nameMasked),
    phoneMasked: nstr(v.phoneMasked),
    emailMasked: nstr(v.emailMasked),
    identityVerifiedAt: nstr(v.identityVerifiedAt),
    loginProviders: Array.isArray(v.loginProviders) ? v.loginProviders.filter((x): x is string => typeof x === 'string') : [],
    mergeHistory: Array.isArray(v.mergeHistory)
      ? v.mergeHistory
          .map((m) => (typeof m === 'object' && m !== null ? (m as Record<string, unknown>) : {}))
          .filter((m) => typeof m.absorbedAccountId === 'string' && typeof m.mergedAt === 'string')
          .map((m) => ({ absorbedAccountId: m.absorbedAccountId as string, mergedAt: m.mergedAt as string }))
      : [],
    bookingRestriction: restriction
      ? { reasonCode: str(restriction.reasonCode), startsAt: str(restriction.startsAt), endsAt: str(restriction.endsAt), appealDueAt: str(restriction.appealDueAt) }
      : null,
    selfRequestCaseIds: Array.isArray(v.selfRequestCaseIds) ? v.selfRequestCaseIds.filter((x): x is string => typeof x === 'string') : [],
  };
}

export function unmaskingOf(raw: unknown): FanUnmasking | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.reason !== 'string') return null;
  return { name: nstr(v.name), phone: nstr(v.phone), email: nstr(v.email), reason: v.reason, unmaskedAt: str(v.unmaskedAt) };
}

export function pageOf<T>(raw: unknown, map: (item: unknown) => T | null): Page<T> {
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const items = Array.isArray(v.items) ? v.items.map(map).filter((x): x is T => x !== null) : [];
  return { items, nextCursor: typeof v.nextCursor === 'string' ? v.nextCursor : null };
}

export const orderOf = (raw: unknown): FanOrder | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.orderId !== 'string') return null;
  return {
    orderId: v.orderId,
    orderNo: str(v.orderNo),
    reservationNo: nstr(v.reservationNo),
    kind: str(v.kind) || 'TICKET',
    title: str(v.title),
    status: str(v.status),
    amount: num(v.amount),
    orderedAt: str(v.orderedAt),
    buyerNameMasked: nstr(v.buyerNameMasked),
    buyerPhoneMasked: nstr(v.buyerPhoneMasked),
  };
};

export const ticketOf = (raw: unknown): FanTicket | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.ticketId !== 'string') return null;
  return {
    ticketId: v.ticketId,
    orderId: str(v.orderId),
    title: str(v.title),
    seatLabel: str(v.seatLabel),
    status: str(v.status),
    transferLocked: bool(v.transferLocked),
    holderIsPayer: bool(v.holderIsPayer),
  };
};

export const transferOf = (raw: unknown): FanTransfer | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.offerId !== 'string') return null;
  return {
    offerId: v.offerId,
    ticketId: str(v.ticketId),
    direction: str(v.direction) || 'SENT',
    counterpartNicknameMasked: nstr(v.counterpartNicknameMasked),
    status: str(v.status),
    createdAt: str(v.createdAt),
    closedAt: nstr(v.closedAt),
  };
};

export const queueEntryOf = (raw: unknown): FanQueueEntry | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.eventId !== 'string') return null;
  return { eventId: v.eventId, title: str(v.title), status: str(v.status), enteredAt: str(v.enteredAt), endedAt: nstr(v.endedAt) };
};

export const caseOf = (raw: unknown): FanCase | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.caseId !== 'string') return null;
  return {
    caseId: v.caseId,
    kind: str(v.kind),
    status: str(v.status),
    category: str(v.category),
    dueState: str(v.dueState) || 'NONE',
    createdAt: str(v.createdAt),
    ...(typeof v.resultDueAt === 'string' ? { resultDueAt: v.resultDueAt } : {}),
  };
};

/** 탭과 켜짐 여부. [대기 참여]는 본인 확인을 요청한 건이 있고 CS 담당자일 때만 연다(d5 §7.14, docs/planning/03 §3) */
export function tabsFor(detail: FanDetail | null, role: OpsRole): { key: FanTab; label: string; enabled: boolean; reason: string | null }[] {
  const cs = role === 'cs_agent' || role === 'cs_lead';
  const selfRequest = (detail?.selfRequestCaseIds.length ?? 0) > 0;
  return [
    { key: 'orders', label: '주문', enabled: cs, reason: cs ? null : 'CS 담당자만 봅니다' },
    { key: 'tickets', label: '티켓', enabled: cs, reason: cs ? null : 'CS 담당자만 봅니다' },
    { key: 'transfers', label: '양도', enabled: cs, reason: cs ? null : 'CS 담당자만 봅니다' },
    { key: 'queue', label: '대기 참여', enabled: cs && selfRequest, reason: !cs ? 'CS 담당자만 봅니다' : selfRequest ? null : '본인 확인을 요청한 문의·건이 없습니다' },
    { key: 'cases', label: '문의·건', enabled: true, reason: null },
  ];
}

export const statusLabel = (status: string): string => ({ ACTIVE: '정상', WITHDRAWAL_PENDING: '탈퇴 유예', MERGED: '병합됨', DELETED: '삭제됨' })[status] ?? '확인 필요';
export const statusBadge = (status: string): string => (status === 'ACTIVE' ? 'badge badge-success' : status === 'MERGED' || status === 'DELETED' ? 'badge badge-outline' : 'badge badge-warning');
export const fieldLabel = (f: UnmaskField): string => ({ NAME: '이름', PHONE: '휴대폰 번호', EMAIL: '이메일' })[f];
export const directionLabel = (d: string): string => (d === 'RECEIVED' ? '받음' : '보냄');
export const caseStatusLabel = (s: string): string => ({ OPEN: '열림', IN_PROGRESS: '진행 중', RESOLVED: '해결' })[s] ?? '확인 필요';
export const dueStateLabel = (s: string): string => ({ ON_TRACK: '정상', DUE_SOON: '1영업일 안', OVERDUE: '기한 넘김', NONE: '기한 없음' })[s] ?? '확인 필요';

export function kstDateTime(iso: string): string {
  if (!iso) return '—';
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '—';
  return t.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function kstClock(iso: string): string {
  if (!iso) return '—';
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '—';
  return t.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
}

export const wonText = (n: number): string => `${n.toLocaleString('ko-KR')}원`;

/** 서버 Problem을 화면 글로 바꾼다. 서버 title 원문은 쓰지 않는다(docs/frontend.md §4.1) */
export function problemOf(e: unknown): { status: number; type: string } {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  return { status: typeof p.status === 'number' ? p.status : 0, type: typeof p.type === 'string' ? p.type.split('/').pop() ?? '' : '' };
}

export function problemText(status: number, type: string): string {
  if (type === 'invalid-fan') return '서버 응답에서 계정을 읽지 못했습니다. 다시 시도해 주세요';
  if (type === 'reason-required' || type === 'reason-too-short' || type === 'reason-too-long') return '열람 사유는 5자 이상 500자까지 적어 주세요';
  if (type === 'field-not-on-order') return '주문에는 이메일이 없습니다';
  if (status === 403) return '이 팬을 볼 권한이 없습니다';
  if (status === 404) return '찾는 계정이 없습니다';
  if (status === 410) return '탈퇴·보존 기간이 끝나 값을 지웠습니다';
  if (status === 422) return '입력한 값을 다시 확인해 주세요';
  if (status === 429) return '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 503) return '잠시 뒤 다시 시도해 주세요';
  if (status >= 500) return '서버에서 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return '요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
