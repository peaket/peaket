// SCR-045 종이 표 접수의 글과 값(ADR-0691, docs/features/box-office.md §6.5). 할 수 있는지의 판정은 서버가 한다.
import type { PaperTicketClaimView, PaperTicketReceipt } from '@peaket/api-client/model';

export type PaperClaim = PaperTicketClaimView['claims'][number];

export const CLAIM_LABELS: Readonly<Record<PaperClaim, string>> = {
  POSTPONEMENT_REFUND: '산 카드로 전액 환불',
  CANCELLATION_COMPENSATION: '회차 취소 배상 접수',
};

const TICKET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 종이에서 옮겨 적은 표 번호. 빈칸과 대문자는 고쳐 준다. 모양이 틀리면 null이다 */
export function ticketIdOf(text: string): string | null {
  const id = text.replace(/\s/g, '').toLowerCase();
  return TICKET_ID.test(id) ? id : null;
}

/** 영수증에서 옮겨 적은 금액과 결제 시각(한국 시각). 모양이 틀리면 null이다 */
export function receiptOf(input: { amount: string; paidAt: string }): PaperTicketReceipt | null {
  const amount = Number(input.amount.replace(/[,\s원]/g, ''));
  const paidAtMs = Date.parse(`${input.paidAt}:00+09:00`);
  return Number.isSafeInteger(amount) && amount > 0 && Number.isFinite(paidAtMs) ? { amount, paidAt: new Date(paidAtMs).toISOString() } : null;
}

const CANCEL_TEXT: Readonly<Record<NonNullable<PaperTicketClaimView['cancellation']>['reason'], string>> = {
  MISTAKE: '매표소에서 취소한 표입니다',
  CUSTOMER: '고객 사정으로 취소한 표입니다',
  EVENT_CANCELLED: '회차가 취소된 표입니다',
  EVENT_POSTPONED: '연기로 환불한 표입니다',
};
const REFUND_TEXT: Readonly<Record<NonNullable<PaperTicketClaimView['cancellation']>['refundStatus'], string>> = {
  DONE: '산 카드로 돌려줬습니다',
  PENDING: '산 카드로 돌려주는 중입니다',
  FAILED: '결제사가 환불을 거절해 운영팀이 처리하고 있습니다',
};
const COMPENSATION_TEXT: Readonly<Record<NonNullable<PaperTicketClaimView['compensation']>['status'], string>> = {
  ACCOUNT_PENDING: '배상을 접수했습니다. CS 책임자가 계좌를 넣으면 보냅니다',
  REQUESTED: '배상금을 보내는 중입니다',
  PAID: '배상금을 보냈습니다',
  FAILED: '배상금 송금이 실패했습니다',
};

/** 이 표가 지금 어떤 상태인지 한 줄씩 */
export function paperTicketStateTexts(t: Pick<PaperTicketClaimView, 'cancellation' | 'compensation' | 'claims'>): string[] {
  const texts = t.cancellation ? [CANCEL_TEXT[t.cancellation.reason], REFUND_TEXT[t.cancellation.refundStatus]] : ['팔린 표입니다'];
  if (t.compensation) texts.push(COMPENSATION_TEXT[t.compensation.status]);
  if (t.claims.length === 0 && !t.compensation) texts.push('지금 접수할 수 있는 일이 없습니다');
  return texts;
}

const PROBLEM_TEXTS: Readonly<Record<string, string>> = {
  'not-found': '찾을 수 없는 표입니다. 다시 뽑은 표라면 새 표의 번호를 적어 주세요. 온라인에서 산 표는 팬 조회에서 봅니다.',
  'paper-receipt-mismatch': '영수증의 금액이나 결제 시각이 판매 기록과 다릅니다. 영수증을 다시 확인해 주세요.',
  'paper-claim-not-available': '이 표로 접수할 수 있는 일이 아닙니다. 표를 다시 찾아 지금 상태를 확인해 주세요.',
  'walkup-sale-not-cancellable': '이미 입장한 표라 환불할 수 없습니다.',
  'approval-self-not-allowed': '접수한 사람은 계좌를 넣을 수 없습니다. 다른 CS 책임자에게 맡겨 주세요.',
  'compensation-not-account-pending': '이미 송금을 맡긴 배상입니다.',
  'compensation-transfer-failed': '송금이 실패했습니다. 결제팀에 알려 주세요. 같은 배상을 다시 보내지 않습니다.',
  'compensation-transfer-unavailable': '지금은 배상금을 보낼 수 없습니다. 잠시 뒤 다시 해 주세요.',
  'reauth-required': '다시 인증해 주세요.',
  'invalid-body': '적은 값을 다시 확인해 주세요.',
};

/** 서버가 거절한 까닭. 모르는 답이면 null이다(부르는 쪽이 답을 들었는지부터 가른다) */
export function paperProblemText(error: unknown): string | null {
  const type = (error as { type?: unknown } | null)?.type;
  const name = typeof type === 'string' ? (type.split('/').pop() ?? '') : '';
  return PROBLEM_TEXTS[name] ?? null;
}
