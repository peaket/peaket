// 메모리 회차 결제사 지정 쓰기(시험·로컬). 카탈로그 메모리 저장소의 회차 행을 직접 고친다.
import type { MemoryCatalogRepository } from './memory-catalog-repository.js';
import type { EventPgAssignmentApplied, EventPgAssignmentStore, EventPgAssignmentWrite } from '../domain/event-pg-assignment.js';

export class MemoryEventPgAssignmentStore implements EventPgAssignmentStore {
  constructor(private readonly repo: Pick<MemoryCatalogRepository, 'events'>) {}

  async assign(write: EventPgAssignmentWrite, _now: Date): Promise<EventPgAssignmentApplied | undefined> {
    const e = this.repo.events.get(write.eventId);
    if (!e) return undefined;
    e.pgPrimary = write.primary;
    if (write.fallback === undefined) delete e.pgFallback;
    else e.pgFallback = write.fallback;
    return { productionId: e.productionId, primary: write.primary, fallback: write.fallback ?? null };
  }
}
