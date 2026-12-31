// 예매 취소 화면의 읽기: 주소의 표와, 같은 예매로 내가 가진 표의 환급 견적(openapi getTicket·listTickets·getTicketCancellationQuote, ADR-0672).
// 환급액은 시각에 따라 달라 화면을 열 때마다 새로 묻는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { getTicket, getTicketCancellationQuote, listTickets } from '@peaket/api-client/endpoints/tickets';
import type { Ticket } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { eventOfTicket } from '@/shared/api/public-event';
import { errorOf, TICKET_ENTERED_TEXT, TRANSFER_TEXT, type ProblemLike } from '../model/cancel-flow';
import { siblingsOf, type CancelTarget } from '../model/cancel-tickets';
import { quoteView } from '../model/view';

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
const ENDED = new Set<string | undefined>(['REFUNDED', 'VOIDED', 'CANCEL_REQUESTED']);
/** 이보다 많은 쪽은 보지 않는다 [가정] */
const MAX_PAGES = 5;

async function heldTickets(signal: AbortSignal): Promise<Ticket[]> {
  const held: Ticket[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { items, nextCursor } = await readFan(() => listTickets({ limit: 100, ...(cursor ? { cursor } : {}) }, { signal }));
    held.push(...(items ?? []));
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  return held;
}

const quoteOf = async (ticketId: string, signal: AbortSignal) => quoteView(await readFan(() => getTicketCancellationQuote(ticketId, { signal })));

/**
 * 표만 보고 아는, 취소할 수 없는 까닭. 견적은 구매 서버가 내고 양도 요청과 입장은 티켓 서버만 안다.
 * 견적은 나오지만 취소는 거절되므로 먼저 거른다
 */
function blockOf(ticket: Ticket): Pick<CancelTarget, 'isTransferPending'> & { blocked: string } | null {
  if (ENDED.has(ticket.status)) return { blocked: '이미 취소된 티켓입니다' };
  if (ticket.enteredAt) return { blocked: TICKET_ENTERED_TEXT };
  if (ticket.pendingTransfer) return { blocked: TRANSFER_TEXT, isTransferPending: true };
  return null;
}

async function targetOf(ticket: Ticket, signal: AbortSignal): Promise<CancelTarget> {
  const ticketId = textOf(ticket.ticketId);
  const seatLabel = textOf(ticket.seatLabel);
  const block = blockOf(ticket);
  if (block) return { ticketId, seatLabel, quote: null, ...block };
  try {
    return { ticketId, seatLabel, quote: await quoteOf(ticketId, signal), blocked: null };
  } catch (e) {
    if (signal.aborted) throw e;
    const { kind, text } = errorOf(e as ProblemLike);
    return { ticketId, seatLabel, quote: null, blocked: text, isTransferPending: kind === 'transfer' };
  }
}

export const cancelQuery = (ticketId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/tickets/{ticketId}', { params: { ticketId } }), 'cancel'],
    queryFn: async ({ client, signal }) => {
      const ticket = await readFan(() => getTicket(ticketId, { signal }));
      const [held, found] = await Promise.all([ticket.bookingNumber ? heldTickets(signal) : [], eventOfTicket(client, ticket.eventId)]);
      const siblings = siblingsOf(ticket, held);
      const event = { eventTitle: found?.title ?? textOf(ticket.eventTitle), placeName: found?.placeName ?? textOf(ticket.placeName) };
      // 한 장뿐이면 견적을 못 읽은 까닭이 곧 이 화면의 오류다(다시 시도를 보인다)
      if (siblings.length === 0 && !blockOf(ticket)) {
        return { event, targets: [{ ticketId, seatLabel: textOf(ticket.seatLabel), quote: await quoteOf(ticketId, signal), blocked: null }] satisfies CancelTarget[] };
      }
      return { event, targets: await Promise.all([ticket, ...siblings].map((t) => targetOf(t, signal))) };
    },
    ...FRESHNESS.decision,
  });
