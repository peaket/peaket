// 판매 자격 명단 사본을 다시 넘기는 정비 일(Q-T36, ADR-0261 결정 9, ADR-0265 결정 4).
// 저장소와 대기열은 메모리로 흉내 낸다. 실제 DB와 Valkey는 test-int의 sale-eligibility·queue-sale-eligibility-copy가 본다.
// 실행: pnpm --filter @peaket/core-svc test test/eligibility-maintenance.test.ts
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemorySaleEligibilityCopy, saleEligibilityMaintenanceTasks } from '../src/modules/catalog/index.js';
import type { MaintenanceList, SaleMaintenanceStore } from '../src/modules/catalog/domain/sale-ports.js';

const NOW = Date.parse('2026-12-27T09:00:00Z');
const DESTROY_AT = new Date('2027-01-10T00:00:00Z');
const listOf = (n: number): MaintenanceList => ({ id: `list-${String(n).padStart(4, '0')}`, productionId: `p-${n}`, key: 'fanclub', copySeq: n, destroyDueAt: DESTROY_AT });
const eventOf = (l: MaintenanceList) => `event-${l.productionId}`;

/** 명단마다 회차 하나와 구성원 한 명이 있는 저장소. copied는 이미 넘긴 명단 ID다 */
function memoryStore(lists: MaintenanceList[], copied: Set<string>) {
  const store: SaleMaintenanceStore = {
    dueForPurge: async () => [],
    purge: async () => undefined,
    pendingCopies: async (_now, limit) => lists.filter((l) => !copied.has(l.id)).slice(0, limit),
    countPendingCopies: async () => lists.filter((l) => !copied.has(l.id)).length,
    copyData: async (l) => ({ eventIds: [eventOf(l)], accountIds: [`member-${l.id}`], expiresAt: DESTROY_AT }),
    markCopied: async (id) => void copied.add(id),
    copiedLists: async (_now, limit, afterId = '') => lists.filter((l) => copied.has(l.id) && l.id > afterId).slice(0, limit),
    copyEventIds: async (l) => [eventOf(l)],
    pendingDrops: async () => [],
    countPendingDrops: async () => 0,
    dropEventIds: async () => [],
    dropDone: async () => {},
    deleteUploadsBefore: async () => 0,
  };
  return store;
}

const copyTask = (store: SaleMaintenanceStore, copy: MemorySaleEligibilityCopy) =>
  saleEligibilityMaintenanceTasks(store, copy, fakeClock({ now: NOW })).find((t) => t.name === 'sale-eligibility-copy')!;

describe('판매 자격 명단 사본 다시 넘기기', () => {
  test('Q-T36 처음에 넘기지 못한 명단은 다음에 돌 때 넘어간다', async () => {
    const copy = new MemorySaleEligibilityCopy();
    const task = copyTask(memoryStore([listOf(1)], new Set()), copy);
    copy.failing = true;
    await expect(task.run()).rejects.toThrow(/1개를 넘기지 못했다/);
    copy.failing = false;
    expect(await task.run()).toEqual({ copied: 1, dropped: 0, restored: 0 });
    expect(copy.puts).toEqual([{ productionId: 'p-1', eventIds: ['event-p-1'], listKey: 'fanclub', version: 1, accountIds: ['member-list-0001'], expiresAt: DESTROY_AT }]);
  });

  test('Q-T36 넘겼지만 대기열에서 사라진 명단만 같은 판으로 다시 넣는다', async () => {
    const lists = [listOf(1), listOf(2)];
    const copy = new MemorySaleEligibilityCopy();
    const task = copyTask(memoryStore(lists, new Set()), copy);
    await task.run();
    // 장애 전환으로 두 번째 명단의 사본만 잃었다
    await copy.drop({ eventIds: ['event-p-2'], listKey: 'fanclub', version: 2 });
    copy.puts.length = 0;
    expect(await task.run()).toEqual({ copied: 0, dropped: 0, restored: 1 });
    expect(copy.puts.map((p) => [p.productionId, p.version])).toEqual([['p-2', 2]]);
    copy.puts.length = 0;
    expect(await task.run()).toEqual({ copied: 0, dropped: 0, restored: 0 });
    expect(copy.puts).toEqual([]);
  });

  test('Q-T36 명단이 한 번에 읽는 수보다 많아도 끝까지 살핀다', async () => {
    const lists = Array.from({ length: 250 }, (_, i) => listOf(i + 1));
    const copy = new MemorySaleEligibilityCopy();
    const task = copyTask(memoryStore(lists, new Set(lists.map((l) => l.id))), copy);
    expect(await task.run()).toEqual({ copied: 0, dropped: 0, restored: 250 });
  });

  test('Q-T36 사라진 명단을 다시 넣지 못하면 일이 실패로 끝난다', async () => {
    const lists = [listOf(1)];
    const copy = new MemorySaleEligibilityCopy();
    copy.failing = true;
    await expect(copyTask(memoryStore(lists, new Set(['list-0001'])), copy).run()).rejects.toThrow(/1개를 넘기지 못했다/);
  });
});
