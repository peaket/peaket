// 팬 조회의 메모리 원천(F-06-5 시험·local). 실제 개인정보가 아닌 가짜 계정만 넣는다.
// 가린 값은 넣을 때가 아니라 읽을 때 서버가 만든다(원문 칸은 이 어댑터 안에만 있다).
// 운영 어댑터가 없는 지금은 AppModule이 이 저장소를 쓰지 않고 UnavailableFanLookupSource를 쓴다(계획 §4).
import {
  maskEmail,
  maskName,
  maskNickname,
  maskPhone,
  pageOf,
  sortKey,
  type FanCase,
  type FanDetail,
  type FanOrder,
  type FanOrderKind,
  type FanPage,
  type FanQueueEntry,
  type FanSearchHit,
  type FanSearchTerm,
  type FanStatus,
  type FanSummary,
  type FanTicket,
  type FanTransfer,
  type FanTransferDirection,
} from '../domain/fan-lookup.js';
import type { FanAccessEntry, FanAccessLog, FanAccountRecord, FanAccountSource, FanCaseSource, FanLookupInput, FanOrderSource, FanQueueSource, FanRefundSource, FanSearchAccessEntry, FanTicketSource, FanTransferSource, PageQuery } from '../domain/ports.js';

export interface FanSeedOrder {
  orderId: string;
  orderNo: string;
  reservationNo?: string | null;
  kind: FanOrderKind;
  eventId?: string | null;
  title: string;
  status: string;
  amount: number;
  orderedAt: string;
  /** 남은 환급액. 없으면 주문 금액이다 */
  refundableAmount?: number;
  /** 원문. 응답에는 가린 값만 나간다. 주문에 저장된 예매자 값이다 */
  buyerName?: string | null;
  buyerPhone?: string | null;
}

export interface FanSeedTicket {
  ticketId: string;
  orderId: string;
  eventId: string;
  title: string;
  seatLabel: string;
  status: string;
  transferLocked?: boolean;
  holderIsPayer?: boolean;
  issuedAt: string;
}

export interface FanSeedTransfer {
  offerId: string;
  ticketId: string;
  direction: FanTransferDirection;
  counterpartNickname?: string | null;
  status: string;
  createdAt: string;
  closedAt?: string | null;
}

export interface FanSeedQueueEntry {
  eventId: string;
  title: string;
  status: string;
  enteredAt: string;
  endedAt?: string | null;
}

export interface FanSeed {
  accountId: string;
  memberCode: string;
  nickname: string;
  status: FanStatus;
  mergedIntoAccountId?: string | null;
  /** 저장된 예매자 성명·휴대폰 번호·이메일 원문. 없으면 null이다 */
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  identityVerifiedAt?: string | null;
  loginProviders?: string[];
  mergeHistory?: { absorbedAccountId: string; mergedAt: string }[];
  bookingRestriction?: { reasonCode: string; startsAt: string; endsAt: string; appealDueAt: string } | null;
  selfRequestCaseIds?: string[];
  /** 보존 기간이 끝나 원문을 지운 계정(탈퇴·파기). 열람은 410이다 */
  retentionEnded?: boolean;
  orders?: FanSeedOrder[];
  tickets?: FanSeedTicket[];
  transfers?: FanSeedTransfer[];
  queueEntries?: FanSeedQueueEntry[];
  cases?: FanCase[];
}

const orderKey = (o: FanOrder) => sortKey(o.orderedAt, o.orderId);
const ticketKey = (t: FanTicket) => sortKey('ticket', t.ticketId);
const transferKey = (t: FanTransfer) => sortKey(t.createdAt, t.offerId);
const queueKey = (q: FanQueueEntry) => sortKey(q.enteredAt, q.eventId);
const caseKey = (c: FanCase) => sortKey(c.createdAt, c.caseId);

/** CS 담당자에게 보이지 않는 건(openapi listOpsFanCases: 정산 건은 정산 이의만) */
const CS_HIDDEN_KINDS: ReadonlySet<string> = new Set([
  'SELLER_KYC_REQUIRED',
  'PAYOUT_ERROR',
  'PAYOUT_FAILED',
  'PAYOUT_DELAYED',
  'PORTONE_PAYOUT_EXECUTION',
  'PORTONE_LEDGER_MISMATCH',
  'PG_BALANCE_MISMATCH',
]);
/** 역할과 상관없이 팬 조회에 드러내지 않는 건(부정 거래 소명은 지정 조사관 밖으로, 신고자 건은 신고자에게) */
const NEVER_SHOWN_KINDS: ReadonlySet<string> = new Set(['APPEAL', 'FRAUD_OBJECTION_COMPENSATION', 'CONTENT_REPORT']);

export class MemoryFanAccessLog implements FanAccessLog {
  readonly entries: FanAccessEntry[] = [];
  readonly searches: FanSearchAccessEntry[] = [];
  fail = false;

  async record(entry: FanAccessEntry): Promise<void> {
    if (this.fail) throw new Error('access log unavailable');
    this.entries.push({ ...entry, fields: [...entry.fields] });
  }

  async recordSearch(entry: FanSearchAccessEntry): Promise<void> {
    if (this.fail) throw new Error('access log unavailable');
    this.searches.push({ ...entry });
  }
}

export class MemoryFanLookupSource implements FanAccountSource, FanRefundSource {
  readonly #accounts = new Map<string, FanSeed>();

  constructor(seeds: readonly FanSeed[] = []) {
    for (const seed of seeds) this.#accounts.set(seed.accountId, seed);
  }

  /** 시험이 계정을 더한다. 같은 ID는 덮어쓴다 */
  seed(seed: FanSeed): void {
    this.#accounts.set(seed.accountId, seed);
  }

  async find(input: FanLookupInput): Promise<FanSummary | undefined> {
    const found = [...this.#accounts.values()].find((a) => {
      if (input.memberCode !== undefined) return a.memberCode.toUpperCase() === input.memberCode.toUpperCase();
      if (input.orderNo !== undefined) return (a.orders ?? []).some((o) => o.orderNo === input.orderNo);
      if (input.reservationNo !== undefined) return (a.orders ?? []).some((o) => o.reservationNo === input.reservationNo);
      return false;
    });
    return found ? summaryOf(found) : undefined;
  }

  async search(term: FanSearchTerm, limit: number): Promise<readonly FanSearchHit[]> {
    return [...this.#accounts.values()]
      .filter((a) => !a.retentionEnded && storedKeyOf(a, term.by) === term.value)
      .sort((a, b) => (a.accountId < b.accountId ? -1 : 1))
      .slice(0, limit)
      .map(hitOf);
  }

  async detail(accountId: string): Promise<FanAccountRecord | undefined> {
    const seed = this.#accounts.get(accountId);
    if (!seed) return undefined;
    return { view: detailOf(seed), accountIds: groupOf(seed) };
  }

  async unmask(input: { accountId: string; fields: readonly ('NAME' | 'PHONE' | 'EMAIL')[]; orderId?: string }) {
    const seed = this.#accounts.get(input.accountId);
    if (!seed) return { kind: 'not-found' as const };
    if (seed.retentionEnded || seed.status === 'DELETED') return { kind: 'retention-ended' as const };
    if (input.orderId !== undefined) {
      const order = groupOf(seed)
        .map((id) => this.#accounts.get(id))
        .flatMap((s) => s?.orders ?? [])
        .find((o) => o.orderId === input.orderId);
      if (!order) return { kind: 'order-not-found' as const };
      if (input.fields.includes('EMAIL')) return { kind: 'email-not-on-order' as const };
      return {
        kind: 'unmasked' as const,
        name: input.fields.includes('NAME') ? (order.buyerName ?? null) : null,
        phone: input.fields.includes('PHONE') ? (order.buyerPhone ?? null) : null,
        email: null,
      };
    }
    return {
      kind: 'unmasked' as const,
      name: input.fields.includes('NAME') ? (seed.name ?? null) : null,
      phone: input.fields.includes('PHONE') ? (seed.phone ?? null) : null,
      email: input.fields.includes('EMAIL') ? (seed.email ?? null) : null,
    };
  }

  /** 굿즈 주문은 purchase-svc에 없다. 주문을 가진 계정이 결제자다 */
  async refundBasis(orderId: string) {
    for (const account of this.#accounts.values()) {
      const order = (account.orders ?? []).find((o) => o.orderId === orderId && o.kind === 'TICKET');
      if (order) return { payerAccountId: account.accountId, basis: { orderId, refundableAmount: order.refundableAmount ?? order.amount, entryRecorded: false, entryStartsAt: null } };
    }
    return undefined;
  }

  async pageOrders(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanOrder>> {
    const rows = this.#rowsOf(accountIds, (s) => s.orders ?? []).map(orderOf).sort((a, b) => (orderKey(a) < orderKey(b) ? 1 : -1));
    return pageOf(rows, orderKey, q.after, q.limit);
  }

  async pageTickets(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanTicket>> {
    const rows = this.#rowsOf(accountIds, (s) => s.tickets ?? []).map(ticketOf).sort((a, b) => (ticketKey(a) < ticketKey(b) ? 1 : -1));
    return pageOf(rows, ticketKey, q.after, q.limit);
  }

  async pageTransfers(accountIds: readonly string[], q: PageQuery): Promise<FanPage<FanTransfer>> {
    const rows = this.#rowsOf(accountIds, (s) => s.transfers ?? []).map(transferOf).sort((a, b) => (transferKey(a) < transferKey(b) ? 1 : -1));
    return pageOf(rows, transferKey, q.after, q.limit);
  }

  async pageQueue(accountIds: readonly string[], caseId: string, q: PageQuery): Promise<FanPage<FanQueueEntry>> {
    const rows = this.#rowsOf(accountIds, (s) => (s.selfRequestCaseIds ?? []).includes(caseId) ? (s.queueEntries ?? []) : [])
      .map(queueOf)
      .sort((a, b) => (queueKey(a) < queueKey(b) ? 1 : -1));
    return pageOf(rows, queueKey, q.after, q.limit);
  }

  // 포트 메서드 이름은 다섯 목록이 같다(page). TS가 한 클래스에서 이름을 겹치지 못하게 해 어댑터가 이름을 나눠 두고 아래에서 묶는다
  readonly orders: FanOrderSource = { page: (a, q) => this.pageOrders(a, q) };
  readonly tickets: FanTicketSource = { page: (a, q) => this.pageTickets(a, q) };
  readonly transfers: FanTransferSource = { page: (a, q) => this.pageTransfers(a, q) };
  readonly queue: FanQueueSource = { page: (a, c, q) => this.pageQueue(a, c, q) };
  readonly cases: FanCaseSource = { page: (a, actor, q) => this.pageCases(a, actor, q) };

  async pageCases(accountIds: readonly string[], actor: { role: string }, q: PageQuery): Promise<FanPage<FanCase>> {
    const cs = actor.role === 'cs_agent' || actor.role === 'cs_lead';
    const rows = this.#rowsOf(accountIds, (s) => s.cases ?? [])
      .filter((c) => !NEVER_SHOWN_KINDS.has(c.kind) && !(cs && CS_HIDDEN_KINDS.has(c.kind)))
      .map(caseOf)
      .sort((a, b) => (caseKey(a) < caseKey(b) ? 1 : -1));
    return pageOf(rows, caseKey, q.after, q.limit);
  }

  #rowsOf<T>(accountIds: readonly string[], pick: (seed: FanSeed) => readonly T[]): T[] {
    const out: T[] = [];
    for (const id of accountIds) {
      const seed = this.#accounts.get(id);
      if (seed) out.push(...pick(seed));
    }
    return out;
  }
}

function summaryOf(s: FanSeed): FanSummary {
  return {
    accountId: s.accountId,
    memberCode: s.memberCode,
    nickname: s.nickname,
    status: s.status,
    mergedIntoAccountId: s.mergedIntoAccountId ?? null,
  };
}

/** 저장 값을 찾는 값(searchTermOf)과 같은 꼴로 맞춘다. identity-svc의 찾기 식과 같은 규칙이다 */
function storedKeyOf(s: FanSeed, by: FanSearchTerm['by']): string | undefined {
  switch (by) {
    case 'name':
      return s.name?.trim().normalize('NFC');
    case 'phone':
      return s.phone?.replace(/[^0-9]/g, '');
    case 'email':
      return s.email?.toLowerCase();
  }
}

function hitOf(s: FanSeed): FanSearchHit {
  const { accountId, memberCode, nickname, status, nameMasked, phoneMasked, emailMasked } = detailOf(s);
  return { accountId, memberCode, nickname, status, nameMasked, phoneMasked, emailMasked };
}

function detailOf(s: FanSeed): FanDetail {
  return {
    accountId: s.accountId,
    memberCode: s.memberCode,
    nickname: s.nickname,
    status: s.status,
    nameMasked: s.retentionEnded ? null : maskName(s.name),
    phoneMasked: s.retentionEnded ? null : maskPhone(s.phone),
    emailMasked: s.retentionEnded ? null : maskEmail(s.email),
    identityVerifiedAt: s.identityVerifiedAt ?? null,
    loginProviders: [...(s.loginProviders ?? [])],
    mergeHistory: [...(s.mergeHistory ?? [])].map((m) => ({ ...m })),
    bookingRestriction: s.bookingRestriction ? { ...s.bookingRestriction } : null,
    selfRequestCaseIds: [...(s.selfRequestCaseIds ?? [])],
  };
}

/** 대표 계정과 흡수 계정. 흡수 계정은 병합 이력에만 있다 */
function groupOf(s: FanSeed): string[] {
  return [...new Set([s.accountId, ...(s.mergeHistory ?? []).map((m) => m.absorbedAccountId)])];
}

function orderOf(o: FanSeedOrder): FanOrder {
  return {
    orderId: o.orderId,
    orderNo: o.orderNo,
    reservationNo: o.reservationNo ?? null,
    kind: o.kind,
    eventId: o.eventId ?? null,
    title: o.title,
    status: o.status,
    amount: o.amount,
    orderedAt: o.orderedAt,
    buyerNameMasked: maskName(o.buyerName),
    buyerPhoneMasked: maskPhone(o.buyerPhone),
  };
}

function ticketOf(t: FanSeedTicket): FanTicket {
  return {
    ticketId: t.ticketId,
    orderId: t.orderId,
    eventId: t.eventId,
    title: t.title,
    seatLabel: t.seatLabel,
    status: t.status,
    transferLocked: t.transferLocked ?? false,
    holderIsPayer: t.holderIsPayer ?? true,
  };
}

function transferOf(t: FanSeedTransfer): FanTransfer {
  return {
    offerId: t.offerId,
    ticketId: t.ticketId,
    direction: t.direction,
    counterpartNicknameMasked: maskNickname(t.counterpartNickname),
    status: t.status,
    createdAt: t.createdAt,
    closedAt: t.closedAt ?? null,
  };
}

function queueOf(q: FanSeedQueueEntry): FanQueueEntry {
  return {
    eventId: q.eventId,
    title: q.title,
    status: q.status,
    enteredAt: q.enteredAt,
    endedAt: q.endedAt ?? null,
  };
}

function caseOf(c: FanCase): FanCase {
  return { ...c };
}
