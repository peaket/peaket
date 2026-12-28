// 배포 때 공연장·아티스트 기본 목록을 DB에 넣는 일(FR-022). scripts/migrate.mjs가 부르는 함수를 실제 PostgreSQL 18에서 본다.
// 여러 번 돌려도 같은가, 운영자가 고친 행과 다른 데서 만든 행을 덮지 않는가를 본다. 목록 파일의 내용은 test/catalog-directory.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { CATALOG_DIRECTORY_DIR, type CatalogDirectory, loadCatalogDirectory, seedCatalogDirectory, seedCatalogDirectoryFromFiles } from '../src/seed/catalog-directory.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let container: PostgresContainer | undefined;
let client: pg.Client;
let db: Database;

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  client = new pg.Client({ connectionString: container.url });
  await client.connect();
  db = createDatabase({ url: container.url, applicationName: 'catalog-directory-test' });
}, 180_000);
afterAll(async () => {
  await db?.close();
  await client?.end();
  container?.stop();
});
beforeEach(async () => {
  await client.query('truncate place, artist, search_alias cascade');
});

const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
const places = () => rows('select name, address, region, version from place order by name');
const aliases = () => rows('select alias from search_alias where removed_at is null order by alias').then((r) => r.map((x) => x.alias));
const directory = (over: Partial<CatalogDirectory['places'][number]> = {}): CatalogDirectory => ({
  places: [{ key: 'hall', name: '가 극장', address: '가로 1', region: '서울', aliases: ['A Hall', '옛 극장'], source: 'https://example.com/', ...over }],
  artists: [{ wikidata: 'Q1', name: '가수', aliases: ['SINGER'] }],
});
const HALL = { name: '가 극장', address: '가로 1', region: '서울', version: 1 };

test('FR-022 CD-04 ① 이미지의 목록이 모두 들어가고, 다시 돌려도 행과 다른 이름이 늘지 않는다', async () => {
  const files = loadCatalogDirectory(CATALOG_DIRECTORY_DIR);
  const wanted = { places: files.places.length, artists: files.artists.length };
  const count = async () => (await rows('select (select count(*)::int from place) places, (select count(*)::int from artist) artists, (select count(*)::int from search_alias) aliases'))[0];
  expect(await seedCatalogDirectoryFromFiles(container!.url)).toEqual(wanted);
  const first = await count();
  expect(first).toEqual({ ...wanted, aliases: [...files.places, ...files.artists].reduce((n, x) => n + x.aliases.length, 0) });
  expect(await seedCatalogDirectoryFromFiles(container!.url)).toEqual(wanted);
  expect(await count()).toEqual(first);
});

test('FR-022 CD-04 ② 파일에서 이름·주소·다른 이름을 고치면 같은 행이 바뀐다', async () => {
  await seedCatalogDirectory(db, directory());
  await seedCatalogDirectory(db, directory({ name: '새 극장', address: '나로 2', aliases: ['옛 극장', '가 극장'] }));
  expect(await places()).toEqual([{ name: '새 극장', address: '나로 2', region: '서울', version: 1 }]);
  expect(await aliases()).toEqual(['SINGER', '가 극장', '옛 극장']);
});

test('FR-022 CD-04 ③ 운영자가 고친 공연장은 이름·주소와 다른 이름을 모두 그대로 둔다', async () => {
  await seedCatalogDirectory(db, directory());
  await client.query("update place set name = '운영자 극장', version = 2");
  await client.query("update search_alias set removed_at = now() where alias = '옛 극장'");
  expect(await seedCatalogDirectory(db, directory({ address: '나로 2' }))).toEqual({ places: 0, artists: 1 });
  expect(await places()).toEqual([{ ...HALL, name: '운영자 극장', version: 2 }]);
  expect(await aliases()).toEqual(['A Hall', 'SINGER']);
});

test('FR-022 CD-04 ④ 띄어쓰기만 다른 같은 이름의 행이 이미 있으면 새로 넣지 않고 그 행도 바꾸지 않는다', async () => {
  await client.query("insert into place (id, name, address, region, created_by) values ($1, '가극장', '남의 주소', '부산', $2)", [randomUUID(), randomUUID()]);
  await client.query("insert into artist (id, name, created_by) values ($1, '가수', $2)", [randomUUID(), randomUUID()]);
  expect(await seedCatalogDirectory(db, directory())).toEqual({ places: 0, artists: 0 });
  expect(await places()).toEqual([{ name: '가극장', address: '남의 주소', region: '부산', version: 1 }]);
  expect(await rows('select name from artist')).toEqual([{ name: '가수' }]);
  expect(await aliases()).toEqual([]);
});
