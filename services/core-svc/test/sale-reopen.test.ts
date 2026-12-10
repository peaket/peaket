// 재승인 뒤 판매 중지 표시 풀기(F-07-4, ADR-0123 결정 5, ADR-0401 결정 2).
// 재개 때 다시 열지 않은 회차(남은 목록 production.suspension_leftover_event_ids) 가운데 오픈 시각이 미래로 바뀐 비취소 회차만
// ops에 보내 RESUME하게 하고, 성공하면 남은 목록에서 뺀다. 과거 오픈 회차는 남기고, 취소 회차는 부르지 않고 뺀다.
// 실패는 승인 응답을 깨지 않고 경고만 남기며 남은 목록을 그대로 두어 정비 일(run)이 같은 경로로 다시 부른다.
import { describe, expect, test } from 'vitest';
import { fakeClock } from '@peaket/platform';
import { MemoryCatalogRepository } from '../src/modules/catalog/adapters/memory-catalog-repository.js';
import { MemorySaleStore } from '../src/modules/catalog/adapters/memory-sale-store.js';
import { MemorySaleConfigStore } from '../src/modules/catalog/adapters/memory-sale-config-store.js';
import { NoopSaleConfigFacts } from '../src/modules/catalog/adapters/noop-sale-config-facts.js';
import { PublishSaleConfigs } from '../src/modules/catalog/application/publish-sale-configs.js';
import type { SaleReopenPort } from '../src/modules/catalog/domain/sale-reopen.js';

const NOW = Date.parse('2026-12-03T01:00:00.000Z');
const H = 3_600_000;
const TENANT = 'prom-1';
const PROD = 'prod-1';

class RecordingReopen implements SaleReopenPort {
  readonly calls: { productionId: string; eventIds: readonly string[] }[] = [];
  fail = false;
  async reopen(q: { productionId: string; eventIds: readonly string[] }): Promise<void> {
    this.calls.push({ productionId: q.productionId, eventIds: [...q.eventIds] });
    if (this.fail) throw new Error('ops-svc sale reopen 503');
  }
}

/** leftover: 재개 때 다시 열지 않은 회차(남은 목록). 없으면 판매 중지를 겪지 않은 공연이다 */
function seed(leftover?: string[]) {
  const repo = new MemoryCatalogRepository();
  repo.productions.set(PROD, {
    id: PROD,
    promoterId: TENANT,
    placeId: null,
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: 'APPROVED',
    saleApprovedAt: new Date(NOW - 10 * 24 * H),
    ...(leftover !== undefined ? { suspensionLeftoverEventIds: leftover } : {}),
  });
  const future = 'ev-future';
  const pastOpen = 'ev-past-open';
  const cancelled = 'ev-cancelled';
  repo.events.set(future, { id: future, productionId: PROD, venueId: null, openAt: new Date(NOW + 48 * H), startsAt: new Date(NOW + 50 * H), status: 'SCHEDULED' });
  repo.events.set(pastOpen, { id: pastOpen, productionId: PROD, venueId: null, openAt: new Date(NOW - 2 * H), startsAt: new Date(NOW + 46 * H), status: 'SCHEDULED' });
  repo.events.set(cancelled, { id: cancelled, productionId: PROD, venueId: null, openAt: new Date(NOW + 72 * H), startsAt: new Date(NOW + 74 * H), status: 'CANCELLED' });
  const clock = fakeClock({ now: NOW });
  const sales = new MemorySaleStore(repo);
  const reopen = new RecordingReopen();
  const logs: Record<string, unknown>[] = [];
  const logger = {
    info: (o?: Record<string, unknown>) => void logs.push(o ?? {}),
    warn: (o?: Record<string, unknown>) => void logs.push(o ?? {}),
  };
  const publish = new PublishSaleConfigs(
    sales,
    new MemorySaleConfigStore(),
    new NoopSaleConfigFacts(),
    clock,
    undefined,
    undefined,
    logger,
    undefined,
    reopen,
  );
  return { repo, sales, reopen, logs, publish };
}

const ALL_LEFTOVER = ['ev-future', 'ev-past-open', 'ev-cancelled'];
const leftoverOf = (repo: MemoryCatalogRepository) => repo.productions.get(PROD)?.suspensionLeftoverEventIds ?? [];

describe('F-07-4 재승인 뒤 판매 중지 표시 풀기', () => {
  test('R-T23 ④ ⑥ 재승인은 남은 목록 가운데 아직 오픈 전인 비취소 회차만 보내고, 성공하면 그 회차와 취소 회차를 목록에서 뺀다', async () => {
    const w = seed(ALL_LEFTOVER);
    const st = (await w.sales.read(PROD, TENANT))!;
    const out = await w.publish.publishState(st, TENANT, { reopen: true });
    expect(out.events).toBeGreaterThan(0);
    expect(w.reopen.calls).toEqual([{ productionId: PROD, eventIds: ['ev-future'] }]);
    // 오픈 시각이 아직 지난 회차는 파트너가 바꿔 재승인받을 때까지 남는다
    expect(leftoverOf(w.repo)).toEqual(['ev-past-open']);
  });

  test('R-T23 ④ ⑦ 남은 목록이 없으면(판매 중지를 겪지 않았거나 이미 풀었으면) 재승인·정비가 ops를 부르지 않는다', async () => {
    const w = seed();
    const st = (await w.sales.read(PROD, TENANT))!;
    await w.publish.publishState(st, TENANT, { reopen: true });
    await w.publish.run({ productionId: PROD, tenantId: TENANT });
    expect(w.reopen.calls).toEqual([]);
  });

  test('첫 승인처럼 reopen이 거짓이면 한 번도 부르지 않는다', async () => {
    const w = seed(ALL_LEFTOVER);
    const st = (await w.sales.read(PROD, TENANT))!;
    await w.publish.publishState(st, TENANT, { reopen: false });
    expect(w.reopen.calls).toEqual([]);
    expect(leftoverOf(w.repo)).toEqual(ALL_LEFTOVER);
  });

  test('R-T23 ④ ⑧ 표시 풀기가 실패하면 경고만 남기고 남은 목록을 그대로 두어, 정비 일(run)이 다시 보내고 성공하면 더 부르지 않는다', async () => {
    const w = seed(ALL_LEFTOVER);
    w.reopen.fail = true;
    const st = (await w.sales.read(PROD, TENANT))!;
    await expect(w.publish.publishState(st, TENANT, { reopen: true })).resolves.toMatchObject({ events: expect.any(Number) });
    expect(w.logs.some((l) => l.event === 'sale_suspension_reopen_failed' && l.productionId === PROD)).toBe(true);
    // 실패한 회차는 남고, 부를 필요가 없는 취소 회차만 빠진다
    expect(leftoverOf(w.repo)).toEqual(['ev-future', 'ev-past-open']);

    w.reopen.fail = false;
    await w.publish.run({ productionId: PROD, tenantId: TENANT });
    await w.publish.run({ productionId: PROD, tenantId: TENANT });
    expect(w.reopen.calls).toEqual([
      { productionId: PROD, eventIds: ['ev-future'] },
      { productionId: PROD, eventIds: ['ev-future'] },
    ]);
    expect(leftoverOf(w.repo)).toEqual(['ev-past-open']);
  });
});
