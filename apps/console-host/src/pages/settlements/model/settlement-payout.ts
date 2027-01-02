// SCR-049 정산 지급 연결 화면의 순수 부분(BAT-630 LCH-110, d5 §7.10, settlement §9).
// 역할 판정·금액·날짜·승인 기한·API 응답을 화면 모양으로 바꾸는 함수만 둔다.
import { ApiError } from '@peaket/api-client';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { kstDate, kstDateTime } from '@/shared/lib/kst';

/** 묶을 때 본 결제사 지급 가능 잔액. 포트원은 operator가 콘솔에서 보고 적은 값이다 */
export interface PgBalance {
  amount: number;
  /** 토스페이먼츠만: 정산 주기가 지나지 않아 아직 줄 수 없는 금액 */
  pendingAmount: number | null;
  /** 포트원만: 이체 원장으로 계산한 잔액 */
  ledgerAmount: number | null;
  isTyped: boolean;
  observedAt: string | null;
  observedBy: string | null;
}

/** 결제 상점. ONSITE는 매표소 단말기다(ADR-0648) */
export type PgStore = 'STANDARD' | 'ESCROW' | 'ONSITE';
export const PG_STORE_LABEL: Readonly<Record<PgStore, string>> = { STANDARD: '일반', ESCROW: '에스크로', ONSITE: '현장 단말기' };
/** 결제 상점은 늘 수 있다(계약의 x-extensible-enum). null은 이 화면이 모르는 상점이다 */
export const storeName = (store: PgStore | null): string => (store === null ? '알 수 없는' : PG_STORE_LABEL[store]);

export interface BatchRow {
  batchId: string;
  pg: 'TOSS' | 'PORTONE';
  pgStore: PgStore | null;
  payoutDate: string;
  totalAmount: number;
  statementCount: number;
  status: string;
  approvalId: string | null;
  approvalDueAt: string | null;
  portoneBulkPayoutId: string | null;
  /** 서버가 남긴 값이 없으면 null(잔액을 남기기 전에 만든 묶음과 확인 전의 포트원 묶음) */
  pgBalance: PgBalance | null;
  /** 마지막 지급 요청이 끝까지 가지 못한 까닭 */
  lastSubmitError: string | null;
  nextSubmitAt: string | null;
  submitDeadlineAt: string | null;
}

export interface StatementRow {
  statementId: string;
  kind: 'EVENT' | 'PRODUCT';
  eventId: string | null;
  /** 판매자 상호. 서버가 아직 모르면 null */
  promoterName: string | null;
  /** 상품 정산서의 주(KST 날짜) */
  periodStart: string | null;
  periodEnd: string | null;
  pg: 'TOSS' | 'PORTONE';
  pgStore: PgStore | null;
  grossAmount: number;
  refundAmount: number;
  commissionAmount: number;
  commissionVat: number;
  offsetAmount: number;
  adjustmentAmount: number;
  returnFeeAmount: number;
  payoutAmount: number;
  /** 몇 번째 판인가. 다시 계산하면 1 오른다 */
  revision: number;
  /** 대사가 끝나지 않아 이번 계산에서 뺀 결제 수 */
  excludedCount: number;
  status: string;
  holdReason: string | null;
  payoutDate: string | null;
  payoutBankCode: string | null;
  payoutAccountLast4: string | null;
  payoutBatchId: string | null;
}

export interface PayoutRow {
  payoutId: string;
  statementId: string;
  seq: number;
  amount: number;
  refPayoutId: string;
  pgPayoutId: string | null;
  status: string;
  errorCode: string | null;
  transferCheck: string | null;
}

export interface KycNoticeRow {
  promoterId: string;
  promoterName: string | null;
  sellerStatus: string;
  from: string;
  to: string;
  amount: number;
  threshold: number;
  notice: boolean;
}

export interface ReceivableRow {
  receivableId: string;
  promoterId: string;
  /** 판매 승인 때 받은 파트너사 상호. 없거나 빈 값이면 null이고 화면은 promoterId를 보인다(F-07-15-partner) */
  promoterName: string | null;
  pg: 'TOSS' | 'PORTONE' | null;
  cause: string;
  amount: number;
  remaining: number;
  status: string;
  createdAt?: string;
}

export interface BatchDetail {
  batch: BatchRow;
  statements: StatementRow[];
  payouts: PayoutRow[];
  holds: StatementRow[];
  kycNotices: KycNoticeRow[];
}

export interface ApprovalRow {
  approvalId: string;
  kind: string;
  targetRef: string;
  amount: number;
  status: string;
  requestedBy?: { adminAccountId?: string; role?: string } | undefined;
  requestedAt: string;
  dueAt: string | null;
  canApprove: boolean;
  /** 서버가 실으면 그 판. 승인·반려의 If-Match가 된다 */
  version?: number;
}

// 역할 판정 넷은 화면의 편의이고 서버가 요청마다 다시 막는다. 역할을 모르면(null) 읽기는 열고 쓰기는 닫는다.
export function canRead(role: ConsoleRole | null | undefined): boolean {
  return role !== 'cs_agent' && role !== 'cs_lead';
}

/** 확인 요청과 실행 기록은 operator만 한다. commander는 그것을 승인하는 쪽이라 둘 다 하지 않는다(openapi x-peaket-roles, POL-039) */
export function canRequest(role: ConsoleRole | null | undefined): boolean {
  return role === 'operator';
}

export function canRecordExecution(role: ConsoleRole | null | undefined): boolean {
  return role === 'operator';
}

export function canApprove(role: ConsoleRole | null | undefined): boolean {
  return role === 'commander';
}

export function won(n: number | null | undefined): string {
  return `₩${Number(n ?? 0).toLocaleString('ko-KR')}`;
}

/** 부호를 살린 금액. 조정처럼 더하기도 빼기도 하는 칸에 쓴다 */
export const signedWon = (n: number): string => (n > 0 ? `+${won(n)}` : n < 0 ? `−${won(-n)}` : won(0));

export const formatKst = kstDateTime;

/** 'YYYY-MM-DD'(KST 날짜) → '12/28(월)' */
export const formatDateKst = (value: string | null | undefined): string => kstDate(value ? `${value}T00:00:00+09:00` : null);

/** 앞(-1)·뒤(1) 지급일. 토·일은 지급일이 아니라 건너뛴다(공휴일은 서버가 가린다) */
export function payoutDateBeside(date: string, step: -1 | 1): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  do {
    d.setUTCDate(d.getUTCDate() + step);
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

/** 지급일 전 영업일 15시(KST). 서버 approvalDueAt과 같은 규칙이다(settlement §5.1). */
export function approvalDueAt(payoutDate: string): string {
  const [y, m, d] = payoutDate.split('-').map(Number);
  const base = new Date(Date.UTC(y!, m! - 1, d!));
  do {
    base.setUTCDate(base.getUTCDate() - 1);
  } while (base.getUTCDay() === 0 || base.getUTCDay() === 6);
  const yyyy = base.getUTCFullYear();
  const mm = String(base.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(base.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T15:00:00+09:00`;
}

export function remainingText(dueAt: string | null, now = new Date()): string {
  if (!dueAt) return '승인 기한 없음';
  const left = Date.parse(dueAt) - now.getTime();
  if (Number.isNaN(left)) return '승인 기한 없음';
  if (left <= 0) return '승인 기한 지남';
  const minutes = Math.floor(left / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}일 ${hours % 24}시간 남음`;
  return `${hours}시간 ${minutes % 60}분 남음`;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) ? v : 0);
const nullableStr = (v: unknown): string | null => (typeof v === 'string' ? v : null);
/** 앞뒤 공백을 지운 문자열. 문자열이 아니거나 빈 값이면 null이다(파트너 이름, F-07-15-partner) */
const trimmedStr = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  return trimmed === '' ? null : trimmed;
};

const recordOrNull = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function mapPgBalance(raw: unknown): PgBalance | null {
  const b = recordOrNull(raw);
  if (!b || typeof b.amount !== 'number') return null;
  return {
    amount: b.amount,
    pendingAmount: typeof b.pendingAmount === 'number' ? b.pendingAmount : null,
    ledgerAmount: typeof b.ledgerAmount === 'number' ? b.ledgerAmount : null,
    isTyped: b.source === 'OPERATOR_CONSOLE',
    observedAt: nullableStr(b.observedAt),
    observedBy: nullableStr(b.observedBy),
  };
}

const isPgStore = (v: unknown): v is PgStore => typeof v === 'string' && Object.hasOwn(PG_STORE_LABEL, v);
/** 모르는 상점을 일반으로 읽으면 다른 잔액의 돈으로 보인다 */
const pgStoreOf = (v: unknown): PgStore | null => (isPgStore(v) ? v : null);

/** 묶음 한 줄. PG가 모르는 값이면 TOSS로 두고, 승인 기한이 없으면 지급일에서 규칙대로 채운다 */
export function mapBatch(raw: Record<string, unknown>): BatchRow {
  const pg = raw.pg === 'PORTONE' ? 'PORTONE' : 'TOSS';
  return {
    batchId: str(raw.batchId),
    pg,
    pgStore: pgStoreOf(raw.pgStore),
    payoutDate: str(raw.payoutDate),
    totalAmount: num(raw.totalAmount),
    statementCount: num(raw.statementCount),
    status: str(raw.status),
    approvalId: nullableStr(raw.approvalId),
    approvalDueAt: nullableStr(raw.approvalDueAt) ?? (str(raw.payoutDate) ? approvalDueAt(str(raw.payoutDate)) : null),
    portoneBulkPayoutId: nullableStr(raw.portoneBulkPayoutId),
    pgBalance: mapPgBalance(raw.pgBalance),
    lastSubmitError: nullableStr(raw.lastSubmitError),
    nextSubmitAt: nullableStr(raw.nextSubmitAt),
    submitDeadlineAt: nullableStr(raw.submitDeadlineAt),
  };
}

export function mapStatement(raw: Record<string, unknown>): StatementRow {
  return {
    statementId: str(raw.statementId),
    kind: raw.kind === 'PRODUCT' ? 'PRODUCT' : 'EVENT',
    eventId: nullableStr(raw.eventId),
    promoterName: trimmedStr(raw.promoterName),
    periodStart: nullableStr(raw.periodStart),
    periodEnd: nullableStr(raw.periodEnd),
    pg: raw.pg === 'PORTONE' ? 'PORTONE' : 'TOSS',
    pgStore: pgStoreOf(raw.pgStore),
    grossAmount: num(raw.grossAmount),
    refundAmount: num(raw.refundAmount),
    commissionAmount: num(raw.commissionAmount),
    commissionVat: num(raw.commissionVat),
    offsetAmount: num(raw.offsetAmount),
    adjustmentAmount: num(raw.adjustmentAmount),
    returnFeeAmount: num(raw.returnFeeAmount),
    payoutAmount: num(raw.payoutAmount),
    revision: num(raw.revision),
    excludedCount: Array.isArray(raw.excludedPayments) ? raw.excludedPayments.length : 0,
    status: str(raw.status),
    holdReason: nullableStr(raw.holdReason),
    payoutDate: nullableStr(raw.payoutDate),
    payoutBankCode: nullableStr(raw.payoutBankCode),
    payoutAccountLast4: nullableStr(raw.payoutAccountLast4),
    payoutBatchId: nullableStr(raw.payoutBatchId),
  };
}

export function mapPayout(raw: Record<string, unknown>): PayoutRow {
  return {
    payoutId: str(raw.payoutId),
    statementId: str(raw.statementId),
    seq: num(raw.seq),
    amount: num(raw.amount),
    refPayoutId: str(raw.refPayoutId),
    pgPayoutId: nullableStr(raw.pgPayoutId),
    status: str(raw.status),
    errorCode: nullableStr(raw.errorCode),
    transferCheck: nullableStr(raw.transferCheck),
  };
}

export function mapBatchDetail(raw: Record<string, unknown>): BatchDetail {
  return {
    batch: mapBatch((raw.batch ?? {}) as Record<string, unknown>),
    statements: Array.isArray(raw.statements) ? raw.statements.map((x) => mapStatement(x as Record<string, unknown>)) : [],
    payouts: Array.isArray(raw.payouts) ? raw.payouts.map((x) => mapPayout(x as Record<string, unknown>)) : [],
    holds: Array.isArray(raw.holds) ? raw.holds.map((x) => mapStatement(x as Record<string, unknown>)) : [],
    kycNotices: Array.isArray(raw.kycNotices)
      ? raw.kycNotices.map((x) => {
          const o = x as Record<string, unknown>;
          return { promoterId: str(o.promoterId), promoterName: trimmedStr(o.promoterName), sellerStatus: str(o.sellerStatus), from: str(o.from), to: str(o.to), amount: num(o.amount), threshold: num(o.threshold), notice: o.notice === true };
        })
      : [],
  };
}

export function mapApproval(raw: Record<string, unknown>): ApprovalRow {
  return {
    approvalId: str(raw.approvalId),
    kind: str(raw.kind),
    targetRef: str(raw.targetRef),
    amount: num(raw.amount),
    status: str(raw.status),
    requestedBy: (raw.requestedBy ?? undefined) as ApprovalRow['requestedBy'],
    requestedAt: str(raw.requestedAt),
    dueAt: nullableStr(raw.dueAt),
    canApprove: raw.canApprove === true,
    ...(typeof raw.version === 'number' ? { version: raw.version } : {}),
  };
}

export function mapReceivable(raw: Record<string, unknown>): ReceivableRow {
  return {
    receivableId: str(raw.receivableId),
    promoterId: str(raw.promoterId),
    promoterName: trimmedStr(raw.promoterName),
    pg: raw.pg === 'TOSS' || raw.pg === 'PORTONE' ? raw.pg : null,
    cause: str(raw.cause),
    amount: num(raw.amount),
    remaining: num(raw.remaining),
    status: str(raw.status),
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
  };
}

/**
 * 미수금 표·확인 대화상자의 파트너 칸 글(F-07-15-partner). 이름이 있으면 이름을, 없거나 공백이면
 * promoterId를 보인다. d5 §7.10 ⑤에 '이름 미확인' 같은 별도 글이 없어 ID를 대신 쓴다.
 */
export function receivablePartnerLabel(row: ReceivableRow): string {
  return trimmedStr(row.promoterName) ?? row.promoterId;
}

// ── 미수금 목록 쪽 잇기(SCR-049 ⑤, F-07-15-cursor, guidelines §3) ──
// 더 읽기는 받은 쪽을 뒤에 붙이고 같은 receivableId는 한 번만 그린다. 끝은 nextCursor null로만 판정한다.

/** 서버 목록 한 쪽. nextCursor는 모르는 모양이면 null로 닫는다 */
export interface ReceivablePageData {
  items: ReceivableRow[];
  nextCursor?: unknown;
}

export interface ReceivablePageAppend {
  rows: ReceivableRow[];
  nextCursor: string | null;
  /** 방금 보낸 커서가 그대로 돌아왔다. 더 부르지 않고 오류로 끝낸다 */
  repeated: boolean;
}

/**
 * 지금 목록 뒤에 받은 쪽을 붙인다. 같은 receivableId는 지금 줄을 그대로 두고 새 줄만 붙이며,
 * nextCursor가 null·빈 문자열·문자열 아님이면 끝(null)으로 닫는다. sentCursor와 같은 커서가 오면 repeated다.
 */
export function appendReceivablePage(current: readonly ReceivableRow[], page: ReceivablePageData, sentCursor: string | null): ReceivablePageAppend {
  const nextCursor = typeof page.nextCursor === 'string' && page.nextCursor !== '' ? page.nextCursor : null;
  const repeated = nextCursor !== null && sentCursor !== null && nextCursor === sentCursor;
  if (repeated) return { rows: [...current], nextCursor: null, repeated: true };
  const seen = new Set(current.map((row) => row.receivableId));
  const rows = [...current];
  for (const row of page.items) {
    if (seen.has(row.receivableId)) continue;
    seen.add(row.receivableId);
    rows.push(row);
  }
  return { rows, nextCursor, repeated: false };
}

export function holdLabel(reason: string | null): string {
  switch (reason) {
    case 'KYC':
      return 'KYC 필요';
    case 'ACCOUNT_CHANGE':
      return '정산 계좌 변경 보류';
    case 'BALANCE':
      return '결제사 잔액 부족';
    case 'ACCOUNT_MISMATCH':
      return '포트원 계좌 불일치';
    case 'SALE_SUSPENDED':
      return '판매 중지';
    case 'RECALCULATION':
      return '회차 취소·연기로 다시 계산 중';
    default:
      return '보류';
  }
}

/** '토스페이먼츠 에스크로 상점'. 포트원은 상점을 나누지 않는다 */
export const storeLabel = ({ pg, pgStore }: Pick<BatchRow, 'pg' | 'pgStore'>): string =>
  pg === 'PORTONE' ? '포트원' : `토스페이먼츠 ${storeName(pgStore)} 상점`;

/** 판매자. 상호를 모르면 모른다고 적는다 */
export const promoterText = (name: string | null): string => name ?? '상호 확인 전';

/** 거래액·상계 따위를 더하고 빼 지급액이 되는 차례(settlement §4.1). 0인 조정과 반품 배송비는 빼지 않고 함께 보인다 */
export const amountLines = (s: StatementRow): { label: string; amount: number }[] => [
  { label: '판매 대금', amount: s.grossAmount },
  { label: '환급', amount: -s.refundAmount },
  { label: '중개수수료', amount: -s.commissionAmount },
  { label: '수수료 부가세', amount: -s.commissionVat },
  { label: '미수금 상계', amount: -s.offsetAmount },
  { label: '수기 조정', amount: s.adjustmentAmount },
  { label: '반품 배송비', amount: s.returnFeeAmount },
];

/** 묶음·정산서·지급 건·승인 업무의 상태 이름. 같은 코드는 네 곳에서 뜻이 같다 */
const STATUS_LABELS: Readonly<Record<string, string>> = {
  PREPARED: '준비',
  PENDING_APPROVAL: '승인 대기',
  APPROVED: '승인됨',
  EXECUTING: '지급 요청 중',
  DONE: '실행 끝',
  REJECTED: '반려됨',
  EXPIRED: '승인 기한 지남',
  SUBMITTED: '지급 요청됨',
  COMPLETED: '지급 완료',
  PARTIAL_FAILED: '일부 실패',
  CALCULATED: '계산됨',
  NOTIFIED: '파트너에게 알림',
  DISPUTED: '이의 처리 중',
  CONFIRMED: '확정',
  HELD: '보류',
  SCHEDULED: '지급 예약됨',
  PAID: '지급됨',
  CARRIED_OVER: '미수금으로 이월',
  SUPERSEDED: '새 판으로 바뀜',
  REQUESTED: '결제사 답 기다림',
  IN_PROGRESS: '지급 진행 중',
  CANCELED: '취소됨',
  FAILED: '실패',
};
export const statusLabel = (status: string): string => STATUS_LABELS[status] ?? '확인 필요';

/** 출금 대사(포트원 이체 원장과 견준 결과, ADR-0108). 아직 견주지 않았으면 null */
export function transferCheckLabel(check: string | null): string | null {
  if (check === null) return null;
  return check === 'MATCHED' ? '출금 맞음' : check === 'MISMATCH' ? '출금 다름' : '출금 기록 없음';
}

// ── 미수금 수동 전이(SCR-049 ⑤, settlement §7, d5 §7.10·§9.2, ADR-0448, F-07-15-scr049) ──
// 단추·대화상자·성공 글·오류 문구의 값은 정본 d5 §7.10·§9.2 그대로다. 새 서버 규칙은 없다.

export type ReceivableActionKind = 'GUARANTEE' | 'BILLING' | 'COLLECTION' | 'WRITE_OFF';

export interface ReceivableActionView {
  kind: ReceivableActionKind;
  label: string;
  disabled: boolean;
  reason: 'role' | 'not-due' | null;
  dueAt: string | null;
}

export interface ReceivableForm {
  reason: string;
  amount: string;
}

export interface ReceivableFormError {
  /** 422는 그 칸으로 초점을 옮기고, 403·503은 null로 대화상자 안에 글만 보인다 */
  field: 'amount' | 'reason' | null;
  text: string;
}

export interface ReceivableProblem {
  text: string;
  reload: boolean;
  close: boolean;
  focus: 'amount' | 'reason' | null;
}

/** 단추 이름(d5 §7.10 ⑤ 줄). 차례는 OPEN이 보증 → 청구, BILLED가 회수 → 손실이다 */
const RECEIVABLE_ACTION_LABEL: Record<ReceivableActionKind, string> = {
  GUARANTEE: '보증으로 충당',
  BILLING: '청구',
  COLLECTION: '회수 기록',
  WRITE_OFF: '손실 처리',
};

export const RECEIVABLE_ROLE_REASON = '미수금 보증 충당·청구·회수·손실은 총괄 책임자가 합니다';

/** settlement §7 '보증금·이행보증보험 징수의 첫 구현': 미수금이 생긴 뒤 30일이 지나야 보증·청구할 수 있다 */
const RECEIVABLE_DUE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 청구·보증 유예가 끝나는 시각(발생 + 30일). 값은 여기 한 곳에만 둔다(settlement §7) */
export function receivableDueAt(createdAt: string | null | undefined): Date | null {
  if (!createdAt) return null;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return null;
  return new Date(created + RECEIVABLE_DUE_DAYS * DAY_MS);
}

/** 상태·역할·지금으로 단추를 정한다. OPEN(남은 금액 > 0)은 보증·청구, BILLED는 회수·손실, 끝난 줄은 빈 배열 */
export function receivableActions(row: ReceivableRow, role: ConsoleRole | null | undefined, now: Date): ReceivableActionView[] {
  let kinds: ReceivableActionKind[] = [];
  if (row.status === 'OPEN' && row.remaining > 0) kinds = ['GUARANTEE', 'BILLING'];
  else if (row.status === 'BILLED') kinds = ['COLLECTION', 'WRITE_OFF'];

  const due = receivableDueAt(row.createdAt);
  return kinds.map((kind) => {
    const label = RECEIVABLE_ACTION_LABEL[kind];
    // 권한 이유를 유예 이유보다 먼저 본다. viewer·operator에게도 단추를 숨기지 않고 막는다(ADR-0063).
    if (role !== 'commander') return { kind, label, disabled: true, reason: 'role' as const, dueAt: null };
    // 청구·보증만 유예를 본다. 발생일이 없거나 틀리면 판정하지 않고 켜 둔다(ADR-0448 A3).
    if ((kind === 'GUARANTEE' || kind === 'BILLING') && due && due.getTime() > now.getTime()) {
      return { kind, label, disabled: true, reason: 'not-due' as const, dueAt: due.toISOString() };
    }
    return { kind, label, disabled: false, reason: null, dueAt: null };
  });
}

/** Receivable.cause를 화면 글자로 바꾼다(settlement §7의 네 원인, 보드 board-d와 같은 한국어) */
export function receivableCauseLabel(cause: string | null | undefined): string {
  switch (cause) {
    case 'REFUND_AFTER_PAYOUT':
      return '지급 뒤 환불';
    case 'CHARGEBACK':
      return '카드 이의제기';
    case 'COMPENSATION_ADVANCE':
      return '배상금 미리 지급';
    case 'NEGATIVE_STATEMENT':
      return '음수 정산서';
    default:
      return '그 밖의 원인';
  }
}

/** 발생일을 KST 날짜로 보인다. 값이 없거나 틀리면 빈칸 표시 */
export function formatDayKst(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium' }).format(d);
}

const RECEIVABLE_AMOUNT_ERROR = '회수 금액은 1원부터 남은 금액까지입니다';
const RECEIVABLE_REASON_ERROR = '사유를 1~2,000자로 적어 주세요';

/** 회수일 때만 금액을 본다(쉼표 제거 뒤 정수, 1원~남은 금액). 사유는 trim 뒤 1~2,000자다 */
export function receivableFormError(kind: ReceivableActionKind, remaining: number, form: ReceivableForm): { field: 'amount' | 'reason'; text: string } | null {
  if (kind === 'COLLECTION') {
    const amountText = form.amount.replaceAll(',', '').trim();
    const amount = Number(amountText);
    if (amountText === '' || !Number.isSafeInteger(amount) || amount < 1 || amount > remaining) {
      return { field: 'amount', text: RECEIVABLE_AMOUNT_ERROR };
    }
  }
  const reason = form.reason.trim();
  if (reason.length < 1 || reason.length > 2_000) return { field: 'reason', text: RECEIVABLE_REASON_ERROR };
  return null;
}

/** ops 생성 함수에 넘길 본문. 보증·청구·손실은 사유만, 회수는 쉼표를 뺀 정수 금액과 사유다(계획 §3.2·§3.3) */
export function receivableBody(kind: 'COLLECTION', form: ReceivableForm): { reason: string; amount: number };
export function receivableBody(kind: Exclude<ReceivableActionKind, 'COLLECTION'>, form: ReceivableForm): { reason: string };
export function receivableBody(kind: ReceivableActionKind, form: ReceivableForm): { reason: string; amount?: number };
export function receivableBody(kind: ReceivableActionKind, form: ReceivableForm): { reason: string; amount?: number } {
  const reason = form.reason.trim();
  if (kind === 'COLLECTION') return { amount: Number(form.amount.replaceAll(',', '').trim()), reason };
  return { reason };
}

export function receivableNotice(kind: ReceivableActionKind, amount: number): string {
  switch (kind) {
    case 'GUARANTEE':
      return `보증으로 ${won(amount)}을 충당했습니다`;
    case 'COLLECTION':
      return `${won(amount)}을 회수로 기록했습니다`;
    case 'WRITE_OFF':
      return '손실로 처리했습니다';
    case 'BILLING':
      return '청구했습니다';
  }
}

const recordOf = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** 성공 응답의 receivable로 그 줄의 남은 금액·단계만 바꾸고 동작별 알림 글을 만든다. 모양이 틀리면 null(목록 다시 읽기) */
export function receivableResult(
  kind: ReceivableActionKind,
  row: ReceivableRow,
  data: Record<string, unknown> | null | undefined,
): { row: ReceivableRow; notice: string } | null {
  const body = recordOf(data);
  const receivable = recordOf(body?.receivable);
  const remaining = receivable?.remaining;
  const status = receivable?.status;
  if (typeof remaining !== 'number' || !Number.isSafeInteger(remaining) || typeof status !== 'string' || status === '') return null;

  const amount = kind === 'GUARANTEE' ? recordOf(body?.collection)?.amount : body?.amount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) return null;
  return { row: { ...row, remaining, status }, notice: receivableNotice(kind, amount) };
}

/**
 * 실패한 시도 뒤에 쓸 멱등 키(guidelines §4).
 * 아무것도 바꾸지 않고 끝난 실패(네트워크 0·503·재인증 403·검증 422)는 같은 키로 다시 보내고,
 * 끝난 시도(200·409·404)와 키 재사용 422는 null(다음 시도는 새 키)이다.
 */
export function receivableKeyAfter(key: string, attempt: { status: number; type?: string | undefined }): string | null {
  if (attempt.status === 0) return key;
  if (attempt.status === 503 && attempt.type === 'payout-dependency-unavailable') return key;
  if (attempt.status === 403 && attempt.type === 'reauth-required') return key;
  if (attempt.status === 422 && (attempt.type === 'invalid-receivable-amount' || attempt.type === 'invalid-receivable-action')) return key;
  return null;
}

const RECEIVABLE_DUE_LATER = '발생 30일이 지나야 할 수 있습니다';
const RECEIVABLE_NOT_OPEN = '열린 미수금이 아닙니다. 목록을 다시 불러왔습니다';
const RECEIVABLE_NOT_BILLED = '청구된 미수금이 아닙니다. 목록을 다시 불러왔습니다';
const RECEIVABLE_KEY_REUSED = '같은 요청 번호로 다른 내용을 보냈습니다. 대화상자를 닫고 다시 열어 주세요';
const RECEIVABLE_REAUTH = '다시 인증해 주세요';
const RECEIVABLE_DEPENDENCY_DOWN = '정산 서버에 잠시 닿지 못했습니다. 같은 대화상자에서 다시 시도해 주세요';

/** 서버의 답이 오지 않았다. 돈이 움직였을 수 있어 실패라고 적지 않는다. 같은 멱등 키를 남기므로 다시 실행해도 한 번만 처리된다 */
const RECEIVABLE_UNHEARD = '서버의 답을 받지 못해 처리되었는지 알 수 없습니다. 이 창에서 다시 실행해 주세요. 같은 요청은 한 번만 처리됩니다';

/** 오류를 d5 §9.2의 글과 화면 동작(다시 읽기·닫기·초점)으로 나눈다 */
export function receivableProblem(e: unknown): ReceivableProblem {
  if (!(e instanceof ApiError) || e.status === 0) return { text: RECEIVABLE_UNHEARD, reload: false, close: false, focus: null };
  if (e.status === 409) {
    switch (e.type) {
      case 'receivable-billing-not-due':
      case 'guarantee-not-due':
        return { text: RECEIVABLE_DUE_LATER, reload: true, close: true, focus: null };
      case 'receivable-not-open':
      case 'guarantee-not-open':
        return { text: RECEIVABLE_NOT_OPEN, reload: true, close: true, focus: null };
      case 'receivable-not-billed':
        return { text: RECEIVABLE_NOT_BILLED, reload: true, close: true, focus: null };
      case 'guarantee-capacity-exhausted':
        return { text: '계약 보증 한도를 모두 썼습니다. 청구로 넘어갈 수 있습니다', reload: true, close: true, focus: null };
      case 'guarantee-contract-missing':
        return { text: '지금 계약 조건이 없어 보증으로 충당할 수 없습니다', reload: true, close: true, focus: null };
      default:
        return { text: e.detail ?? e.title ?? '미수금 상태가 바뀌었습니다. 목록을 다시 불러왔습니다', reload: true, close: true, focus: null };
    }
  }
  if (e.status === 422) {
    switch (e.type) {
      case 'invalid-receivable-amount':
        return { text: RECEIVABLE_AMOUNT_ERROR, reload: false, close: false, focus: 'amount' };
      case 'invalid-receivable-action':
        return { text: RECEIVABLE_REASON_ERROR, reload: false, close: false, focus: 'reason' };
      case 'idempotency-key-reused':
        return { text: RECEIVABLE_KEY_REUSED, reload: false, close: true, focus: null };
      default:
        return { text: e.detail ?? e.title ?? '요청 내용을 확인해 주세요', reload: false, close: false, focus: null };
    }
  }
  if (e.status === 403) {
    if (e.type === 'reauth-required') return { text: RECEIVABLE_REAUTH, reload: false, close: false, focus: null };
    if (e.type === 'approval-role-required') return { text: RECEIVABLE_ROLE_REASON, reload: false, close: false, focus: null };
    return { text: e.detail ?? e.title ?? '권한이 없습니다', reload: false, close: false, focus: null };
  }
  if (e.status === 503 && e.type === 'payout-dependency-unavailable') {
    return { text: RECEIVABLE_DEPENDENCY_DOWN, reload: false, close: false, focus: null };
  }
  return { text: e.detail ?? e.title ?? `요청을 처리하지 못했습니다(${e.status})`, reload: false, close: false, focus: null };
}
