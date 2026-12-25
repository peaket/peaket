// ticket-svc DB 마이그레이션(BAS-060, F-09-2). 공용 실행기(@peaket/platform/migrations)를 부른다.
// 운영 실행은 ArgoCD PreSync Job이 같은 이미지의 이 파일을 부른다. DDL 역할 주소는 PEAKET_MIGRATION_DATABASE_URL로만 받는다.
// 마이그레이션 직후 훅(첫 파티션)과 역할 SQL(db/roles.sql, 매 실행 끝)은 정비 역할 주소로 따로 붙지 않고 이 DDL 역할로 돈다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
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
export async function migrateTicket(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'ticket-svc-migrate' });
  await client.connect();
  try {
    return await runMigrations({
      client,
      dir: MIGRATIONS,
      legacy: { table: 'ticket_migration', kind: 'name' },
      afterMigrate: async (client) => {
        // 파티션을 부모 표에 붙이는 일은 표 주인(DDL 역할)만 한다. 실행기가 넘긴 같은 연결(client)에서 한다
        // (docs/data.md §2 '파티션 표 규칙'의 '같은 연결', docs/devops.md §7.2 '도구 판정과 실행기 계약').
        // 입장 기록 두 표는 기본 파티션이 있어 0041의 함수로 붙인다(그 달의 행을 기본 파티션에서 옮긴다, ADR-0588).
        // 이미 팔고 있는 회차는 만든 달이 지났으므로 지난 12개월 [가정]도 만든다. 값은 정비 일(src/scan-partitions.ts)과 같다
        const functions = { attach: 'peaket_scan_partition_attach', drop: 'peaket_scan_partition_drop' };
        for (const table of ['scan_event', 'scanner_change']) {
          const { created } = await ensureMonthlyPartitionsOnClient(client, systemClock, { table, key: 'uuidv7', monthsBack: 12, functions });
          console.log(`${table} 파티션 ${created.length}개를 만들었다`);
        }
        const outboxExists = await client.query("SELECT to_regclass('public.outbox') AS name");
        if (outboxExists.rows[0]?.name !== null && outboxExists.rows[0]?.name !== undefined) {
          const outbox = await ensureOutboxPartitionsOnClient(client, systemClock);
          console.log(`Outbox 파티션 ${outbox.created.length}개를 만들었다`);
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
