// ticket-svc 마이그레이션 직후 훅과 역할 SQL(db/roles.sql)을 실제 PostgreSQL 18에서 본다(F-09-2-t2 계획 §6, BAS-060, D-T44 ⑤).
// 단언 값은 정본에서 적고 코드 상수를 가져오지 않는다:
// - 첫 파티션: Outbox 일 파티션은 오늘(한국 시각)부터 7일 앞, 월 파티션은 지난 12개월부터 3개월 앞, DEFAULT 파티션은 입장 기록 두 표에만(docs/data.md §2 '파티션 표 규칙', §4의 7 '정리').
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
/** 정비 역할이 지난 행을 지울 표(보존 나눠 지우기·정비 시간 정리): ticket(docs/data.md §2 '주문·결제·티켓 … 정비 잡이 나눠 지운다'). 통계 스냅샷 stat_snapshot은 정본이 권한 종류를 정하지 않아 넣지 않는다(계획 '실패 확인') */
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

  test('BAS-060 ①-2 입장 기록 두 표는 지난 12개월부터 3개월 앞까지의 달 파티션 16개와 기본 파티션 하나를 갖는다(ADR-0588)', async () => {
    const months = (ms: number, parent: string): string[] => {
      const d = new Date(ms + KST_OFFSET_MS);
      return Array.from({ length: 16 }, (_, i) => `${parent}_p${new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 12 + i, 1)).toISOString().slice(0, 7).replace('-', '')}`);
    };
    for (const parent of ['scan_event', 'scanner_change']) {
      const all = await children(url, parent);
      expect(all.filter((c) => c.bound === 'DEFAULT').map((c) => c.name)).toEqual([`${parent}_default`]);
      const names = all.filter((c) => c.bound !== 'DEFAULT').map((c) => c.name);
      expect(names).toEqual(expectedAround(names, migratedFrom, migratedTo, (ms) => months(ms, parent)));
    }
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 ② 실행기만 돌려도 db/roles.sql이 들어가 ticket_outbox_relay는 Outbox 읽기·sent_at 고치기만, ticket_maintenance는 부모 표 MAINTAIN·보존 지우기 DELETE·pgstattuple 실행을 받는다', async () => {
    // 역할이 없으면 아래 has_*_privilege가 던지므로 먼저 역할을 단언해 실패 까닭이 읽히게 한다
    expect(await roleNames(url)).toEqual([APP, MAINTENANCE, RELAY].sort());
    const extensions = await withClient(url, async (c) => (await c.query<{ extname: string }>("select extname from pg_extension where extname = 'pgstattuple'")).rows.map((r) => r.extname));
    expect(extensions).toEqual(['pgstattuple']);
    const checks: Record<string, string> = {
      'maintenance pgstattuple EXECUTE': `has_function_privilege('${MAINTENANCE}', 'pgstattuple(regclass)', 'EXECUTE')`,
    };
    const want: Record<string, boolean> = {
      'maintenance pgstattuple EXECUTE': true,
    };
    // 릴레이는 Outbox 읽기와 sent_at 고치기'만' 한다: Outbox 표 단위는 SELECT 밖의 권한이 모두 없다
    for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) {
      checks[`relay outbox ${p}`] = `has_table_privilege('${RELAY}', 'outbox', '${p}')`;
      want[`relay outbox ${p}`] = p === 'SELECT';
    }
    for (const t of MAINTAIN_TABLES) {
      checks[`maintenance ${t} MAINTAIN`] = `has_table_privilege('${MAINTENANCE}', '${t}', 'MAINTAIN')`;
      want[`maintenance ${t} MAINTAIN`] = true;
    }
    for (const t of RETENTION_TABLES) {
      checks[`maintenance ${t} DELETE`] = `has_table_privilege('${MAINTENANCE}', '${t}', 'DELETE')`;
      want[`maintenance ${t} DELETE`] = true;
    }
    expect(await privileges(url, checks)).toEqual(want);
    // Outbox의 칸마다 고치기 권한을 본다: sent_at 밖의 칸은 고칠 수 없다(칸 목록은 정본 docs/data.md §4의 7 '칸'이 다 있는지 먼저 본다)
    const columns = await withClient(url, async (c) =>
      (
        await c.query<{ attname: string; can_update: boolean }>(
          "select a.attname, has_column_privilege($1, 'outbox'::regclass, a.attnum, 'UPDATE') as can_update from pg_attribute a where a.attrelid = 'outbox'::regclass and a.attnum > 0 and not a.attisdropped order by a.attname",
          [RELAY],
        )
      ).rows,
    );
    expect(columns.map((c) => c.attname)).toEqual(expect.arrayContaining(['id', 'seq', 'topic', 'msg_key', 'payload', 'headers', 'sent_at']));
    expect(columns.filter((c) => c.can_update).map((c) => c.attname)).toEqual(['sent_at']);
    // 같은 DB의 Outbox(와 그 파티션) 밖 표·보기는 읽지도 쓰지도 못한다(PUBLIC과 구성원 관계까지 has_table_privilege가 친다)
    const others = await withClient(url, async (c) =>
      (
        await c.query<{ relname: string; granted: string[] }>(
          "select c.relname, array(select p from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege($1, c.oid, p)) as granted from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f') and c.relname <> 'outbox' and not exists (select 1 from pg_inherits i where i.inhrelid = c.oid and i.inhparent = 'outbox'::regclass) order by c.relname",
          [RELAY],
        )
      ).rows,
    );
    // 0개를 돌고 통과하지 않게: 실행기 기록 표는 늘 있다
    expect(others.map((o) => o.relname)).toContain('peaket_migration');
    expect(others.filter((o) => o.granted.length > 0).map((o) => `${o.relname}: ${o.granted.join(',')}`)).toEqual([]);
  });

  test('D-T44 ⑤ 정비 역할 주소가 닿아도(로컬·kind처럼 다른 슈퍼유저 주소) 마이그레이션 직후 훅은 그 주소로 붙지 않고 DDL 역할 연결에서 돌아 새 파티션의 주인이 DDL 역할이다', async () => {
    const target = await freshDatabase('hooks_reachable_maintenance');
    // DDL 사용자와 다른 슈퍼유저 로그인 역할을 만들고 그 주소를 정비 주소로 둔다(암호는 실행 중에 만든다)
    const otherRole = 'hooks_other_superuser';
    const otherPassword = randomUUID();
    await admin.query(`create role "${otherRole}" login superuser password '${otherPassword}'`);
    const maintenanceUrl = new URL(target);
    maintenanceUrl.username = otherRole;
    maintenanceUrl.password = otherPassword;
    vi.stubEnv('PEAKET_MAINTENANCE_DATABASE_URL', maintenanceUrl.toString());
    let applied: string[];
    const from = Date.now();
    try {
      applied = (await migrateTicket(target)).applied;
    } finally {
      vi.unstubAllEnvs();
    }
    const to = Date.now();
    expect(applied).toEqual(firstApplied);
    const outbox = await children(target, 'outbox');
    const names = outbox.map((c) => c.name);
    expect(names).toEqual(expectedAround(names, from, to, outboxExpected));
    // 정비 주소로 붙었다면 주인이 hooks_other_superuser가 된다
    const ddlRole = decodeURIComponent(new URL(target).username);
    expect(outbox.map((c) => `${c.name}: ${c.owner}`)).toEqual(names.map((n) => `${n}: ${ddlRole}`));
  }, 300_000);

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
    const run = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; out: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/migrate.mjs'], {
        cwd: serviceDir,
        env: { ...process.env, PEAKET_MIGRATION_DATABASE_URL: target, PEAKET_ENV: 'ci', PEAKET_MAINTENANCE_DATABASE_URL: unreachableMaintenanceUrl() },
        stdio: ['ignore', 'pipe', 'pipe'],
        // 걸려도 시험 한도(300초)보다 먼저 자식을 끝내 열린 프로세스를 남기지 않는다
        timeout: 240_000,
        killSignal: 'SIGKILL',
      });
      let out = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (out += d.toString()));
      child.on('error', reject);
      child.on('close', (code, signal) => resolve({ code, signal, out }));
    });
    expect({ code: run.code, signal: run.signal }, run.out.slice(-4000)).toEqual({ code: 0, signal: null });
    expect(await roleNames(target)).toEqual([APP, MAINTENANCE, RELAY].sort());
    expect(await privileges(target, { 'relay outbox.sent_at UPDATE': `has_column_privilege('${RELAY}', 'outbox', 'sent_at', 'UPDATE')` })).toEqual({ 'relay outbox.sent_at UPDATE': true });
  }, 300_000);

  // ④ 슈퍼유저가 아니고 역할 만들기 권한(CREATEROLE)만 가진 DB 소유자가 DDL 역할이어도 역할 SQL이 끝나야 한다. pgstattuple 확장 설치와 그 실행 권한(EXECUTE)만 42501이면
  // 건너뛰고, 역할 만들기와 나머지 권한은 그대로 넣는다(docs/devops.md §7.2 '도구 판정과 실행기 계약', FIX-f092-roles-2026-12-08 계획 T3).
  // 역할은 클러스터 전체에 하나라 위 컨테이너에는 슈퍼유저가 만든 역할이 이미 있다. 그래서 새 컨테이너에서 그 소유자가 역할을 처음 만드는 첫 배포 모양으로 본다
  // (남이 만든 역할의 멤버십은 그 역할의 ADMIN 권한 없이 줄 수 없어, 그런 GRANT가 든 마이그레이션은 같은 컨테이너에서는 이 결함과 상관없이 42501이 난다).
  describe('[ASVS v5.0.0-13.2.2] BAS-060 ④ 슈퍼유저가 아닌 DDL 역할로 돌린다', () => {
    const OWNER = 'hooks_nonsuper_owner';
    let other: PostgresContainer | undefined;
    /** 소유자 암호는 실행 중에 만든다 */
    let ownerPassword = '';
    /** 새 컨테이너의 db에 붙는 주소. asOwner면 소유자로, 아니면 슈퍼유저로 붙는다 */
    const urlOf = (db: string, asOwner: boolean): string => {
      const u = new URL(other!.url);
      u.pathname = `/${db}`;
      if (asOwner) {
        u.username = OWNER;
        u.password = ownerPassword;
      }
      return u.toString();
    };
    /** 슈퍼유저가 소유자 몫의 새 DB를 만든다 */
    const createOwnedDatabase = (db: string) => withClient(other!.url, (c) => c.query(`create database "${db}" owner "${OWNER}"`));
    /** 소유자 주소로 마이그레이션한다(정비 주소 없이) */
    async function migrateAsOwner(db: string): Promise<string[]> {
      vi.stubEnv('PEAKET_MAINTENANCE_DATABASE_URL', undefined);
      try {
        return (await migrateTicket(urlOf(db, true))).applied;
      } finally {
        vi.unstubAllEnvs();
      }
    }
    const pgstattupleOf = (databaseUrl: string): Promise<string[]> =>
      withClient(databaseUrl, async (c) => (await c.query<{ extname: string }>("select extname from pg_extension where extname = 'pgstattuple'")).rows.map((r) => r.extname));
    const outboxOwnerOf = (databaseUrl: string): Promise<string[]> =>
      withClient(databaseUrl, async (c) => (await c.query<{ tableowner: string }>("select tableowner from pg_tables where schemaname = 'public' and tablename = 'outbox'")).rows.map((r) => r.tableowner));
    /** ② 시험과 같은 정본 출처의 릴레이·정비 권한(pgstattuple 밖) */
    function grantChecks(): { checks: Record<string, string>; want: Record<string, boolean> } {
      const checks: Record<string, string> = { 'relay outbox.sent_at UPDATE': `has_column_privilege('${RELAY}', 'outbox', 'sent_at', 'UPDATE')` };
      const want: Record<string, boolean> = { 'relay outbox.sent_at UPDATE': true };
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) {
        checks[`relay outbox ${p}`] = `has_table_privilege('${RELAY}', 'outbox', '${p}')`;
        want[`relay outbox ${p}`] = p === 'SELECT';
      }
      for (const t of MAINTAIN_TABLES) {
        checks[`maintenance ${t} MAINTAIN`] = `has_table_privilege('${MAINTENANCE}', '${t}', 'MAINTAIN')`;
        want[`maintenance ${t} MAINTAIN`] = true;
      }
      for (const t of RETENTION_TABLES) {
        checks[`maintenance ${t} DELETE`] = `has_table_privilege('${MAINTENANCE}', '${t}', 'DELETE')`;
        want[`maintenance ${t} DELETE`] = true;
      }
      return { checks, want };
    }

    beforeAll(async () => {
      other = await startPostgres();
      ownerPassword = randomUUID();
      await withClient(other.url, (c) => c.query(`create role "${OWNER}" login createrole nosuperuser password '${ownerPassword}'`));
    }, 300_000);

    afterAll(() => {
      other?.stop();
    });

    test('④-a 확장이 없는 DB에서 그 소유자로 돌려도 마이그레이션이 끝나고, pgstattuple은 설치되지 않으며, 역할 셋과 릴레이·정비 권한은 들어간다', async () => {
      // 슈퍼유저로 돌아 그냥 통과하지 않게: 소유자는 슈퍼유저가 아니고 역할 만들기 권한만 있다
      expect(await withClient(other!.url, async (c) => (await c.query('select rolsuper, rolcreaterole from pg_roles where rolname = $1', [OWNER])).rows)).toEqual([{ rolsuper: false, rolcreaterole: true }]);
      const db = 'hooks_owner_no_extension';
      await createOwnedDatabase(db);
      expect(await migrateAsOwner(db)).toEqual(firstApplied);
      const target = urlOf(db, false);
      expect(await outboxOwnerOf(target)).toEqual([OWNER]);
      expect(await pgstattupleOf(target)).toEqual([]);
      expect(await roleNames(target)).toEqual([APP, MAINTENANCE, RELAY].sort());
      const { checks, want } = grantChecks();
      expect(await privileges(target, checks)).toEqual(want);
    }, 300_000);

    test('④-b 슈퍼유저가 확장만 먼저 설치한 DB에서도 그 소유자로 돌려 마이그레이션이 끝나고, 정비 역할의 나머지 권한은 들어가며 pgstattuple 실행 권한은 없다', async () => {
      const db = 'hooks_owner_with_extension';
      await createOwnedDatabase(db);
      const target = urlOf(db, false);
      await withClient(target, (c) => c.query('create extension pgstattuple'));
      expect(await migrateAsOwner(db)).toEqual(firstApplied);
      expect(await outboxOwnerOf(target)).toEqual([OWNER]);
      expect(await pgstattupleOf(target)).toEqual(['pgstattuple']);
      expect(await roleNames(target)).toEqual([APP, MAINTENANCE, RELAY].sort());
      const { checks, want } = grantChecks();
      checks['maintenance pgstattuple EXECUTE'] = `has_function_privilege('${MAINTENANCE}', 'pgstattuple(regclass)', 'EXECUTE')`;
      want['maintenance pgstattuple EXECUTE'] = false;
      expect(await privileges(target, checks)).toEqual(want);
    }, 300_000);
  });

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
