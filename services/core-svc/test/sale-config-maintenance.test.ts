// 정비 일 sale-config-publish의 다시 하기(판매 승인 LCH-080, ADR-0327 결정 6, ADR-0636).
// 정비 러너와 사본 쓰기는 진짜이고, purchase-svc 판매 열기와 저장소만 메모리 부품이다.
import { fakeClock, MaintenanceRunner } from '@peaket/platform';
import { expect, test } from 'vitest';
import { MemoryCatalogRepository } from '../src/modules/catalog/adapters/memory-catalog-repository.js';
import { MemorySaleConfigStore } from '../src/modules/catalog/adapters/memory-sale-config-store.js';
import { MemorySaleStore } from '../src/modules/catalog/adapters/memory-sale-store.js';
import { NoopSaleConfigFacts } from '../src/modules/catalog/adapters/noop-sale-config-facts.js';
import { PublishSaleConfigs } from '../src/modules/catalog/application/publish-sale-configs.js';
import { saleConfigMaintenanceTasks } from '../src/modules/catalog/application/sale-config-maintenance.js';
import type { SaleConfigMaintenanceStore } from '../src/modules/catalog/domain/sale-config-ports.js';
import type { SaleOpen, SaleOpenInput, SaleOpenResult } from '../src/modules/catalog/domain/sale-open-port.js';

const TASK = 'sale-config-publish';
const NOW = new Date('2026-11-01T00:00:00.000Z');
const OPEN = new Date('2026-11-01T09:00:00.000Z');
const TEN_MINUTES_MS = 600_000;

type Answer = SaleOpenResult | 'throw';

/** 판매 열기 대역: 회차마다 정한 답을 준다(없으면 opened) */
class StubSaleOpen implements SaleOpen {
  readonly calls: string[] = [];
  readonly answers = new Map<string, Answer>();
  async open(i: SaleOpenInput): Promise<SaleOpenResult> {
    this.calls.push(i.eventId);
    const answer = this.answers.get(i.eventId) ?? 'opened';
    if (answer === 'throw') throw new Error('purchase-svc 판매 열기 503');
    return answer;
  }
}

/** 승인된 공연 하나에 회차 둘(ev-1이 먼저 시작한다) */
function harness() {
  const repo = new MemoryCatalogRepository();
  repo.productions.set('prod-1', { id: 'prod-1', promoterId: 'prom-1', placeId: 'place-1', title: '공연', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: NOW });
  repo.events.set('ev-1', { id: 'ev-1', productionId: 'prod-1', venueId: null, openAt: OPEN, startsAt: new Date('2026-11-10T10:00:00.000Z'), status: 'SCHEDULED' });
  repo.events.set('ev-2', { id: 'ev-2', productionId: 'prod-1', venueId: null, openAt: OPEN, startsAt: new Date('2026-11-11T10:00:00.000Z'), status: 'SCHEDULED' });
  const approved: SaleConfigMaintenanceStore = { approvedProductions: async () => [{ productionId: 'prod-1', promoterId: 'prom-1' }] };
  const clock = fakeClock({ now: NOW.getTime() });
  const configs = new MemorySaleConfigStore();
  const saleOpen = new StubSaleOpen();
  const publish = new PublishSaleConfigs(new MemorySaleStore(repo), configs, new NoopSaleConfigFacts(), clock, saleOpen);
  const runner = new MaintenanceRunner({ service: 'core-svc', clock, leader: { isLeader: () => true }, tasks: saleConfigMaintenanceTasks(approved, publish) });
  return { clock, configs, saleOpen, runner };
}

test('S-T41 ⑬ 판매 열기를 부르지 못한 회차가 있으면 정비 일이 실패로 남고, 같은 날 다음 깨어남에 다시 열어 사본을 쓴다', async () => {
  const h = harness();
  h.saleOpen.answers.set('ev-1', 'throw');

  expect(await h.runner.tick()).toEqual({ ran: [], failed: [TASK] });
  // 열린 회차의 사본은 그대로 쓰고, 열지 못한 회차만 닫힌 채로 둔다
  expect([...h.configs.configs.keys()]).toEqual(['ev-2']);

  h.saleOpen.answers.clear();
  h.clock.advance(TEN_MINUTES_MS);
  expect(await h.runner.tick()).toEqual({ ran: [TASK], failed: [] });
  expect([...h.configs.configs.keys()].sort()).toEqual(['ev-1', 'ev-2']);

  // 끝난 뒤에는 그날 다시 부르지 않는다
  h.clock.advance(TEN_MINUTES_MS);
  expect(await h.runner.tick()).toEqual({ ran: [], failed: [] });
  expect(h.saleOpen.calls).toEqual(['ev-1', 'ev-2', 'ev-1', 'ev-2']);
});

test.each(['no-layout', 'unwired'] as const)('S-T41 ⑬ 판매 열기의 답이 %s이면 다시 불러도 같은 답이라 그날 일을 끝낸 것으로 본다', async (answer) => {
  const h = harness();
  h.saleOpen.answers.set('ev-1', answer);

  expect(await h.runner.tick()).toEqual({ ran: [TASK], failed: [] });
  expect([...h.configs.configs.keys()]).toEqual(['ev-2']);
});
