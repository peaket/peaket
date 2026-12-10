// ticket-svc DB 마이그레이션(BAS-060, F-09-2). 공용 실행기(@peaket/platform/migrations)를 부른다.
// 운영 실행은 ArgoCD PreSync Job이 같은 이미지의 이 파일을 부른다. DDL 역할 주소는 PEAKET_MIGRATION_DATABASE_URL로만 받는다.
// 마이그레이션 직후 훅(첫 파티션)과 역할 SQL(db/roles.sql, 매 실행 끝)은 정비 역할 주소로 따로 붙지 않고 이 DDL 역할로 돈다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
// 쓰는 법: PEAKET_MIGRATION_DATABASE_URL=postgres://... node scripts/migrate.mjs
import { fileURLToPath } from 'node:url';
import { createDatabase, ensureMonthlyPartitions, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { assertDirectDatabaseUrl, runMigrations } from '@peaket/platform/migrations';
import pg from 'pg';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const ROLES = fileURLToPath(new URL('../db/roles.sql', import.meta.url));

/**
 * 마이그레이션을 적용한다(시험도 이 함수를 쓴다)
 * @param {string} databaseUrl
 */
export async function migrateTicket(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'ticket-svc-migrate' });
  await client.connect();
  try {
    return await runMigrations({
      client,
      dir: MIGRATIONS,
      legacy: { table: 'ticket_migration', kind: 'name' },
      afterMigrate: async () => {
        // 파티션을 부모 표에 붙이는 일은 표 주인(DDL 역할)만 한다(docs/data.md §2 '파티션 표 규칙')
        const database = createDatabase({
          url: databaseUrl,
          applicationName: 'ticket-svc-migrate-hooks',
          max: 1,
        });
        // 표가 실제 파티션 부모(relkind='p')일 때만 월 파티션을 만든다. 지금 스키마는 일반 표라
        // ATTACH PARTITION이 42809로 실패한다(정본 data.md의 파티션 규칙과 다른 점, open-items).
        /** @param {string} table */
        const partitioned = async (table) => {
          const r = await client.query("select relkind from pg_class where oid = to_regclass($1)", [`public.${table}`]);
          return r.rows[0]?.relkind === 'p';
        };
        try {
          if (await partitioned('scan_event')) {
            const scan = await ensureMonthlyPartitions(database, systemClock, { table: 'scan_event', key: 'uuidv7' });
            console.log(`입장 기록 파티션 ${scan.created.length}개를 만들었다`);
          } else {
            console.log('scan_event는 파티션 표가 아니다(현 스키마). 월 파티션 유지보기를 건너뛴다');
          }
          if (await partitioned('scanner_change')) {
            const change = await ensureMonthlyPartitions(database, systemClock, { table: 'scanner_change', key: 'uuidv7' });
            console.log(`스캐너 변경 파티션 ${change.created.length}개를 만들었다`);
          } else {
            console.log('scanner_change는 파티션 표가 아니다(현 스키마). 월 파티션 유지보기를 건너뛴다');
          }
          const outboxExists = await client.query("SELECT to_regclass('public.outbox') AS name");
          if (outboxExists.rows[0]?.name !== null && outboxExists.rows[0]?.name !== undefined) {
            const outbox = await ensureOutboxPartitions(database, systemClock);
            console.log(`Outbox 파티션 ${outbox.created.length}개를 만들었다`);
          }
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.PEAKET_MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('PEAKET_MIGRATION_DATABASE_URL이 없다');
    process.exit(2);
  }
  const env = process.env.PEAKET_ENV ?? '';
  assertDirectDatabaseUrl(url, { requireTls: !['local', 'ci'].includes(env) });
  const result = await migrateTicket(url);
  console.log(`ticket-svc 마이그레이션 끝(${result.applied.length}개 적용, ${result.adopted.length}개 이관)`);
}
