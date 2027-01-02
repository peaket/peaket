// 예외 통과의 사후 검토를 CS 처리함에 보내고 결과를 받는 쪽(O-T34 ③~⑥, 메모리 저장소). PostgreSQL은 test-int/gate-flag-review.int.test.ts.
// 진짜: GateFlagCases, MemoryScannerGateStore(ScannerGateStore 짝). 대역: ops-svc 자리 하나(ScannerCaseSink 포트, 외부 서비스 경계).
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { expect, test } from 'vitest';
import { GateFlagCases, MemoryScannerGateStore, type ScannerCaseSink } from '../src/modules/scanner/index.js';
import { overrideReviewStoreContract } from './override-review-store-contract.js';

const CLOSED = Date.parse('2026-12-23T13:00:00.000Z');
const store = new MemoryScannerGateStore();
const ticket = async (eventId: string): Promise<string> => {
  const ticketId = randomUUID();
  store.seedTicket({ ticketId, eventId, seatId: 'A-1', gateZone: '동문', status: 'ACTIVE' });
  return ticketId;
};
overrideReviewStoreContract('메모리', () => ({ store, ticket, close: async (eventId, closedAtMs) => void store.entryCloses.set(eventId, closedAtMs) }));

test('O-T34 ③ 끊긴 동안은 남기고 같은 eventKey로 다시 보내며, 받은 뒤에는 보내지 않는다', async () => {
  const gate = new MemoryScannerGateStore();
  const [flagId, eventId] = [randomUUID(), randomUUID()];
  gate.flags.set(flagId, { flagId, eventId, ticketId: randomUUID(), kind: 'OVERRIDE_REVIEW', awareness: 'CONCURRENT', status: 'OPEN', createdAt: '2026-12-23T10:00:00.000Z' });
  gate.entryCloses.set(eventId, CLOSED);
  const sent: Parameters<ScannerCaseSink['open']>[0][] = [];
  let isDown = true;
  const sink: ScannerCaseSink = {
    open: async (c) => {
      sent.push(c);
      if (isDown) throw new Error('ops-svc에 닿지 못함');
      return true;
    },
  };
  const cases = new GateFlagCases({ store: gate, cases: sink, clock: fakeClock({ now: CLOSED + 60_000 }) });
  expect(await cases.run()).toBe(0);
  isDown = false;
  expect(await cases.run()).toBe(1);
  expect(await cases.run()).toBe(0);
  const at = new Date(CLOSED).toISOString();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({ eventKey: sent[0]!.eventKey, kind: 'FLAGGED', sourceId: flagId, category: 'OVERRIDE_REVIEW', createdAt: at, dueBaseAt: at, eventId });
});
