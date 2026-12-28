// 공연장·아티스트 기본 목록을 place·artist와 다른 이름(search_alias)으로 넣는다(배포 때 scripts/migrate.mjs가 좌석맵 템플릿 다음에 부른다).
// 정본은 seed/catalog-directory의 JSON이고, 출처·고치는 법은 그 폴더의 README.md에 있다.
// 이 작업이 만든 뒤 아무도 고치지 않은 행만 파일 값으로 맞춘다. 운영자가 고친 행과 다른 데서 만든 행은 건드리지 않는다.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, type Database, type DbTransaction } from '@peaket/platform';
import { nameKeys } from '@peaket/search-normalize';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { artist, place, searchAlias } from '../modules/catalog/adapters/db/schema.js';
import { StaticTemplateCatalog } from '../modules/catalog/adapters/static-template-catalog.js';
import { SEATMAP_TEMPLATE_DIR } from './seatmap-templates.js';

/** 이 작업이 만든 행의 created_by. 사람 계정이 아니다 */
export const DIRECTORY_SEED_ACTOR = 'a0000000-0000-4000-8000-0000000000d1';
/** 행 ID를 만드는 이름공간. 바꾸면 모든 행이 새 행이 된다 */
const DIRECTORY_NAMESPACE = 'a0000000-0000-4000-8000-0000000000d0';
const ALIAS_REASON = '기본 목록(seed/catalog-directory)';

const Name = z.string().trim().min(1).max(100);
const Aliases = z.array(Name).default([]);
const PlaceEntry = z
  .object({
    /** 바꾸지 않는 이름표. 행 ID를 이것으로 만든다 */
    key: z.string().regex(/^[a-z0-9-]+$/),
    name: Name,
    address: z.string().trim().min(1).max(200),
    region: z.string().trim().min(1).max(100),
    aliases: Aliases,
    /** 이 공연장의 좌석맵 템플릿 코드 */
    template: z.string().optional(),
    /** 이름과 주소를 확인한 공개 자료 */
    source: z.url(),
  })
  .strict();
const ArtistEntry = z
  .object({
    /** 위키데이터 항목 번호. 행 ID를 이것으로 만들고, 같은 이름의 다른 사람과 가른다 */
    wikidata: z.string().regex(/^Q\d+$/),
    name: Name,
    aliases: Aliases,
  })
  .strict();

export type PlaceEntry = z.output<typeof PlaceEntry>;
export type ArtistEntry = z.output<typeof ArtistEntry>;
export interface CatalogDirectory {
  places: PlaceEntry[];
  artists: ArtistEntry[];
}

interface SeedRow {
  id: string;
  name: string;
  aliases: string[];
}

/** UUIDv5(이름공간, 종류:이름표). 배포마다 같은 행을 가리키게 한다 */
function stableId(kind: 'place' | 'artist', key: string): string {
  const h = createHash('sha1').update(Buffer.from(DIRECTORY_NAMESPACE.replaceAll('-', ''), 'hex')).update(`${kind}:${key}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** 이름이 같은가를 볼 때의 값(대소문자·띄어쓰기를 가리지 않는다) */
const sameNameKey = (name: string): string => nameKeys(name).nospace;

function assertUnique(what: string, values: readonly string[]): void {
  const seen = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) throw new Error(`기본 목록에 같은 ${what}: ${v}`);
    seen.add(v);
  }
}

/** 실제 공연장 템플릿마다 그 템플릿을 가리키는 공연장이 하나씩 있어야 한다. 템플릿만 있고 고를 공연장이 없는 일을 막는다 */
export function assertTemplatesHavePlaces(places: readonly PlaceEntry[], venueTemplateCodes: readonly string[]): void {
  const linked = places.flatMap((p) => (p.template === undefined ? [] : [p.template]));
  assertUnique('템플릿 코드', linked);
  const missing = venueTemplateCodes.filter((code) => !linked.includes(code));
  const unknown = linked.filter((code) => !venueTemplateCodes.includes(code));
  if (missing.length > 0) throw new Error(`좌석맵 템플릿은 있는데 places.json에 없는 공연장: ${missing.join(', ')}`);
  if (unknown.length > 0) throw new Error(`places.json이 없는 템플릿을 가리킨다: ${unknown.join(', ')}`);
}

/** 폴더의 두 파일을 읽어 모양과 겹침을 본다. 틀리면 던진다 */
export function loadCatalogDirectory(dir: string): CatalogDirectory {
  const read = (file: string): unknown => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const places = z.array(PlaceEntry).min(1).parse(read('places.json'));
  const artists = z.array(ArtistEntry).min(1).parse(read('artists.json'));
  assertUnique('공연장 이름표', places.map((p) => p.key));
  assertUnique('공연장 이름', places.map((p) => sameNameKey(p.name)));
  assertUnique('위키데이터 번호', artists.map((a) => a.wikidata));
  assertUnique('아티스트 이름', artists.map((a) => sameNameKey(a.name)));
  return { places, artists };
}

/** 이미 넣은 항목이거나 같은 이름의 행이 아직 없는 항목만 고른다. 파트너의 요청으로 운영자가 만든 공연장·아티스트와 겹치지 않게 한다 */
function withoutTakenNames<T extends SeedRow>(rows: readonly T[], existing: readonly { id: string; name: string }[]): T[] {
  const existingIds = new Set(existing.map((e) => e.id));
  const takenNames = new Set(existing.map((e) => sameNameKey(e.name)));
  return rows.filter((r) => existingIds.has(r.id) || !takenNames.has(sameNameKey(r.name)));
}

/** 다른 이름을 파일대로 맞춘다: 빠진 것은 지운 표시를 하고, 없는 것만 더한다 */
async function syncAliases(tx: DbTransaction, kind: 'PLACE' | 'ARTIST', rows: readonly SeedRow[], now: Date): Promise<void> {
  if (rows.length === 0) return;
  const live = await tx
    .select({ id: searchAlias.id, targetId: searchAlias.targetId, alias: searchAlias.alias })
    .from(searchAlias)
    .where(and(eq(searchAlias.targetKind, kind), inArray(searchAlias.targetId, rows.map((r) => r.id)), isNull(searchAlias.removedAt)));
  const wanted = new Map(rows.map((r) => [r.id, new Set(r.aliases)]));
  const stale = live.filter((a) => !wanted.get(a.targetId)!.has(a.alias));
  for (const a of live) wanted.get(a.targetId)!.delete(a.alias);
  const missing = [...wanted].flatMap(([targetId, aliases]) => [...aliases].map((alias) => ({ id: randomUUID(), targetKind: kind, targetId, alias, source: 'OPERATOR', createdBy: DIRECTORY_SEED_ACTOR, reason: ALIAS_REASON })));
  if (stale.length > 0) await tx.update(searchAlias).set({ removedAt: now }).where(inArray(searchAlias.id, stale.map((a) => a.id)));
  if (missing.length > 0) await tx.insert(searchAlias).values(missing).onConflictDoNothing();
}

/** 기본 목록을 한 트랜잭션으로 넣는다. 여러 번 돌려도 결과가 같다. 목록에 맞춰 둔 행의 수를 돌려준다 */
export async function seedCatalogDirectory(db: Database, directory: CatalogDirectory, now = new Date()): Promise<{ places: number; artists: number }> {
  const placeRows = directory.places.map((p) => ({ id: stableId('place', p.key), name: p.name, address: p.address, region: p.region, aliases: p.aliases }));
  const artistRows = directory.artists.map((a) => ({ id: stableId('artist', a.wikidata), name: a.name, aliases: a.aliases }));
  return db.transaction(async (tx) => {
    const newPlaces = withoutTakenNames(placeRows, await tx.select({ id: place.id, name: place.name }).from(place));
    if (newPlaces.length > 0) {
      await tx
        .insert(place)
        .values(newPlaces.map(({ id, name, address, region }) => ({ id, name, address, region, createdBy: DIRECTORY_SEED_ACTOR })))
        .onConflictDoUpdate({
          target: place.id,
          set: { name: sql`excluded.name`, address: sql`excluded.address`, region: sql`excluded.region` },
          // 운영자가 고치면 version이 오른다. 값이 같으면 쓰지 않아 표시 판본 기록도 남지 않는다
          setWhere: sql`${place.version} = 1 and (${place.name}, ${place.address}, ${place.region}) is distinct from (excluded.name, excluded.address, excluded.region)`,
        });
    }
    const newArtists = withoutTakenNames(artistRows, await tx.select({ id: artist.id, name: artist.name }).from(artist));
    if (newArtists.length > 0) {
      await tx
        .insert(artist)
        .values(newArtists.map(({ id, name }) => ({ id, name, createdBy: DIRECTORY_SEED_ACTOR })))
        .onConflictDoUpdate({ target: artist.id, set: { name: sql`excluded.name` }, setWhere: sql`${artist.version} = 1 and ${artist.name} is distinct from excluded.name` });
    }

    const untouchedPlaces = new Set((await tx.select({ id: place.id }).from(place).where(and(eq(place.createdBy, DIRECTORY_SEED_ACTOR), eq(place.version, 1)))).map((r) => r.id));
    const untouchedArtists = new Set((await tx.select({ id: artist.id }).from(artist).where(and(eq(artist.createdBy, DIRECTORY_SEED_ACTOR), eq(artist.version, 1)))).map((r) => r.id));
    const syncedPlaces = placeRows.filter((r) => untouchedPlaces.has(r.id));
    const syncedArtists = artistRows.filter((r) => untouchedArtists.has(r.id));
    await syncAliases(tx, 'PLACE', syncedPlaces, now);
    await syncAliases(tx, 'ARTIST', syncedArtists, now);
    return { places: syncedPlaces.length, artists: syncedArtists.length };
  });
}

export const CATALOG_DIRECTORY_DIR = fileURLToPath(new URL('../../seed/catalog-directory/', import.meta.url));

/** 이미지에 든 파일을 읽어 그 주소의 DB에 넣는다. 파일이 틀렸거나 템플릿과 어긋나면 DB에 닿기 전에 던진다 */
export async function seedCatalogDirectoryFromFiles(url: string): Promise<{ places: number; artists: number }> {
  const directory = loadCatalogDirectory(CATALOG_DIRECTORY_DIR);
  const templates = StaticTemplateCatalog.load(SEATMAP_TEMPLATE_DIR).definitions();
  assertTemplatesHavePlaces(directory.places, templates.filter((t) => t.venueName !== null).map((t) => t.code));
  const db = createDatabase({ url, applicationName: 'core-svc-seed-directory' });
  try {
    return await seedCatalogDirectory(db, directory);
  } finally {
    await db.close();
  }
}
