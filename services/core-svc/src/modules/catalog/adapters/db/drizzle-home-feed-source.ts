// 어댑터: search_document는 검색 전용 연결(SEARCH_DATABASE, 운영은 core_search·읽기 복제본)로,
// 홈 구성 표(home_banner·home_theme·home_theme_item)는 앱 연결(DATABASE, core_app)로 읽는다(HOT-305, IR-02).
// - 오픈 예정 10·판매 중 9는 SQL LIMIT으로 자르고, 배너·테마가 가리키는 공연만 ID로 읽는다(표 전체를 앱으로 읽지 않는다).
// - 공연장 줄은 (sale_status, place_id) 색인만 읽는 GROUP BY로 센다. 색인은 0067 마이그레이션에 있다.
import type { Database } from '@peaket/platform';
import { and, asc, gt, inArray, lte, sql } from 'drizzle-orm';
import { HOME_ON_SALE_MAX, HOME_PLACES_MAX, HOME_UPCOMING_MAX, type HomeBannerRow, type HomePlaceRow, type HomeThemeRow } from '../../domain/home-feed.js';
import type { HomeFeedSource } from '../../domain/home-ports.js';
import type { SearchDocument } from '../../domain/search.js';
import { homeBanner, homeTheme, homeThemeItem } from './schema.js';
import { documentOfRow, rowsOf, type DocumentRow } from './search-rows.js';

export const HOME_STATEMENT_TIMEOUT_MS = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** uuid[] 매개변수 글(드라이버가 배열을 그대로 못 받는 자리, drizzle-search-read-model과 같은 꼴) */
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new RangeError(`공연 ID가 UUID가 아니다: ${id}`);
  return `{${ids.join(',')}}`;
}

export class DrizzleHomeFeedSource implements HomeFeedSource {
  constructor(
    /** 앱 연결(core_app). 홈 구성 표만 읽는다 */
    private readonly db: Database,
    /** 검색 전용 연결(core_search·읽기 복제본). search_document만 읽는다 */
    private readonly searchDb: Database,
    private readonly origin: string = 'https://img.peaket.example',
  ) {}

  async documents(now: Date, layoutProductionIds: readonly string[] = []): Promise<SearchDocument[]> {
    const rows = await this.searchDb.transaction(
      async (tx) => {
        // 다음 오픈이 이른 순 10개. (sale_status, next_open_at, production_id) 색인으로 정렬을 끝낸다
        const upcomingRows = rowsOf<DocumentRow>(
          await tx.execute(sql`
            select * from search_document
            where sale_status = 'UPCOMING' and next_open_at > ${now}
            order by next_open_at asc, production_id asc
            limit ${HOME_UPCOMING_MAX}
          `),
        );
        // 공개 카드에서 ALL_HELD는 ON_SALE로 접는다(search-rows·drizzle-search-index와 같은 뜻, F-07-12 RV-02).
        // sale_status IN (...)은 정렬 색인을 타지 않아 상태마다 LIMIT한 뒤 합친다(각 갈래가 색인을 탄다).
        const onSaleRows = rowsOf<DocumentRow>(
          await tx.execute(sql`
            (select * from search_document
              where sale_status = 'ON_SALE'
              order by sale_ends_at asc nulls last, production_id asc
              limit ${HOME_ON_SALE_MAX})
            union all
            (select * from search_document
              where sale_status = 'ALL_HELD'
              order by sale_ends_at asc nulls last, production_id asc
              limit ${HOME_ON_SALE_MAX})
            order by sale_ends_at asc nulls last, production_id asc
            limit ${HOME_ON_SALE_MAX}
          `),
        );
        // 배너·테마 대상 공연만 공개 문서에서 읽는다(기본 키 읽기, 표 전체 훑기 없음)
        const layoutRows =
          layoutProductionIds.length === 0
            ? []
            : rowsOf<DocumentRow>(
                await tx.execute(sql`
                  select * from search_document
                  where production_id = any(${uuidArray(layoutProductionIds)}::uuid[])
                `),
              );
        return [...upcomingRows, ...onSaleRows, ...layoutRows];
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only', statementTimeoutMs: HOME_STATEMENT_TIMEOUT_MS },
    );

    const byId = new Map<string, SearchDocument>();
    for (const row of rows) {
      if (!byId.has(row.production_id)) {
        byId.set(row.production_id, documentOfRow(row, this.origin));
      }
    }
    return [...byId.values()];
  }

  async places(_now: Date): Promise<HomePlaceRow[]> {
    const rows = await this.searchDb.transaction(
      async (tx) =>
        rowsOf<{ place_id: string; place_name: string; n: string | number }>(
          await tx.execute(sql`
            select place_id, min(place_name) as place_name, count(*) as n
            from search_document
            where sale_status in ('UPCOMING', 'ON_SALE', 'ALL_HELD')
              and place_id is not null and place_name is not null
            group by place_id
            order by count(*) desc, min(place_name) collate "ko-x-icu" asc, place_id asc
            limit ${HOME_PLACES_MAX}
          `),
        ),
      { isolationLevel: 'repeatable read', accessMode: 'read only', statementTimeoutMs: HOME_STATEMENT_TIMEOUT_MS },
    );
    return rows.map((r) => ({ placeId: r.place_id, name: r.place_name, count: Number(r.n) }));
  }

  async banners(now: Date): Promise<HomeBannerRow[]> {
    const rows = await this.db.transaction(
      (tx) =>
        tx
          .select()
          .from(homeBanner)
          .where(and(lte(homeBanner.displayFrom, now), gt(homeBanner.displayUntil, now)))
          .orderBy(asc(homeBanner.sortOrder), asc(homeBanner.id)),
      { accessMode: 'read only', statementTimeoutMs: HOME_STATEMENT_TIMEOUT_MS },
    );
    return rows.map((r) => ({
      bannerId: r.id,
      productionId: r.productionId,
      imageUrl: bannerImageUrl(this.origin, r.imageKey),
      ...bannerMaxWidth(r.imageKey),
      alt: r.altText,
      ...(r.title !== null ? { title: r.title } : {}),
      ...(r.subtitle !== null ? { subtitle: r.subtitle } : {}),
      sortOrder: r.sortOrder,
      displayFrom: r.displayFrom,
      displayUntil: r.displayUntil,
    }));
  }

  async themes(now: Date): Promise<HomeThemeRow[]> {
    const { themeRows, itemRows } = await this.db.transaction(
      async (tx) => {
        const themes = await tx
          .select()
          .from(homeTheme)
          .where(and(lte(homeTheme.displayFrom, now), gt(homeTheme.displayUntil, now)))
          .orderBy(asc(homeTheme.sortOrder), asc(homeTheme.id));
        if (themes.length === 0) return { themeRows: themes, itemRows: [] };
        const items = await tx
          .select()
          .from(homeThemeItem)
          .where(inArray(homeThemeItem.themeId, themes.map((t) => t.id)))
          .orderBy(asc(homeThemeItem.themeId), asc(homeThemeItem.sortOrder), asc(homeThemeItem.productionId));
        return { themeRows: themes, itemRows: items };
      },
      { accessMode: 'read only', statementTimeoutMs: HOME_STATEMENT_TIMEOUT_MS },
    );

    const itemsByTheme = new Map<string, string[]>();
    for (const item of itemRows) {
      const list = itemsByTheme.get(item.themeId);
      if (list) list.push(item.productionId);
      else itemsByTheme.set(item.themeId, [item.productionId]);
    }
    return themeRows.map((t) => ({
      themeId: t.id,
      name: t.name,
      productionIds: itemsByTheme.get(t.id) ?? [],
      sortOrder: t.sortOrder,
      displayFrom: t.displayFrom,
      displayUntil: t.displayUntil,
    }));
  }
}

/** 게시할 때 가장 넓은 파생본의 키를 적어 둔다(bannerPublicKey). 그 파일 이름이 부를 수 있는 가장 넓은 폭이다 */
export function bannerMaxWidth(imageKey: string): { imageMaxWidth?: number } {
  const width = /^\/*banner\/[^/]+\/(\d+)\.\w+$/.exec(imageKey)?.[1];
  return width === undefined ? {} : { imageMaxWidth: Number(width) };
}

/**
 * 게시된 배너 이미지 키에서 계약(openapi `HomeFeed.banners[].imageUrl`)의 기준 주소를 만든다.
 * image_key는 공개 파생본의 실제 키(`banner/{imageId}/{파일}`)이므로, 화면이 `{기준 주소}/{폭}.{형식}`을
 * 붙일 수 있도록 파일 이름을 뺀 `banner/{imageId}`까지만 돌려준다.
 */
export function bannerImageUrl(origin: string, imageKey: string): string {
  if (/^https?:\/\//i.test(imageKey)) return imageKey;
  const base = origin.replace(/\/+$/, '');
  const key = imageKey.replace(/^\/+/, '');
  const banner = /^banner\/([^/]+)\/[^/]+$/.exec(key);
  return `${base}/${banner ? `banner/${banner[1]}` : key}`;
}
