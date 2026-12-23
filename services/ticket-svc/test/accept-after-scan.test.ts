// FIX-accept-after-scan-2026-12-24(GAT-050) 입장 기록이 있는 표의 양도 요청·수락(메모리 저장소). 실제 DB 짝은 test-int/accept-after-scan.int.test.ts다.
// 정본: docs/features/transfer-refund.md §3.1·§9 4번, docs/features/offline-gate.md §5·O-T18.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryTicketStore } from '../src/modules/ticket/adapters/memory-ticket-store.js';
import { MemoryTransferStore } from '../src/modules/ticket/adapters/memory-transfer-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';

const NOW = Date.parse('2026-12-24T01:00:00.000Z');
const HOUR = 3_600_000;
const A = randomUUID();
const B = randomUUID();

let tickets: MemoryTicketStore;
let transfers: MemoryTransferStore;
let ticketId: string;
const offer = async () => {
  const offerId = randomUUID();
  const out = await transfers.createOffer({ offerId, ticketId, fromAccountId: A, toAccountId: B, status: 'OFFERED', expiresAtMs: NOW + 48 * HOUR, createdAtMs: NOW }, NOW);
  return { offerId, out };
};

beforeEach(async () => {
  const clock = fakeClock({ now: NOW });
  tickets = new MemoryTicketStore();
  transfers = new MemoryTransferStore({ tickets, clock });
  const issued = await new TicketService({ store: tickets, clock }).issue({
    orderId: randomUUID(),
    eventId: randomUUID(),
    payerAccountId: A,
    seatIds: [randomUUID()],
    issueGeneration: 0,
    eventStartsAtMs: NOW + 240 * HOUR,
  });
  ticketId = issued.tickets[0]!.ticketId;
});

describe('입장 기록과 양도', () => {
  test('O-T18 R-T5 ① 스캔이 먼저면 수락은 ENTRY_STARTED이고 표와 요청이 그대로다', async () => {
    const { offerId } = await offer();
    tickets.recordScan(ticketId, 'IN', 'PASS', NOW);
    const before = structuredClone(tickets.tickets.get(ticketId));
    expect(await transfers.accept({ offerId, accountId: B, nowMs: NOW })).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(tickets.tickets.get(ticketId)).toEqual(before);
    expect(transfers.offers.get(offerId)?.status).toBe('OFFERED');
  });

  test('O-T18 R-T5 ② 이미 수락한 요청의 재생은 뒤에 온 입장 기록과 상관없다', async () => {
    const { offerId } = await offer();
    await transfers.accept({ offerId, accountId: B, nowMs: NOW });
    tickets.recordScan(ticketId, 'IN', 'PASS', NOW);
    expect(await transfers.accept({ offerId, accountId: B, nowMs: NOW })).toMatchObject({ kind: 'OK', replayed: true });
  });

  test('O-T18 R-T5 ⑤ 입장 기록이 있으면 새 양도 요청도 ENTRY_STARTED이고, 거부된 스캔과 나감 기록은 막지 않는다', async () => {
    tickets.recordScan(ticketId, 'IN', 'REJECT', NOW);
    tickets.recordScan(ticketId, 'OUT', 'PASS', NOW);
    const first = await offer();
    expect(first.out.kind).toBe('CREATED');
    await transfers.withdraw({ offerId: first.offerId, accountId: A, nowMs: NOW });
    tickets.recordScan(ticketId, 'IN', 'PASS', NOW);
    expect((await offer()).out).toEqual({ kind: 'REJECTED', reason: 'ENTRY_STARTED' });
    expect(tickets.tickets.get(ticketId)?.transferPending).toBe(false);
  });
});
