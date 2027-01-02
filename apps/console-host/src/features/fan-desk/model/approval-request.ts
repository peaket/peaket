// SCR-066 [승인 업무 만들기]의 규칙(POL-038 ①~③·⑧, transfer-refund §3.2·§7.2): 누가 무엇을 요청하는지와 보낼 본문.
import type { RequestKind } from '@/entities/approval/reason';
import type { FanOrder, FanTicket, FanTransfer } from './fans';

/** 승인 업무의 대상이 될 것. 환급은 주문에, 회수는 표에 건다 */
export type RequestTarget = { type: 'order'; id: string; label: string } | { type: 'ticket'; id: string; label: string };

export const REQUEST_KINDS: readonly { kind: RequestKind; label: string; hint: string }[] = [
  { kind: 'SYSTEM_FAULT_REFUND', label: '시스템 잘못 환불', hint: '중복 결제나 장애처럼 우리 잘못이 기록으로 확인될 때. 남은 금액을 모두 돌려줍니다' },
  { kind: 'DISCRETIONARY_WAIVER', label: '재량 면제', hint: '질병·사망 같은 사정으로 공제한 금액을 더 돌려줄 때. 티켓은 취소하지 않습니다' },
  { kind: 'MINOR_CONTRACT_CANCEL', label: '미성년자 계약 취소', hint: '법정대리인 동의 없이 결제한 미성년자의 계약을 취소하고 전액 돌려줄 때' },
  { kind: 'TRANSFER_RECLAIM', label: '양도 회수', hint: '계정 탈취로 넘어간 표를 결제한 분에게 되돌릴 때' },
];

/** 역할이 요청할 수 있는 종류(서버 REQUESTER_ROLES와 같다) */
export function requestKindsFor(role: string): readonly RequestKind[] {
  if (role === 'cs_agent') return ['SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'MINOR_CONTRACT_CANCEL'];
  return role === 'cs_lead' ? ['TRANSFER_RECLAIM'] : [];
}

/**
 * 결제가 끝나 돌려줄 돈이 남아 있을 수 있는 티켓 주문. 굿즈 주문은 이 경로가 받지 않는다(purchase-svc만 환급한다).
 * 실패·만료로 끝난 주문에 늦게 과금된 돈은 CS 처리함의 '닫힌 주문에 과금' 건에서 돌려준다
 */
const PAID_ORDERS: readonly string[] = ['APPROVED', 'CONFIRMED', 'PARTIALLY_REFUNDED'];
export const canRefundOrder = (order: Pick<FanOrder, 'kind' | 'status'>): boolean => order.kind === 'TICKET' && PAID_ORDERS.includes(order.status);

/** 되돌릴 수 있는 표: 양도로 넘어갔고 아직 쓸 수 있다 */
export const canReclaimTicket = (ticket: Pick<FanTicket, 'status' | 'holderIsPayer'>): boolean => !ticket.holderIsPayer && (ticket.status === 'ISSUED' || ticket.status === 'ACTIVE');
/** 넘긴 분의 계정에는 표가 없다. 수락된 양도에서 그 표를 고른다 */
export const canReclaimTransfer = (transfer: Pick<FanTransfer, 'status' | 'ticketId'>): boolean => transfer.status === 'ACCEPTED' && transfer.ticketId !== '';

export const orderTarget = (o: FanOrder): RequestTarget => ({ type: 'order', id: o.orderId, label: `${o.title || '제목 없음'} · ${o.orderNo}` });
export const ticketTarget = (t: FanTicket): RequestTarget => ({ type: 'ticket', id: t.ticketId, label: `${t.title || '제목 없음'} · ${t.seatLabel}` });

export interface RefundBasis {
  refundableAmount: number;
  entryRecorded: boolean;
  entryStartsAt: string | null;
}

/** 이 주문으로는 만들 수 없는 까닭. 만들 수 있으면 null */
export function blockedByBasis(kind: RequestKind, basis: RefundBasis, nowMs: number): string | null {
  if (basis.refundableAmount <= 0) return '이 주문에는 더 돌려줄 금액이 없습니다';
  if (kind !== 'MINOR_CONTRACT_CANCEL') return null;
  if (basis.entryRecorded) return '입장 기록이 있는 표는 계약 취소로 돌려줄 수 없습니다. 분쟁 접수로 처리해 주세요';
  return basis.entryStartsAt !== null && Date.parse(basis.entryStartsAt) <= nowMs ? '입장이 시작되어 계약 취소로 돌려줄 수 없습니다. 분쟁 접수로 처리해 주세요' : null;
}

/** 면제액이 이 금액을 넘으면 commander의 승인도 필요하다(POL-038 ②) */
export const WAIVER_TWO_PERSON_OVER_WON = 300_000;
export const REASON_MAX = 2_000;
const DOCUMENT_MAX = 100;

export type EvidenceKind = 'NONE' | 'PHONE' | 'DOCUMENT';

export interface RequestInput {
  kind: RequestKind;
  target: RequestTarget | null;
  /** 재량 면제에만. 입력 칸의 글 */
  amount: string;
  reasonCode: string;
  reasonText: string;
  evidence: EvidenceKind;
  documentName: string;
}

export interface ApprovalRequestBody {
  kind: RequestKind;
  targetRef: string;
  amount: number;
  reasonCode: string;
  reasonText: string;
  evidenceChecked?: string;
}

function amountOf(input: RequestInput, basis: RefundBasis | null): { ok: true; amount: number } | { ok: false; text: string } {
  if (input.kind === 'TRANSFER_RECLAIM') return { ok: true, amount: 0 };
  if (basis === null) return { ok: false, text: '남은 환급액을 확인한 뒤에 만들 수 있습니다' };
  if (input.kind !== 'DISCRETIONARY_WAIVER') return { ok: true, amount: basis.refundableAmount };
  const digits = input.amount.replaceAll(',', '').trim();
  const amount = Number(digits);
  if (!/^\d+$/.test(digits) || amount <= 0) return { ok: false, text: '면제할 금액을 1원 이상으로 적어 주세요' };
  return amount > basis.refundableAmount ? { ok: false, text: `면제할 금액은 남은 환급액(${basis.refundableAmount.toLocaleString('ko-KR')}원)을 넘을 수 없습니다` } : { ok: true, amount };
}

/** 증빙은 확인한 종류만 보낸다. 파일과 내용은 어디에도 남기지 않는다(POL-038 ②·⑧) */
function evidenceOf({ kind, evidence, documentName }: RequestInput): { ok: true; value?: string } | { ok: false; text: string } {
  const name = documentName.trim();
  if (evidence === 'PHONE') return { ok: true, value: 'PHONE_VERIFICATION' };
  if (evidence === 'DOCUMENT') return name === '' || name.length > DOCUMENT_MAX ? { ok: false, text: `확인한 서류의 종류를 1~${DOCUMENT_MAX}자로 적어 주세요` } : { ok: true, value: `DOCUMENT:${name}` };
  return kind === 'MINOR_CONTRACT_CANCEL' ? { ok: false, text: '미성년자인지 무엇으로 확인했는지 골라 주세요' } : { ok: true };
}

/** 양식을 서버 본문으로. 틀린 첫 칸의 글을 돌려준다 */
export function requestBodyOf(input: RequestInput, basis: RefundBasis | null, nowMs: number): { ok: true; body: ApprovalRequestBody } | { ok: false; text: string } {
  if (!input.target) return { ok: false, text: '대상을 골라 주세요' };
  const blocked = basis !== null && input.target.type === 'order' ? blockedByBasis(input.kind, basis, nowMs) : null;
  if (blocked) return { ok: false, text: blocked };
  const amount = amountOf(input, basis);
  if (!amount.ok) return amount;
  if (input.reasonCode === '') return { ok: false, text: '사유를 골라 주세요' };
  const reasonText = input.reasonText.trim();
  if (reasonText === '' || reasonText.length > REASON_MAX) return { ok: false, text: '확인한 사실과 근거를 1~2,000자로 적어 주세요' };
  const evidence = evidenceOf(input);
  if (!evidence.ok) return evidence;
  return {
    ok: true,
    body: { kind: input.kind, targetRef: input.target.id, amount: amount.amount, reasonCode: input.reasonCode, reasonText, ...(evidence.value ? { evidenceChecked: evidence.value } : {}) },
  };
}

const PROBLEM_TEXTS: Readonly<Record<string, string>> = {
  'approval-refund-amount-mismatch': '그사이 남은 환급액이 바뀌었습니다. 금액을 다시 확인해 주세요',
  'case-nothing-to-refund': '이 주문에는 더 돌려줄 금액이 없습니다',
  'reclaim-not-transferred': '결제한 분이 그대로 가진 표라 회수할 것이 없습니다',
  'approval-role-required': '이 종류를 요청할 수 있는 역할이 아닙니다',
  'approval-evidence-required': '무엇으로 확인했는지 골라 주세요',
  'not-found': '대상 주문이나 표를 찾지 못했습니다',
  'approval-link-unavailable': '지금은 승인 업무를 만들 수 없습니다. 잠시 뒤 다시 시도해 주세요',
};

export const requestProblemText = (type: string): string => PROBLEM_TEXTS[type.split('/').pop() ?? ''] ?? '승인 업무를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요';
