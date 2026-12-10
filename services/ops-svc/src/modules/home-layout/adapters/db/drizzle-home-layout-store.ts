// 운영 홈 구성 저장소(F-03-5 OPS-410, ops 0046). 한 행을 읽고, 판(version) 조건부로만 고친다.
// 첫 저장은 행이 없을 때만 넣고(on conflict do nothing), 다음 저장은 지금 판이 같을 때만 고친다.
// 되돌리기(core 422, ADR-0437 결정 4)도 지금 판이 거절된 판일 때만 이전 구성으로 고치거나(첫 저장이면) 행을 지운다.
import type { Database } from '@peaket/platform';
import { and, eq } from 'drizzle-orm';
import { HOME_LAYOUT_ID, type HomeLayoutRecord } from '../../domain/home-layout.js';
import type { HomeLayoutStore } from '../../domain/ports.js';
import { homeLayout } from './schema.js';

type Row = typeof homeLayout.$inferSelect;

const recordOf = (r: Row): HomeLayoutRecord => ({
  id: r.id,
  version: r.version,
  banners: r.banners.map((b) => ({ ...b })),
  themes: r.themes.map((t) => ({ ...t, productionIds: [...t.productionIds] })),
  updatedBy: r.updatedBy,
  updatedAtMs: r.updatedAt.getTime(),
});

export class DrizzleHomeLayoutStore implements HomeLayoutStore {
  constructor(private readonly database: Database) {}

  async get(): Promise<HomeLayoutRecord | undefined> {
    const rows = await this.database.db.select().from(homeLayout).where(eq(homeLayout.id, HOME_LAYOUT_ID)).limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async save(next: HomeLayoutRecord, expectedVersion: number): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      if (expectedVersion === 0) {
        const inserted = await tx
          .insert(homeLayout)
          .values({
            id: next.id,
            version: next.version,
            banners: next.banners.map((b) => ({ ...b })),
            themes: next.themes.map((t) => ({ ...t, productionIds: [...t.productionIds] })),
            updatedBy: next.updatedBy,
            updatedAt: new Date(next.updatedAtMs),
          })
          .onConflictDoNothing({ target: homeLayout.id })
          .returning({ id: homeLayout.id });
        return inserted.length > 0;
      }
      const updated = await tx
        .update(homeLayout)
        .set({
          version: next.version,
          banners: next.banners.map((b) => ({ ...b })),
          themes: next.themes.map((t) => ({ ...t, productionIds: [...t.productionIds] })),
          updatedBy: next.updatedBy,
          updatedAt: new Date(next.updatedAtMs),
        })
        .where(and(eq(homeLayout.id, next.id), eq(homeLayout.version, expectedVersion)))
        .returning({ id: homeLayout.id });
      return updated.length > 0;
    });
  }

  async revert(rejectedVersion: number, previous: HomeLayoutRecord | undefined): Promise<boolean> {
    const at = and(eq(homeLayout.id, HOME_LAYOUT_ID), eq(homeLayout.version, rejectedVersion));
    if (!previous) {
      const deleted = await this.database.db.delete(homeLayout).where(at).returning({ id: homeLayout.id });
      return deleted.length > 0;
    }
    const restored = await this.database.db
      .update(homeLayout)
      .set({
        version: previous.version,
        banners: previous.banners.map((b) => ({ ...b })),
        themes: previous.themes.map((t) => ({ ...t, productionIds: [...t.productionIds] })),
        updatedBy: previous.updatedBy,
        updatedAt: new Date(previous.updatedAtMs),
      })
      .where(at)
      .returning({ id: homeLayout.id });
    return restored.length > 0;
  }
}
