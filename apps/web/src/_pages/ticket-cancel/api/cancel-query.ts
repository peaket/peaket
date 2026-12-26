// 예매 취소 화면의 읽기: 티켓과 환급 견적(openapi getTicket·getTicketCancellationQuote). 환급액은 시각에 따라 달라 화면을 열 때마다 새로 묻는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { getTicket, getTicketCancellationQuote } from '@peaket/api-client/endpoints/tickets';
import { queryOptions } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { quoteView } from '../model/view';

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

export const cancelQuery = (ticketId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/tickets/{ticketId}', { params: { ticketId } }), 'cancel'],
    queryFn: async ({ signal }) => {
      const ticket = await readFan(() => getTicket(ticketId, { signal }));
      const quote = quoteView(await readFan(() => getTicketCancellationQuote(ticketId, { signal })));
      return {
        ticket: { seatLabel: textOf(ticket.seatLabel), eventTitle: textOf(ticket.eventTitle), placeName: textOf(ticket.placeName), status: textOf(ticket.status) },
        quote,
      };
    },
    ...FRESHNESS.decision,
  });
