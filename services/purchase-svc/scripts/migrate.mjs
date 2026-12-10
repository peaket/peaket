// purchase-svc DB 마이그레이션(BAS-060, F-09-2). 공용 실행기(@peaket/platform/migrations)를 부른다.
// 운영 실행은 ArgoCD PreSync Job이 같은 이미지의 이 파일을 부른다. DDL 역할 주소는 PEAKET_MIGRATION_DATABASE_URL로만 받는다.
// 마이그레이션 직후 훅(첫 파티션)과 역할 SQL(db/roles.sql, 매 실행 끝)은 정비 역할 주소로 따로 붙지 않고 이 DDL 역할로 돈다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
// 쓰는 법: PEAKET_MIGRATION_DATABASE_URL=postgres://... node scripts/migrate.mjs
import { fileURLToPath } from 'node:url';
import { createDatabase, ensureOutboxPartitions, ensureMonthlyPartitions, systemClock } from '@peaket/platform';
import { assertDirectDatabaseUrl, runMigrations } from '@peaket/platform/migrations';
import pg from 'pg';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const ROLES = fileURLToPath(new URL('../db/roles.sql', import.meta.url));

/**
 * 마이그레이션을 적용한다(시험도 이 함수를 쓴다)
 * @param {string} databaseUrl
 */
export async function migratePurchase(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'purchase-svc-migrate' });
  await client.connect();
  try {
    return await runMigrations({
      client,
      dir: MIGRATIONS,
      legacy: { table: 'drizzle.__drizzle_migrations', kind: 'drizzle' },
      afterMigrate: async () => {
        // 파티션을 부모 표에 붙이는 일은 표 주인(DDL 역할)만 한다(docs/data.md §2 '파티션 표 규칙')
        const database = createDatabase({
          url: databaseUrl,
          applicationName: 'purchase-svc-migrate-hooks',
          max: 1,
        });
        try {
      const { created } = await ensureOutboxPartitions(database, systemClock);
      console.log(`Outbox 파티션 ${created.length}개를 만들었다`);
      const seat = await ensureMonthlyPartitions(database, systemClock, { table: 'seat_hold', key: 'uuidv7' });
      console.log(`좌석 홀드 파티션 ${seat.created.length}개를 만들었다`);
        } finally {
          await database.close();
        }
      },
      rolesFile: ROLES,
      log: (line) => console.log(line),
    });
  } finally {
    await client.end();
  }
}

/**
 * 마이그레이션 직후 seat_hold의 월 파티션을 만든다(시험·정비 잡이 쓴다).
 * @param {string} databaseUrl
 * @returns {Promise<string[]>} 새로 만든 파티션 이름
 */
export async function ensureSeatHoldPartitions(databaseUrl) {
  const database = createDatabase({ url: databaseUrl, applicationName: 'purchase-svc-migrate', max: 1 });
  try {
    const { created } = await ensureMonthlyPartitions(database, systemClock, { table: 'seat_hold', key: 'uuidv7' });
    return created;
  } finally {
    await database.close();
  }
}

/**
 * 마이그레이션 직후 Outbox의 일 파티션을 만든다(시험·정비 잡이 쓴다).
 * @param {string} databaseUrl
 * @returns {Promise<string[]>} 새로 만든 파티션 이름
 */
export async function ensurePurchaseOutboxPartitions(databaseUrl) {
  const database = createDatabase({ url: databaseUrl, applicationName: 'purchase-svc-migrate', max: 1 });
  try {
    const { created } = await ensureOutboxPartitions(database, systemClock);
    return created;
  } finally {
    await database.close();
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
  const result = await migratePurchase(url);
  console.log(`purchase-svc 마이그레이션 끝(${result.applied.length}개 적용, ${result.adopted.length}개 이관)`);
}
