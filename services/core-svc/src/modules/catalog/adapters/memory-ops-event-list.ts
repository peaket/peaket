// 관제 회차 고르기의 메모리 저장소(단위 시험과 메모리 조립). 규칙은 drizzle-ops-event-list.ts와 같다.
import type { OpsEventFilter, OpsEventListStore, OpsEventRow } from '../domain/ops-event-list.js';
import type { MemoryCatalogRepository } from './memory-catalog-repository.js';

const matches = (row: OpsEventRow, filter: OpsEventFilter): boolean => {
  if (filter.by === 'id') return row.eventId === filter.id || row.productionId === filter.id;
  if (filter.by === 'title') return row.title.replaceAll(' ', '').toLowerCase().includes(filter.text.toLowerCase());
  return true;
};

const distance = (row: OpsEventRow, now: Date): number => Math.min(Math.abs(row.openAt.getTime() - now.getTime()), row.extraOpenAt ? row.extraOpenAt.getTime() - now.getTime() : Number.POSITIVE_INFINITY, Math.abs(row.startsAt.getTime() - now.getTime()));

export class MemoryOpsEventList implements OpsEventListStore {
  constructor(private readonly repo: MemoryCatalogRepository) {}

  async nearestEvents(input: { filter: OpsEventFilter; now: Date; limit: number }): Promise<OpsEventRow[]> {
    return this.#approved(input.now)
      .filter((row) => matches(row, input.filter))
      .sort((a, b) => distance(a, input.now) - distance(b, input.now) || a.eventId.localeCompare(b.eventId))
      .slice(0, input.limit);
  }

  #approved(now: Date): OpsEventRow[] {
    return [...this.repo.events.values()].flatMap((e) => {
      const production = this.repo.productions.get(e.productionId);
      const scale = this.repo.eventScales.get(e.id);
      if (!production || !scale) return [];
      const extraOpenAt = this.repo.latestExtraOpen(e.id);
      return [
        {
          eventId: e.id,
          productionId: production.id,
          title: production.title,
          promoterName: this.repo.sellerNames.get(production.promoterId) ?? '',
          placeName: this.repo.placeNames.find((p) => p.id === production.placeId)?.name ?? null,
          openAt: e.openAt,
          extraOpenAt: extraOpenAt && extraOpenAt > now ? extraOpenAt : null,
          startsAt: e.startsAt,
          status: e.status,
          scale,
        },
      ];
    });
  }
}
