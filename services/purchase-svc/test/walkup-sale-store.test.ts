// 매표소 판매 저장소 메모리 구현의 계약(실제 PostgreSQL은 test-int/walkup-sale-store.int.test.ts).
import { describe } from 'vitest';
import { MemoryWalkupSaleStore } from '../src/modules/box-office/index.js';
import { walkupSaleStoreContract } from './walkup-sale-store-contract.js';

describe('매표소 판매 저장소(메모리)', () => {
  walkupSaleStoreContract(async () => {
    const store = new MemoryWalkupSaleStore();
    return { store, sellOnline: async (eventId, seatId) => void store.activeSeats.set(`${eventId}/${seatId}`, 'online-order') };
  });
});
