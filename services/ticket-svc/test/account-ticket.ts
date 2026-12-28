// 온라인에서 산 표(계정이 있는 표)를 다루는 시험의 도우미. 종이 표(ADR-0648)가 섞이면 던진다.
import type { MemoryTicketStore } from '../src/modules/ticket/adapters/memory-ticket-store.js';
import { type AccountTicketRecord, isAccountTicket } from '../src/modules/ticket/domain/ticket.js';

export function accountTicketOf(store: MemoryTicketStore, ticketId: string): AccountTicketRecord {
  const t = store.tickets.get(ticketId);
  if (t === undefined || !isAccountTicket(t)) throw new Error('계정이 있는 표가 아니다');
  return t;
}
