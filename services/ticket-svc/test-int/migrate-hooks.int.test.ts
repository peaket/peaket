// ticket-svc 마이그레이션 직후 훅과 역할 SQL(db/roles.sql)을 실제 PostgreSQL 18에서 본다(F-09-2-t2 계획 §6, BAS-060, D-T44 ⑤).
// 단언 값은 정본에서 적고 코드 상수를 가져오지 않는다:
// - 첫 파티션: Outbox 일 파티션은 오늘(한국 시각)부터 7일 앞, 월 파티션은 이번 달부터 3개월 앞, DEFAULT 파티션 없음(docs/data.md §2 '파티션 표 규칙', §4의 7 '정리').
// - 역할: <db>_outbox_relay는 Outbox 읽기와 sent_at 고치기만(docs/data.md §4의 7 '배치', ADR-0116), <db>_maintenance는 파티션 부모 표 ANALYZE(MAINTAIN)·보존 나눠 지우기 DELETE·pgstattuple
//   (docs/data.md §2 '파티션 표 규칙', docs/devops.md §7.2 '파티션 표', docs/BUILD_ORDER.md BAS-060 FND-090이 넘긴 것), ASVS 13.2.2(docs/security/asvs/delivery.md).
// - 훅은 정비 역할 주소로 따로 붙지 않고 DDL 역할 연결에서 돌고, 역할 SQL은 대기 파일이 없는 실행에서도 다시 적용한다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
// 컨테이너 하나에 DB를 여럿(peaket과 시험마다 새 DB) 만들고 afterAll에서 컨테이너째 지운다.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DB = 'ticket';
const APP = `${DB}_app`;
const RELAY = `${DB}_outbox_relay`;
const MAINTENANCE = `${DB}_maintenance`;
/** 정비 역할이 ANALYZE할 파티션 부모 표(docs/data.md §2 '파티션 표 규칙'의 대상 표 가운데 이 DB의 것: Outbox·scan_event·scanner_change) */
const MAINTAIN_TABLES = ['outbox', 'scan_event', 'scanner_change'];
/** 정비 역할이 보존 기한이 지난 행을 나눠 지울 표: ticket(docs/data.md §2 '주문·결제·티켓 … 정비 잡이 나눠 지운다') */
const RETENTION_TABLES: string[] = ['ticket'];

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** ms가 든 한국 시각 날짜에서 add일 뒤 날짜의 Outbox 일 파티션 이름(outbox_pYYYYMMDD). 플랫폼 함수와 따로 센다 */
const outboxDay = (ms: number, add: number): string => `outbox_p${new Date(ms + KST_OFFSET_MS + add * DAY_MS).toISOString().slice(0, 10).replaceAll('-', '')}`;
/** 오늘(한국 시각)부터 7일 앞까지 여덟 이름 */
const outboxExpected = (ms: number): string[] => Array.from({ length: 8 }, (_, i) => outboxDay(ms, i));
/**
 * 마이그레이션이 from~to 사이에 돌았다. 그 사이 한국 시각 날짜(달)가 바뀌었으면 두 시각의 기대 목록 가운데 실제와 같은 쪽을, 아니면 from의 목록을 기대값으로 삼는다
 * (파티션은 마이그레이션 때 만들어지므로 단언 시각이 아니라 마이그레이션 시각으로 센다)
 */
const expectedAround = (actual: string[], from: number, to: number, make: (ms: number) => string[]): string[] => {
  const a = make(from);
  const b = make(to);
  return b.join() === actual.join() ? b : a;
};
/** 닿지 않는 정비 역할 주소(포트 1). 암호 칸은 실행 중에 만든다 */
const unreachableMaintenanceUrl = (): string => `postgres://nobody:${randomUUID()}@127.0.0.1:1/none`;

let container: PostgresContainer | undefined;
let admin: pg.Client;
/** peaket DB(정비 주소 없이 한 번 마이그레이션) */
let url = '';
let migratedFrom = 0;
let migratedTo = 0;
/** peaket DB 첫 실행에서 적용한 파일 목록(새 DB의 실행과 견준다) */
let firstApplied: string[] = [];
/** peaket DB 첫 실행 직후 Outbox 자식 이름 */
let firstOutbox: string[] = [];

interface Child {
  name: string;
  bound: string;
  owner: string;
}

async function withClient<T>(databaseUrl: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** 파티션 부모 표의 자식(이름 차례)과 경계 식·주인 */
const children = (databaseUrl: string, parent: string): Promise<Child[]> =>
  withClient(databaseUrl, async (c) =>
    (
      await c.query<Child>(
        'select c.relname as name, pg_get_expr(c.relpartbound, c.oid) as bound, pg_get_userbyid(c.relowner) as owner from pg_inherits i join pg_class c on c.oid = i.inhrelid where i.inhparent = $1::regclass order by c.relname',
        [parent],
      )
    ).rows,
  );

/** 같은 서버에 새 DB를 만들고 그 주소를 돌려준다(경로만 바꾼다) */
async function freshDatabase(name: string): Promise<string> {
  await admin.query(`create database "${name}"`);
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** 권한 식 여럿을 한 번에 읽어 { 이름: 참/거짓 }으로 돌려준다 */
async function privileges(databaseUrl: string, checks: Record<string, string>): Promise<Record<string, boolean>> {
  const entries = Object.entries(checks);
  const row = await withClient(databaseUrl, async (c) => (await c.query<Record<string, boolean>>(`select ${entries.map(([, expr], i) => `${expr} as c${i}`).join(', ')}`)).rows[0]!);
  return Object.fromEntries(entries.map(([name], i) => [name, row[`c${i}`]!]));
}

const roleNames = (databaseUrl: string): Promise<string[]> =>
  withClient(databaseUrl, async (c) => (await c.query<{ rolname: string }>('select rolname from pg_roles where rolname = any($1) order by rolname', [[APP, RELAY, MAINTENANCE]])).rows.map((r) => r.rolname));

beforeAll(async () => {
  container = await startPostgres();
  url = container.url;
  admin = new pg.Client({ connectionString: url });
  await admin.connect();
  // 정비 주소 없이 돈다(셸에 값이 있어도 지운다)
  vi.stubEnv('PEAKET_MAINTENANCE_DATABASE_URL', undefined);
  try {
    migratedFrom = Date.now();
    firstApplied = (await migrateTicket(url)).applied;
    migratedTo = Date.now();
  } finally {
    vi.unstubAllEnvs();
  }
  firstOutbox = (await children(url, 'outbox')).map((c) => c.name);
}, 300_000);

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  container?.stop();
});

describe('ticket-svc 마이그레이션 직후 훅과 역할 SQL(F-09-2-t2)', () => {
  test('BAS-060 ① 마이그레이션 직후 공용 실행기 훅이 Outbox 일 파티션을 오늘(한국 시각)부터 7일 앞까지 8개 만들고 DEFAULT 파티션은 없다', async () => {
    const outbox = await children(url, 'outbox');
    const names = outbox.map((c) => c.name);
    // 개수가 아니라 이름 목록 전체를 견준다
    expect(names).toEqual(expectedAround(names, migratedFrom, migratedTo, outboxExpected));
    // 모든 자식이 범위 경계(FOR VALUES FROM … TO …)다. DEFAULT 파티션이면 경계 식이 'DEFAULT'다
    expect(outbox.filter((c) => !/^FOR VALUES FROM \('[0-9a-f-]{36}'\) TO \('[0-9a-f-]{36}'\)$/.test(c.bound)).map((c) => `${c.name}: ${c.bound}`)).toEqual([]);
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 ② 실행기만 돌려도 db/roles.sql이 들어가 ticket_outbox_relay는 Outbox 읽기·sent_at 고치기만, ticket_maintenance는 부모 표 MAINTAIN·보존 지우기 DELETE·pgstattuple 실행을 받는다', async () => {
    // 역할이 없으면 아래 has_*_privilege가 던지므로 먼저 역할을 단언해 실패 까닭이 읽히게 한다
    expect(await roleNames(url)).toEqual([APP, MAINTENANCE, RELAY].sort());
    const extensions = await withClient(url, async (c) => (await c.query<{ extname: string }>("select extname from pg_extension where extname = 'pgstattuple'")).rows.map((r) => r.extname));
    expect(extensions).toEqual(['pgstattuple']);
    const checks: Record<string, string> = {
      'relay outbox SELECT': `has_table_privilege('${RELAY}', 'outbox', 'SELECT')`,
      'relay outbox.sent_at UPDATE': `has_column_privilege('${RELAY}', 'outbox', 'sent_at', 'UPDATE')`,
      // 없어야 할 권한: 넣기·지우기·비우기·다른 칸 고치기
      'relay outbox INSERT': `has_table_privilege('${RELAY}', 'outbox', 'INSERT')`,
      'relay outbox DELETE': `has_table_privilege('${RELAY}', 'outbox', 'DELETE')`,
      'relay outbox TRUNCATE': `has_table_privilege('${RELAY}', 'outbox', 'TRUNCATE')`,
      'relay outbox.payload UPDATE': `has_column_privilege('${RELAY}', 'outbox', 'payload', 'UPDATE')`,
      'maintenance pgstattuple EXECUTE': `has_function_privilege('${MAINTENANCE}', 'pgstattuple(regclass)', 'EXECUTE')`,
    };
    const want: Record<string, boolean> = {
      'relay outbox SELECT': true,
      'relay outbox.sent_at UPDATE': true,
      'relay outbox INSERT': false,
      'relay outbox DELETE': false,
      'relay outbox TRUNCATE': false,
      'relay outbox.payload UPDATE': false,
      'maintenance pgstattuple EXECUTE': true,
    };
    for (const t of MAINTAIN_TABLES) {
      checks[`maintenance ${t} MAINTAIN`] = `has_table_privilege('${MAINTENANCE}', '${t}', 'MAINTAIN')`;
      want[`maintenance ${t} MAINTAIN`] = true;
    }
    for (const t of RETENTION_TABLES) {
      checks[`maintenance ${t} DELETE`] = `has_table_privilege('${MAINTENANCE}', '${t}', 'DELETE')`;
      want[`maintenance ${t} DELETE`] = true;
    }
    expect(await privileges(url, checks)).toEqual(want);
  });

  test('D-T44 ⑤ 정비 역할 주소가 닿지 않아도 마이그레이션 직후 훅은 DDL 역할 연결에서 돌아 마이그레이션이 끝나고 새 파티션의 주인이 DDL 역할이다', async () => {
    const target = await freshDatabase('hooks_unreachable_maintenance');
    vi.stubEnv('PEAKET_MAINTENANCE_DATABASE_URL', unreachableMaintenanceUrl());
    let applied: string[];
    const from = Date.now();
    try {
      applied = (await migrateTicket(target)).applied;
    } finally {
      vi.unstubAllEnvs();
    }
    const to = Date.now();
    // 빈 DB라 peaket DB의 첫 실행과 같은 파일을 모두 적용한다
    expect(applied).toEqual(firstApplied);
    const outbox = await children(target, 'outbox');
    const names = outbox.map((c) => c.name);
    expect(names).toEqual(expectedAround(names, from, to, outboxExpected));
    // 주인은 마이그레이션 주소의 사용자(DDL 역할)다
    const ddlRole = decodeURIComponent(new URL(target).username);
    expect(outbox.map((c) => `${c.name}: ${c.owner}`)).toEqual(names.map((n) => `${n}: ${ddlRole}`));
  }, 300_000);

  test('D-T44 ⑤ 마이그레이션 Job과 같은 명령(node scripts/migrate.mjs)을 DDL 주소와 PEAKET_ENV=ci로 띄우면 끝 코드 0이고 역할이 들어간다', async () => {
    const target = await freshDatabase('hooks_cli');
    const serviceDir = fileURLToPath(new URL('..', import.meta.url));
    const run = await new Promise<{ code: number | null; out: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/migrate.mjs'], {
        cwd: serviceDir,
        env: { ...process.env, PEAKET_MIGRATION_DATABASE_URL: target, PEAKET_ENV: 'ci', PEAKET_MAINTENANCE_DATABASE_URL: unreachableMaintenanceUrl() },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (out += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out }));
    });
    expect(run.code, run.out.slice(-4000)).toBe(0);
    expect(await roleNames(target)).toEqual([APP, MAINTENANCE, RELAY].sort());
    expect(await privileges(target, { 'relay outbox.sent_at UPDATE': `has_column_privilege('${RELAY}', 'outbox', 'sent_at', 'UPDATE')` })).toEqual({ 'relay outbox.sent_at UPDATE': true });
  }, 300_000);

  // peaket DB의 권한을 바꾸므로 peaket DB를 읽는 ①②보다 뒤, 이 파일의 마지막에 둔다
  test('[ASVS v5.0.0-13.2.2] BAS-060 ③ 대기 파일이 없는 두 번째 실행도 db/roles.sql을 다시 적용한다(거둔 sent_at 권한이 돌아온다)', async () => {
    await admin.query(`revoke update (sent_at) on outbox from "${RELAY}"`);
    await admin.query(`revoke maintain on outbox from "${MAINTENANCE}"`);
    const grants = {
      'relay outbox.sent_at UPDATE': `has_column_privilege('${RELAY}', 'outbox', 'sent_at', 'UPDATE')`,
      'maintenance outbox MAINTAIN': `has_table_privilege('${MAINTENANCE}', 'outbox', 'MAINTAIN')`,
    };
    expect(await privileges(url, grants)).toEqual({ 'relay outbox.sent_at UPDATE': false, 'maintenance outbox MAINTAIN': false });
    vi.stubEnv('PEAKET_MAINTENANCE_DATABASE_URL', undefined);
    let applied: string[];
    try {
      applied = (await migrateTicket(url)).applied;
    } finally {
      vi.unstubAllEnvs();
    }
    expect(applied).toEqual([]);
    expect(await privileges(url, grants)).toEqual({ 'relay outbox.sent_at UPDATE': true, 'maintenance outbox MAINTAIN': true });
    // 파티션은 첫 실행 그대로다
    expect((await children(url, 'outbox')).map((c) => c.name)).toEqual(firstOutbox);
  }, 120_000);
});
