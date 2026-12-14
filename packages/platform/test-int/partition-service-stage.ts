// 서비스 여섯의 partition-functions.int.test.ts(BAS-060 F092F ⑮~⑲)가 함께 쓰는 무대. 실제 migrate<Svc>만 돌린 DB에서 로그인마다 무엇이 되고 안 되는지 읽는다.
// 읽은 값과 기대값을 나란히 돌려주고 단언은 서비스의 시험 파일이 한다. 기대값의 출처는 docs/data.md §2 '정비 역할의 파티션 함수'와 ADR-0458이다.
import pg from 'pg';
import {
  addDays,
  attached,
  callFunction,
  createLogins,
  createOwnedDatabase,
  createOwner,
  dayPartition,
  dbToday,
  type FunctionFacts,
  functionFacts,
  insertOutbox,
  kst,
  type Login,
  type Logins,
  lowerBound,
  monthOf,
  monthPartition,
  ownerAttachDay,
  type PartitionFunction,
  rowCount,
  sqlstate,
  type TableState,
  tableState,
  urlOf,
} from './partition-stage.js';

const DATABASE = 'partition_functions';

export interface ServiceStage {
  /** 역할 이름의 머리(core·identity·ops·payment·purchase·ticket) */
  db: string;
  logins: Logins;
  ownerUrl: string;
  maintenanceUrl: string;
  admin: pg.Client;
  owner: pg.Client;
  maintenance: pg.Client;
  app: pg.Client;
  relay: pg.Client;
  none: pg.Client;
  /** DB 시계의 한국 시각 오늘 */
  today: string;
  state(name: string): Promise<TableState | undefined>;
  close(): Promise<void>;
}

/** 슈퍼유저가 아닌 주인의 새 DB에 실제 마이그레이션을 돌리고 로그인마다 연결을 연다. 정비 연결에는 문장 한도 5초를 건다(매달리지 않게) */
export async function serviceStage(o: { adminUrl: string; db: string; migrate: (url: string) => Promise<unknown> }): Promise<ServiceStage> {
  const ownerLogin = await createOwner(o.adminUrl);
  await createOwnedDatabase(o.adminUrl, DATABASE, ownerLogin);
  const ownerUrl = urlOf(o.adminUrl, DATABASE, ownerLogin);
  await o.migrate(ownerUrl);
  const logins = await createLogins(o.adminUrl, o.db, ownerLogin);
  const clients: pg.Client[] = [];
  const open = async (as?: Login) => {
    const c = new pg.Client({ connectionString: urlOf(o.adminUrl, DATABASE, as), ...(as === logins.maintenance ? { statement_timeout: 5_000 } : {}) });
    await c.connect();
    clients.push(c);
    return c;
  };
  const admin = await open();
  return {
    db: o.db,
    logins,
    ownerUrl,
    maintenanceUrl: urlOf(o.adminUrl, DATABASE, logins.maintenance),
    admin,
    owner: await open(logins.owner),
    maintenance: await open(logins.maintenance),
    app: await open(logins.app),
    relay: await open(logins.relay),
    none: await open(logins.none),
    today: await dbToday(admin),
    state: (name) => tableState(admin, name),
    close: async () => void (await Promise.allSettled(clients.map((c) => c.end()))),
  };
}

// ---- ⑮ 권한 ----

/** 로그인마다 해 본 일의 결과(함수가 돌려준 글, 'ok', SQLSTATE) */
export async function permissionFacts(s: ServiceStage): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const past = addDays(s.today, -30);
  for (const who of ['maintenance', 'app', 'relay', 'none'] as const) {
    out[`${who} 붙이기 함수`] = await callFunction(s[who], 'attach', 'outbox', s.today);
    out[`${who} 지우기 함수`] = await callFunction(s[who], 'drop', 'outbox', past);
  }
  const partition = dayPartition(s.today);
  const replace = (fn: PartitionFunction) => `create or replace function public.peaket_partition_${fn}(p_parent text, p_start date) returns text language sql as 'select null::text'`;
  const direct: Record<string, string> = {
    '파티션 지우기': `drop table public.${partition}`,
    '파티션 떼기': `alter table public.outbox detach partition public.${partition}`,
    '표 만들기': 'create table public.f092f_table (id int)',
    '붙이기 함수 바꾸기': replace('attach'),
    '지우기 함수 바꾸기': replace('drop'),
    'Outbox 읽기': 'select 1 from public.outbox limit 1',
    'Outbox 파티션 읽기': `select 1 from public.${partition} limit 1`,
    'Outbox 행 지우기': 'delete from public.outbox',
    '주인 역할로 바꾸기': `set role "${s.logins.owner.user}"`,
  };
  for (const [name, text] of Object.entries(direct)) out[`정비 로그인의 직접 ${name}`] = await sqlstate(s.maintenance, text);
  return out;
}

export const EXPECTED_PERMISSIONS: Record<string, string> = {
  'maintenance 붙이기 함수': 'exists',
  'maintenance 지우기 함수': 'missing',
  'app 붙이기 함수': '42501',
  'app 지우기 함수': '42501',
  'relay 붙이기 함수': '42501',
  'relay 지우기 함수': '42501',
  'none 붙이기 함수': '42501',
  'none 지우기 함수': '42501',
  '정비 로그인의 직접 파티션 지우기': '42501',
  '정비 로그인의 직접 파티션 떼기': '42501',
  '정비 로그인의 직접 표 만들기': '42501',
  '정비 로그인의 직접 붙이기 함수 바꾸기': '42501',
  '정비 로그인의 직접 지우기 함수 바꾸기': '42501',
  '정비 로그인의 직접 Outbox 읽기': '42501',
  '정비 로그인의 직접 Outbox 파티션 읽기': '42501',
  '정비 로그인의 직접 Outbox 행 지우기': '42501',
  '정비 로그인의 직접 주인 역할로 바꾸기': '42501',
};

/** 두 함수의 주인·권한·고정 설정. 설정은 search_path만 남긴다(잠금 시간은 ⑪과 tools/ci 정적 검사가 본다) */
export async function bothFunctions(s: ServiceStage): Promise<Record<PartitionFunction, FunctionFacts | undefined>> {
  const read = async (fn: PartitionFunction) => {
    const f = await functionFacts(s.admin, fn);
    return f && { ...f, grantees: [...f.grantees].sort(), config: f.config.filter((c) => c.startsWith('search_path=')) };
  };
  return { attach: await read('attach'), drop: await read('drop') };
}

/** grantees를 주지 않으면 마이그레이션 직후의 모양(주인과 정비 역할만) */
export function expectedFunctions(s: ServiceStage, grantees = [s.logins.owner.user, `${s.db}_maintenance`]): Record<PartitionFunction, FunctionFacts> {
  const one = { grantees: [...grantees].sort(), owner: s.logins.owner.user, definer: true, config: ['search_path=pg_catalog, pg_temp'] };
  return { attach: one, drop: one };
}

/** 부모 표마다 주인 */
export async function parentOwners(s: ServiceStage, parents: string[]): Promise<Record<string, string | undefined>> {
  const out: Record<string, string | undefined> = {};
  for (const p of parents) out[p] = (await s.state(p))?.owner;
  return out;
}

// ---- ⑯ 실제 정비 일 ----

export interface OutboxNames {
  /** 미리 만든 마지막 날(오늘 + 7일). 지워 두면 정비 일이 다시 만든다 */
  ahead: string;
  sent: string;
  unsent: string;
}

/** 앞날 파티션 하나를 지우고, 기한이 지난 파티션 둘(다 보낸 것, 보내지 않은 행이 든 것)을 붙여 둔다 */
export async function prepareOutbox(s: ServiceStage): Promise<OutboxNames> {
  const ahead = dayPartition(addDays(s.today, 7));
  await s.owner.query(`drop table public.${ahead}`);
  const sentDay = addDays(s.today, -10);
  const unsentDay = addDays(s.today, -9);
  const sent = await ownerAttachDay(s.owner, sentDay);
  const unsent = await ownerAttachDay(s.owner, unsentDay);
  await insertOutbox(s.owner, sentDay, true);
  await insertOutbox(s.owner, unsentDay, true);
  await insertOutbox(s.owner, unsentDay, false);
  return { ahead, sent, unsent };
}

export async function outboxFacts(s: ServiceStage, n: OutboxNames): Promise<unknown> {
  return { ahead: await s.state(n.ahead), sent: await s.state(n.sent), unsent: await s.state(n.unsent), unsentRows: await rowCount(s.admin, `public.${n.unsent}`) };
}

export const expectedOutbox = (s: ServiceStage, n: OutboxNames): unknown => ({
  ahead: attached(n.ahead, 'outbox', s.logins.owner),
  sent: undefined,
  unsent: attached(n.unsent, 'outbox', s.logins.owner),
  unsentRows: 2,
});

// ---- ⑰ 권한 되살리기 ----

/** 주인이 손으로 권한을 넓힌다: 정비 역할에서 거두고 모두에게 준다 */
export async function openToPublic(s: ServiceStage): Promise<void> {
  const both = 'public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date)';
  await s.owner.query(`revoke execute on function ${both} from "${s.db}_maintenance"; grant execute on function ${both} to public`);
}

// ---- ⑱⑲ 월 파티션 ----

type MonthKey = 'uuidv7' | 'timestamptz';

/** 그달의 경계 글. 시각 경계는 세션 시간대로 적히므로 UTC 연결에서 읽은 꼴이다 */
export function monthBound(key: MonthKey, month: string): string {
  const at = (m: string) => (key === 'uuidv7' ? lowerBound(kst(m)) : `${new Date(kst(m)).toISOString().slice(0, 19).replace('T', ' ')}+00`);
  return `FOR VALUES FROM ('${at(month)}') TO ('${at(monthOf(month, 1))}')`;
}

/** 표 주인이 그달 파티션을 직접 붙인다 */
export async function ownerAttachMonth(s: ServiceStage, table: string, key: MonthKey, month: string): Promise<string> {
  const name = monthPartition(table, month);
  const at = (m: string) => (key === 'uuidv7' ? lowerBound(kst(m)) : `${m}T00:00:00+09:00`);
  await s.owner.query(`create table public.${name} (like public.${table} including defaults including constraints)`);
  await s.owner.query(`alter table public.${table} attach partition public.${name} for values from ('${at(month)}') to ('${at(monthOf(month, 1))}')`);
  return name;
}

/** 붙일 수 있는 달의 양쪽 끝(지난달부터 6개월 뒤까지, 1일만)을 불러 본다 */
export async function monthRangeFacts(s: ServiceStage, table: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const n of [-2, -1, 0, 6, 7]) out[`${n}달`] = await callFunction(s.maintenance, 'attach', table, monthOf(s.today, n));
  out['다음 달 2일'] = await callFunction(s.maintenance, 'attach', table, addDays(monthOf(s.today, 1), 1));
  out['이번 달 말일'] = await callFunction(s.maintenance, 'attach', table, addDays(monthOf(s.today, 1), -1));
  return out;
}

export const EXPECTED_MONTH_RANGE: Record<string, string> = { '-2달': '22023', '-1달': 'created', '0달': 'exists', '6달': 'created', '7달': '22023', '다음 달 2일': '22023', '이번 달 말일': '22023' };

/** 이 DB에 허용하지 않은 표를 바른 날짜로 불러 본 결과 */
export async function refusedTables(s: ServiceStage, tables: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of tables) {
    out[`${t} 붙이기`] = await callFunction(s.maintenance, 'attach', t, monthOf(s.today));
    out[`${t} 지우기`] = await callFunction(s.maintenance, 'drop', t, monthOf(s.today, -12));
  }
  return out;
}
