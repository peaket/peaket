// 이름·전화·이메일로 팬 찾기(SCR-066, ADR-0657)의 PostgreSQL 통합 시험. 메모리 저장소와 같은 짝 시험(test/fan-search-contract.ts)을 돌리고,
// 세 찾기가 마이그레이션 0044·0066의 식 색인을 탈 수 있는지 실행 계획으로 본다.
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleFanAccounts } from '../src/modules/fan-read/index.js';
import { FAN_SEEDS, describeFanSearchContract } from '../test/fan-search-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-fan-search-int', max: 2 });
  for (const a of FAN_SEEDS) {
    await database.pool.query(
      'insert into account (id, kind, status, member_code, nickname, saved_booker_name, phone, email, created_at, deleted_at) values ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9)',
      [a.accountId, a.kind ?? 'fan', a.status, a.memberCode, a.nickname, a.name, a.phone, a.email, a.status === 'DELETED' ? new Date() : null],
    );
  }
}, 180_000);

afterAll(async () => {
  await database?.close();
  pg?.stop();
});

describeFanSearchContract('PostgreSQL', () => new DrizzleFanAccounts(database));

describe('SCR-066 팬 찾기 색인', () => {
  test('SCR-066 ② 세 찾기의 식은 각자의 색인을 쓸 수 있다', async () => {
    const indexOf = {
      account_saved_booker_name_idx: 'saved_booker_name is not null and normalize(btrim(saved_booker_name), NFC)',
      account_phone_digits_idx: "phone is not null and regexp_replace(phone, '[^0-9]', '', 'g')",
      account_email_lower_idx: 'email is not null and lower(email)',
    };
    const client = await database.pool.connect();
    try {
      await client.query('begin');
      // 줄이 몇 개뿐이라 표 전체 훑기가 더 싸다. 색인을 쓸 수 있는지만 보려고 끈다
      await client.query('set local enable_seqscan = off');
      for (const [name, condition] of Object.entries(indexOf)) {
        const plan = await client.query<{ 'QUERY PLAN': string }>(`explain select id from account where ${condition} = 'x' and kind = 'fan' limit 21`);
        expect(plan.rows.map((r) => r['QUERY PLAN']).join('\n'), name).toContain(name);
      }
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
