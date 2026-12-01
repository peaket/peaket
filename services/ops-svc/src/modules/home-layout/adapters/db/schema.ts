// 홈 구성 표(F-03-5 OPS-410, docs/data.md §2 home_layout, ops 0046).
// ops 논리 DB다. 한 행(id 고정)에 배너·테마 목록을 JSON으로 통째로 두고 판(version)으로 동시 수정을 막는다.
import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { HOME_BANNER_MAX, HOME_LAYOUT_ID, HOME_THEME_MAX, type HomeBanner, type HomeTheme } from '../../domain/home-layout.js';

export const homeLayout = pgTable(
  'home_layout',
  {
    id: uuid('id').primaryKey(),
    version: integer('version').notNull().default(1),
    banners: jsonb('banners').$type<HomeBanner[]>().notNull().default([]),
    themes: jsonb('themes').$type<HomeTheme[]>().notNull().default([]),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    // 한 행만 둔다. 감사 체인의 record_id도 이 고정 UUID다
    check('home_layout_singleton_check', sql`${t.id} = ${HOME_LAYOUT_ID}::uuid`),
    check('home_layout_version_check', sql`${t.version} > 0`),
    // jsonb_array_length는 배열이 아니면 오류를 낸다. CASE로 배열일 때만 길이를 본다
    check('home_layout_banners_check', sql`case when jsonb_typeof(${t.banners}) = 'array' then jsonb_array_length(${t.banners}) <= ${HOME_BANNER_MAX} else false end`),
    check('home_layout_themes_check', sql`case when jsonb_typeof(${t.themes}) = 'array' then jsonb_array_length(${t.themes}) <= ${HOME_THEME_MAX} else false end`),
  ],
);
