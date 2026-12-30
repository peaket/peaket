// 판매 승인을 요청하려면 있어야 하는 기획사·제작사를 메모리 저장소에 적는다(ADR-0696).
import type { MemoryCatalogRepository } from '../src/modules/catalog/index.js';

export function seedProducer(repo: MemoryCatalogRepository, productionId: string): void {
  repo.productionTexts.set(productionId, { descriptionDoc: null, kopisFields: { producer: '피켓 기획' } });
}
