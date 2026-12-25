// 앱 역할의 표 권한 정적 검사의 시험(F-09-2, BAS-060, 계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.3·§4 ①②).
// `node tools/ci/app-role-grants.mjs check [--root <저장소 뿌리>]`은 DB 없이 네 서비스(identity·payment·purchase·ticket)의 마이그레이션·`src/`·`db/roles.sql`을 견준다.
// 끝 코드 0 같음, 1 위반(표·동사·소스 자리를 적는다), 2 파일·인자 오류. 표준 출력에 서비스마다 `<서비스>-svc: 표 N개`를 적는다(0개를 보고 통과하지 않게).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = join(ROOT, 'tools', 'ci', 'app-role-grants.mjs');
const SERVICES = ['identity', 'payment', 'purchase', 'ticket'];

const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, out: r.stdout ?? '', all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
/** 검사가 적은 서비스마다 본 표의 수 */
const countsOf = (out) => Object.fromEntries([...out.matchAll(/^([a-z]+)-svc: 표 (\d+)개/gm)].map((m) => [m[1], Number(m[2])]));

// ---- ① 실제 저장소 ----

/** 마이그레이션을 차례로 읽어 남는 표·보기를 센다. 검사 스크립트와 따로 짠 셈이다(함수 몸통과 주석은 뺀다). 실행기의 기록 표 하나를 더한다 */
function remainingTables(service) {
  const dir = join(ROOT, 'services', `${service}-svc`, 'migrations');
  const left = new Set(['peaket_migration']);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8').replace(/--(?!> )[^\n]*/g, '').replace(/\$\$[\s\S]*?\$\$/g, '');
    for (const statement of sql.split(/;|--> statement-breakpoint/)) {
      const words = statement.trim().replaceAll('"', '').replace(/\bpublic\./g, '').split(/[\s(]+/);
      const head = words.slice(0, 2).join(' ').toUpperCase();
      const name = words.slice(2).find((w) => !/^(if|not|exists)$/i.test(w));
      if (head === 'CREATE TABLE' && !/^\s*\S+\s+\S+\s+(if not exists\s+)?\S+\s+partition\s+of\b/i.test(statement.trim())) left.add(name);
      if (head === 'CREATE VIEW') left.add(name);
      if (head === 'DROP TABLE' || head === 'DROP VIEW') left.delete(name);
      const renamed = /^alter\s+table\s+(\S+)\s+rename\s+to\s+(\S+)$/i.exec(words.join(' ').trim());
      const attached = /^alter\s+table\s+\S+\s+attach\s+partition\s+(\S+)\s/i.exec(words.join(' ').trim());
      if (attached) left.delete(attached[1]);
      if (renamed) {
        left.delete(renamed[1]);
        left.add(renamed[2]);
      }
    }
  }
  return left;
}

describe('BAS-060 FAG ① 실제 저장소', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ① 네 서비스의 앱 역할 권한이 마이그레이션·소스와 맞고, 본 표의 수가 따로 센 수와 같다', () => {
    const r = run('check');
    assert.equal(r.status, 0, r.all);
    const expected = Object.fromEntries(SERVICES.map((s) => [s, remainingTables(s).size]));
    for (const s of SERVICES) assert.ok(expected[s] > 20, `${s}: 따로 센 표가 ${expected[s]}개뿐이다`);
    assert.deepEqual(countsOf(r.out), expected);
  });

  test('BAS-060 FAG ① CI의 마이그레이션 검사가 이 검사를 부른다', () => {
    const steps = readFileSync(join(ROOT, '.github', 'workflows', 'migration-check.yml'), 'utf8');
    assert.match(steps, /^\s*(?:- )?run: node tools\/ci\/app-role-grants\.mjs check$/m);
  });
});

// ---- ② 작은 가짜 저장소 ----

const SCHEMA = `import { pgTable, text } from 'drizzle-orm/pg-core';
// 여러 줄에 걸친 정의
export const seat = pgTable(
  'seat',
  { id: text('id') },
  (t) => [t.id],
);
export const gateNote = pgTable('gate_note', { id: text('id') });
`;
const STORE = `import { writeOutbox } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { gateNote, seat } from './schema.js';
// 옛 문장: tx.delete(seat).where(true); sql\`delete from seat\`
/* tx.update(gateNote).set({ id: 'y' }); sql\`update gate_note set id = 'y'\` */
export class Store {
  constructor(private readonly database) {}
  read() {
    return this.database.db.select().from(seat);
  }
  add(tx, clock) {
    return tx.insert(seat).values({ id: 'a' }).then(() => writeOutbox(tx, clock, []));
  }
  note() {
    return this.database.db.execute(sql\`insert into \${gateNote} (id) values ('n')\`);
  }
}
`;
const roles = (service, { head = '', guard = true, grants, unused = 'peaket_migration(마이그레이션 실행기)' }) => `-- ${service} DB 역할. GRANT ALL ON ALL TABLES나 ALTER DEFAULT PRIVILEGES는 쓰지 않는다(주석은 권한이 아니다).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${service}_app') THEN CREATE ROLE "${service}_app" NOLOGIN; END IF; END $$;
GRANT SELECT ON outbox TO "${service}_outbox_relay";
GRANT MAINTAIN, DELETE ON "seat" TO "${service}_maintenance";
${head}
${
  guard
    ? `DO $$ BEGIN
  IF NOT pg_has_role('${service}_app', (SELECT relowner FROM pg_class WHERE oid = 'public.outbox'::regclass), 'USAGE') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${service}_app";
  END IF;
END $$;`
    : `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${service}_app";`
}
${grants.map((g) => `GRANT ${g.replace('@', `"${service}_app";`)}`).join('\n')}
GRANT USAGE ON SEQUENCE "outbox_seq" TO "${service}_app";
-- 앱이 쓰지 않는 표: ${unused}
`;
const GRANTS = ['INSERT ON "gate_note" TO @', 'INSERT ON "outbox" TO @', 'SELECT, INSERT ON "seat" TO @'];
const MIGRATION = `-- CREATE TABLE "only_in_comment" ("id" text);
CREATE SEQUENCE "outbox_seq" AS bigint;--> statement-breakpoint
CREATE TABLE "outbox" ("id" uuid NOT NULL) PARTITION BY RANGE ("id");--> statement-breakpoint
CREATE TABLE "seat_old" (
  "id" text PRIMARY KEY
);--> statement-breakpoint
CREATE TABLE "gate_note" ("id" text);--> statement-breakpoint
CREATE TABLE "temp_copy" ("id" text);
`;
/** 이름을 바꾼 표와 지운 표, 파티션 조각 */
const MIGRATION_2 = `ALTER TABLE "seat_old" RENAME TO "seat";--> statement-breakpoint
DROP TABLE "temp_copy";--> statement-breakpoint
CREATE TABLE "outbox_p20260101" PARTITION OF "outbox" DEFAULT;
`;

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/**
 * 네 서비스가 든 가짜 저장소. 바꾸지 않은 서비스는 모두 규칙을 지킨다
 * @param {string} service 바꿀 서비스
 * @param {{ files?: Record<string, string | null>, grants?: string[], roles?: object }} [change] null이면 그 파일을 만들지 않는다
 */
function repo(service = 'ticket', change = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fag-'));
  made.push(root);
  for (const s of SERVICES) {
    const own = s === service ? change : {};
    const files = {
      'migrations/0000_first.sql': MIGRATION,
      'migrations/0001_rename.sql': MIGRATION_2,
      'src/adapters/schema.ts': SCHEMA,
      'src/adapters/store.ts': STORE,
      'db/roles.sql': roles(s, { grants: own.grants ?? GRANTS, ...own.roles }),
      ...own.files,
    };
    for (const [name, text] of Object.entries(files)) {
      if (text === null) continue;
      const path = join(root, 'services', `${s}-svc`, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
  }
  return root;
}
const check = (service, change) => run('check', '--root', repo(service, change));
/**
 * 끝 코드 1이고, 서비스 이름과 낱말이 모두 든 까닭 줄이 있다. 다른 서비스는 걸리지 않는다.
 * node는 스크립트가 없거나 던져도 1로 끝나므로, 네 서비스를 다 본 줄(표 N개)이 있을 때만 막은 것으로 센다
 */
function assertBlocked(r, service, ...also) {
  const words = [`${service}-svc`, ...also];
  assert.equal(r.status, 1, r.all);
  assert.deepEqual(Object.keys(countsOf(r.out)).sort(), SERVICES, r.all);
  const lines = r.all.split('\n').filter((l) => !/: 표 \d+개/.test(l));
  assert.ok(
    lines.some((l) => words.every((w) => l.includes(w))),
    `'${words.join("', '")}'가 든 줄이 없다:\n${r.all}`,
  );
  const others = SERVICES.filter((s) => s !== service);
  for (const l of lines) assert.ok(!others.some((s) => l.includes(`${s}-svc`)), `다른 서비스가 걸렸다: ${l}`);
}
const store = (body) => ({ 'src/adapters/more.ts': `import { sql } from 'drizzle-orm';\nimport { gateNote, seat } from './schema.js';\nexport const more = async (tx, rows) => {\n${body}\n};\n` });
const withTable = (name) => ({ 'migrations/0002_new.sql': `CREATE TABLE "${name}" ("id" text);\n` });
/** seat의 읽기·넣기 줄을 다른 권한으로 바꾼다 */
const seatGrant = (...lines) => [...GRANTS.filter((g) => !g.includes('"seat"')), ...lines.map((l) => `${l} ON "seat" TO @`)];

describe('BAS-060 FAG ② 가짜 저장소', () => {
  test('BAS-060 FAG ② 규칙을 지킨 저장소는 끝 코드 0이고, 이름 바꾼 표·지운 표·파티션·주석 속 표를 가려 표를 넷 센다(실행기 기록 표 포함)', () => {
    const r = check('ticket', {});
    assert.equal(r.status, 0, r.all);
    assert.deepEqual(countsOf(r.out), { identity: 4, payment: 4, purchase: 4, ticket: 4 });
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ② 새 표를 만들고 권한을 빠뜨리면 막고, 권한이나 앱이 쓰지 않는 표에 적으면 지난다', () => {
    for (const service of SERVICES) assertBlocked(check(service, { files: withTable('new_table') }), service, 'new_table');
    assert.equal(check('ticket', { files: withTable('new_table'), roles: { unused: 'new_table(아직 쓰지 않는다), peaket_migration(마이그레이션 실행기)' } }).status, 0);
    const used = { files: { ...withTable('new_table'), 'src/adapters/new.ts': "export const NEW = 'select id from new_table';\n" }, grants: [...GRANTS, 'SELECT ON "new_table" TO @'] };
    const r = check('ticket', used);
    assert.equal(r.status, 0, r.all);
  });

  test('BAS-060 FAG ② 표는 권한과 앱이 쓰지 않는 표 가운데 꼭 한 곳에 있다: 두 곳에 있거나, 없는 표(바꾸기 전 이름·지운 표)를 적으면 막는다', () => {
    assertBlocked(check('ticket', { roles: { unused: 'peaket_migration(실행기), seat(쓰지 않는다)' } }), 'ticket', 'seat');
    assertBlocked(check('ticket', { grants: [...GRANTS, 'SELECT ON "seat_old" TO @'] }), 'ticket', 'seat_old');
    assertBlocked(check('ticket', { grants: [...GRANTS, 'SELECT ON "temp_copy" TO @'] }), 'ticket', 'temp_copy');
    assertBlocked(check('ticket', { roles: { unused: 'peaket_migration(실행기), no_such(쓰지 않는다)' } }), 'ticket', 'no_such');
    // 실행기의 기록 표도 어느 한 곳에는 있어야 한다
    assertBlocked(check('ticket', { roles: { unused: '없음' } }), 'ticket', 'peaket_migration');
  });

  const missing = {
    'Drizzle 고치기': ['  await tx.update(seat).set({ id: 1 });', 'UPDATE'],
    'Drizzle 지우기(여러 줄)': ['  await tx\n    .delete(seat)\n    .where(true);', 'DELETE'],
    'Drizzle 넣기의 ON CONFLICT DO UPDATE': ['  await tx.insert(seat).values(rows).onConflictDoUpdate({ target: seat.id, set: { id: 1 } });', 'UPDATE'],
    'Drizzle 행 잠금': ["  await tx.select().from(seat).where(true).for('update');", 'UPDATE'],
    '${표}로 쓴 SQL 고치기': ['  await tx.execute(sql`update ${seat} set id = 1`);', 'UPDATE'],
    '${표}로 쓴 SQL 지우기': ['  await tx.execute(sql`delete from ${seat} where id = 1`);', 'DELETE'],
    '글자로 쓴 SQL의 ON CONFLICT DO UPDATE': ['  await tx.execute(sql`insert into seat (id) values (1) on conflict (id) do update set id = excluded.id`);', 'UPDATE'],
    '글자로 쓴 SQL의 FOR UPDATE': ['  await tx.execute(sql`select id from seat where id = 1 for update skip locked`);', 'UPDATE'],
  };
  for (const [name, [body, verb]] of Object.entries(missing)) {
    test(`[ASVS v5.0.0-13.2.2] BAS-060 FAG ② 소스에 있는 문장의 권한이 없으면 표·동사·소스 자리를 적고 막는다: ${name}`, () => {
      assertBlocked(check('ticket', { files: store(body) }), 'ticket', 'seat', verb, 'src/adapters/more.ts');
      const granted = check('ticket', { files: store(body), grants: seatGrant(`SELECT, INSERT, ${verb}`) });
      assert.equal(granted.status, 0, granted.all);
    });
  }

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ② 읽기와 넣기, 조인과 플랫폼의 Outbox 넣기도 소스의 문장으로 센다', () => {
    assertBlocked(check('ticket', { grants: seatGrant('INSERT') }), 'ticket', 'seat', 'SELECT', 'src/adapters/store.ts');
    assertBlocked(check('ticket', { grants: seatGrant('SELECT') }), 'ticket', 'seat', 'INSERT', 'src/adapters/store.ts');
    assertBlocked(check('ticket', { files: store('  await tx.select().from(seat).leftJoin(gateNote, true);') }), 'ticket', 'gate_note', 'SELECT', 'src/adapters/more.ts');
    assertBlocked(check('ticket', { files: store('  await tx.execute(sql`select 1 from seat s join gate_note n on true`);') }), 'ticket', 'gate_note', 'SELECT', 'src/adapters/more.ts');
    // 넣은 행을 돌려받으려면 읽기가 있어야 한다
    assertBlocked(check('ticket', { files: store('  await tx.insert(gateNote).values(rows).returning();') }), 'ticket', 'gate_note', 'SELECT', 'src/adapters/more.ts');
    assertBlocked(check('ticket', { grants: GRANTS.filter((g) => !g.includes('outbox')), roles: { unused: 'peaket_migration(실행기), outbox(릴레이만 읽는다)' } }), 'ticket', 'outbox', 'INSERT', 'src/adapters/store.ts');
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ② 소스에 문장이 없는 권한은 같은 줄의 까닭이 있어야 한다', () => {
    const extra = (tail) => [...GRANTS, `DELETE ON "seat" TO @${tail}`];
    assertBlocked(check('ticket', { grants: extra('') }), 'ticket', 'seat', 'DELETE');
    assertBlocked(check('ticket', { grants: extra(' -- 까닭:') }), 'ticket', 'seat', 'DELETE');
    const r = check('ticket', { grants: extra(' -- 까닭: 트리거 seat_sync') });
    assert.equal(r.status, 0, r.all);
  });

  const forbidden = {
    'GRANT ALL': { grants: [...GRANTS, 'ALL ON "seat" TO @'] },
    'GRANT ALL PRIVILEGES': { grants: [...GRANTS, 'ALL PRIVILEGES ON "seat" TO @'] },
    'ON ALL TABLES': { grants: [...GRANTS, 'SELECT ON ALL TABLES IN SCHEMA public TO @'] },
    'ALTER DEFAULT PRIVILEGES': { roles: { head: 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "ticket_app";' } },
    PUBLIC: { roles: { head: 'GRANT SELECT ON "seat" TO PUBLIC;' } },
    'WITH GRANT OPTION': { roles: { head: 'GRANT SELECT ON "seat" TO "ticket_app" WITH GRANT OPTION;' } },
    TRUNCATE: { grants: [...GRANTS, 'TRUNCATE ON "seat" TO @ -- 까닭: 비운다'] },
    REFERENCES: { grants: [...GRANTS, 'REFERENCES ON "seat" TO @ -- 까닭: 외래 키'] },
    TRIGGER: { grants: [...GRANTS, 'TRIGGER ON "seat" TO @ -- 까닭: 트리거'] },
    '주인 확인 없는 REVOKE': { roles: { guard: false } },
  };
  for (const [name, change] of Object.entries(forbidden)) {
    test(`[ASVS v5.0.0-13.2.2] BAS-060 FAG ② 금지한 꼴을 막는다: ${name}`, () => {
      assertBlocked(check('ticket', change), 'ticket');
    });
  }

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ② 덧붙이기만 하는 order_event에는 까닭이 있어도 고치기·지우기를 주지 못한다', () => {
    const files = { ...withTable('order_event'), 'src/adapters/event.ts': "export const ADD = 'insert into order_event (id) values (1)';\n" };
    const grants = [...GRANTS, 'INSERT ON "order_event" TO @'];
    assert.equal(check('purchase', { files, grants }).status, 0);
    for (const verb of ['UPDATE', 'DELETE']) assertBlocked(check('purchase', { files, grants: [...grants, `${verb} ON "order_event" TO @ -- 까닭: 고친다`] }), 'purchase', 'order_event', verb);
  });

  test('BAS-060 FAG ② 서비스 소스의 DDL을 막는다(통합 시험이 DDL만 슈퍼유저로 돌리는 것이 서비스 코드를 덮지 않게)', () => {
    assertBlocked(check('ticket', { files: store('  await tx.execute(sql`create table if not exists extra (id text)`);') }), 'ticket', 'src/adapters/more.ts');
    assertBlocked(check('ticket', { files: store('  await tx.execute(sql`truncate seat`);') }), 'ticket', 'src/adapters/more.ts');
  });

  test('BAS-060 FAG ② 파일이 없거나 명령이 틀리면 끝 코드 2이고 통과로 세지 않는다', () => {
    assert.equal(run('check', '--root', repo('ticket', { files: { 'db/roles.sql': null } })).status, 2);
    assert.equal(run('check', '--root', repo('payment', { files: { 'migrations/0000_first.sql': null, 'migrations/0001_rename.sql': null } })).status, 2);
    assert.equal(run('check', '--root', repo('identity', { files: { 'src/adapters/schema.ts': null, 'src/adapters/store.ts': null } })).status, 2);
    assert.equal(run('check', '--root', join(ROOT, 'no-such-folder')).status, 2);
    assert.equal(run('nope').status, 2);
    assert.equal(run().status, 2);
  });
});
