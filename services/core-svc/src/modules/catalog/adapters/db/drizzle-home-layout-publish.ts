// 어댑터: core DB로 홈 구성 게시를 처리한다(F-03-5, proto CatalogAdminService.PublishHomeLayout).
// 저장은 관제 쓰기 역할(core_ops) 연결로 한 트랜잭션에서 home_theme_item → home_theme → home_banner를 지우고 다시 넣는다.
// 승인 확인도 core_ops(production SELECT), 배너 이미지 원장은 core_app(image_job SELECT) 연결이다.
// 주의: 0058 마이그레이션은 home_banner·home_theme·home_theme_item에 core_app SELECT만 줬다.
// core_ops INSERT·DELETE 권한은 별도 마이그레이션이 필요하다(이번 범위 밖, 남은 위험으로 보고).
import type { Database } from '@peaket/platform';
import { inArray, sql } from 'drizzle-orm';
import type { HomeLayoutWrite } from '../../domain/home-layout.js';
import type { HomeBannerImages, HomeLayoutProductionApprovals, HomeLayoutStore } from '../../domain/home-ports.js';
import { homeBanner, homeTheme, homeThemeItem, production } from './schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DrizzleHomeLayoutStore implements HomeLayoutStore {
  constructor(private readonly db: Pick<Database, 'transaction'>) {}

  async replace(input: HomeLayoutWrite): Promise<void> {
    await this.db.transaction(async (tx) => {
      const bannerIds = input.banners.map((b) => b.id);
      const themeIds = input.themes.map((t) => t.id);
      const keptBanners = bannerIds.length === 0 ? [] : await tx.select({ id: homeBanner.id, createdBy: homeBanner.createdBy }).from(homeBanner).where(inArray(homeBanner.id, bannerIds));
      const keptThemes = themeIds.length === 0 ? [] : await tx.select({ id: homeTheme.id, createdBy: homeTheme.createdBy }).from(homeTheme).where(inArray(homeTheme.id, themeIds));
      const bannerCreators = new Map(keptBanners.map((r) => [r.id, r.createdBy]));
      const themeCreators = new Map(keptThemes.map((r) => [r.id, r.createdBy]));

      await tx.delete(homeThemeItem);
      await tx.delete(homeTheme);
      await tx.delete(homeBanner);

      if (input.banners.length > 0) {
        await tx.insert(homeBanner).values(input.banners.map((b) => ({
          id: b.id,
          productionId: b.productionId,
          imageKey: b.imageKey,
          altText: b.alt,
          title: b.title ?? null,
          subtitle: b.subtitle ?? null,
          sortOrder: b.sortOrder,
          displayFrom: b.displayFrom,
          displayUntil: b.displayUntil,
          createdBy: bannerCreators.get(b.id) ?? input.actedBy,
          updatedBy: input.actedBy,
          updatedAt: input.now,
        })));
      }
      if (input.themes.length > 0) {
        await tx.insert(homeTheme).values(input.themes.map((t) => ({
          id: t.id,
          name: t.name,
          sortOrder: t.sortOrder,
          displayFrom: t.displayFrom,
          displayUntil: t.displayUntil,
          createdBy: themeCreators.get(t.id) ?? input.actedBy,
          updatedBy: input.actedBy,
          updatedAt: input.now,
        })));
        const items = input.themes.flatMap((t) => t.productionIds.map((productionId, sortOrder) => ({ themeId: t.id, productionId, sortOrder })));
        if (items.length > 0) await tx.insert(homeThemeItem).values(items);
      }
    });
  }
}

export class DrizzleHomeLayoutApprovals implements HomeLayoutProductionApprovals {
  constructor(private readonly db: Database) {}

  async approved(productionIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (productionIds.length === 0) return new Set();
    const rows = await this.db.db
      .select({ id: production.id })
      .from(production)
      .where(sql`${production.id} = any(${sql.param([...productionIds])}::uuid[]) and ${production.saleReview} = 'APPROVED' and ${production.saleApprovedAt} is not null`);
    return new Set(rows.map((r) => r.id));
  }
}

/**
 * image_job 행에서 게시에 쓸 공개 파생본 키를 고른다. HOME_BANNER·DONE·ACCEPTED인 행만 인정하고(그 밖은 IMAGE_NOT_FOUND),
 * 준비 위치 키(`staging/banner/{id}/{이름}`)는 공개 키(`banner/{id}/{이름}`)로 바꾼다. 미리보기와 같은 가장 큰 WebP를 쓴다.
 */
export function acceptedBannerKeys(rows: readonly { id: string; kind: string; status: string; resultStatus: string | null; derivativeKeys: unknown; width: number | null }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of rows) {
    if (row.kind !== 'HOME_BANNER' || row.status !== 'DONE' || row.resultStatus !== 'ACCEPTED') continue;
    const names = Array.isArray(row.derivativeKeys) ? row.derivativeKeys.filter((k): k is string => typeof k === 'string' && k !== '').map(publicKeyOfStaging) : [];
    const preview = names.filter((n) => n.endsWith('.webp')).at(-1) ?? names.at(-1);
    if (preview !== undefined) out.set(row.id, preview);
  }
  return out;
}

function publicKeyOfStaging(key: string): string {
  return key.startsWith('staging/') ? key.slice('staging/'.length) : key;
}

/** image_job에 HOME_BANNER·DONE·ACCEPTED로 남은 작업만 공개 파생본 키로 바꾼다(CreateBannerUpload·CompleteBannerUpload가 채운다) */
export class DrizzleHomeBannerImages implements HomeBannerImages {
  constructor(private readonly db: Database) {}

  async accepted(imageIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    // image_job.id는 uuid다. 꼴이 아닌 ID는 원장에 있을 수 없으니 조회하지 않고 그대로 IMAGE_NOT_FOUND로 남긴다
    const valid = [...new Set(imageIds.filter((id) => UUID.test(id)))];
    if (valid.length === 0) return new Map();
    const r = (await this.db.db.execute(sql`
      select id::text as id, kind, status, result_status, derivative_keys, width
        from image_job
       where id = any(${sql.param(valid)}::uuid[])`)) as unknown as {
      rows: { id: string; kind: string; status: string; result_status: string | null; derivative_keys: unknown; width: number | null }[];
    };
    return acceptedBannerKeys(
      r.rows.map((row) => ({ id: row.id, kind: row.kind, status: row.status, resultStatus: row.result_status, derivativeKeys: row.derivative_keys, width: row.width })),
    );
  }
}
