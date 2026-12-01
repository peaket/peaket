// 어댑터: 파트너 경로가 고친 공연의 검색 읽기 모델을 커밋 뒤 자기 트랜잭션에서 다시 계산한다(domain/search.ts ProductionSearchSync).
// 파트너 연결(core_partner)은 검색 표·원천 함수 권한이 없으므로(ADR-0271 결정 17) 운영은 쓰기 권한이 있는 연결(core_ops)로 부른다.
// 검색이 저장소를 그때그때 읽는 메모리 모드에는 할 일이 없어 대역을 쓴다.
import type { Database } from '@peaket/platform';
import type { ProductionSearchSync, SearchReadModelSync } from '../domain/search.js';

export class DatabaseProductionSearchSync implements ProductionSearchSync {
  constructor(
    private readonly database: Pick<Database, 'transaction'>,
    private readonly sync: Pick<SearchReadModelSync, 'sync'>,
  ) {}

  async syncProduction(productionId: string, at: Date): Promise<void> {
    await this.database.transaction((tx) => this.sync.sync(tx, [productionId], at));
  }
}

/** 메모리 저장소 모드의 대역(검색이 저장소를 그때그때 읽으므로 동기화할 것이 없다) */
export class NoopProductionSearchSync implements ProductionSearchSync {
  async syncProduction(_productionId: string, _at: Date): Promise<void> {}
}
