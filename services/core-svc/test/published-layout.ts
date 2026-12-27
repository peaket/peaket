// 판매 승인에 필요한 '게시한 좌석맵'을 시험 자료에 넣는다(ADR-0610 결정 3). 좌석 둘짜리 구역 하나다.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import type { MemoryCatalogRepository } from '../src/modules/catalog/adapters/memory-catalog-repository.js';
import { type LayoutDoc, layoutVenueId } from '../src/modules/catalog/domain/seatmap-layout.js';

export const layoutDoc = (o: Partial<LayoutDoc> = {}): LayoutDoc => ({
  canvas: { width: 1000, height: 800 },
  stage: [],
  sections: [
    {
      sectionId: 'A',
      name: 'A구역',
      shape: { kind: 'RECT', points: [[0, 0], [500, 0], [500, 500], [0, 500]] },
      tierId: 'R',
      gateZone: 'G1',
      seatIndexRange: { from: 0, to: 1 },
      seats: [
        { seatId: '0190f3a1-7c2e-7a00-8000-000000000001', index: 0, row: '1', number: 1, x: 100, y: 100 },
        { seatId: '0190f3a1-7c2e-7a00-8000-000000000002', index: 1, row: '1', number: 2, x: 150, y: 100 },
      ],
    },
  ],
  priceTiers: [{ tierId: 'R', name: 'R석', price: 150_000 }],
  ...o,
});

/** 메모리 공연에 게시한 좌석맵(판 1)을 넣는다. 이미 있으면 그대로 둔다 */
export function publishLayout(repo: MemoryCatalogRepository, productionId: string): void {
  if (repo.layouts.has(productionId)) return;
  repo.layouts.set(productionId, { venueId: layoutVenueId(productionId), versionSeq: 1, rows: { version: 1, doc: layoutDoc() }, publishedVersion: 1, pending: null, templateVenueId: null });
}

/** DB 공연에 게시한 좌석맵 행(판 1)을 넣는다. 구역·좌석은 넣지 않는다: 승인은 게시한 판인지만 본다 */
export async function publishLayoutRow(db: Database, productionId: string): Promise<void> {
  await db.db.execute(sql`
    insert into venue (id, kind, promoter_id, canvas_width, canvas_height, layout_version, version_seq, published_version)
    select ${layoutVenueId(productionId)}::uuid, 'LAYOUT', promoter_id, 1000, 800, 1, 1, 1 from production where id = ${productionId}::uuid
    on conflict (id) do nothing`);
}
