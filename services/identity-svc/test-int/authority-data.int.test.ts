// identity-svc 수사기관 자료 원천 AuthorityDataService 통합 시험(실제 PostgreSQL 18, C-T77 ①②④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 2~5, 계획 docs/review/plans/F-03-8-src-a.md §6.3, 감독 결정 S-2·S-3).
// - 짝 시험 묶음(test/authority-store-contract.ts)을 DB 저장소(DrizzleAuthorityAccounts)로 돈다. 씨앗은 SQL로 넣는다(유스케이스를 거치지 않는다).
// - DB에만 있는 칸(닉네임·회원 코드·저장 예매자 전화, 본인확인 기록)의 카나리아가 응답에 없는지 처리기를 DB 저장소로 올려 본다.
// - S-3 (가) 대상자 찾기 식 색인 둘(전화 숫자·소문자 이메일, 상태 조건 없음)이 마이그레이션 뒤 있는지 본다.
// - 시작 파일(main.ts)을 운영 같은 조립(내부 토큰 있음)으로 띄워 AuthorityDataService가 실려 있고 부르는 쪽 확인이 PERMISSION_DENIED인지 본다(W17).
// 데드라인(57014 → DEADLINE_EXCEEDED)은 업무 SQL을 바꾸지 않고 결정적으로 재현할 길이 없어 넣지 않았다(계획 §6.3, '실패 확인' 절).
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import pgLib from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleAuthorityAccounts } from '../src/modules/authority-data/index.js';
import {
  account,
  closeAllServed,
  connectAuthority,
  dashed,
  describeAuthorityStoreContract,
  failureOf,
  type IdentitySeed,
  meta,
  requestId,
  SUBSCRIBER_FIELDS,
  SUBSCRIBER_INFO,
  serveAuthority,
  subscriberRow,
  uniquePhoneDigits,
} from '../test/authority-store-contract.js';
import { fanKey } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-authority-data-test', max: 4 });
  await ensureOutboxPartitions(database, systemClock);
}, 180_000);

afterAll(async () => {
  await closeAllServed();
  await database?.close();
  pg?.stop();
});

afterEach(closeAllServed);

async function withClient<T>(fn: (c: InstanceType<typeof pgLib.Client>) => Promise<T>): Promise<T> {
  const c = new pgLib.Client({ connectionString: pg.url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

interface DbOnly {
  nickname?: string;
  memberCode?: string;
  savedBookerPhone?: string;
}

/** 메모리 씨앗과 같은 값을 account·account_merge 표에 넣는다(필수 칸만 더 채운다) */
async function seedDb(seed: IdentitySeed, dbOnly: ReadonlyMap<string, DbOnly> = new Map()): Promise<void> {
  const a = seed.accounts;
  await withClient(async (c) => {
    await c.query('begin');
    await c.query(
      `insert into account (id, status, merged_into_account_id, email, phone, saved_booker_name, created_at, nickname, member_code, saved_booker_phone)
       select * from unnest($1::uuid[], $2::text[], $3::uuid[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::text[], $9::text[], $10::text[])`,
      [
        a.map((x) => x.id),
        a.map((x) => x.status),
        a.map((x) => x.mergedIntoAccountId),
        a.map((x) => x.email),
        a.map((x) => x.phone),
        a.map((x) => x.savedBookerName),
        a.map((x) => x.createdAt.toISOString()),
        a.map((x) => dbOnly.get(x.id)?.nickname ?? null),
        a.map((x) => dbOnly.get(x.id)?.memberCode ?? null),
        a.map((x) => dbOnly.get(x.id)?.savedBookerPhone ?? null),
      ],
    );
    for (const m of seed.merges) {
      await c.query(
        `insert into account_merge (id, primary_account_id, merged_account_id, merged_provider, moved_summary, requested_at, confirmed_at, completed_at)
         values ($1, $2, $3, 'kakao', '{}'::jsonb, now(), now(), now())`,
        [randomUUID(), m.primaryAccountId, m.mergedAccountId],
      );
    }
    await c.query('commit');
  });
}

describeAuthorityStoreContract('PostgreSQL 저장소', async (seed) => {
  await seedDb(seed);
  return new DrizzleAuthorityAccounts(database);
});

describe('C-T77 identity DB 저장소', () => {
  test('C-T77 ④ identity 금지 칸(DB에만 있는 칸): 닉네임·회원 코드·저장 예매자 전화·본인확인 기록의 카나리아가 응답 어디에도 없고 행 칸은 계약 칸과 같다', async () => {
    const target = account({ phone: dashed(uniquePhoneDigits()), email: `ct77-db-${randomUUID()}@example.com`, savedBookerName: '대상자' });
    const canary = {
      nickname: `CANARY-NICK-${randomUUID().slice(0, 8)}`,
      memberCode: `CANARY-MC-${randomUUID().slice(0, 8)}`,
      savedBookerPhone: `CANARY-SBP-${randomUUID().slice(0, 8)}`,
    };
    const sourceRecord = `CANARY-IDV-${randomUUID().slice(0, 8)}`;
    await seedDb({ accounts: [target], merges: [] }, new Map([[target.id, canary]]));
    await withClient((c) =>
      c.query(
        `insert into identity_verification (account_id, ci_hmac, ci_hmac_key_version, pid, pid_key_version, verified_at, source_record)
         values ($1, $2, 1, $3, 1, now(), $4)`,
        [target.id, Buffer.from(`ci-${target.id}`), Buffer.from(`pid-${target.id}`), sourceRecord],
      ),
    );
    const s = await serveAuthority(new DrizzleAuthorityAccounts(database));

    const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), account_ids: [target.id], item: SUBSCRIBER_INFO, cursor: '' });
    expect(page).toEqual({ rows: [subscriberRow(target)], next_cursor: '' });
    expect(Object.keys((page.rows as Record<string, object>[])[0]!.subscriber_info as object).sort()).toEqual(SUBSCRIBER_FIELDS);
    const body = JSON.stringify(page);
    for (const v of [...Object.values(canary), sourceRecord, `ci-${target.id}`, `pid-${target.id}`]) expect(body).not.toContain(v);
  });

  test('C-T77 ② identity 대상자 찾기 식 색인 둘(전화 숫자·소문자 이메일)이 상태 조건 없이 있다(S-3 (가))', async () => {
    const rows = await withClient(async (c) => (await c.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'account'`)).rows);
    const defs = rows.map((r) => r.indexdef);
    const phone = defs.filter((d) => /regexp_replace\(phone, '\[\^0-9\]'::text, ''::text, 'g'::text\)/.test(d) && !/status/.test(d));
    const email = defs.filter((d) => /lower\(email\)/.test(d) && !/status/.test(d));
    expect({ phone: phone.length, email: email.length }).toEqual({ phone: 1, email: 1 });
    // 이미 있던 ACTIVE 전용 전화 색인(0040)은 그대로다(새 색인이 그것을 바꾼 것이 아님)
    expect(defs.some((d) => /account_phone_digits_active_idx/.test(d))).toBe(true);
  });
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

describe('C-T77 identity 시작 파일 조립', () => {
  const TOKEN = 'ct77-main-internal-grpc-token';
  let grpcPort = 0;

  beforeAll(async () => {
    grpcPort = await freePort();
    for (const k of ['PEAKET_VERIFICATION_PROVIDER', 'PEAKET_IDENTITY_REDIS_URL', 'PEAKET_TRUST_GRPC_URL', 'PEAKET_TELEMETRY_KAFKA_BROKERS', 'PEAKET_ADMIN_PEPPER_KMS_KEYS', 'PEAKET_ADMIN_PEPPER']) delete process.env[k];
    Object.assign(process.env, {
      PEAKET_ENV: 'ci',
      PEAKET_DATABASE_URL: pg.url,
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: String(grpcPort),
      PORT: String(await freePort()),
      PEAKET_MANAGEMENT_PORT: String(await freePort()),
      PEAKET_FAN_TOKEN_KEY: JSON.stringify((await fanKey()).privateJwk),
      PEAKET_TOKEN_ISSUER: 'https://identity.peaket.test',
      PEAKET_INTERNAL_GRPC_TOKEN: TOKEN,
      PEAKET_LOG_LEVEL: 'fatal',
    });
    await import('../src/main.js');
  }, 120_000);

  test('C-T77 ① identity 시작 파일(main.ts)이 업무 gRPC 포트에 AuthorityDataService를 싣고, 내부 토큰 조립에서 ops-svc+토큰만 답하며 core-svc·틀린 토큰·토큰 없음은 PERMISSION_DENIED다(UNAUTHENTICATED 아님)', async () => {
    const a = account({ phone: dashed(uniquePhoneDigits()), savedBookerName: '조립' });
    await seedDb({ accounts: [a], merges: [] });
    const s = connectAuthority(`127.0.0.1:${grpcPort}`);
    const req = { data_request_id: requestId(), account_ids: [a.id], item: SUBSCRIBER_INFO };

    expect(await s.call('CountAuthorityRows', req, meta({ caller: 'ops-svc', token: TOKEN }))).toEqual({ row_count: 1 });
    expect(await s.call('ExtractAuthorityRows', { ...req, cursor: '' }, meta({ caller: 'ops-svc', token: TOKEN }))).toEqual({ rows: [subscriberRow(a)], next_cursor: '' });
    for (const [label, md] of [
      ['core-svc+토큰', meta({ caller: 'core-svc', token: TOKEN })],
      ['ops-svc+틀린 토큰', meta({ caller: 'ops-svc', token: `${TOKEN}-x` })],
      ['ops-svc+토큰 없음', meta({ caller: 'ops-svc' })],
      ['호출자 없음+토큰', meta({ token: TOKEN })],
    ] as const) {
      expect({ label, code: (await failureOf(s.call('CountAuthorityRows', req, md))).code }).toEqual({ label, code: 'PERMISSION_DENIED' });
    }
  });
});
