// 파트너 긴급 공지(UN-01~UN-06·UN-11·UN-17·UN-18, ADR-0518, SCR-062)를 실제 PostgreSQL 18과 운영과 같은 DB 역할로 본다.
// 계획 docs/review/plans/FEAT-partner-urgent-notice-2026-12-22.md §2·§5·§6. 공용 계약 사례(test/partner-urgent-notice-contract.ts)를 메모리와 똑같이 돌고,
// 메모리로 볼 수 없는 것을 더 본다: 겹친 요청, 반쪽 실패(알림함·메일 원장·커밋), 커밋 뒤의 지표, 원장의 끝 상태, 마이그레이션.
// 실패는 표에 거는 시험용 트리거로 낸다(제품 코드를 가짜로 바꾸지 않는다). 가짜는 시계·메일 대행·identity 판정뿐이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { runMigrations } from '@peaket/platform/migrations';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { FakeMailTransport } from '../src/modules/notify/index.js';
import { OPTOUT_KEY } from '../test/fan-notify-support.js';
import { DAY, INTERNAL_TOKEN, SEC, type Seeds, START } from '../test/partner-inbox-support.js';
import { urgentCases } from '../test/partner-urgent-notice-contract.js';
import { KIND, type MailedSeller, type UrgentDriver, urgentDriverOf } from '../test/partner-urgent-notice-support.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const ROLES = ['core_app', 'core_partner', 'core_ops', 'core_notify'] as const;
type Role = (typeof ROLES)[number];

let container: PostgresContainer | undefined;
let admin: Database;
const role = {} as Record<Role, Database>;
let svc: Awaited<ReturnType<typeof createService>> | undefined;
let d: UrgentDriver;
/** 커밋된 뒤에 센 새 알림의 종류(PartnerInboxSignals) */
const counted: string[] = [];

const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await admin.pool.query(text, params)).rows as T[];
const unused = async (): Promise<never> => {
  throw new Error('이 시험은 웹훅 배달과 재심사를 심지 않는다');
};

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'core-partner-urgent-admin', max: 6 });
  await ensureOutboxPartitions(admin, systemClock);
  for (const name of ROLES) role[name] = await loginFor(admin, container, `${name}_login`, name, 6);
  const placeId = randomUUID();
  await q("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
  const seeds: Seeds = {
    placeId,
    seller: async (id, email) => {
      await q("insert into promoter (id, legal_name, email) values ($1, '해오름컴퍼니', $2)", [id, email]);
    },
    submitted: async (r) => {
      await q("insert into production (id, promoter_id, place_id, title, genre) values ($1, $2, $3, $4, '콘서트')", [r.productionId, r.sellerId, placeId, r.title]);
      await q("insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, '2027-01-20T11:00:00Z', '2027-02-24T10:00:00Z', '2027-02-24T12:00:00Z')", [r.eventId, r.productionId, r.sellerId]);
    },
    resubmit: unused,
    dead: unused,
    lastTry: unused,
  };
  const env = { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN };
  const identity = new FakeIdentity();
  const clock = fakeClock({ now: START });
  const mail = new FakeMailTransport();
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database: role.core_app,
      notifyDatabase: role.core_notify,
      partnerDatabase: role.core_partner,
      opsDatabase: role.core_ops,
      partnerInboxSignals: { created: (kind) => void counted.push(kind) },
      media: testMedia(),
      notify: { env, fanNotify: { mail, optOutKey: OPTOUT_KEY } },
    }),
    env,
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  d = urgentDriverOf({ svc, identity, clock, mail, seeds });
}, 240_000);
afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await Promise.allSettled([...Object.values(role).map((x) => x.close()), admin?.close()]);
  container?.stop();
});

const sellersOf = async (n: number): Promise<MailedSeller[]> => {
  const made: MailedSeller[] = [];
  for (let i = 0; i < n; i += 1) made.push(await d.mailed());
  return made;
};
/** 그 판매자들에게 생긴 줄 수: 알림함과 메일 원장 */
async function left(sellers: readonly MailedSeller[]): Promise<{ inbox: number[]; mail: number[] }> {
  const count = async (table: 'partner_inbox' | 'partner_notification') => {
    const rows = await q<{ promoter_id: string; n: number }>(`select promoter_id, count(*)::int as n from ${table} where kind = $1 and promoter_id = any($2::uuid[]) group by promoter_id`, [KIND, sellers.map((s) => s.id)]);
    return sellers.map((s) => rows.find((r) => r.promoter_id === s.id)?.n ?? 0);
  };
  return { inbox: await count('partner_inbox'), mail: await count('partner_notification') };
}
const each = (sellers: readonly MailedSeller[], n: number) => ({ inbox: sellers.map(() => n), mail: sellers.map(() => n) });

/** 그 판매자 하나의 넣기를 실패시킨다. deferred면 커밋하는 순간에 실패한다. 떼는 함수를 준다 */
async function broken(table: 'partner_inbox' | 'partner_notification', sellerId: string, deferred = false): Promise<() => Promise<unknown>> {
  await q("create or replace function test_urgent_fail() returns trigger language plpgsql as $$ begin raise exception using errcode = '57P01', message = '시험이 일부러 낸 실패'; end $$");
  await q(`create ${deferred ? 'constraint ' : ''}trigger test_urgent_broken ${deferred ? 'after' : 'before'} insert on ${table} ${deferred ? 'deferrable initially deferred ' : ''}for each row when (new.promoter_id = '${sellerId}') execute function test_urgent_fail()`);
  return () => q(`drop trigger if exists test_urgent_broken on ${table}`);
}

describe('파트너 긴급 공지 공용 계약(실제 PostgreSQL)', () => {
  test.each(urgentCases)('$name', async ({ run }) => {
    await run(d);
  }, 60_000);
});

describe('겹친 요청과 반쪽 실패', () => {
  test('UN-02 ② 서로 다른 공지 셋을 저마다 다섯 번씩 한꺼번에 보내도 모두 202이고 받은 수가 같으며, 판매자마다 공지 하나에 한 줄·한 통이다 [ASVS v5.0.0-2.3.4]', async () => {
    const sellers = await sellersOf(20);
    const notices = [d.notice(), d.notice({ phase: 'ONGOING' }), d.notice({ phase: 'RESOLVED' })];
    const counts = await Promise.all(Array.from({ length: 5 }, () => notices).flat().map((n) => d.accepted(n)));
    expect(new Set(counts).size).toBe(1);
    expect(await left(sellers)).toEqual(each(sellers, 3));
    await d.mailRound();
    for (const s of sellers) expect(await d.mailsTo(s.email)).toHaveLength(3);
  }, 60_000);

  test.each([
    ['③', '알림함 넣기', 'partner_inbox', false],
    ['④', '메일 원장 넣기', 'partner_notification', false],
    ['⑤', '알림함 커밋', 'partner_inbox', true],
    ['⑥', '메일 원장 커밋', 'partner_notification', true],
  ] as const)('UN-02 %s UN-04 UN-17 한 판매자의 %s가 실패하면 5xx이고 아무에게도 알림도 메일도 남지 않으며, 다시 보내면 모두에게 한 줄·한 통이고 지표는 새 줄만 센다 [ASVS v5.0.0-2.3.3]', async (_n, _what, table, deferred) => {
    const sellers = await sellersOf(5);
    const notice = d.notice();
    counted.length = 0;
    const repair = await broken(table, sellers[2]!.id, deferred);
    try {
      expect((await d.post(notice)).statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      await repair();
    }
    expect(await left(sellers)).toEqual(each(sellers, 0));
    expect(counted).toEqual([]);
    const count = await d.accepted(notice);
    expect(await left(sellers)).toEqual(each(sellers, 1));
    expect(counted).toEqual(Array.from({ length: count }, () => KIND));
    await d.accepted(notice);
    expect(counted, '다시 온 것은 세지 않는다').toHaveLength(count);
  });

  test('UN-04 ⑤ 기한이 지난 메일은 원장에 EXPIRED로 끝나고, 보낸 메일은 SENT다', async () => {
    const [sent, late] = [await d.mailed(), await d.mailed()];
    await d.accepted(d.notice(d.toRound(await d.submitted(sent.id))));
    await d.mailRound();
    await d.accepted(d.notice(d.toRound(await d.submitted(late.id))));
    d.clock.advance(DAY + SEC);
    await d.mailRound();
    const statusOf = async (s: MailedSeller) => (await q<{ status: string }>('select status from partner_notification where promoter_id = $1', [s.id])).map((r) => r.status);
    expect([await statusOf(sent), await statusOf(late)]).toEqual([['SENT'], ['EXPIRED']]);
  });
});

describe('마이그레이션(0090 뒤)', () => {
  /** 이 묶음 앞의 마지막 파일. 그 뒤의 파일을 빼고 올리면 옛 core-svc의 DB다 */
  const BEFORE = '0090';
  const INBOX = "insert into partner_inbox (id, promoter_id, logical_key, kind, vars, target_id, created_at) values (gen_random_uuid(), $1, $2, $3, '{}', null, now())";
  // 옛 core-svc가 지급 연기 메일을 넣는 칸(drizzle-partner-notice-store.ts)
  const MAIL = `insert into partner_notification (dedup_key, kind, promoter_id, vars, status, attempts, next_attempt_at, lease_until, expires_at, last_error, provider_message_id, created_at, finished_at)
    values ($2, $3, $1, '{"payoutDate":"2026-12-24"}', 'PENDING', 0, now(), null, now() + interval '1 day', null, null, now(), null)`;

  test('UN-18 ① 두 표의 종류 검사를 넓혀도 옛 줄이 남고, 옛 종류의 넣기도 새 종류의 넣기도 되며, 모르는 종류는 여전히 거절한다', async () => {
    const old = await startPostgres();
    const dir = mkdtempSync(join(tmpdir(), 'core-urgent-mig-'));
    const db = new pg.Client({ connectionString: old.url });
    try {
      cpSync(fileURLToPath(new URL('../migrations', import.meta.url)), dir, { recursive: true });
      // 일지는 모든 파일을 적고 있어 뺀다(실행기는 일지가 있으면 파일 이름과 견준다)
      rmSync(join(dir, 'meta'), { recursive: true });
      for (const f of readdirSync(dir)) if (f.endsWith('.sql') && f.slice(0, 4) > BEFORE) rmSync(join(dir, f));
      await db.connect();
      await runMigrations({ client: db, dir, legacy: { table: 'drizzle.__drizzle_migrations', kind: 'drizzle' }, log: () => undefined });
      const seller = randomUUID();
      await db.query("insert into promoter (id, legal_name) values ($1, '해오름컴퍼니')", [seller]);
      const code = (sql: string, key: string, kind: string) => db.query(sql, [seller, key, kind]).then(() => 'ok', (e: { code?: string }) => e.code);
      expect([await code(INBOX, 'old', 'SETTLEMENT_NOTIFIED'), await code(MAIL, 'old', 'PAYOUT_POSTPONED')]).toEqual(['ok', 'ok']);
      expect([await code(INBOX, 'early', KIND), await code(MAIL, 'early', KIND)]).toEqual(['23514', '23514']);

      await migrateCore(old.url);
      // 옛 파드는 배포가 끝날 때까지 옛 종류를 넣는다
      expect([await code(INBOX, 'new-1', 'EVENT_CANCELLATION_DECIDED'), await code(INBOX, 'new-2', KIND), await code(INBOX, 'new-3', 'NOT_A_KIND')]).toEqual(['ok', 'ok', '23514']);
      expect([await code(MAIL, 'new-1', 'PAYOUT_POSTPONED'), await code(MAIL, 'new-2', KIND), await code(MAIL, 'new-3', 'NOT_A_KIND')]).toEqual(['ok', 'ok', '23514']);
      expect((await db.query('select kind from partner_inbox where logical_key = $1', ['old'])).rows).toEqual([{ kind: 'SETTLEMENT_NOTIFIED' }]);
      expect((await db.query('select kind, status from partner_notification where dedup_key = $1', ['old'])).rows).toEqual([{ kind: 'PAYOUT_POSTPONED', status: 'PENDING' }]);
    } finally {
      await db.end().catch(() => undefined);
      old.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);
});
