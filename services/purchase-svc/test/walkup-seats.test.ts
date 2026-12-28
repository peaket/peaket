// 매표소 좌석 저장소 메모리 구현의 계약(실제 Valkey는 test-int/walkup-seats.int.test.ts).
import { describe } from 'vitest';
import { MemoryWalkupSeats } from '../src/modules/inventory/index.js';
import { walkupSeatsContract } from './walkup-seats-contract.js';

const NOW = Date.parse('2026-12-31T06:00:00.000Z');
const EVENT = '0194f065-0000-7000-8000-0000000000e1';

describe('매표소 좌석 저장소(메모리)', () => {
  walkupSeatsContract(async () => {
    const seats = new MemoryWalkupSeats(() => NOW);
    const key = (index: number) => `${EVENT}/${index}`;
    return {
      seats,
      eventId: EVENT,
      nowMs: NOW,
      takeOnline: async (i) => void seats.taken.set(key(i), { holdId: 'online' }),
      restoreBitOnly: async (i) => void seats.taken.set(key(i), {}),
      stopSale: async () => {
        seats.stopped = true;
      },
      isTaken: async (i) => seats.taken.has(key(i)),
    };
  });
});
