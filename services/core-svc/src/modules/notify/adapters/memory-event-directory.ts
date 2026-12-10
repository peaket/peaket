// BAT-455 메모리 회차 정보(단위·HTTP 시험). MemoryCatalogRepository의 events·details·productions를 읽는다.
import type { MemoryCatalogRepository } from '../../catalog/index.js';
import type { NotificationEventDirectory, NotifyEvent } from '../domain/fan-notify-ports.js';

export class MemoryNotificationEventDirectory implements NotificationEventDirectory {
  constructor(private readonly repo: MemoryCatalogRepository) {}

  #view(eventId: string): NotifyEvent | undefined {
    const e = this.repo.events.get(eventId);
    if (!e) return undefined;
    const p = this.repo.productions.get(e.productionId);
    if (!p) return undefined;
    return {
      eventId: e.id,
      productionId: e.productionId,
      openAt: e.openAt,
      startsAt: e.startsAt,
      entryOpensAt: this.repo.details.get(e.id)?.event?.entryOpensAt ?? null,
      status: e.status,
      saleReview: p.saleReview,
      saleApprovedAt: p.saleApprovedAt ?? null,
    };
  }

  async find(eventId: string): Promise<NotifyEvent | undefined> {
    return this.#view(eventId);
  }

  async listStartingBetween(from: Date, until: Date): Promise<NotifyEvent[]> {
    const out: NotifyEvent[] = [];
    for (const eventId of this.repo.events.keys()) {
      const e = this.#view(eventId);
      if (e && e.startsAt.getTime() >= from.getTime() && e.startsAt.getTime() < until.getTime()) out.push(e);
    }
    return out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
  }
}
