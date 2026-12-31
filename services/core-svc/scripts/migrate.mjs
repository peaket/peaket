// core-svc DB 마이그레이션(BAS-060, F-09-2). 공용 실행기(@peaket/platform/migrations)를 부른다.
// 운영 실행은 ArgoCD PreSync Job이 같은 이미지의 이 파일을 부른다. DDL 역할 주소는 PEAKET_MIGRATION_DATABASE_URL로만 받는다.
// 마이그레이션 직후 훅(첫 파티션)과 역할 SQL(db/roles.sql, 매 실행 끝)은 정비 역할 주소로 따로 붙지 않고 이 DDL 역할로 돈다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
// 명령으로 부르면 이어서 좌석맵 템플릿(ADR-0611)과 공연장·아티스트 기본 목록을 DB에 넣는다. 빌드한 dist/가 필요하다. migrateCore 함수는 스키마만 만든다.
// 쓰는 법: PEAKET_MIGRATION_DATABASE_URL=postgres://... node scripts/migrate.mjs
import { fileURLToPath } from 'node:url';
import { ensureMonthlyPartitionsOnClient, ensureOutboxPartitionsOnClient, systemClock } from '@peaket/platform';
import { assertDirectDatabaseUrl, runMigrations } from '@peaket/platform/migrations';
import pg from 'pg';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const ROLES = fileURLToPath(new URL('../db/roles.sql', import.meta.url));

/**
 * 마이그레이션을 적용한다(시험도 이 함수를 쓴다)
 * @param {string} databaseUrl
 */
export async function migrateCore(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'core-svc-migrate' });
  await client.connect();
  try {
    return await runMigrations({
      client,
      dir: MIGRATIONS,
      legacy: { table: 'drizzle.__drizzle_migrations', kind: 'drizzle' },
      afterMigrate: async (client) => {
        // 파티션을 부모 표에 붙이는 일은 표 주인(DDL 역할)만 한다. 실행기가 넘긴 같은 연결(client)에서 한다
        // (docs/data.md §2 '파티션 표 규칙'의 '같은 연결', docs/devops.md §7.2 '도구 판정과 실행기 계약').
        const { created } = await ensureOutboxPartitionsOnClient(client, systemClock);
        console.log(`Outbox 파티션 ${created.length}개를 만들었다`);
        const notify = await ensureMonthlyPartitionsOnClient(client, systemClock, { table: 'notification_delivery', key: 'timestamptz' });
        console.log(`알림 발송 기록 파티션 ${notify.created.length}개를 만들었다`);
      },
      rolesFile: ROLES,
      log: (line) => console.log(line),
    });
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.PEAKET_MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('PEAKET_MIGRATION_DATABASE_URL이 없다');
    process.exit(2);
  }
  const env = process.env.PEAKET_ENV ?? '';
  assertDirectDatabaseUrl(url, { requireTls: !['local', 'ci'].includes(env) });
  const result = await migrateCore(url);
  console.log(`core-svc 마이그레이션 끝(${result.applied.length}개 적용, ${result.adopted.length}개 이관)`);
  // 넣는 코드는 빌드 산출물이라, 스키마만 쓰는 쪽(migrateCore를 가져오는 다른 서비스의 시험)이 dist 없이도 돌게 여기서만 가져온다.
  // 주소를 만들어 가져와, 그 서비스의 타입 검사도 dist를 찾지 않는다
  const seedModule = (/** @type {string} */ file) => import(new URL(`../dist/seed/${file}`, import.meta.url).href);
  const { seedSeatmapTemplatesFromFiles } = await seedModule('seatmap-templates.js');
  console.log(`좌석맵 템플릿 ${await seedSeatmapTemplatesFromFiles(url)}종을 넣었다`);
  const { seedCatalogDirectoryFromFiles } = await seedModule('catalog-directory.js');
  const directory = await seedCatalogDirectoryFromFiles(url);
  console.log(`공연장 ${directory.places}곳, 아티스트 ${directory.artists}팀을 넣었다`);
}
