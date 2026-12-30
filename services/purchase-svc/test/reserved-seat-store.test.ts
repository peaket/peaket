// 유보석·초대권 저장소의 메모리 구현이 purchase DB 구현과 같은 계약을 지키는지 본다(실제 DB는 test-int/reserved-seats.int.test.ts).
import { describe } from 'vitest';
import { MemoryInvitationStore, MemoryReservedSeatStore, MemoryReservedSeatTables } from '../src/modules/reserved-seats/index.js';
import { reservedSeatStoreContract } from './reserved-seat-store-contract.js';

describe('유보석·초대권 저장소(메모리)', () => {
  const tables = new MemoryReservedSeatTables();
  reservedSeatStoreContract(async () => ({
    reservations: new MemoryReservedSeatStore(tables),
    invitations: new MemoryInvitationStore(tables),
    sellOnline: async (eventId, seatId) => {
      const used = [...tables.reservations.values()].some((r) => r.status === 'HELD' && r.seat.eventId === eventId && r.seat.spot.seatId === seatId);
      if (used || tables.sold.has(`${eventId}/${seatId}`)) return false;
      tables.sold.add(`${eventId}/${seatId}`);
      return true;
    },
    openSale: async (eventId) => void tables.opened.add(eventId),
    openBoxOffice: async (eventId) => void tables.openBoxOffices.add(eventId),
    cancelEvent: async (eventId) => void tables.cancelledEvents.add(eventId),
    accesses: async (eventId) => tables.accesses.filter((a) => a.eventId === eventId),
  }));
});
