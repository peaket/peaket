// SCR-038 여러 장 취소의 값(ADR-0672): 함께 보일 표 고르기, 고른 표의 합계, 표마다의 결과.
import { errorOf, type CancelError } from './cancel-flow.ts';
import { resultView, type QuoteView, type ResultView } from './view.ts';

/** 한 요청에 담을 수 있는 표(openapi createTicketCancellations maxItems) */
export const MAX_TICKETS = 10;

/** 화면이 고르게 하는 표 한 장. quote가 없으면 고를 수 없고 blocked가 까닭이다 */
export interface CancelTarget {
  ticketId: string;
  seatLabel: string;
  quote: QuoteView | null;
  blocked: string | null;
  /** 양도 요청이 진행 중이라 막혔다. 그 요청으로 가는 길을 함께 보인다 */
  isTransferPending?: boolean;
}

interface TicketLike {
  readonly ticketId?: string;
  readonly bookingNumber?: string | null;
}

/** 같은 예매로 내가 가진 다른 표. 예매번호가 없는 표(옛 표·받은 표)는 함께 볼 표가 없다 */
export function siblingsOf<T extends TicketLike>(ticket: TicketLike, held: readonly T[]): T[] {
  if (!ticket.bookingNumber) return [];
  return held.filter((t) => t.bookingNumber === ticket.bookingNumber && t.ticketId !== ticket.ticketId).slice(0, MAX_TICKETS - 1);
}

export interface SelectionTotal {
  price: number;
  deduction: number;
  refund: number;
  accountRequired: boolean;
  afterEntryClose: boolean;
}

export function totalOf(quotes: readonly QuoteView[]): SelectionTotal {
  return {
    price: quotes.reduce((sum, q) => sum + q.ticketPrice, 0),
    deduction: quotes.reduce((sum, q) => sum + q.deductionAmount, 0),
    refund: quotes.reduce((sum, q) => sum + q.refundAmount, 0),
    accountRequired: quotes.some((q) => q.refundAccountRequired),
    afterEntryClose: quotes.some((q) => q.refundAfterEntryClose),
  };
}

/** 표 하나의 결과. result와 error 가운데 하나가 있다 */
export interface TicketResult {
  ticketId: string;
  seatLabel: string;
  result: ResultView | null;
  error: CancelError | null;
}

/** 표마다의 결과에는 HTTP 상태가 없어 이름으로 되돌린다(openapi createTicketCancellation의 오류) */
const STATUS_OF: Readonly<Record<string, number>> = {
  'not-payer': 403,
  'not-found': 404,
  'transfer-pending': 409,
  'entry-started': 409,
  'ticket-entered': 409,
  'event-cancelled': 409,
  'refund-amount-changed': 409,
  'cancellation-conflict': 409,
  'refund-account-required': 422,
  'dependency-unavailable': 503,
};

/** 응답(TicketCancellationResults)을 고른 표의 차례대로 옮긴다. 답에 없는 표는 처리됐는지 모르는 것으로 본다 */
export function ticketResultsOf(body: unknown, targets: readonly CancelTarget[]): TicketResult[] {
  const rows = (body as { results?: unknown } | null)?.results;
  const byTicket = new Map((Array.isArray(rows) ? rows : []).map((r: { ticketId?: unknown; cancellation?: unknown; problem?: unknown }) => [r?.ticketId, r]));
  return targets.map(({ ticketId, seatLabel }) => {
    const row = byTicket.get(ticketId);
    if (row?.cancellation) return { ticketId, seatLabel, result: resultView(row.cancellation), error: null };
    const type = typeof row?.problem === 'string' ? row.problem : 'dependency-unavailable';
    return { ticketId, seatLabel, result: null, error: errorOf({ status: STATUS_OF[type] ?? 409, type }) };
  });
}

/** 다시 시도할 만한 표. 금액을 다시 보거나 계좌를 넣거나 잠시 뒤 하면 될 수 있다 */
const RETRYABLE: ReadonlySet<CancelError['kind']> = new Set(['refund-changed', 'account-required', 'dependency']);
export const retryableIdsOf = (results: readonly TicketResult[]): string[] => results.flatMap((r) => (r.error && RETRYABLE.has(r.error.kind) ? [r.ticketId] : []));
