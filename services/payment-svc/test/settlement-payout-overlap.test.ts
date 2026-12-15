// FIX-payout-cancel-race IR-04·IR-05: 겹친 지급 건 찾기의 90일 경계, 알리지 않은 것 우선, 겹친 포트원 정산건 취소 금지(단위, 메모리 저장소).
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemorySettlementStore } from '../src/modules/settlement/adapters/memory-settlement-store.js';
import { checkPayoutOverlaps } from '../src/modules/settlement/application/payout-overlap-check.js';
import { seedBatch, seedPayout, seedStatement } from './support/recalc-harness.js';
import { RecalcPortonePlatform } from './support/recalc-portone-double.js';

const NOW = Date.parse('2026-12-16T00:00:00.000Z');
const DAY = 86_400_000;

const seedPulledPayout = (store: MemorySettlementStore, o: { createdAt: number; pgPayoutId?: string; status?: 'REQUESTED' | 'IN_PROGRESS'; seq?: number; batch?: ReturnType<typeof seedBatch> }) => {
  const at = new Date(NOW - DAY);
  const b = o.batch ?? seedBatch(store, { pg: 'PORTONE', payoutDate: '2026-12-16', totalAmount: 500_000, statementCount: 1, status: 'SUBMITTED', at });
  const s = seedStatement(store, { promoterId: randomUUID(), eventId: randomUUID(), pg: 'PORTONE', status: 'HELD', payoutBatchId: b.batchId, payoutDate: '2026-12-16', payoutAmount: 500_000, at });
  const createdAt = new Date(o.createdAt);
  const p = seedPayout(store, {
    batchId: b.batchId,
    statementId: s.statementId,
    seq: o.seq ?? 1,
    amount: 500_000,
    payoutDate: '2026-12-16',
    status: o.status ?? 'REQUESTED',
    ...(o.pgPayoutId ? { pgPayoutId: o.pgPayoutId } : {}),
    createdAt,
    updatedAt: createdAt,
    at,
  });
  return { b, s, p };
};

describe('FIX-payout-cancel-race IR-04·IR-05 겹친 지급 건 찾기', () => {
  test('FIX-payout-cancel-race IR-04 90일 경계: 정확히 90일 된 지급 건은 넣고 1ms 이른 건은 뺀다', async () => {
    const store = new MemorySettlementStore();
    const since = NOW - 90 * DAY;
    const exact = seedPulledPayout(store, { createdAt: since });
    seedPulledPayout(store, { createdAt: since - 1 });

    const rows = await store.listPayoutOverlaps(new Date(since), 10);
    expect(rows.map((r) => r.payout.payoutId)).toEqual([exact.p.payoutId]);
  });

  test('FIX-payout-cancel-race IR-05 알리지 않은 겹침을 먼저 주고, 이미 알린 REQUESTED 200건이 새 겹침을 밀어내지 않는다', async () => {
    const store = new MemorySettlementStore();
    const since = NOW - 90 * DAY;
    const at = new Date(NOW - DAY);
    const b = seedBatch(store, { pg: 'PORTONE', payoutDate: '2026-12-16', totalAmount: 500_000, statementCount: 1, status: 'SUBMITTED', at });
    for (let i = 0; i < 200; i += 1) {
      const old = seedPulledPayout(store, { createdAt: since + i * 1_000, batch: b });
      const eventKey = `payout-overlap:${old.p.payoutId}`;
      store.caseRequests.set(eventKey, { eventKey, kind: 'PORTONE_LEDGER_MISMATCH', sourceId: old.p.payoutId, createdAt: at, requestedAt: null, refusedCount: 0, failedAt: null, lastRefusal: null });
    }
    const fresh = seedPulledPayout(store, { createdAt: NOW - 60_000, batch: b });

    const rows = await store.listPayoutOverlaps(new Date(since), 200);
    expect(rows[0]?.payout.payoutId).toBe(fresh.p.payoutId);
    expect(rows).toHaveLength(200);
  });

  test('FIX-payout-cancel-race IR-04 같은 정산건을 쓰는 다른 살아 있는 지급 건이 있으면 포트원 정산건을 취소하지 않는다', async () => {
    const store = new MemorySettlementStore();
    const clock = fakeClock({ now: NOW });
    const portone = new RecalcPortonePlatform();
    const at = new Date(NOW - DAY);
    const b1 = seedBatch(store, { pg: 'PORTONE', payoutDate: '2026-12-16', totalAmount: 1_000_000, statementCount: 1, status: 'SUBMITTED', at });
    const b2 = seedBatch(store, { pg: 'PORTONE', payoutDate: '2026-12-16', totalAmount: 1_000_000, statementCount: 1, status: 'SUBMITTED', at });
    const s = seedStatement(store, { promoterId: randomUUID(), eventId: randomUUID(), pg: 'PORTONE', status: 'HELD', payoutBatchId: b1.batchId, payoutDate: '2026-12-16', payoutAmount: 1_000_000, at });
    const p1 = seedPayout(store, { batchId: b1.batchId, statementId: s.statementId, amount: 500_000, payoutDate: '2026-12-16', status: 'REQUESTED', pgPayoutId: s.statementId, at });
    seedPayout(store, { batchId: b2.batchId, statementId: s.statementId, seq: 2, amount: 500_000, payoutDate: '2026-12-16', status: 'IN_PROGRESS', pgPayoutId: s.statementId, at });

    const out = await checkPayoutOverlaps({ store, clock, portone, onCancelFailed: () => undefined });
    expect(out).toEqual({ found: 2, cancelled: 0 });
    expect(portone.cancels).toEqual([]);
    expect(store.caseRequests.get(`payout-overlap:${p1.payoutId}`)?.detail).toContain('취소하지 못함');
  });
});
