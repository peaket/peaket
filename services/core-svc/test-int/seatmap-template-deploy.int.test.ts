// 배포 때 좌석맵 템플릿을 DB에 넣는 일(ADR-0611). scripts/migrate.mjs가 부르는 함수를 실제 PostgreSQL 18에서 본다.
// 기대 값은 정본 파일(seed/seatmap-templates/*.json)을 시험이 직접 읽어 정한다.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { seedSeatmapTemplatesFromFiles } from '../src/seed/seatmap-templates.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DIR = fileURLToPath(new URL('../seed/seatmap-templates/', import.meta.url));
const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as { templateId: string; name: string; sections: { sectionId: string }[] });

let container: PostgresContainer | undefined;
let db: pg.Client;

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  db = new pg.Client({ connectionString: container.url });
  await db.connect();
}, 180_000);

afterAll(async () => {
  await db?.end();
  container?.stop();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const templateRows = async () => (await db.query<{ id: string; name: string; published: boolean }>("select id, name, published from venue where kind = 'TEMPLATE' order by id")).rows;
const sectionKeys = async (venueId: string) => (await db.query<{ section_key: string }>('select section_key from section where venue_id = $1 order by sort_order', [venueId])).rows.map((r) => r.section_key);
const expectedRows = files.map((f) => ({ id: f.templateId, name: f.name, published: true })).sort((a, b) => (a.id < b.id ? -1 : 1));

test('FR-023 ADR-0611 ① 새 DB에 정본 파일의 템플릿이 구역까지 모두 들어가고, 다시 돌려도 늘지 않는다', async () => {
  expect(await templateRows()).toEqual([]);
  for (let run = 0; run < 2; run += 1) {
    expect(await seedSeatmapTemplatesFromFiles(container!.url)).toBe(files.length);
    expect(await templateRows()).toEqual(expectedRows);
    for (const f of files) expect(await sectionKeys(f.templateId)).toEqual(f.sections.map((s) => s.sectionId));
  }
});

test('FR-023 ADR-0611 ② 다시 배포하면 어긋난 템플릿만 정본으로 돌아오고, 파트너가 그 템플릿으로 만든 배치본은 그대로다', async () => {
  const [target] = files;
  const copy = randomUUID();
  const partner = randomUUID();
  await db.query("insert into promoter (id, legal_name) values ($1, '(주)에이')", [partner]);
  await db.query("insert into venue (id, name, kind, template_venue_id, promoter_id, canvas_width, canvas_height, stage_shapes, layout_version, version_seq) select $1, '우리 배치', 'LAYOUT', id, $3, canvas_width, canvas_height, '[]', 3, 3 from venue where id = $2", [copy, target!.templateId, partner]);
  await db.query("insert into section (venue_id, promoter_id, section_key, sort_order, name, shape) select $1, $3, 'MINE', 0, '내 구역', shape from section where venue_id = $2 limit 1", [copy, target!.templateId, partner]);
  const layout = async () => ({ venue: (await db.query('select * from venue where id = $1', [copy])).rows, sections: (await db.query('select * from section where venue_id = $1', [copy])).rows });
  const before = await layout();
  await db.query("update venue set name = '옛 이름', published = false where id = $1", [target!.templateId]);
  await db.query('delete from section where venue_id = $1', [target!.templateId]);

  await seedSeatmapTemplatesFromFiles(container!.url);

  expect(await templateRows()).toEqual(expectedRows);
  expect(await sectionKeys(target!.templateId)).toEqual(target!.sections.map((s) => s.sectionId));
  expect(before.venue).toHaveLength(1);
  expect(await layout()).toEqual(before);
});

test('FR-023 ADR-0611 ③ 템플릿 파일이 깨졌으면 던져서 배포 작업이 실패하고, DB의 템플릿은 그대로다', async () => {
  await seedSeatmapTemplatesFromFiles(container!.url);
  const dir = mkdtempSync(join(tmpdir(), 'peaket-templates-'));
  try {
    writeFileSync(join(dir, 'broken.json'), '{');
    vi.stubEnv('PEAKET_SEATMAP_TEMPLATE_DIR', dir);
    await expect(seedSeatmapTemplatesFromFiles(container!.url)).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect(await templateRows()).toEqual(expectedRows);
});
