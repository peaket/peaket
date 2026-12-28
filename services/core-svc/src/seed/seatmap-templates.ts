// 좌석맵 템플릿을 DB의 TEMPLATE 행으로 넣는다(배포 때 scripts/migrate.mjs가 부른다, ADR-0066·0611).
// 정적 JSON 파일이 정본이고 DB 행은 templateOk·templateDraft가 읽는 사본이다. 여러 번 돌려도 같은 값으로 덮는다.
import { fileURLToPath } from 'node:url';
import { createDatabase, type Database } from '@peaket/platform';
import { and, eq } from 'drizzle-orm';
import { section, venue } from '../modules/catalog/adapters/db/schema.js';
import { StaticTemplateCatalog } from '../modules/catalog/adapters/static-template-catalog.js';

/** 이미지에 든 템플릿 파일 폴더 */
export const SEATMAP_TEMPLATE_DIR = fileURLToPath(new URL('../../seed/seatmap-templates/', import.meta.url));

/**
 * 템플릿 정의를 TEMPLATE 공연장 행으로 넣거나 같은 값으로 덮고, 구역 행은 지우고 다시 넣는다(한 트랜잭션).
 * 여러 번 돌려도 같은 값이 되어 배포 때마다 안전하다. 넣은 템플릿 수를 돌려준다.
 */
export async function seedSeatmapTemplates(db: Database, catalog: StaticTemplateCatalog): Promise<number> {
  const defs = catalog.definitions();
  await db.transaction(async (tx) => {
    for (const t of defs) {
      await tx
        .insert(venue)
        .values({
          id: t.templateId,
          name: t.name,
          kind: 'TEMPLATE',
          canvasWidth: t.canvas.width,
          canvasHeight: t.canvas.height,
          stageShapes: t.stage,
          layoutVersion: 0,
          versionSeq: 0,
          published: true,
        })
        .onConflictDoUpdate({
          target: venue.id,
          set: {
            name: t.name,
            kind: 'TEMPLATE',
            canvasWidth: t.canvas.width,
            canvasHeight: t.canvas.height,
            stageShapes: t.stage,
            published: true,
          },
        });
      await tx.delete(section).where(and(eq(section.venueId, t.templateId)));
      await tx.insert(section).values(
        t.sections.map((s, i) => ({
          venueId: t.templateId,
          sectionKey: s.sectionId,
          sortOrder: i,
          name: s.name,
          ...(s.level !== undefined ? { level: s.level } : {}),
          shape: s.shape.points,
          editorMeta: { tool: s.shape.kind, fillRule: s.fillRule, ...(s.shape.name !== undefined ? { shapeName: s.shape.name } : {}) },
          ...(s.tierId !== undefined ? { defaultTier: s.tierId } : {}),
        })),
      );
    }
  });
  return defs.length;
}

/** 이미지에 든 템플릿 파일(PEAKET_SEATMAP_TEMPLATE_DIR로 바꿀 수 있다)을 읽어 그 주소의 DB에 넣는다. 넣은 템플릿 수를 돌려준다 */
export async function seedSeatmapTemplatesFromFiles(url: string): Promise<number> {
  const dir = process.env.PEAKET_SEATMAP_TEMPLATE_DIR ?? SEATMAP_TEMPLATE_DIR;
  const catalog = StaticTemplateCatalog.load(dir);
  const db = createDatabase({ url, applicationName: 'core-svc-seed-templates' });
  try {
    return await seedSeatmapTemplates(db, catalog);
  } finally {
    await db.close();
  }
}
