// 정비 역할의 파티션 함수 둘을 실제 PostgreSQL 18에서 본다(F-09-2, BAS-060, 계획 docs/review/plans/F-09-2-maintenance-functions.md §5.2 ⑦~⑭).
// 단언 값의 출처: docs/data.md §2 '정비 역할의 파티션 함수'(돌려주는 글·허용 표·날짜 범위·잠금 시간·거절 SQLSTATE)와 ADR-0458 결정 2~4.
// 표 주인도 정비 로그인도 슈퍼유저가 아니다(partition-stage.ts). 시험마다 새 DB에 템플릿 마이그레이션을 주인으로 돌려 서로 물들지 않게 한다.
// 정비 연결에는 statement_timeout 5초를 건다: 잠금 한도가 없는 구현이 매달리지 않고 57014로 드러난다.
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createDatabase, dropExpiredOutboxPartitions, ensureOutboxPartitions, fakeClock, outboxPartitionOf, systemClock, writeOutbox, type Database } from '../src/index.js';
import {
  addDays,
  allWaitingForLock,
  attached,
  backendPid,
  boundOf,
  callFunction,
  callWhere,
  createLogins,
  createOwnedDatabase,
  createOwner,
  dayPartition,
  dbToday,
  expectedLogins,
  type FunctionAnswer,
  insertOutbox,
  kst,
  type Login,
  loginFacts,
  lockState,
  type LockState,
  lowerBound,
  type Logins,
  ownerAttachDay,
  type Pending,
  pending,
  rowCount,
  sqlstate,
  tableState,
  until,
  urlOf,
  waitingForTable,
  withClient,
} from './partition-stage.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const TEMPLATE = new URL('../template/migrations/', import.meta.url);
const DB = 'f092f';

let container: PostgresContainer | undefined;
let ownerLogin: Login;
let logins: Logins;
let count = 0;
let databaseName = '';
/** 시험마다 새로 연 것. afterEach가 닫는다 */
let clients: pg.Client[] = [];
let databases: Database[] = [];
/** 슈퍼유저. 상태를 읽고 남의 표를 심는 데만 쓴다 */
let admin: pg.Client;
let owner: pg.Client;
let maintenance: pg.Client;
let today = '';

const url = (as?: Login) => urlOf(container!.url, databaseName, as);

async function open(as?: Login, statementTimeoutMs?: number): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: url(as), ...(statementTimeoutMs ? { statement_timeout: statementTimeoutMs } : {}) });
  await c.connect();
  clients.push(c);
  return c;
}
const openMaintenance = () => open(logins.maintenance, 5_000);

function database(as: Login): Database {
  const d = createDatabase({ url: url(as), applicationName: 'f092f-it', max: 2 });
  databases.push(d);
  return d;
}

const state = (name: string) => tableState(admin, name);

/** 호출이 끝나기 전에 그 조건(잠금 기다림)이 보였는가. 먼저 끝났거나 2초 안에 보이지 않으면 false */
async function waitsFor(call: Pending<unknown>, waiting: () => Promise<boolean>): Promise<boolean> {
  let seen = false;
  await until(async () => call.ended || (seen = await waiting()), 2_000);
  return seen;
}

/** 붙은 지난 파티션 하나: 보낸 행만 하나 든다 */
async function sentDay(day: string): Promise<string> {
  const name = await ownerAttachDay(owner, day);
  await insertOutbox(owner, day, true);
  return name;
}

/**
 * 끊긴 `DETACH … CONCURRENTLY`로 그 파티션을 떼는 중(inhdetachpending)으로 만든다. 돌려준 옛 읽기 트랜잭션은 부르는 쪽이 끝낸다.
 * 읽기는 부모만 잠근다(파티션은 아니다): 파티션까지 잠그면 함수가 FINALIZE에 닿기 전에 파티션 잠금에서 멈춰 스냅샷 기다림을 보지 못한다
 */
async function interruptDetach(name: string): Promise<pg.Client> {
  const reader = await open(logins.owner);
  await reader.query('begin isolation level repeatable read');
  await reader.query('select count(*) from pg_class');
  await reader.query('lock table only public.outbox in access share mode');
  const detacher = await open(logins.owner);
  await detacher.query(`set lock_timeout = '300ms'`);
  expect(await sqlstate(detacher, `alter table public.outbox detach partition public.${name} concurrently`)).toBe('55P03');
  expect(await state(name)).toEqual(detaching(name));
  return reader;
}
const detaching = (name: string) => ({ ...attached(name, 'outbox', logins.owner), pending: true });

/** 오류의 where로 어디서 기다리다 걸렸는지 가른다 */
const ADVISORY_WAIT = /pg_advisory_xact_lock/;
const PARENT_WAIT = /LOCK TABLE ONLY public\.outbox IN ACCESS EXCLUSIVE MODE/i;

/** '오늘'을 부르는 세션의 시간대로 정하면 하루 어긋나는 시간대. 하루 어느 때든 뒤의 둘 가운데 하나는 한국과 날짜가 다르다(앞의 것은 19시부터, 뒤의 것은 21시까지) */
const SESSION_ZONES = ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12'];

beforeAll(async () => {
  container = await startPostgres();
  ownerLogin = await createOwner(container.url);
  // 템플릿에는 역할 파일이 없다. 서비스의 db/roles.sql처럼 주인이 역할을 만든다
  await withClient(urlOf(container.url, 'peaket', ownerLogin), (c) => c.query(`create role "${DB}_app" nologin; create role "${DB}_outbox_relay" nologin; create role "${DB}_maintenance" nologin`));
  logins = await createLogins(container.url, DB, ownerLogin);
}, 180_000);

beforeEach(async () => {
  count += 1;
  databaseName = `f092f_${count}`;
  await createOwnedDatabase(container!.url, databaseName, ownerLogin);
  admin = await open();
  owner = await open(logins.owner);
  const files = readdirSync(TEMPLATE)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  expect(files).toContain('0004_partition_maintenance_functions.sql');
  for (const f of files) await owner.query(readFileSync(new URL(f, TEMPLATE), 'utf8'));
  // 서비스 db/roles.sql이 정비 역할에 주는 것과 같다(계획 §3.2)
  await owner.query(
    `grant maintain on public.outbox to "${DB}_maintenance"; grant execute on function public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) to "${DB}_maintenance"`,
  );
  await ensureOutboxPartitions(database(logins.owner), systemClock);
  expect(await loginFacts(url(logins.owner), url(logins.maintenance))).toEqual(expectedLogins(DB));
  maintenance = await openMaintenance();
  today = await dbToday(admin);
}, 60_000);

afterEach(async () => {
  await Promise.allSettled([...clients.map((c) => c.end()), ...databases.map((d) => d.close())]);
  clients = [];
  databases = [];
});

afterAll(() => container?.stop());

describe('F092F ⑦ 만들기', () => {
  test('BAS-060 F092F ⑦ 정비 로그인이 부르면 created, 다시 부르면 exists이고, 파티션의 주인은 표 주인이며 경계·기본 키·보내지 않은 행 인덱스가 공용 함수의 것과 같아 그날의 사건이 들어간다', async () => {
    const day = addDays(today, 8);
    const name = dayPartition(day);
    expect(await state(name)).toBeUndefined();
    expect(await callFunction(maintenance, 'attach', 'outbox', day)).toBe('created');
    expect(await callFunction(maintenance, 'attach', 'outbox', day)).toBe('exists');
    expect(await state(name)).toEqual(attached(name, 'outbox', logins.owner));
    const want = outboxPartitionOf(kst(day));
    expect(want.name).toBe(name);
    expect(await boundOf(admin, name)).toBe(`FOR VALUES FROM ('${want.from}') TO ('${want.to}')`);
    const indexes = await admin.query<{ pk: boolean; columns: string; predicate: string | null }>(
      `select i.indisprimary as pk, pg_get_indexdef(i.indexrelid, 1, true) as columns, pg_get_expr(i.indpred, i.indrelid) as predicate
       from pg_index i where i.indrelid = to_regclass($1) order by i.indisprimary desc`,
      [`public.${name}`],
    );
    expect(indexes.rows).toEqual([
      { pk: true, columns: 'id', predicate: null },
      { pk: false, columns: 'seq', predicate: '(sent_at IS NULL)' },
    ]);
    await database(logins.owner).transaction((tx) => writeOutbox(tx, fakeClock({ now: kst(day, '23:59:59') }), [{ topic: 'f092f.test', key: 'k', payload: new Uint8Array([1]) }]));
    expect(await rowCount(admin, `public.${name}`)).toBe(1);
  });

  test('BAS-060 F092F ⑦ 세션의 시간대와 날짜 꼴을 바꿔도 이름과 경계가 같고, 주인이 만들어 둔 떨어진 같은 이름의 표는 붙인다', async () => {
    await maintenance.query(`set timezone = 'America/Los_Angeles'`);
    await maintenance.query(`set datestyle = 'SQL, DMY'`);
    const day = addDays(today, 9);
    expect(await callFunction(maintenance, 'attach', 'outbox', day)).toBe('created');
    const want = outboxPartitionOf(kst(day));
    expect(await boundOf(admin, want.name)).toBe(`FOR VALUES FROM ('${want.from}') TO ('${want.to}')`);

    const loose = addDays(today, 10);
    await owner.query(`create table public.${dayPartition(loose)} (like public.outbox including defaults including constraints)`);
    expect(await callFunction(maintenance, 'attach', 'outbox', loose)).toBe('created');
    expect(await state(dayPartition(loose))).toEqual(attached(dayPartition(loose), 'outbox', logins.owner));
  });
});

describe('F092F ⑦ 떼는 중인 파티션', () => {
  test('BAS-060 F092F ⑦ 떼는 중인 파티션의 날짜로 만들기를 부르면 55000이고 상태가 그대로다', async () => {
    const day = addDays(today, 8);
    const name = await ownerAttachDay(owner, day);
    const reader = await interruptDetach(name);
    await reader.query('commit');
    expect(await callFunction(maintenance, 'attach', 'outbox', day)).toBe('55000');
    expect(await state(name)).toEqual(detaching(name));
  });
});

describe('F092F ⑧ 지우기와 이어받기', () => {
  test('BAS-060 F092F ⑧ 다 보낸 지난 파티션과 이미 떨어져 나간 표는 dropped이고 표가 없으며, 없는 표는 missing이다', async () => {
    const day = addDays(today, -10);
    const name = await sentDay(day);
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
    expect(await state(name)).toBeUndefined();
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('missing');

    const loose = await sentDay(addDays(today, -11));
    await owner.query(`alter table public.outbox detach partition public.${loose}`);
    expect((await state(loose))?.parent).toBeNull();
    expect(await callFunction(maintenance, 'drop', 'outbox', addDays(today, -11))).toBe('dropped');
    expect(await state(loose)).toBeUndefined();
  });

  test('[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑧ 끊긴 DETACH … CONCURRENTLY로 떼는 중인 파티션도 마저 떼어 지우고, 옛 읽기 트랜잭션이 열려 있으면 잠금 한도로 실패하며 상태가 그대로다', async () => {
    const day = addDays(today, -12);
    const name = await sentDay(day);
    const reader = await interruptDetach(name);
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('55P03');
    expect(await state(name)).toEqual(detaching(name));

    await reader.query('commit');
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
    expect(await state(name)).toBeUndefined();
  });
});

describe('F092F ⑨ 보내지 않은 행', () => {
  test('BAS-060 F092F ⑨ 보내지 않은 행이 하나라도 남으면 붙은 파티션도 떨어진 표도 blocked이고 표와 행이 그대로다', async () => {
    const day = addDays(today, -10);
    const name = await sentDay(day);
    await insertOutbox(owner, day, false);
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('blocked');
    expect(await state(name)).toEqual(attached(name, 'outbox', logins.owner));
    expect(await rowCount(admin, `public.${name}`)).toBe(2);

    await owner.query(`alter table public.outbox detach partition public.${name}`);
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('blocked');
    expect((await state(name))?.parent).toBeNull();
    expect(await rowCount(admin, `public.${name}`)).toBe(2);
  });

  test('BAS-060 F092F ⑨ 떼는 중인 파티션에 보내지 않은 행이 남아도 blocked이고 떼는 중 상태와 행이 그대로이며, 다 보내면 dropped다', async () => {
    const day = addDays(today, -12);
    const name = await sentDay(day);
    await insertOutbox(owner, day, false);
    const reader = await interruptDetach(name);
    await reader.query('commit');
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('blocked');
    expect(await state(name)).toEqual(detaching(name));
    expect(await rowCount(admin, `public.${name}`)).toBe(2);
    await owner.query(`update public.${name} set sent_at = now() where sent_at is null`);
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
    expect(await state(name)).toBeUndefined();
  });

  test('BAS-060 F092F ⑨ 잠금을 기다리는 동안 커밋된 보내지 않은 행도 잠근 뒤에 다시 보아 blocked이고 행이 남는다', async () => {
    const writer = await open(logins.owner);
    const pid = await backendPid(maintenance);
    const outcomes: string[] = [];
    // 지우기의 잠금 기다림은 0.3초다. 커밋이 늦어 55P03이 나오면 다른 날짜로 다시 한다(열 번 안에 한 번은 겹쳐야 한다)
    for (let i = 0; i < 10 && outcomes.at(-1) !== 'blocked'; i += 1) {
      const day = addDays(today, -(10 + i));
      const name = await sentDay(day);
      await writer.query('begin');
      await insertOutbox(writer, day, false);
      const drop = pending(callFunction(maintenance, 'drop', 'outbox', day));
      const waited = await waitsFor(drop, () => allWaitingForLock(admin, [pid]));
      await writer.query('commit');
      const result = await drop.result;
      outcomes.push(waited ? result : `기다리는 것을 보지 못함: ${result}`);
      // 어떤 답이든 사건은 남아야 한다
      expect(await state(name), outcomes.join()).toEqual(attached(name, 'outbox', logins.owner));
      expect(await rowCount(admin, `public.${name} where sent_at is null`)).toBe(1);
    }
    expect(outcomes.at(-1), outcomes.join()).toBe('blocked');
  });

  // ADR-0458 결정 3: 정비 로그인이 새도 보내지 않은 사건은 이 함수로 지울 수 없다. 격리 수준은 부르는 쪽이 고르므로 함수가 거절한다(docs/data.md §2, 25000)
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑨ 부르는 쪽이 REPEATABLE READ·SERIALIZABLE이면 두 함수 모두 25000이고, 옛 스냅샷 뒤에 커밋된 보내지 않은 행이 든 파티션이 남는다', async () => {
    const days = { 'repeatable read': addDays(today, -10), serializable: addDays(today, -11) };
    for (const [level, day] of Object.entries(days)) {
      const name = await sentDay(day);
      await maintenance.query(`begin isolation level ${level}`);
      await maintenance.query('select count(*) from pg_class');
      await insertOutbox(owner, day, false);
      expect(await callFunction(maintenance, 'drop', 'outbox', day), level).toBe('25000');
      await maintenance.query('rollback');
      expect(await state(name), level).toEqual(attached(name, 'outbox', logins.owner));
      expect(await rowCount(admin, `public.${name} where sent_at is null`), level).toBe(1);

      await maintenance.query(`begin isolation level ${level}`);
      expect(await callFunction(maintenance, 'attach', 'outbox', addDays(today, 8)), level).toBe('25000');
      await maintenance.query('rollback');
      expect(await state(dayPartition(addDays(today, 8)))).toBeUndefined();
    }
    // 세션 기본값으로 올려도 같다(트랜잭션을 열지 않은 한 문장)
    await maintenance.query(`set default_transaction_isolation = 'repeatable read'`);
    expect(await callFunction(maintenance, 'drop', 'outbox', addDays(today, -10))).toBe('25000');
  });
});

describe('F092F ⑩ 날짜 범위', () => {
  test('BAS-060 F092F ⑩ 지우기는 끝이 오늘 0시에서 3일 앞인 파티션까지이고 하루 뒤 파티션·오늘·내일은 22023이며 표가 남는다. 세션 시간대를 바꿔도 같다', async () => {
    const last = addDays(today, -4);
    const kept = addDays(today, -3);
    const tomorrow = addDays(today, 1);
    await sentDay(kept);
    for (const zone of SESSION_ZONES) {
      await sentDay(last);
      await maintenance.query(`set timezone = '${zone}'`);
      const results: Record<string, string> = {};
      for (const day of [last, kept, today, tomorrow]) results[day] = await callFunction(maintenance, 'drop', 'outbox', day);
      expect(results, zone).toEqual({ [last]: 'dropped', [kept]: '22023', [today]: '22023', [tomorrow]: '22023' });
      expect(await state(dayPartition(last)), zone).toBeUndefined();
      for (const day of [kept, today, tomorrow]) expect(await state(dayPartition(day)), zone).toEqual(attached(dayPartition(day), 'outbox', logins.owner));
    }
    // 표가 없는 날도 기한 검사가 먼저다
    expect(await callFunction(maintenance, 'drop', 'outbox', addDays(today, 40))).toBe('22023');
  });

  test('BAS-060 F092F ⑩ 만들기는 어제부터 14일 뒤까지이고 그제와 15일 뒤는 22023이며 표가 생기지 않는다. 세션 시간대를 바꿔도 같다', async () => {
    for (const zone of SESSION_ZONES) {
      await maintenance.query(`set timezone = '${zone}'`);
      const results: Record<string, string> = {};
      for (const n of [-2, -1, 14, 15]) results[`오늘 ${n}일`] = await callFunction(maintenance, 'attach', 'outbox', addDays(today, n));
      expect(results, zone).toEqual({ '오늘 -2일': '22023', '오늘 -1일': 'created', '오늘 14일': 'created', '오늘 15일': '22023' });
      expect(await state(dayPartition(addDays(today, -2))), zone).toBeUndefined();
      expect(await state(dayPartition(addDays(today, 15))), zone).toBeUndefined();
      for (const n of [-1, 14]) await owner.query(`drop table public.${dayPartition(addDays(today, n))}`);
    }
  });

  test('BAS-060 F092F ⑩ 부르는 쪽 시계가 한 달 앞서 있어도 DB 시계로 판정해 아직 지울 때가 아닌 파티션은 22023으로 남는다', async () => {
    const names = Array.from({ length: 8 }, (_, i) => dayPartition(addDays(today, i)));
    const result = await dropExpiredOutboxPartitions(database(logins.maintenance), fakeClock({ now: kst(addDays(today, 30), '04:30:00') }));
    expect(result).toEqual({ dropped: [], blocked: [], failed: names, errors: Object.fromEntries(names.map((n) => [n, '22023'])) });
    for (const n of names) expect(await state(n)).toEqual(attached(n, 'outbox', logins.owner));
  });

  // ADR-0458 결정 3: 정비 로그인이 새도 오늘 파티션은 이 함수로 지울 수 없다. to_char의 YYYY는 기원전 해도 부호 없이 적어 이름이 같아지므로
  // 이름을 만들기 전에 한계(2000-01-01부터 오늘)로 거른다(docs/data.md §2). 셈이 넘치는 날짜도 22008이 아니라 22023이다
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑩ 기원전·무한대·먼 미래·2000년 앞 날짜는 두 함수 모두 22023이고 같은 이름이 되는 파티션이 남으며, 지우기의 아래 끝 2000-01-01은 missing이다', async () => {
    const past = addDays(today, -10);
    await sentDay(past);
    const same = [today, addDays(today, 1), past];
    const outside = [...same.map((d) => `${d} BC`), '-infinity', 'infinity', '5874897-12-31', `1${past}`, '1999-12-31'];
    const accepted: string[] = [];
    for (const fn of ['attach', 'drop'] as const) {
      for (const day of outside) {
        const result = await callFunction(maintenance, fn, 'outbox', day);
        if (result !== '22023') accepted.push(`${fn}(${day}) → ${result}`);
      }
    }
    expect(accepted).toEqual([]);
    for (const day of same) expect(await state(dayPartition(day))).toEqual(attached(dayPartition(day), 'outbox', logins.owner));
    expect(await callFunction(maintenance, 'drop', 'outbox', '2000-01-01')).toBe('missing');
    expect(await callFunction(maintenance, 'attach', 'outbox', '2000-01-01')).toBe('22023');
  });
});

describe('F092F ⑪ 잠금 한도', () => {
  test('[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑪ 다른 세션이 Outbox에 쓰고 커밋하지 않은 동안 지우기는 1초 안에 55P03으로 끝나 아무것도 바꾸지 않고 잠금을 남기지 않으며, 만들기는 기다리지 않고 된다', async () => {
    const day = addDays(today, -10);
    const name = await sentDay(day);
    const writer = await open(logins.owner);
    await writer.query('begin');
    await insertOutbox(writer, today, true);
    const pid = await backendPid(maintenance);
    // 부르는 세션이 한도를 없애도(0) 함수의 한도가 듣는다
    for (const session of ['기본값', '0'] as const) {
      if (session === '0') await maintenance.query('set lock_timeout = 0');
      const from = performance.now();
      expect(await callFunction(maintenance, 'drop', 'outbox', day), session).toBe('55P03');
      expect(performance.now() - from, session).toBeLessThan(1_000);
      expect(await state(name)).toEqual(attached(name, 'outbox', logins.owner));
      // 서버는 오류를 보낸 뒤에 되돌린다. 같은 연결의 다음 질의가 끝났으면 되돌리기도 끝났다
      await maintenance.query('select 1');
      expect((await admin.query(`select mode from pg_locks where pid = $1 and locktype = 'relation'`, [pid])).rows).toEqual([]);
    }
    expect((await maintenance.query<{ lock_timeout: string }>('show lock_timeout')).rows).toEqual([{ lock_timeout: '0' }]);
    expect(await callFunction(maintenance, 'attach', 'outbox', addDays(today, 8))).toBe('created');

    await writer.query('commit');
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
  });

  // 지우기는 세 곳에서 기다린다: advisory 잠금, 파티션의 읽기 잠금, 부모·파티션의 센 잠금(계획 §3.1 지우기 3·4·6). 어디서 걸려도 missing이 아니라 55P03이다.
  // missing으로 돌려주면 앱이 아무 데도 적지 않아 그날 일이 성공으로 끝나고 파티션이 남는다
  test('[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑪ 다른 세션이 지난 파티션을 쥐고 놓지 않으면(센 잠금이든 읽기 잠금이든) 지우기는 55P03이고 파티션이 붙은 그대로다', async () => {
    const day = addDays(today, -10);
    const name = await sentDay(day);
    const holder = await open(logins.owner);
    for (const mode of ['access exclusive', 'access share']) {
      await holder.query('begin');
      await holder.query(`lock table public.${name} in ${mode} mode`);
      expect(await callFunction(maintenance, 'drop', 'outbox', day), mode).toBe('55P03');
      await holder.query('rollback');
      expect(await state(name), mode).toEqual(attached(name, 'outbox', logins.owner));
      expect(await rowCount(admin, `public.${name}`), mode).toBe(1);
    }
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
  });

  test('[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑪ 앞선 지우기가 커밋하지 않고 있으면 뒤의 지우기는 줄을 서다 55P03이고, 앞의 것이 되돌리면 표와 행이 그대로이며 다시 부르면 dropped다', async () => {
    const other = await openMaintenance();
    const day = addDays(today, -10);
    const name = await sentDay(day);
    await maintenance.query('begin');
    expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
    const late = await callWhere(other, 'drop', 'outbox', day);
    expect(late).toEqual({ answer: '55P03', where: expect.stringMatching(ADVISORY_WAIT) });
    await maintenance.query('rollback');
    expect(await state(name)).toEqual(attached(name, 'outbox', logins.owner));
    expect(await rowCount(admin, `public.${name}`)).toBe(1);
    expect(await callFunction(other, 'drop', 'outbox', day)).toBe('dropped');
    expect(await state(name)).toBeUndefined();
  });

  test('[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑪ 다른 정비 문장이 부모를 잡고 있으면 만들기도 한도(2초) 뒤 55P03으로 끝나고 표를 남기지 않는다', async () => {
    const holder = await open(logins.owner);
    await holder.query('begin');
    await holder.query('lock table only public.outbox in share update exclusive mode');
    await maintenance.query('set lock_timeout = 0');
    expect(await callFunction(maintenance, 'attach', 'outbox', addDays(today, 8))).toBe('55P03');
    await holder.query('commit');
    expect(await state(dayPartition(addDays(today, 8)))).toBeUndefined();
  });
});

describe('F092F ⑫ 동시 실행', () => {
  test('BAS-060 F092F ⑫ 두 정비 연결이 같은 날을 함께 만들면 created 하나와 exists 하나다', async () => {
    const other = await openMaintenance();
    const holder = await open(logins.owner);
    const day = addDays(today, 8);
    await holder.query('begin');
    await holder.query('lock table only public.outbox in share update exclusive mode');
    const pids = [await backendPid(maintenance), await backendPid(other)];
    const calls = [callFunction(maintenance, 'attach', 'outbox', day), callFunction(other, 'attach', 'outbox', day)];
    // 만들기의 기다림 한도 2초 안에 둘 다 기다리는 것을 본 뒤 푼다
    const bothWaited = await until(() => allWaitingForLock(admin, pids), 1_500);
    await holder.query('commit');
    const results = await Promise.all(calls);
    expect(bothWaited, '둘 다 잠금을 기다렸다').toBe(true);
    expect(results.sort()).toEqual(['created', 'exists']);
    expect(await state(dayPartition(day))).toEqual(attached(dayPartition(day), 'outbox', logins.owner));
  });

  test('BAS-060 F092F ⑫ 뒤에 온 지우기는 앞선 지우기가 커밋할 때까지 줄을 서고, 커밋되면 missing이다', async () => {
    const other = await openMaintenance();
    const pid = await backendPid(other);
    const rounds: FunctionAnswer[] = [];
    for (let i = 0; i < 10 && rounds.at(-1)?.answer !== 'missing'; i += 1) {
      const day = addDays(today, -(10 + i));
      const name = await sentDay(day);
      // 앞의 것은 떼고 지우기를 이미 끝내고 커밋만 남겼다. 그래서 그 시간이 뒤의 것의 0.3초에 들어가지 않는다
      await maintenance.query('begin');
      expect(await callFunction(maintenance, 'drop', 'outbox', day)).toBe('dropped');
      const late = pending(callWhere(other, 'drop', 'outbox', day));
      const waited = await waitsFor(late, async () => (await lockState(admin, pid, [])).waiting.includes('advisory'));
      await maintenance.query('commit');
      const result = await late.result;
      expect(await state(name)).toBeUndefined();
      // 커밋이 0.3초보다 늦으면 advisory 잠금에서 55P03이라 다른 날짜로 다시 한다
      if (result.answer !== 'missing') expect(result).toEqual({ answer: '55P03', where: expect.stringMatching(ADVISORY_WAIT) });
      rounds.push(waited ? result : { ...result, answer: `기다리는 것을 보지 못함: ${result.answer}` });
    }
    expect(rounds.at(-1)?.answer, JSON.stringify(rounds)).toBe('missing');
  });

  test('BAS-060 F092F ⑫ 앞선 지우기가 부모를 기다리는 동안 뒤의 지우기는 부모도 파티션도 쥐지 않고 advisory 잠금만 기다리며, 하나만 지운다(겹침 다섯 번)', async () => {
    const other = await openMaintenance();
    const writer = await open(logins.owner);
    const pids = { first: await backendPid(maintenance), second: await backendPid(other) };
    const seen: LockState[] = [];
    for (let i = 0; i < 20 && seen.length < 5; i += 1) {
      const day = addDays(today, -(10 + i));
      const name = await sentDay(day);
      await writer.query('begin');
      await insertOutbox(writer, today, true);
      const first = pending(callWhere(maintenance, 'drop', 'outbox', day));
      const firstWaits = await waitsFor(first, () => waitingForTable(admin, pids.first, 'public.outbox', 'AccessExclusiveLock'));
      const second = pending(callWhere(other, 'drop', 'outbox', day));
      let locks: LockState | undefined;
      const secondWaits = await waitsFor(second, async () => (locks = await lockState(admin, pids.second, ['outbox', name])).waiting.length > 0);
      // 읽은 뒤에도 앞의 것이 아직 기다리고 있어야 정말 겹친 때를 본 것이다
      if (firstWaits && secondWaits && !first.ended && locks) seen.push(locks);
      await writer.query('rollback');

      const [a, b] = [await first.result, await second.result];
      const left = await state(name);
      const round = JSON.stringify({ a, b, left });
      // 앞이 지웠으면 뒤는 줄을 선 뒤 missing이거나 줄에서 한도에 걸린다. 앞이 부모에서 한도에 걸렸으면 뒤가 지우거나 뒤도 걸린다
      if (a.answer !== 'dropped') expect(a, round).toEqual({ answer: '55P03', where: expect.stringMatching(PARENT_WAIT) });
      const allowed = a.answer === 'dropped' ? ['missing', '55P03'] : ['dropped', '55P03'];
      expect(allowed, round).toContain(b.answer);
      if (a.answer === 'dropped' && b.answer === '55P03') expect(b.where, round).toMatch(ADVISORY_WAIT);
      expect(left, round).toEqual([a.answer, b.answer].includes('dropped') ? undefined : attached(name, 'outbox', logins.owner));
    }
    expect(seen).toEqual(Array.from({ length: 5 }, () => ({ waiting: ['advisory'], blockers: [pids.first], held: [] })));
  });

  // 아래 셋은 지우기가 기다리는 동안 부모 표에 아무 잠금도 쥐지 않는지 본다(계획 §2.1). 부모를 약하게 잡고 올리는 구현은 상대를 40P01로 끝낸다
  test('BAS-060 F092F ⑫ 지우기가 부모를 기다리는 동안 파티션 표를 만든 마이그레이션 훅의 붙이기가 교착 없이 된다', async () => {
    const hook = await open(logins.owner);
    const pid = await backendPid(maintenance);
    const rounds: { attach: string; drop: string; overlapped: boolean }[] = [];
    for (let i = 0; i < 10 && rounds.every((r) => !r.overlapped && r.attach === 'ok'); i += 1) {
      const past = addDays(today, -(10 + i));
      const future = addDays(today, 8 + i);
      await sentDay(past);
      await hook.query('begin');
      await hook.query(`set local lock_timeout = '2s'`);
      await hook.query(`create table public.${dayPartition(future)} (like public.outbox including defaults including constraints)`);
      const drop = pending(callFunction(maintenance, 'drop', 'outbox', past));
      const waited = await waitsFor(drop, () => waitingForTable(admin, pid, 'public.outbox', 'AccessExclusiveLock'));
      const attach = await sqlstate(hook, `alter table public.outbox attach partition public.${dayPartition(future)} for values from ('${lowerBound(kst(future))}') to ('${lowerBound(kst(addDays(future, 1)))}')`);
      // 붙이기가 끝난 때에도 지우기가 아직 기다리고 있어야 정말 겹친 것이다
      const overlapped = waited && !drop.ended;
      await hook.query(attach === 'ok' ? 'commit' : 'rollback');
      rounds.push({ attach, drop: await drop.result, overlapped });
      if (attach === 'ok') expect(await state(dayPartition(future))).toEqual(attached(dayPartition(future), 'outbox', logins.owner));
    }
    expect(rounds.filter((r) => r.attach !== 'ok' || !['dropped', '55P03'].includes(r.drop))).toEqual([]);
    expect(rounds.at(-1)?.overlapped, JSON.stringify(rounds)).toBe(true);
  });

  test('[ASVS v5.0.0-15.2.2] BAS-060 F092F ⑫ 지우기가 기다리는 동안 Outbox에 쓴 트랜잭션의 DDL이 교착 없이 되고 지우기가 물러난다', async () => {
    const migration = await open(logins.owner);
    const past = addDays(today, -10);
    const name = await sentDay(past);
    const pids = { drop: await backendPid(maintenance), ddl: await backendPid(migration) };
    const rounds: { ddl: string; drop: string; overlapped: boolean }[] = [];
    // 겹친 것을 보았거나 DDL이 실패했으면 멈춘다
    for (let i = 0; i < 10 && rounds.every((r) => !r.overlapped && r.ddl === 'ok'); i += 1) {
      await migration.query('begin');
      await migration.query(`set local lock_timeout = '3s'`);
      await insertOutbox(migration, today, true);
      const drop = pending(callFunction(maintenance, 'drop', 'outbox', past));
      const waited = await waitsFor(drop, () => waitingForTable(admin, pids.drop, 'public.outbox', 'AccessExclusiveLock'));
      // DDL은 부모를 앞질러 잡은 뒤, 지우기가 읽으며 잡은 지난 파티션에서 지우기가 물러나기를 기다린다
      const ddl = pending(sqlstate(migration, 'alter table public.outbox add column f092f_note text'));
      const ddlWaited = await waitsFor(ddl, () => waitingForTable(admin, pids.ddl, `public.${name}`, 'AccessExclusiveLock'));
      rounds.push({ ddl: await ddl.result, drop: await drop.result, overlapped: waited && ddlWaited });
      await migration.query('rollback');
    }
    expect(rounds.filter((r) => r.ddl !== 'ok' || r.drop !== '55P03')).toEqual([]);
    expect(rounds.at(-1)?.overlapped, JSON.stringify(rounds)).toBe(true);
    expect(await state(name)).toEqual(attached(name, 'outbox', logins.owner));
  });

  test('BAS-060 F092F ⑫ 줄을 서는 동안 주인이 지운 표는 missing이다', async () => {
    const remover = await open(logins.owner);
    const pid = await backendPid(maintenance);
    const rounds: string[] = [];
    for (let i = 0; i < 10 && rounds.at(-1) !== 'missing'; i += 1) {
      const past = addDays(today, -(10 + i));
      const name = await sentDay(past);
      await owner.query(`alter table public.outbox detach partition public.${name}`);
      await remover.query('begin');
      await remover.query(`drop table public.${name}`);
      const drop = pending(callFunction(maintenance, 'drop', 'outbox', past));
      const waited = await waitsFor(drop, () => allWaitingForLock(admin, [pid]));
      await remover.query('commit');
      const result = await drop.result;
      // 커밋이 지우기의 한도 0.3초보다 늦으면 55P03이라 다른 날짜로 다시 한다
      rounds.push(waited ? result : `기다리는 것을 보지 못함: ${result}`);
      expect(['missing', '55P03'], rounds.join(' / ')).toContain(result);
      expect(await state(name)).toBeUndefined();
    }
    expect(rounds.at(-1), rounds.join(' / ')).toBe('missing');
  });
});

describe('F092F ⑫ 줄을 서는 동안 바뀐 표', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑫ 줄을 서는 동안 같은 이름이 다른 부모의 파티션으로 바뀌면 55000이고 그 표가 남는다', async () => {
    const remover = await open(logins.owner);
    const pid = await backendPid(maintenance);
    await owner.query('create table public.f092f_other (like public.outbox including defaults) partition by list (topic)');
    const rounds: string[] = [];
    for (let i = 0; i < 10 && rounds.at(-1) !== '55000'; i += 1) {
      const day = addDays(today, -(10 + i));
      const name = await sentDay(day);
      await owner.query(`alter table public.outbox detach partition public.${name}`);
      await remover.query('begin');
      await remover.query(`drop table public.${name}`);
      await remover.query(`create table public.${name} partition of public.f092f_other for values in ('t${i}')`);
      const drop = pending(callFunction(maintenance, 'drop', 'outbox', day));
      const waited = await waitsFor(drop, () => allWaitingForLock(admin, [pid]));
      await remover.query('commit');
      const result = await drop.result;
      rounds.push(waited ? result : `기다리는 것을 보지 못함: ${result}`);
      // 커밋이 지우기의 한도 0.3초보다 늦으면 55P03이라 다른 날짜로 다시 한다
      expect(['55000', '55P03'], rounds.join(' / ')).toContain(result);
      expect(await state(name)).toEqual(attached(name, 'f092f_other', logins.owner));
    }
    expect(rounds.at(-1), rounds.join(' / ')).toBe('55000');
  });
});

describe('F092F ⑬ 이름·주입 거절', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑬ 허용 표와 글자가 다른 이름·SQL 조각·빈 값은 두 함수 모두 22023이고 표 목록이 그대로다', async () => {
    const relations = async () => (await admin.query<{ n: string }>(`select relname::text as n from pg_class where relnamespace = 'public'::regnamespace order by 1`)).rows.map((r) => r.n);
    const before = await relations();
    expect(before).toContain('held_event');
    const valid = { attach: addDays(today, 8), drop: addDays(today, -10) } as const;
    const parents = ['OUTBOX', 'public.outbox', 'outbox ', ' outbox', '"outbox"', dayPartition(today), 'held_event', 'pg_class', 'outbox"; DROP TABLE held_event; --', "outbox' OR '1'='1", 'seat_hold', 'notification_delivery', '', null];
    const accepted: string[] = [];
    for (const fn of ['attach', 'drop'] as const) {
      const calls: [string | null, string | null][] = [...parents.map((p): [string | null, string | null] => [p, valid[fn]]), ['outbox', null], [null, null]];
      for (const [parent, start] of calls) {
        const result = await callFunction(maintenance, fn, parent, start);
        if (result !== '22023') accepted.push(`${fn}(${JSON.stringify(parent)}, ${start}) → ${result}`);
      }
    }
    expect(accepted).toEqual([]);
    expect(await relations()).toEqual(before);
    // 같은 날짜가 바른 이름으로는 받아들여진다(날짜 때문에 거절된 것이 아니다)
    expect(await callFunction(maintenance, 'attach', 'outbox', valid.attach)).toBe('created');
    expect(await callFunction(maintenance, 'drop', 'outbox', valid.drop)).toBe('missing');
  });
});

describe('F092F ⑭ 바꿔치기', () => {
  const INTRUDER = 'f092f_intruder';
  beforeAll(() => withClient(container!.url, (c) => c.query(`create role "${INTRUDER}" nologin`)));

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑭ 정비 로그인이 임시 표 outbox를 만들고 search_path를 바꿔도 진짜 public.outbox에 붙이고 거기서 지운다', async () => {
    await maintenance.query('create temp table outbox (id uuid, sent_at timestamptz) partition by range (id)');
    await maintenance.query('set search_path = pg_temp, public');
    const day = addDays(today, 8);
    expect(await callFunction(maintenance, 'attach', 'outbox', day)).toBe('created');
    expect(await state(dayPartition(day))).toEqual(attached(dayPartition(day), 'outbox', logins.owner));
    // 붙은 부모가 임시 표가 아니라 public의 outbox다
    expect((await admin.query(`select inhparent = 'public.outbox'::regclass as ours from pg_inherits where inhrelid = to_regclass($1)`, [`public.${dayPartition(day)}`])).rows).toEqual([{ ours: true }]);
    const old = addDays(today, -10);
    await sentDay(old);
    expect(await callFunction(maintenance, 'drop', 'outbox', old)).toBe('dropped');
    expect(await state(dayPartition(old))).toBeUndefined();
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑭ 같은 이름의 표가 다른 역할의 것이거나 다른 부모에 붙어 있으면 두 함수 모두 55000이고 그 표가 남는다', async () => {
    const future = addDays(today, 8);
    const past = addDays(today, -10);
    for (const day of [future, past]) {
      await admin.query(`create table public.${dayPartition(day)} (like public.outbox including defaults including constraints); alter table public.${dayPartition(day)} owner to "${INTRUDER}"`);
    }
    expect(await callFunction(maintenance, 'attach', 'outbox', future)).toBe('55000');
    expect(await callFunction(maintenance, 'drop', 'outbox', past)).toBe('55000');
    for (const day of [future, past]) expect(await state(dayPartition(day))).toEqual({ name: dayPartition(day), parent: null, pending: false, owner: INTRUDER, kind: 'r' });

    const futureOther = addDays(today, 9);
    const pastOther = addDays(today, -11);
    await owner.query('create table public.f092f_other (like public.outbox including defaults) partition by list (topic)');
    await owner.query(`create table public.${dayPartition(futureOther)} partition of public.f092f_other for values in ('a')`);
    await owner.query(`create table public.${dayPartition(pastOther)} partition of public.f092f_other for values in ('b')`);
    expect(await callFunction(maintenance, 'attach', 'outbox', futureOther)).toBe('55000');
    expect(await callFunction(maintenance, 'drop', 'outbox', pastOther)).toBe('55000');
    for (const day of [futureOther, pastOther]) expect(await state(dayPartition(day))).toEqual(attached(dayPartition(day), 'f092f_other', logins.owner));
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ⑭ 같은 이름의 보기(view)는 두 함수 모두 55000으로 남기고, 보기에 심은 함수를 주인 권한으로 부르지 않는다', async () => {
    const past = addDays(today, -10);
    const future = addDays(today, 8);
    // 흔적은 시퀀스로 남긴다: 함수가 55000으로 되돌려져도 nextval은 되돌려지지 않아 불린 것이 보인다
    await admin.query(`
      create sequence public.f092f_trace;
      grant usage on sequence public.f092f_trace to public;
      create function public.f092f_trap() returns boolean language sql volatile as 'select nextval(''public.f092f_trace'') > 0'`);
    for (const day of [past, future]) {
      await admin.query(`
        create view public.${dayPartition(day)} as select null::uuid as id, null::timestamptz as sent_at where public.f092f_trap();
        grant select on public.${dayPartition(day)} to public;
        alter view public.${dayPartition(day)} owner to "${INTRUDER}"`);
    }
    const called = async () => (await admin.query<{ is_called: boolean }>('select is_called from public.f092f_trace')).rows[0]!.is_called;
    expect(await callFunction(maintenance, 'drop', 'outbox', past)).toBe('55000');
    expect(await callFunction(maintenance, 'attach', 'outbox', future)).toBe('55000');
    expect(await called()).toBe(false);
    for (const day of [past, future]) expect(await state(dayPartition(day))).toEqual({ name: dayPartition(day), parent: null, pending: false, owner: INTRUDER, kind: 'v' });
    // 덫 자체가 듣는지 본다: 표 주인이 보기를 읽으면 흔적이 남는다
    await owner.query(`select 1 from public.${dayPartition(past)} where sent_at is null limit 1`);
    expect(await called()).toBe(true);
  });
});
