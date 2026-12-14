// 네 서비스의 app-role-grants.int.test.ts(BAS-060 FAG ③~⑤)가 함께 쓰는 자. 실제 로그인이 무엇을 할 수 있는지 DB에 묻고, 서비스 db/roles.sql에 적힌 것과 견준다
// (계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.1·§4). 무대(주인이 슈퍼유저가 아닌 DB와 로그인들)는 partition-service-stage.ts의 serviceStage다.
// roles.sql을 읽는 법은 tools/ci/app-role-grants.mjs와 따로 짰다. 기대값은 그 파일의 글이고, 실제값은 PostgreSQL의 has_*_privilege가 그 로그인으로 답한 것이다
// (그룹·PUBLIC·손으로 준 권한이 모두 드러난다).
import pg from 'pg';
import { type Login, sqlstate, urlOf, withClient } from './partition-stage.js';

/** 표에 줄 수 있는 권한 모두. 앞의 넷만 앱이 가질 수 있다 */
const TABLE_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] as const;

export interface Privileges {
  /** 표·보기(public이 아니면 스키마를 앞에 붙인다) → 권한. 칸까지만 준 것은 `SELECT(a,b)` 꼴이다. 권한이 없는 표는 싣지 않는다 */
  tables: Record<string, string[]>;
  /** 시퀀스 → 권한 */
  sequences: Record<string, string[]>;
  /** public 말고 쓸 수 있는(USAGE) 스키마 */
  schemas: string[];
}

// ---- DB가 말하는 것 ----

const OUR_SCHEMAS = `n.nspname !~ '^pg_' and n.nspname <> 'information_schema'`;

/** 이 연결의 로그인이 실제로 가진 권한. 파티션 조각은 partitionPrivileges가 본다 */
export async function privilegesOf(c: pg.Client): Promise<Privileges> {
  const tables = await c.query<{ name: string; privileges: string[] }>(
    `select case when n.nspname = 'public' then c.relname::text else n.nspname || '.' || c.relname end as name,
            array_agg(case when has_table_privilege(c.oid, p.name) then p.name else p.name || '(' || k.columns || ')' end order by p.ord) as privileges
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     cross join unnest($1::text[]) with ordinality as p(name, ord)
     cross join lateral (
       select string_agg(a.attname, ',' order by a.attname) as columns from pg_attribute a
       where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
         and case when p.name in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') then has_column_privilege(c.oid, a.attnum, p.name) else false end
     ) k
     where ${OUR_SCHEMAS} and c.relkind in ('r', 'p', 'v', 'm') and not c.relispartition and (has_table_privilege(c.oid, p.name) or k.columns is not null)
     group by 1`,
    [TABLE_PRIVILEGES],
  );
  const sequences = await c.query<{ name: string; privileges: string[] }>(
    `select c.relname::text as name, array_agg(p.name order by p.ord) as privileges
     from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join unnest(array['USAGE', 'SELECT', 'UPDATE']) with ordinality as p(name, ord)
     where ${OUR_SCHEMAS} and c.relkind = 'S' and has_sequence_privilege(c.oid, p.name) group by 1`,
  );
  const schemas = await c.query<{ name: string }>(`select n.nspname::text as name from pg_namespace n where ${OUR_SCHEMAS} and n.nspname <> 'public' and has_schema_privilege(n.oid, 'USAGE') order by 1`);
  const byName = (rows: { name: string; privileges: string[] }[]) => Object.fromEntries(rows.map((r) => [r.name, r.privileges]).sort());
  return { tables: byName(tables.rows), sequences: byName(sequences.rows), schemas: schemas.rows.map((r) => r.name) };
}

/** 파티션 조각에 바로 준 권한. 앱은 부모 표로만 읽고 쓰므로 하나도 없어야 한다(기본 권한으로 한 번에 주면 여기서 드러난다) */
export async function partitionPrivileges(c: pg.Client): Promise<{ partitions: number; granted: string[] }> {
  const { rows } = await c.query<{ name: string; granted: boolean }>(
    `select c.relname::text as name, has_table_privilege(c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') as granted from pg_class c where c.relispartition and c.relkind in ('r', 'p') order by 1`,
  );
  return { partitions: rows.length, granted: rows.filter((r) => r.granted).map((r) => r.name) };
}

/** 이 DB의 표·보기 이름 모두(파티션 조각을 뺀다) */
export async function tableNames(admin: pg.Client): Promise<string[]> {
  const { rows } = await admin.query<{ name: string }>(
    `select case when n.nspname = 'public' then c.relname::text else n.nspname || '.' || c.relname end as name
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${OUR_SCHEMAS} and c.relkind in ('r', 'p', 'v', 'm') and not c.relispartition`,
  );
  return rows.map((r) => r.name).sort();
}

export interface AppLoginFacts {
  super: boolean;
  bypassRls: boolean;
  createRole: boolean;
  /** 표 주인의 권한을 물려받는가 */
  ownsOutbox: boolean;
  groups: string[];
}

/** 앱 로그인이 어떤 힘을 가졌는지 그 로그인으로 붙어 읽는다(접속 주소를 잘못 만들어 슈퍼유저로 붙은 것도 드러난다) */
export async function appLoginFacts(app: pg.Client): Promise<AppLoginFacts> {
  const { rows } = await app.query<AppLoginFacts>(
    `select r.rolsuper as super, r.rolbypassrls as "bypassRls", r.rolcreaterole as "createRole",
            pg_has_role(current_user, (select relowner from pg_class where oid = 'public.outbox'::regclass), 'USAGE') as "ownsOutbox",
            array(select g.rolname::text from pg_auth_members m join pg_roles g on g.oid = m.roleid where m.member = r.oid order by 1) as groups
     from pg_roles r where r.rolname = current_user and current_user = session_user`,
  );
  if (!rows[0]) throw new Error('연결의 로그인과 지금 역할이 다르다');
  return rows[0];
}

export const expectedAppLogin = (db: string): AppLoginFacts => ({ super: false, bypassRls: false, createRole: false, ownsOutbox: false, groups: [`${db}_app`] });

// ---- db/roles.sql에 적힌 것 ----

const bare = (name: string) => name.trim().replaceAll('"', '').replace(/^public\./, '');
const order = (privilege: string) => TABLE_PRIVILEGES.findIndex((p) => privilege.startsWith(p));

/** 그 역할에 주는 GRANT 문장들의 합. 표·칸·시퀀스·스키마만 읽는다. 모르는 꼴(ALL, ON ALL TABLES 등)은 던진다(읽지 못한 것을 없는 것으로 세지 않는다) */
export function grantsIn(rolesSql: string, role: string): Privileges {
  const tables = new Map<string, Map<string, Set<string> | 'table'>>();
  const sequences: Record<string, string[]> = {};
  const schemas: string[] = [];
  const body = rolesSql.replace(/--[^\n]*/g, '').replace(/\$\$[\s\S]*?\$\$/g, '');
  for (const statement of body.split(';')) {
    const m = /^\s*grant\s+([\s\S]+?)\s+on\s+(?:(table|sequence|schema|function|all)\s+)?([\s\S]+?)\s+to\s+([\s\S]+?)\s*$/i.exec(statement);
    if (!m || !m[4]!.split(',').some((to) => bare(to) === role)) continue;
    const [, privileges, kind = 'table', objects] = m as unknown as [string, string, string | undefined, string];
    if (/^function$/i.test(kind)) continue;
    const given = [...privileges.matchAll(/([a-z]+)\s*(?:\(([^)]*)\))?/gi)].map((p) => ({ name: p[1]!.toUpperCase(), columns: p[2]?.split(',').map(bare) }));
    if (/^all$/i.test(kind) || given.some((g) => !([...TABLE_PRIVILEGES, 'USAGE'] as string[]).includes(g.name))) throw new Error(`읽을 수 없는 GRANT다: ${statement.trim()}`);
    if (/^sequence$/i.test(kind)) for (const o of objects.split(',')) sequences[bare(o)] = given.map((g) => g.name);
    else if (/^schema$/i.test(kind)) schemas.push(...objects.split(',').map(bare));
    else
      for (const o of objects.split(',')) {
        const t = tables.get(bare(o)) ?? new Map<string, Set<string> | 'table'>();
        tables.set(bare(o), t);
        for (const { name, columns } of given) {
          const had = t.get(name);
          if (had === 'table') continue;
          t.set(name, columns ? new Set([...(had ?? []), ...columns]) : 'table');
        }
      }
  }
  const listed = [...tables].map(([name, t]): [string, string[]] => [name, [...t].map(([p, c]) => (c === 'table' ? p : `${p}(${[...c].sort().join(',')})`)).sort((a, b) => order(a) - order(b))]);
  return { tables: Object.fromEntries(listed.sort(([a], [b]) => (a < b ? -1 : 1))), sequences, schemas: schemas.sort() };
}

/** '앱이 쓰지 않는 표' 줄의 이름들. 꼴은 `-- 앱이 쓰지 않는 표: 이름(까닭), 이름(까닭)`이다 */
export const unusedIn = (rolesSql: string): string[] => [...rolesSql.matchAll(/^-- 앱이 쓰지 않는 표:(.*)$/gm)].flatMap((m) => [...m[1]!.matchAll(/([a-z0-9_.]+)\([^)]+\)/g)].map((e) => e[1]!)).sort();

// ---- 해 보는 일 ----

/** 앱 로그인이 하면 안 되는 일의 SQLSTATE */
export async function appRefusals(app: pg.Client, owner: Login): Promise<Record<string, string>> {
  return {
    'Outbox 비우기': await sqlstate(app, 'truncate public.outbox'),
    '표 만들기': await sqlstate(app, 'create table public.fag_table (id int)'),
    '표 고치기': await sqlstate(app, 'alter table public.outbox add column fag int'),
    '실행기 기록 읽기': await sqlstate(app, 'select 1 from public.peaket_migration limit 1'),
    '주인 역할로 바꾸기': await sqlstate(app, `set role "${owner.user}"`),
  };
}
export const EXPECTED_APP_REFUSALS: Record<string, string> = { 'Outbox 비우기': '42501', '표 만들기': '42501', '표 고치기': '42501', '실행기 기록 읽기': '42501', '주인 역할로 바꾸기': '42501' };

/** 일이 도는 동안 다른 연결이 같은 읽기를 되풀이한 결과(서로 다른 SQLSTATE)와 횟수 */
export async function readWhile(c: pg.Client, text: string, work: () => Promise<unknown>): Promise<{ answers: string[]; reads: number }> {
  const answers = new Set<string>();
  let reads = 0;
  let running = true;
  const done = work().finally(() => {
    running = false;
  });
  while (running) {
    answers.add(await sqlstate(c, text));
    reads += 1;
  }
  await done;
  return { answers: [...answers].sort(), reads };
}

/**
 * 로컬 데모 꼴의 DB: 앱 역할 자신이 로그인이고 DB와 표의 주인이다(tools/local/demo-objects.mjs demoDatabaseInitSql).
 * 마이그레이션을 두 번 돌린 뒤 주인이 네 동사를 모두 가진 표와 그렇지 못한 표를 나눠 돌려준다. 서버의 앱 역할을 로그인으로 바꾸므로 마지막에 부른다
 */
export async function ownedByApp(o: { adminUrl: string; db: string; migrate: (url: string) => Promise<unknown> }): Promise<{ full: number; lacking: string[]; outbox: string }> {
  const app: Login = { user: `${o.db}_app`, password: 'fag-demo-login' };
  await withClient(o.adminUrl, async (c) => {
    await c.query(`alter role "${app.user}" login createrole password '${app.password}'`);
    await c.query(`create database fag_demo owner "${app.user}"`);
  });
  const url = urlOf(o.adminUrl, 'fag_demo', app);
  await o.migrate(url);
  await o.migrate(url);
  return withClient(url, async (c) => {
    const { tables } = await privilegesOf(c);
    const names = await tableNames(c);
    const lacking = names.filter((n) => !['SELECT', 'INSERT', 'UPDATE', 'DELETE'].every((p) => tables[n]?.includes(p)));
    return { full: names.length - lacking.length, lacking, outbox: await sqlstate(c, 'select 1 from public.outbox limit 1') };
  });
}
