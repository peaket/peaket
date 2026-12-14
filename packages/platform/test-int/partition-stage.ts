// 파티션 함수 통합 시험의 무대(F-09-2, BAS-060 F092F ⑦~⑲, 계획 docs/review/plans/F-09-2-maintenance-functions.md §5 '공통 준비').
// 표 주인(DDL 로그인)과 정비 로그인을 모두 슈퍼유저가 아니게 만든다. 슈퍼유저는 권한 검사를 지나쳐 모든 시험이 거짓으로 통과하므로,
// 부르는 시험은 준비 끝에 loginFacts가 expectedLogins와 같은지 먼저 단언한다.
// 서비스 여섯의 시험도 이 파일을 상대 경로로 가져온다. 그래서 pg만 쓰고 플랫폼 원본은 가져오지 않는다(날짜·이름을 플랫폼 함수와 따로 셈하려는 까닭도 있다).
// 컨테이너는 부르는 쪽이 띄우고 멈춘다. 로그인은 서버 전체에 하나라 컨테이너마다 한 번만 만든다.
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

export interface Login {
  user: string;
  password: string;
}

export interface Logins {
  /** 표 주인. 역할을 만들 수 있을 뿐 슈퍼유저가 아니다(서비스 migrate-hooks.int.test.ts ④와 같은 꼴) */
  owner: Login;
  /** `<db>_maintenance` 하나에만 든 로그인 */
  maintenance: Login;
  app: Login;
  relay: Login;
  /** 아무 역할에도 들지 않은 로그인 */
  none: Login;
}

const login = (user: string): Login => ({ user, password: randomUUID() });

export async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** 같은 서버의 다른 DB·사용자 주소 */
export function urlOf(adminUrl: string, database: string, as?: Login): string {
  const u = new URL(adminUrl);
  u.pathname = `/${database}`;
  if (as) {
    u.username = as.user;
    u.password = as.password;
  }
  return u.toString();
}

/** 슈퍼유저가 표 주인 로그인을 만든다. 역할 셋(앱·릴레이·정비)은 뒤에 이 주인이 만든다 */
export async function createOwner(adminUrl: string): Promise<Login> {
  const owner = login('f092f_ddl');
  await withClient(adminUrl, (c) => c.query(`create role "${owner.user}" login createrole nosuperuser password '${owner.password}'`));
  return owner;
}

export async function createOwnedDatabase(adminUrl: string, database: string, owner: Login): Promise<void> {
  await withClient(adminUrl, (c) => c.query(`create database "${database}" owner "${owner.user}"`));
}

/** `<db>_app`·`<db>_outbox_relay`·`<db>_maintenance`가 있는 서버에 로그인 넷을 만든다 */
export async function createLogins(adminUrl: string, db: string, owner: Login): Promise<Logins> {
  const logins: Logins = { owner, maintenance: login('f092f_maintenance_login'), app: login('f092f_app_login'), relay: login('f092f_relay_login'), none: login('f092f_none_login') };
  const groups = { maintenance: `${db}_maintenance`, app: `${db}_app`, relay: `${db}_outbox_relay`, none: undefined };
  await withClient(adminUrl, async (c) => {
    for (const key of ['maintenance', 'app', 'relay', 'none'] as const) {
      const { user, password } = logins[key];
      const group = groups[key];
      await c.query(`create role "${user}" login nosuperuser password '${password}'${group ? ` in role "${group}"` : ''}`);
    }
  });
  return logins;
}

export interface LoginFacts {
  ownerSuper: boolean;
  ownerOwnsOutbox: boolean;
  maintenanceSuper: boolean;
  /** 정비 로그인이 표 주인의 권한을 물려받는가 */
  maintenanceOwnsOutbox: boolean;
  maintenanceGroups: string[];
}

/** 로그인이 실제로 어떤 힘을 가졌는지 그 로그인으로 붙어 읽는다(접속 주소를 잘못 만들어 슈퍼유저로 붙은 것도 드러난다) */
export async function loginFacts(ownerUrl: string, maintenanceUrl: string): Promise<LoginFacts> {
  const facts = (url: string) =>
    withClient(
      url,
      async (c) =>
        (
          await c.query<{ super: boolean; owns: boolean; groups: string[] }>(
            `select r.rolsuper as super,
                    pg_has_role(current_user, (select relowner from pg_class where oid = 'public.outbox'::regclass), 'USAGE') as owns,
                    array(select g.rolname::text from pg_auth_members m join pg_roles g on g.oid = m.roleid where m.member = r.oid order by 1) as groups
             from pg_roles r where r.rolname = current_user`,
          )
        ).rows[0]!,
    );
  const owner = await facts(ownerUrl);
  const maintenance = await facts(maintenanceUrl);
  return { ownerSuper: owner.super, ownerOwnsOutbox: owner.owns, maintenanceSuper: maintenance.super, maintenanceOwnsOutbox: maintenance.owns, maintenanceGroups: maintenance.groups };
}

export const expectedLogins = (db: string): LoginFacts => ({
  ownerSuper: false,
  ownerOwnsOutbox: true,
  maintenanceSuper: false,
  maintenanceOwnsOutbox: false,
  maintenanceGroups: [`${db}_maintenance`],
});

const codeOf = (error: unknown): string => (error as { code?: string }).code ?? String(error);

/** 질의의 SQLSTATE. 성공하면 'ok'다 */
export async function sqlstate(c: pg.Client, text: string, values: unknown[] = []): Promise<string> {
  return c.query(text, values).then(() => 'ok', codeOf);
}

export type PartitionFunction = 'attach' | 'drop';

export interface FunctionAnswer {
  /** 돌려준 글(NULL이면 'NULL') 또는 SQLSTATE */
  answer: string;
  /** 오류가 난 자리(PostgreSQL 오류의 where: 함수의 몇째 줄, 어느 문장). 오류가 아니면 빈 글 */
  where: string;
}

/** 함수를 부른 결과와 오류가 난 자리 */
export async function callWhere(c: pg.Client, fn: PartitionFunction, parent: string | null, start: string | null): Promise<FunctionAnswer> {
  return c.query<{ result: string | null }>(`select public.peaket_partition_${fn}($1, $2::date) as result`, [parent, start]).then(
    (r) => ({ answer: r.rows[0]!.result ?? 'NULL', where: '' }),
    (error: unknown) => ({ answer: codeOf(error), where: (error as { where?: string }).where ?? '' }),
  );
}

/** 함수를 부른 결과만 */
export const callFunction = async (c: pg.Client, fn: PartitionFunction, parent: string | null, start: string | null): Promise<string> => (await callWhere(c, fn, parent, start)).answer;

// ---- 날짜(한국 시각). DB 시계에서 오늘을 읽고 나머지는 달력으로 센다 ----

/** DB 시계의 한국 시각 오늘(YYYY-MM-DD) */
export const dbToday = async (c: pg.Client): Promise<string> => (await c.query<{ d: string }>(`select to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD') as d`)).rows[0]!.d;

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 그날이 든 달에서 n달 뒤의 1일 */
export function monthOf(day: string, n = 0): string {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

/** 그날 그 시각(한국 시각)의 유닉스 밀리초 */
export const kst = (day: string, time = '00:00:00'): number => Date.parse(`${day}T${time}+09:00`);

export const dayPartition = (day: string): string => `outbox_p${day.replaceAll('-', '')}`;
export const monthPartition = (table: string, month: string): string => `${table}_p${month.slice(0, 7).replace('-', '')}`;

const hex48 = (ms: number): string => {
  const h = ms.toString(16).padStart(12, '0');
  return `${h.slice(0, 8)}-${h.slice(8)}`;
};
/** 그 밀리초의 UUIDv7(판 7·변형 8, 나머지는 난수) */
export function uuidAt(ms: number): string {
  const r = randomBytes(10).toString('hex');
  return `${hex48(ms)}-7${r.slice(0, 3)}-8${r.slice(3, 6)}-${r.slice(6, 18)}`;
}
/** 그 밀리초의 아래 경계(앞 48비트가 밀리초, 나머지 0. docs/data.md §2 '파티션 표 규칙') */
export const lowerBound = (ms: number): string => `${hex48(ms)}-0000-0000-000000000000`;

// ---- 표 상태 ----

export interface TableState {
  name: string;
  /** 붙어 있는 부모. 떨어져 있으면 null */
  parent: string | null;
  /** 떼는 중(끊긴 DETACH … CONCURRENTLY) */
  pending: boolean;
  owner: string;
  /** pg_class.relkind(r 보통 표, v 보기) */
  kind: string;
}

/** public의 이름 하나. 없으면 undefined */
export async function tableState(c: pg.Client, name: string): Promise<TableState | undefined> {
  const { rows } = await c.query<TableState>(
    `select c.relname::text as name, p.relname::text as parent, coalesce(i.inhdetachpending, false) as pending, pg_get_userbyid(c.relowner)::text as owner, c.relkind::text as kind
     from pg_class c left join pg_inherits i on i.inhrelid = c.oid left join pg_class p on p.oid = i.inhparent
     where c.relnamespace = 'public'::regnamespace and c.relname = $1`,
    [name],
  );
  return rows[0];
}

/** 붙어 있는 보통 표의 상태(기대값) */
export const attached = (name: string, parent: string, owner: Login): TableState => ({ name, parent, pending: false, owner: owner.user, kind: 'r' });

/** 파티션의 경계 글 */
export async function boundOf(c: pg.Client, name: string): Promise<string | undefined> {
  return (await c.query<{ b: string }>(`select pg_get_expr(relpartbound, oid) as b from pg_class where relnamespace = 'public'::regnamespace and relname = $1`, [name])).rows[0]?.b;
}

export const rowCount = async (c: pg.Client, from: string): Promise<number> => (await c.query<{ n: number }>(`select count(*)::int as n from ${from}`)).rows[0]!.n;

/** 표 주인이 그날의 Outbox 파티션을 직접 붙인다(보존 기한이 지난 날은 함수로 만들 수 없다) */
export async function ownerAttachDay(owner: pg.Client, day: string): Promise<string> {
  const name = dayPartition(day);
  await owner.query(`create table public.${name} (like public.outbox including defaults including constraints)`);
  await owner.query(`alter table public.outbox attach partition public.${name} for values from ('${lowerBound(kst(day))}') to ('${lowerBound(kst(addDays(day, 1)))}')`);
  return name;
}

/** Outbox 행 하나를 그날 정오의 ID로 넣는다 */
export async function insertOutbox(c: pg.Client, day: string, sent: boolean): Promise<void> {
  await c.query(`insert into public.outbox (id, topic, msg_key, payload, sent_at) values ($1, 'f092f.test', 'k', $2, ${sent ? 'now()' : 'null'})`, [uuidAt(kst(day, '12:00:00')), Buffer.from([0])]);
}

export interface FunctionFacts {
  /** 실행 권한을 가진 역할(모두에게 열렸으면 'PUBLIC'). 권한 기록이 없으면 기본 권한(주인과 PUBLIC)이다 */
  grantees: string[];
  owner: string;
  definer: boolean;
  config: string[];
}

/** 함수가 없으면 undefined */
export async function functionFacts(c: pg.Client, fn: PartitionFunction): Promise<FunctionFacts | undefined> {
  return (
    await c.query<FunctionFacts>(
      `select array(select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE' order by 1) as grantees,
              pg_get_userbyid(p.proowner)::text as owner, p.prosecdef as definer, coalesce(p.proconfig, '{}') as config
       from pg_proc p where p.oid = to_regprocedure($1)`,
      [`public.peaket_partition_${fn}(text, date)`],
    )
  ).rows[0];
}

// ---- 겹침 ----

/** 조건이 참이 될 때까지 되풀이해 읽는다. 한도를 넘으면 false */
export async function until(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const end = performance.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (performance.now() > end) return false;
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const backendPid = async (c: pg.Client): Promise<number> => (await c.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;

/** 그 연결들이 모두 잠금을 기다리는가(admin은 다른 사용자의 활동을 볼 수 있는 연결) */
export const allWaitingForLock = async (admin: pg.Client, pids: number[]): Promise<boolean> =>
  (await admin.query<{ n: number }>(`select count(*)::int as n from pg_stat_activity where pid = any($1) and state = 'active' and wait_event_type = 'Lock'`, [pids])).rows[0]!.n === pids.length;

/** 그 연결이 지금 얻지 못하고 기다리는 표 잠금이 이것인가(mode는 pg_locks의 이름) */
export const waitingForTable = async (admin: pg.Client, pid: number, table: string, mode: string): Promise<boolean> =>
  (await admin.query(`select 1 from pg_locks where pid = $1 and not granted and locktype = 'relation' and relation = to_regclass($2) and mode = $3`, [pid, table, mode])).rows.length === 1;

export interface LockState {
  /** 얻지 못하고 기다리는 잠금의 종류(advisory·relation 등) */
  waiting: string[];
  blockers: number[];
  /** 물어본 표에 이미 얻은 잠금 */
  held: string[];
}

/** 그 연결이 무엇을 기다리고, 누가 막고, 물어본 public 표에 무엇을 쥐고 있는가 */
export const lockState = async (admin: pg.Client, pid: number, tables: string[]): Promise<LockState> =>
  (
    await admin.query<LockState>(
      `select array(select locktype from pg_locks where pid = $1 and not granted) as waiting, pg_blocking_pids($1) as blockers,
              array(select c.relname || ' ' || l.mode from pg_locks l join pg_class c on c.oid = l.relation
                    where l.pid = $1 and l.granted and l.locktype = 'relation' and c.relnamespace = 'public'::regnamespace and c.relname = any($2) order by 1) as held`,
      [pid, tables],
    )
  ).rows[0]!;

/** 아직 끝나지 않은 호출과 그 호출이 끝났는지 */
export interface Pending<T> {
  readonly ended: boolean;
  readonly result: Promise<T>;
}

/** 호출이 이미 끝났는지 볼 수 있게 감싼다(겹침을 잠 시간이 아니라 상태로 확인하려고) */
export function pending<T>(call: Promise<T>): Pending<T> {
  const p = { ended: false, result: call.finally(() => (p.ended = true)) };
  return p;
}
