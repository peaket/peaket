// 다른 서비스에서 온 알림이 가리키는 회차·판매자의 메모리 구현(단위 시험·개발). MemoryCatalogRepository를 읽는다.
import type { MemoryCatalogRepository } from '../../catalog/index.js';
import type { PartnerInboxRound, PartnerInboxSubjects } from '../domain/partner-inbox.js';

export class MemoryPartnerInboxSubjects implements PartnerInboxSubjects {
  constructor(private readonly repo: MemoryCatalogRepository) {}

  async findRound(eventId: string): Promise<PartnerInboxRound | undefined> {
    const event = this.repo.events.get(eventId);
    const production = event && this.repo.productions.get(event.productionId);
    if (!event || !production) return undefined;
    return { eventId: event.id, productionId: production.id, promoterId: production.promoterId, productionTitle: production.title, startsAt: event.startsAt };
  }

  async hasSeller(promoterId: string): Promise<boolean> {
    return this.repo.promoters.has(promoterId);
  }
}
