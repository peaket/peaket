// 유보석 좌석 저장소의 메모리 구현이 좌석 Redis 구현과 같은 계약을 지키는지 본다(실제 Redis는 test-int/reserved-seats.int.test.ts).
import { describe } from 'vitest';
import { MemoryReservedSeatBits } from '../src/modules/inventory/index.js';
import { reservedSeatBitsContract } from './reserved-seat-bits-contract.js';

describe('유보석 좌석 저장소(메모리)', () => {
  reservedSeatBitsContract(async () => {
    const nowMs = Date.parse('2026-12-27T10:00:00.000Z');
    const bits = new MemoryReservedSeatBits(() => nowMs);
    const eventId = 'E1';
    const isTaken = async (index: number) => bits.taken.has(`${eventId}/${index}`);
    return {
      bits,
      eventId,
      nowMs,
      isTaken,
      loseRecord: async (index) => void bits.taken.set(`${eventId}/${index}`, null),
      fanHolds: async (index) => {
        if (await isTaken(index)) return false;
        bits.taken.set(`${eventId}/${index}`, 'fan');
        return true;
      },
    };
  });
});
