// SCR-046 운영 콘솔 결제 도구 모델(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 2·6, payment §4.1, transfer-refund §7.2).
// 서버 응답에서 화면이 쓰는 안전한 칸만 남기고, 요청 초안 검사·멱등 키 재사용·오류 이름표·승인 동작 계산을 순수 함수로 둔다.
// 브라우저 저장소·서버 원문·개인정보 칸은 쓰지 않는다.

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOr = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOr = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const isPlainRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface PaymentLookupPayment {
  paymentId: string;
  orderId: string;
  pg: string;
  paymentRef: string;
  amount: number;
  cancelledAmount: number;
  status: string;
}

export interface PaymentLookupCancelRow {
  idemKey: string;
  cancellationId?: string;
  attempt: number;
  amount: number;
  status: string;
  expectedBalance: number;
  failReason: string | null;
  createdAt: string;
  canceledAt: string | null;
}

export interface PaymentLookup {
  payment: PaymentLookupPayment;
  cancellations: PaymentLookupCancelRow[];
  lookup: {
    outcome: string;
    statusNormalized?: string;
    totalAmount?: number;
    balanceAmount?: number;
    cancelSummary: { known: boolean; successfulAmounts: number[]; pending: boolean };
    raw?: Record<string, unknown>;
    rawTruncated: boolean;
  };
}

/** 도구 1 조회 응답에서 payment·cancellations·lookup의 안전한 칸만 남긴다 */
export function paymentLookupOf(raw: unknown): PaymentLookup | null {
  if (!isPlainRecord(raw)) return null;
  const paymentRaw = raw.payment;
  const lookupRaw = raw.lookup;
  if (!isPlainRecord(paymentRaw) || !isPlainRecord(lookupRaw)) return null;
  const payment: PaymentLookupPayment = {
    paymentId: str(paymentRaw.paymentId),
    orderId: str(paymentRaw.orderId),
    pg: str(paymentRaw.pg),
    paymentRef: str(paymentRaw.paymentRef),
    amount: num(paymentRaw.amount),
    cancelledAmount: num(paymentRaw.cancelledAmount),
    status: str(paymentRaw.status),
  };
  const cancellations: PaymentLookupCancelRow[] = (Array.isArray(raw.cancellations) ? raw.cancellations : [])
    .filter(isPlainRecord)
    .map((c) => {
      const row: PaymentLookupCancelRow = {
        idemKey: str(c.idemKey),
        attempt: num(c.attempt),
        amount: num(c.amount),
        status: str(c.status),
        expectedBalance: num(c.expectedBalance),
        failReason: strOrNull(c.failReason),
        createdAt: str(c.createdAt),
        canceledAt: strOrNull(c.canceledAt),
      };
      if (typeof c.cancellationId === 'string') row.cancellationId = c.cancellationId;
      return row;
    });
  const summaryRaw = rec(lookupRaw.cancelSummary);
  const lookup: PaymentLookup['lookup'] = {
    outcome: str(lookupRaw.outcome),
    cancelSummary: {
      known: summaryRaw.known === true,
      successfulAmounts: (Array.isArray(summaryRaw.successfulAmounts) ? summaryRaw.successfulAmounts : []).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)),
      pending: summaryRaw.pending === true,
    },
    rawTruncated: lookupRaw.rawTruncated === true,
  };
  const statusNormalized = strOr(lookupRaw.statusNormalized);
  if (statusNormalized !== undefined) lookup.statusNormalized = statusNormalized;
  const totalAmount = numOr(lookupRaw.totalAmount);
  if (totalAmount !== undefined) lookup.totalAmount = totalAmount;
  const balanceAmount = numOr(lookupRaw.balanceAmount);
  if (balanceAmount !== undefined) lookup.balanceAmount = balanceAmount;
  if (isPlainRecord(lookupRaw.raw)) lookup.raw = lookupRaw.raw;
  return { payment, cancellations, lookup };
}

const PAYMENT_TOOL_DOMAINS = ['TICKET', 'GOODS', 'WALKUP'] as const;
export type PaymentToolDomain = (typeof PAYMENT_TOOL_DOMAINS)[number];

export interface PaymentToolDraft {
  domain: PaymentToolDomain;
  targetId: string;
  orderId: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  reason: string;
}

export type PaymentToolDraftField = 'domain' | 'targetId' | 'orderId' | 'cancellationId' | 'attempt' | 'amount' | 'reason';
export type PaymentToolDraftResult = ({ ok: true } & PaymentToolDraft) | { ok: false; field: PaymentToolDraftField; text: string };

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** 요청 초안을 검사해 보낼 값으로 바꾼다. 틀린 첫 칸 이름과 화면 문구를 돌려준다 */
export function paymentToolDraftOf(input: unknown): PaymentToolDraftResult {
  const raw = rec(input);
  const domain = PAYMENT_TOOL_DOMAINS.find((d) => d === textOf(raw.domain));
  if (!domain) return { ok: false, field: 'domain', text: '대상 종류를 골라 주세요' };
  const targetId = textOf(raw.targetId);
  if (!LOWER_UUID.test(targetId)) return { ok: false, field: 'targetId', text: '대상 ID는 소문자 UUID로 넣어 주세요' };
  const orderId = textOf(raw.orderId);
  if (!LOWER_UUID.test(orderId)) return { ok: false, field: 'orderId', text: '주문 ID는 소문자 UUID로 넣어 주세요' };
  const cancellationId = textOf(raw.cancellationId);
  if (!LOWER_UUID.test(cancellationId)) return { ok: false, field: 'cancellationId', text: '취소 ID는 소문자 UUID로 넣어 주세요' };
  const attemptText = textOf(raw.attempt);
  if (!/^\d+$/.test(attemptText)) return { ok: false, field: 'attempt', text: '시도 번호는 0~3 정수로 넣어 주세요' };
  const attempt = Number(attemptText);
  if (!Number.isSafeInteger(attempt) || attempt < 0 || attempt > 3) return { ok: false, field: 'attempt', text: '시도 번호는 0~3 정수로 넣어 주세요' };
  const amountText = textOf(raw.amount);
  if (!/^\d+$/.test(amountText)) return { ok: false, field: 'amount', text: '금액은 양의 정수로 넣어 주세요' };
  const amount = Number(amountText);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, field: 'amount', text: '금액은 양의 정수로 넣어 주세요' };
  const reason = textOf(raw.reason);
  if (reason.length < 1 || reason.length > 2_000) return { ok: false, field: 'reason', text: '사유를 1~2,000자로 적어 주세요' };
  return { ok: true, domain, targetId, orderId, cancellationId, attempt, amount, reason };
}

/** 같은 초안인지 가르는 키. 전송 본문을 정해진 차례로 직렬화한다 */
export function paymentToolDraftKey(draft: PaymentToolDraft): string {
  return JSON.stringify([draft.domain, draft.targetId, draft.orderId, draft.cancellationId, draft.attempt, draft.amount, draft.reason]);
}

const PAYMENT_TOOL_PROBLEM_TEXTS: Record<string, { text: string; reload: boolean }> = {
  'payment-ops-request-open': { text: '같은 대상에 열린 결제 도구 요청이 있습니다. 목록을 새로 고쳐 확인해 주세요', reload: true },
  'payment-ops-precheck-failed': { text: '결제 도구 사전 확인을 통과하지 못했습니다. 대상과 상태를 다시 확인해 주세요', reload: true },
  'idempotency-key-reused': { text: '같은 요청 키로 다른 내용을 보냈습니다. 목록을 새로 고쳐 확인해 주세요', reload: true },
  'reauth-required': { text: '다시 인증이 필요합니다. 화면을 새로 고친 뒤 다시 시도해 주세요', reload: false },
  'approval-self-not-allowed': { text: '요청한 분은 승인·반려할 수 없습니다', reload: false },
  'approval-role-required': { text: '이 업무를 처리할 역할이 아닙니다', reload: false },
  'dependency-unavailable': { text: '의존 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요', reload: false },
};

/** 결제 도구 요청·조회 실패를 사람 문구와 목록 새로 고침 여부로 가른다. 서버 detail 원문은 옮기지 않는다 */
export function paymentToolProblemOf(problem: unknown, status: number): { kind: string; text: string; reload: boolean } {
  const type = typeof (problem as { type?: unknown } | null)?.type === 'string' ? ((problem as { type: string }).type.split('/').pop() ?? '') : '';
  const mapped = Object.hasOwn(PAYMENT_TOOL_PROBLEM_TEXTS, type) ? PAYMENT_TOOL_PROBLEM_TEXTS[type]! : undefined;
  if (mapped) return { kind: type, text: mapped.text, reload: mapped.reload };
  return { kind: 'unknown', text: '요청을 처리하지 못했습니다. 다시 확인해 주세요', reload: status === 409 };
}

/** 결제 도구 승인의 승인·반려 가능 여부. 다른 commander만 승인·반려하고 철회는 늘 거짓이다 */
export function paymentOpsActionsOf(
  view: { status?: unknown; requestedBy?: unknown } | null | undefined,
  actor: { accountId?: unknown; role?: unknown } | null | undefined,
): { approve: boolean; reject: boolean; withdraw: false } {
  const requester = typeof view?.requestedBy === 'object' && view?.requestedBy !== null ? str((view.requestedBy as Record<string, unknown>).adminAccountId) : '';
  const role = str(actor?.role);
  const accountId = str(actor?.accountId);
  const status = str(view?.status);
  if (role !== 'commander' || !accountId || requester === accountId) return { approve: false, reject: false, withdraw: false };
  if (status === 'PENDING_APPROVAL') return { approve: true, reject: true, withdraw: false };
  if (status === 'FAILED' || status === 'EXECUTING') return { approve: true, reject: false, withdraw: false };
  return { approve: false, reject: false, withdraw: false };
}
