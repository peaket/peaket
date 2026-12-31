// 마이그레이션 검사 도구 계약 시험(D-T8·D-T9·D-T44 ⑤, F-09-2 계획 §5·§6).
// 실제 저장소 파일(차트·서비스 스크립트·워크플로·역할 SQL)을 보는 시험과, 임시 폴더의 마이그레이션 묶음으로
// 검사기 규칙을 보는 시험을 나눈다. 검사기 자체가 없으면 뒤쪽은 실행되지 않고, 앞쪽은 실제 파일이 없어 실패한다.
// Docker·실제 PostgreSQL은 쓰지 않는다. Squawk는 가짜 실행 파일로 바꿔 인자·출력 해석만 본다.
// 실행(저장소 뿌리): node --test tools/ci/migration-check.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(REPO, 'tools', 'ci', 'migration-check.mjs');
const dirs = [];

function temp(files) {
  const root = mkdtempSync(join(tmpdir(), 'peaket-migration-check-'));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body, 'utf8');
  }
  return root;
}

/** 마이그레이션 파일을 core-svc/migrations에 두고, drizzle 저널(meta/_journal.json)을 파일 이름 순서로 맞춰 둔다 */
function migrationRoot(files) {
  const all = {};
  for (const [name, sql] of Object.entries(files)) all[`services/core-svc/migrations/${name}`] = sql;
  const names = Object.keys(files).sort();
  all['services/core-svc/migrations/meta/_journal.json'] = JSON.stringify({
    version: '7',
    dialect: 'postgresql',
    entries: names.map((name, idx) => ({ idx, tag: name.replace(/\.sql$/, '') })),
  });
  return temp(all);
}

function runNode(script, args, options = {}) {
  // CI의 main 푸시에서는 GITHUB_REF가 refs/heads/main이고, 검사기는 그때 --base 대신 origin/develop을 기준으로 삼는다.
  // 물려받으면 시험이 준 기준을 보지 않으므로 지운다. 필요한 시험만 options.env로 넣는다
  const { GITHUB_REF: _inherited, ...inherited } = process.env;
  const env = { ...inherited, ...(options.env ?? {}) };
  for (const name of options.dropEnv ?? []) delete env[name];
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: options.cwd ?? REPO,
    encoding: 'utf8',
    env,
    timeout: 30_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

function run(args, options = {}) {
  return runNode(CLI, args, options);
}

function fakeSquawk(body) {
  return temp({ 'fake-squawk.mjs': body });
}

test.after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test('D-T9 첫 줄 표시가 있는 트랜잭션 밖 파일과 정상 journal은 통과한다', () => {
  const root = migrationRoot({
    '0000_a.sql': 'CREATE TABLE a (id int);',
    '0001_index.sql': '-- peaket:no-transaction\nCREATE INDEX CONCURRENTLY a_idx ON a (id);',
  });
  const result = run(['check', '--root', root]);
  assert.equal(result.status, 0, result.stderr);
});

test('D-T9 표시가 첫 줄이 아니면 막는다', () => {
  const root = migrationRoot({
    '0000_a.sql': '-- 설명\n-- peaket:no-transaction\nCREATE INDEX CONCURRENTLY a_idx ON a (id);',
  });
  const result = run(['check', '--root', root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /no-transaction|첫 줄/);
});

test('D-T9 표시 없는 파일의 CREATE INDEX CONCURRENTLY를 막는다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE INDEX CONCURRENTLY a_idx ON a (id);' });
  const result = run(['check', '--root', root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /CONCURRENTLY|no-transaction/);
});

// FIXTI ⑤: `CREATE UNIQUE INDEX CONCURRENTLY`도 트랜잭션 밖에서만 돌 수 있다. 검사기가 UNIQUE 갈래를 놓치면
// 표시 없는 파일이 통과해 실제 마이그레이션이 트랜잭션 안에서 실패한다(0063·0064가 UNIQUE 동시 색인을 쓴다).
test('FIXTI ⑤ 표시 없는 CREATE UNIQUE INDEX CONCURRENTLY를 막고, 표시가 첫 줄이면 통과하며 DROP INDEX CONCURRENTLY는 계속 막는다', () => {
  const missing = migrationRoot({ '0000_a.sql': 'CREATE UNIQUE INDEX CONCURRENTLY a_idx ON a (id);' });
  const blocked = run(['check', '--root', missing]);
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr);
  assert.match(blocked.stdout + blocked.stderr, /CONCURRENTLY|no-transaction/);

  const marked = migrationRoot({ '0000_a.sql': '-- peaket:no-transaction\nCREATE UNIQUE INDEX CONCURRENTLY a_idx ON a (id);' });
  const ok = run(['check', '--root', marked]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  const drop = migrationRoot({ '0000_a.sql': 'DROP INDEX CONCURRENTLY a_idx;' });
  const dropped = run(['check', '--root', drop]);
  assert.equal(dropped.status, 1, dropped.stdout + dropped.stderr);
  assert.match(dropped.stdout + dropped.stderr, /CONCURRENTLY|no-transaction/);
});

test('D-T9 표시 파일 안의 BEGIN·COMMIT을 막는다', () => {
  const root = migrationRoot({
    '0000_a.sql': '-- peaket:no-transaction\nBEGIN;\nCREATE INDEX CONCURRENTLY a_idx ON a (id);\nCOMMIT;',
  });
  const result = run(['check', '--root', root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /BEGIN|COMMIT/);
});

test('D-T9 journal과 파일 이름이 다르면 막는다', () => {
  const root = temp({
    'services/core-svc/migrations/0000_a.sql': 'CREATE TABLE a (id int);',
    'services/core-svc/migrations/meta/_journal.json': JSON.stringify({ version: '7', entries: [{ idx: 0, tag: '0001_other' }] }),
  });
  const result = run(['check', '--root', root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /journal/);
});

test('D-T9 같은 번호의 파일 둘은 막는다', () => {
  const root = temp({
    'services/core-svc/migrations/0000_a.sql': 'CREATE TABLE a (id int);',
    'services/core-svc/migrations/0000_b.sql': 'CREATE TABLE b (id int);',
  });
  const result = run(['check', '--root', root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /번호|DUPLICATE/);
});

test('D-T8 DROP COLUMN·RENAME COLUMN·SET NOT NULL·TYPE·NOT VALID 없는 제약은 N-1 비호환이라 막는다', () => {
  for (const [sql, pattern] of [
    ['ALTER TABLE account DROP COLUMN nickname;', /DROP COLUMN|N-1/],
    ['ALTER TABLE account RENAME COLUMN nickname TO display_name;', /RENAME COLUMN|N-1/],
    ['ALTER TABLE account ALTER COLUMN email SET NOT NULL;', /SET NOT NULL|N-1/],
    ['ALTER TABLE account ALTER COLUMN email TYPE varchar(10);', /ALTER COLUMN|TYPE|N-1/],
    ["ALTER TABLE account ADD CONSTRAINT account_email_check CHECK (email <> '');", /ADD CONSTRAINT|NOT VALID|N-1/],
  ]) {
    const root = migrationRoot({ '0000_change.sql': sql });
    const result = run(['n1', '--root', root, '--files', 'services/core-svc/migrations/0000_change.sql']);
    assert.equal(result.status, 1, `${sql}\n${result.stderr}`);
    assert.match(result.stdout + result.stderr, pattern);
  }
});

test('D-T8 NOT NULL DEFAULT 추가와 NOT VALID 제약은 통과한다', () => {
  const root = migrationRoot({
    '0000_expand.sql': [
      'ALTER TABLE account ADD COLUMN nickname text NOT NULL DEFAULT \'\';',
      'ALTER TABLE account ADD CONSTRAINT account_email_check CHECK (email <> \'\') NOT VALID;',
    ].join('\n'),
  });
  const result = run(['n1', '--root', root, '--files', 'services/core-svc/migrations/0000_expand.sql']);
  assert.equal(result.status, 0, result.stderr);
});

test('D-T8 같은 파일에서 막 만든 표의 제약은 통과하고, 이미 있던 표의 제약은 여전히 막는다', () => {
  const check = (table) => {
    const root = migrationRoot({ '0000_expand.sql': `CREATE TABLE "invitation" ("id" uuid PRIMARY KEY);\nALTER TABLE "${table}" ADD CONSTRAINT "fk" FOREIGN KEY ("id") REFERENCES "public"."seat"("id");` });
    return run(['n1', '--root', root, '--files', 'services/core-svc/migrations/0000_expand.sql']).status;
  };
  assert.equal(check('invitation'), 0);
  assert.equal(check('account'), 1);
});

// 되돌리기 하한(docs/devops.md §7.1 5·§7.2 '되돌리기 하한'·§7.3, ADR-0467 결정 3·4). 실행기 쪽 규칙은 packages/platform/test/migrations.test.ts의 D-T55 ④다.
const FLOOR = '-- peaket:rollback-floor';

test('D-T55 ④ 하한 없는 지우기는 막고 함수 본문의 DROP TABLE은 막지 않는다', () => {
  const file = 'services/core-svc/migrations/0001_change.sql';
  const n1 = (sql) => run(['n1', '--root', migrationRoot({ '0000_base.sql': 'CREATE TABLE a (id int);', '0001_change.sql': sql }), '--files', file]);
  const body = (tag, sql) => `CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS ${tag}\nBEGIN\n  ${sql}\nEND\n${tag};`;
  for (const sql of [
    'DROP TABLE a;',
    'DROP VIEW IF EXISTS v;',
    'drop materialized\n  view mv;',
    'DROP FUNCTION f(int);',
    'ALTER TABLE a RENAME TO a_old;',
    // 본문을 빼다가 본문과 본문 사이의 문장까지 빼면 안 된다
    `${body('$$', 'PERFORM 1;')}\nDROP TABLE a;\n${body('$$', 'PERFORM 2;')}`,
    `${body('$fn$', 'PERFORM 1;')}\nALTER TABLE a RENAME TO b;\n${body('$fn$', 'PERFORM 2;')}`,
    // 함수 본문은 나중에 부를 때 돌지만 DO 블록은 마이그레이션 때 바로 돈다
    'DO $$ BEGIN DROP TABLE a; END $$;',
    'DO LANGUAGE plpgsql $x$ BEGIN ALTER TABLE a RENAME TO b; END $x$;',
    `${body('$$', "EXECUTE format('DROP TABLE %I', 'a');")}\nDO $$ BEGIN DROP VIEW v; END $$;`,
    `DO $fn$ BEGIN DROP TABLE a; END $fn$;\n${body('$fn$', 'PERFORM 1;')}`,
  ]) {
    const blocked = n1(sql);
    assert.equal(blocked.status, 1, `하한이 없는데 막지 않았다: ${sql}`);
    assert.ok(blocked.stderr.includes(file), `어느 파일인지 적지 않았다: ${blocked.stderr}`);
    for (const floor of ['0000_base.sql', '0001_change.sql']) {
      const allowed = n1(`-- 옛 것을 지운다\n${FLOOR} ${floor}\n${sql}`);
      assert.equal(allowed.status, 0, `하한 ${floor}을 적었는데 막았다: ${sql}\n${allowed.stderr}`);
    }
    // 주석에 이름만 적은 것은 하한이 아니다
    assert.equal(n1(`-- 하한은 0000_base.sql이다\n${sql}`).status, 1, sql);
  }
  for (const sql of [
    '-- DROP TABLE a; 는 다음 출시에서 한다\nALTER TABLE a ADD COLUMN n int; -- RENAME TO b 하지 않음',
    body('$$', "EXECUTE format('DROP TABLE %I', 'a');"),
    body('$fn$', 'DROP TABLE a;'),
    'DO $$ BEGIN CREATE TABLE b (id int); END $$;',
    'CREATE TABLE b (id int);',
  ]) {
    const result = n1(sql);
    assert.equal(result.status, 0, `${sql}\n${result.stderr}`);
  }
  // 기존 네 규칙은 하한이 있어도 그대로 막는다
  const column = n1(`${FLOOR} 0000_base.sql\nALTER TABLE a DROP COLUMN id;`);
  assert.equal(column.status, 1);
  assert.match(column.stderr, /DROP COLUMN/);

  // 실제 파티션 함수 파일 여섯은 본문 안에서만 표를 지운다
  const real = ['core-svc/migrations/0082', 'identity-svc/migrations/0045', 'ops-svc/migrations/0068', 'payment-svc/migrations/0043', 'purchase-svc/migrations/0050', 'ticket-svc/migrations/0026'].map(
    (path) => `services/${path}_partition_maintenance_functions.sql`,
  );
  for (const path of real) assert.match(readFileSync(join(REPO, path), 'utf8'), /DROP TABLE/, `${path}: 이 시험이 볼 본문이 있다`);
  const ok = run(['n1', '--files', real.join(',')]);
  assert.equal(ok.status, 0, ok.stderr);
});

test('D-T55 ④ 하한 표시의 값과 자리가 틀리면 check가 막는다', () => {
  const check = (sql) =>
    run(['check', '--root', migrationRoot({ '0000_a.sql': 'CREATE TABLE a (id int);', '0001_b.sql': 'CREATE TABLE b (id int);', '0002_drop.sql': sql, '0003_c.sql': 'CREATE TABLE c (id int);' })]);
  const drop = 'DROP TABLE a;';
  for (const [what, sql] of [
    ['값이 없음', `${FLOOR}\n${drop}`],
    ['폴더에 없는 이름', `${FLOOR} 0001_other.sql\n${drop}`],
    ['자기보다 뒤 이름', `${FLOOR} 0003_c.sql\n${drop}`],
    ['두 줄', `${FLOOR} 0000_a.sql\n${FLOOR} 0001_b.sql\n${drop}`],
    ['SQL 아래의 표시', `${drop}\n${FLOOR} 0001_b.sql\n`],
    ['트랜잭션 밖 파일의 표시', `-- peaket:no-transaction\n${FLOOR} 0001_b.sql\nDROP INDEX CONCURRENTLY a_idx;`],
  ]) {
    const result = check(sql);
    assert.equal(result.status, 1, `${what}: 막지 않았다`);
    assert.ok(result.stderr.includes('services/core-svc/migrations/0002_drop.sql'), `${what}: ${result.stderr}`);
  }
  for (const [what, sql] of [
    ['첫 줄', `${FLOOR} 0001_b.sql\n${drop}`],
    ['둘째 줄', `-- 옛 표를 지운다\n${FLOOR} 0001_b.sql\n${drop}`],
    ['빈 줄 뒤', `-- 옛 표를 지운다\n\n${FLOOR} 0000_a.sql\n${drop}`],
    ['자기 이름', `${FLOOR} 0002_drop.sql\n${drop}`],
    ['표시 없음', 'CREATE TABLE d (id int);'],
  ]) {
    const result = check(sql);
    assert.equal(result.status, 0, `${what}: ${result.stderr}`);
  }
});

test('Squawk는 --files로 받은 파일만 부르고 위반이면 막는다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE TABLE a (id int);' });
  const log = join(root, 'squawk-args.txt');
  const fake = fakeSquawk(`
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(log)}, process.argv.slice(2).join('\\n'), 'utf8');
console.error('0000_a.sql:1: prefer-text-field: 위험 패턴');
process.exit(1);
`);
  const result = run(['squawk', '--root', root, '--files', 'services/core-svc/migrations/0000_a.sql', '--squawk', join(fake, 'fake-squawk.mjs')], {
    env: { PEAKET_SQUAWK: join(fake, 'fake-squawk.mjs') },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /prefer-text-field/);
  const args = readFileSync(log, 'utf8');
  assert.match(args, /0000_a\.sql/);
});

// F092M ①(RV092-09): 기존 시험은 git 저장소가 아닌 임시 폴더에서 `--base HEAD`를 써서 `changedSqlFiles`가 실패하고
// 전체 SQL로 물러섰다. 그래서 '바뀐 파일만 고르는가'를 보지 못했다. 실제 저장소에서 기준 커밋 뒤에 더한 SQL 하나만
// 가짜 Squawk가 받는지 보고, 기준이 HEAD면 한 개도 부르지 않는지 본다(docs/devops.md §7.3, 계획 F-09-2 §3.1).
test('F092M ① Squawk --base는 실제 git 저장소에서 기준 뒤에 바뀐 SQL만 부른다', () => {
  const { root, first, head } = gitRepo();
  const log = join(root, 'squawk-changed-args.txt');
  const fake = fakeSquawk(`
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(log)}, process.argv.slice(2).join('\\n'), 'utf8');
`);
  const changed = run(['squawk', '--root', root, '--base', first, '--squawk', join(fake, 'fake-squawk.mjs')], {
    env: { PEAKET_SQUAWK: join(fake, 'fake-squawk.mjs') },
  });
  assert.equal(changed.status, 0, changed.stdout + changed.stderr);
  const args = readFileSync(log, 'utf8').split('\n').map((row) => row.trim()).filter((row) => row.endsWith('.sql'));
  assert.deepEqual(args, ['services/core-svc/migrations/0002_c.sql'], '기준 뒤에 더한 SQL 하나만 Squawk에 넘긴다');

  const sameLog = join(root, 'squawk-same-args.txt');
  const sameFake = fakeSquawk(`
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(sameLog)}, process.argv.slice(2).join('\\n'), 'utf8');
`);
  const same = run(['squawk', '--root', root, '--base', head, '--squawk', join(sameFake, 'fake-squawk.mjs')], {
    env: { PEAKET_SQUAWK: join(sameFake, 'fake-squawk.mjs') },
  });
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.equal(existsSync(sameLog), false, '같은 기준이면 바뀐 SQL이 없어 Squawk를 부르지 않는다');
});

test('Squawk 실행 파일이 없으면 통과로 보지 않는다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE TABLE a (id int);' });
  const empty = temp({ '.keep': '' });
  const result = run(['squawk', '--root', root, '--base', 'HEAD'], {
    env: { PEAKET_SQUAWK: '', PATH: empty, Path: empty },
  });
  assert.equal(result.status, 2, result.stdout + result.stderr);
});

test('Squawk 예외는 파일·규칙·까닭·만료가 맞을 때만 면제한다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE TABLE a (id int);' });
  mkdirSync(join(root, 'tools', 'ci'), { recursive: true });
  writeFileSync(
    join(root, 'tools', 'ci', 'squawk-exceptions.json'),
    JSON.stringify({ 'services/core-svc/migrations/0000_a.sql': { rules: ['prefer-text-field'], reason: '기존 표 확장', expiresAt: '2026-12-31' } }),
    'utf8',
  );
  const fake = fakeSquawk(`
console.error('services/core-svc/migrations/0000_a.sql:1: prefer-text-field: 위험 패턴');
process.exit(1);
`);
  const ok = run(['squawk', '--root', root, '--base', 'HEAD', '--now', '2026-11-27', '--squawk', join(fake, 'fake-squawk.mjs')]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  writeFileSync(
    join(root, 'tools', 'ci', 'squawk-exceptions.json'),
    JSON.stringify({ 'services/core-svc/migrations/0000_a.sql': { rules: ['prefer-text-field'], reason: '기존 표 확장', expiresAt: '2026-11-01' } }),
    'utf8',
  );
  const expired = run(['squawk', '--root', root, '--base', 'HEAD', '--now', '2026-11-27', '--squawk', join(fake, 'fake-squawk.mjs')]);
  assert.equal(expired.status, 1, expired.stdout + expired.stderr);
});

test('Squawk JSON reporter의 rule_name을 읽어 막는다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE INDEX a_idx ON a (id);' });
  const fake = fakeSquawk(`
console.log(JSON.stringify([{ file: 'services/core-svc/migrations/0000_a.sql', line: 1, rule_name: 'require-concurrent-index-creation' }]));
process.exit(1);
`);
  const result = run(['squawk', '--root', root, '--files', 'services/core-svc/migrations/0000_a.sql', '--squawk', join(fake, 'fake-squawk.mjs')]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /require-concurrent-index-creation/);
});

test('Squawk가 위반을 냈는데 결과를 읽지 못하면 통과로 보지 않는다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE TABLE a (id int);' });
  const fake = fakeSquawk(`
console.error('알 수 없는 출력');
process.exit(1);
`);
  const result = run(['squawk', '--root', root, '--files', 'services/core-svc/migrations/0000_a.sql', '--squawk', join(fake, 'fake-squawk.mjs')]);
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /읽지 못했다|Squawk/);
});

test('D-T44 ⑤ 차트의 PreSync 마이그레이션 Job은 DDL 역할 주소만 쓴다', () => {
  const path = join(REPO, 'deploy', 'charts', 'peaket-service', 'templates', 'migration-job.yaml');
  assert.ok(existsSync(path), `차트 마이그레이션 Job이 없다: ${path}`);
  const text = readFileSync(path, 'utf8');
  assert.match(text, /argocd\.argoproj\.io\/hook:\s*PreSync/);
  assert.match(text, /hook-delete-policy:\s*BeforeHookCreation/);
  assert.match(text, /PEAKET_MIGRATION_DATABASE_URL/);
  assert.match(text, /PEAKET_MAINTENANCE_DATABASE_URL/);
  assert.doesNotMatch(text, /PEAKET_DATABASE_URL/);
  assert.doesNotMatch(text, /pgbouncer/i);
  assert.match(text, /scripts\/migrate\.mjs/);
});

test('RV092-06 마이그레이션 Job은 기본 꺼짐이고 DB 서비스 여섯만 켠다', () => {
  const chart = parse(readFileSync(join(REPO, 'deploy', 'charts', 'peaket-service', 'values.yaml'), 'utf8'));
  assert.equal(chart?.migration?.enabled, false, '차트 기본값은 false여야 한다');
  for (const service of ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc']) {
    const values = parse(readFileSync(join(REPO, 'deploy', 'workloads', service, 'values.yaml'), 'utf8'));
    assert.equal(values?.migration?.enabled, true, `${service}만 마이그레이션 Job을 켠다`);
  }
  for (const workload of ['web', 'queue-svc', 'realtime-gw', 'trust-svc']) {
    const values = parse(readFileSync(join(REPO, 'deploy', 'workloads', workload, 'values.yaml'), 'utf8'));
    assert.notEqual(values?.migration?.enabled, true, `${workload}에는 마이그레이션 Job이 붙으면 안 된다`);
  }
  const bundle = parse(readFileSync(join(REPO, 'deploy', 'envs', 'local', 'v1-bundle.yaml'), 'utf8'));
  assert.notEqual(bundle?.migration?.enabled, true, 'v1-bundle에는 마이그레이션 Job이 붙으면 안 된다');
});

// F092M ⑥(RV092-06 잔여): 기존 시험은 환경 값만 보고 템플릿 가드를 보지 않았다. false일 때 Job을 감싸는
// 첫 줄과 마지막 end, 차트 기본값 false, DB 서비스 여섯만 true를 함께 본다(계획 F-09-2 §3.6).
test('F092M ⑥ 차트 migration.enabled가 false면 Job이 렌더되지 않고 DB 서비스 여섯만 true다', () => {
  const templatePath = join(REPO, 'deploy', 'charts', 'peaket-service', 'templates', 'migration-job.yaml');
  assert.ok(existsSync(templatePath), `차트 마이그레이션 Job이 없다: ${templatePath}`);
  const text = readFileSync(templatePath, 'utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  assert.equal(lines[0]?.trim(), '{{- if .Values.migration.enabled }}', '템플릿 첫 줄이 migration.enabled 조건이 아니다');
  const last = [...lines].reverse().find((row) => row.trim() !== '')?.trim();
  assert.equal(last, '{{- end }}', '템플릿 마지막 줄이 if를 닫지 않는다');
  // false일 때는 Job이 렌더되지 않아야 한다. 템플릿 본문은 true일 때만 남는 자리에 있다.
  assert.match(text, /argocd\.argoproj\.io\/hook:\s*PreSync/);
  assert.match(text, /hook-delete-policy:\s*BeforeHookCreation/);
  assert.match(text, /node", "scripts\/migrate\.mjs/);
  assert.match(text, /PEAKET_MIGRATION_DATABASE_URL/);
  assert.match(text, /PEAKET_MAINTENANCE_DATABASE_URL/);
  assert.doesNotMatch(text, /PEAKET_DATABASE_URL/);

  const chart = parse(readFileSync(join(REPO, 'deploy', 'charts', 'peaket-service', 'values.yaml'), 'utf8'));
  assert.equal(chart?.migration?.enabled, false, '차트 기본값은 false여야 한다');
  for (const service of ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc']) {
    const values = parse(readFileSync(join(REPO, 'deploy', 'workloads', service, 'values.yaml'), 'utf8'));
    assert.equal(values?.migration?.enabled, true, `${service}만 마이그레이션 Job을 켠다`);
  }
  for (const workload of ['web', 'queue-svc', 'realtime-gw', 'trust-svc']) {
    const values = parse(readFileSync(join(REPO, 'deploy', 'workloads', workload, 'values.yaml'), 'utf8'));
    assert.notEqual(values?.migration?.enabled, true, `${workload}에는 마이그레이션 Job이 붙으면 안 된다`);
  }
});

test('D-T44 ⑤ 모든 PostgreSQL 서비스 스크립트는 공용 실행기를 부른다', () => {
  const services = ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc'];
  for (const service of services) {
    const path = join(REPO, 'services', service, 'scripts', 'migrate.mjs');
    assert.ok(existsSync(path), `${service} migrate.mjs가 없다`);
    const text = readFileSync(path, 'utf8');
    assert.match(text, /runMigrations/, `${service}: 공용 실행기를 부르지 않는다`);
    assert.doesNotMatch(text, /drizzle-orm\/.*\/migrator/, `${service}: Drizzle migrator를 아직 쓴다`);
    assert.doesNotMatch(text, /query\(['"]BEGIN['"]\)/, `${service}: 자체 BEGIN 루프가 남아 있다`);
    assert.match(text, /PEAKET_MIGRATION_DATABASE_URL/, `${service}: DDL 역할 주소를 읽지 않는다`);
    assert.doesNotMatch(text, /PEAKET_DATABASE_URL/, `${service}: 앱 PgBouncer 주소를 읽는다`);
    const legacy = {
      'core-svc': 'drizzle.__drizzle_migrations',
      'identity-svc': 'drizzle.__drizzle_migrations',
      'ops-svc': 'ops_migration',
      'payment-svc': 'drizzle.__drizzle_migrations',
      'purchase-svc': 'drizzle.__drizzle_migrations',
      'ticket-svc': 'ticket_migration',
    }[service];
    assert.match(text, /legacy/, `${service}: 기존 적용 기록 이관을 넘기지 않는다`);
    assert.match(text, new RegExp(legacy.replace('.', '\\.')), `${service}: ${legacy} 이관을 넘기지 않는다`);
  }
});

// F092M ③의 정적 절반(RV092-11): 실행기는 `afterMigrate(client)`로 그 실행의 연결을 넘긴다. 서비스 훅이
// `createDatabase`로 새 연결을 열면 '같은 연결'이 아니다(docs/data.md §2 '파티션 표 규칙', docs/devops.md §7.2).
// 훅이 받은 client로 Outbox·월 파티션 DDL을 하는지, 새 연결·정비 역할 주소를 쓰지 않는지 본다.
test('F092M ③ 여섯 서비스 scripts/migrate.mjs의 afterMigrate는 받은 client로 파티션 DDL을 하고 새 연결을 열지 않는다', () => {
  const services = ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc'];
  const monthly = { 'core-svc': ['notification_delivery'], 'purchase-svc': ['seat_hold'], 'ticket-svc': ['scan_event', 'scanner_change'] };
  for (const service of services) {
    const text = readFileSync(join(REPO, 'services', service, 'scripts', 'migrate.mjs'), 'utf8').replace(/\r\n/g, '\n');
    const start = text.indexOf('afterMigrate:');
    assert.ok(start >= 0, `${service}: afterMigrate 훅이 없다`);
    const end = text.indexOf('rolesFile:', start);
    assert.ok(end > start, `${service}: afterMigrate 훅의 끝(rolesFile)을 찾지 못했다`);
    const hook = text.slice(start, end);
    assert.match(hook, /afterMigrate:\s*async\s*\(\s*client\s*\)/, `${service}: 훅이 실행기 연결을 받지 않는다`);
    assert.match(hook, /ensureOutboxPartitionsOnClient\s*\(\s*client\b/, `${service}: Outbox 파티션을 받은 client로 만들지 않는다`);
    assert.doesNotMatch(hook, /\bensureOutboxPartitions\s*\(/, `${service}: Database 판 Outbox 함수를 훅에서 부른다`);
    const monthlyCalls = [...hook.matchAll(/ensureMonthlyPartitionsOnClient\s*\(\s*client\b/g)].length;
    assert.equal(monthlyCalls > 0, Boolean(monthly[service]), `${service}: 월 파티션 DDL 호출 유무가 다르다`);
    for (const table of ['notification_delivery', 'seat_hold', 'scan_event', 'scanner_change']) {
      assert.equal(hook.includes(table), monthly[service]?.includes(table) ?? false, `${service}: ${table} 월 파티션을 훅에서 다루는지가 다르다`);
    }
    assert.doesNotMatch(hook, /\bensureMonthlyPartitions\s*\(/, `${service}: Database 판 월 파티션 함수를 훅에서 부른다`);
    assert.doesNotMatch(hook, /createDatabase/, `${service}: 훅이 새 연결을 연다`);
    assert.doesNotMatch(text, /PEAKET_MAINTENANCE_DATABASE_URL/, `${service}: 정비 역할 주소를 읽는다`);
  }
});

test('[ASVS v5.0.0-13.2.2] 서비스별 역할 SQL은 릴레이에 SELECT와 sent_at UPDATE만 준다', () => {
  const services = ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc'];
  for (const service of services) {
    const path = join(REPO, 'services', service, 'db', 'roles.sql');
    assert.ok(existsSync(path), `${service} roles.sql이 없다`);
    const text = readFileSync(path, 'utf8');
    const db = service.replace(/-svc$/, '').replace('-', '_');
    assert.match(text, new RegExp(`${db}_outbox_relay`));
    assert.match(text, /GRANT SELECT ON [^;]*outbox/i);
    assert.match(text, /GRANT UPDATE \(sent_at\) ON [^;]*outbox/i);
    assert.doesNotMatch(text, /GRANT (INSERT|DELETE|UPDATE) ON [^;]*outbox[^;]*TO [^;]*_outbox_relay/i);
    assert.match(text, new RegExp(`GRANT MAINTAIN ON [^;]*TO [^;]*${db}_maintenance`, 'i'));
    assert.match(text, new RegExp(`GRANT DELETE ON [^;]*TO [^;]*${db}_maintenance`, 'i'));
    assert.match(text, /CREATE EXTENSION IF NOT EXISTS pgstattuple/i);
    assert.match(text, /GRANT EXECUTE ON FUNCTION pgstattuple/i);
    if (service === 'purchase-svc') {
      assert.match(text, new RegExp(`REVOKE UPDATE, DELETE ON [^;]*order_event[^;]*FROM [^;]*${db}_app`, 'i'));
    } else {
      assert.doesNotMatch(text, /REVOKE[^;]*order_event/i, `${service}: order_event는 purchase DB에만 있다`);
    }
  }
});

/**
 * pgstattuple 확장 설치와 그 EXECUTE 주기만 권한이 없으면(42501) 건너뛰고 알림을 남긴다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
 * 두 문장이 DO 블록 하나 안에 차례로 있고, 잡는 조건이 insufficient_privilege(또는 SQLSTATE '42501') 하나뿐이며(WHEN OTHERS 같은 넓은 잡기 없음),
 * 그 처리에 RAISE NOTICE가 있는지 본다. 어긴 까닭 목록을 돌려준다(빈 목록이면 맞다). FIX-f092-roles-2026-12-08 시험 리뷰 RV-01
 */
function pgstattupleGuardProblems(sql, maintenance) {
  const text = sql.replace(/--[^\n]*/g, '');
  const DO_BLOCK = /\bDO\s+(\$[A-Za-z_]*\$)([\s\S]*?)\1/gi;
  const problems = [];
  if (/pgstattuple/i.test(text.replace(DO_BLOCK, ''))) problems.push('DO 블록 밖에 pgstattuple 문장이 있다');
  const guarded = [...text.matchAll(DO_BLOCK)].map((m) => m[2]).filter((b) => /pgstattuple/i.test(b));
  if (guarded.length !== 1) return [...problems, `pgstattuple이 든 DO 블록이 ${guarded.length}개다`];
  const block = guarded[0];
  const at = block.search(/\bEXCEPTION\b/i);
  if (at < 0) return [...problems, 'EXCEPTION 절이 없다'];
  const body = block.slice(0, at);
  const handler = block.slice(at);
  const create = body.search(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pgstattuple\b/i);
  const grant = body.search(new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+pgstattuple\\s*\\(\\s*regclass\\s*\\)\\s+TO\\s+"?${maintenance}"?`, 'i'));
  if (create < 0 || grant < 0 || grant < create) problems.push(`블록 본문에 확장 설치 뒤 ${maintenance} EXECUTE 주기가 차례로 있지 않다`);
  const conditions = [...handler.matchAll(/\bWHEN\s+([\s\S]*?)\s+THEN\b/gi)].map((m) => m[1].replace(/\s+/g, ' ').trim());
  if (conditions.length !== 1 || !/^(insufficient_privilege|SQLSTATE '42501')$/i.test(conditions[0])) problems.push(`잡는 조건이 42501 하나가 아니다: ${JSON.stringify(conditions)}`);
  if (!/\bRAISE\s+NOTICE\b/i.test(handler)) problems.push('건너뛸 때 RAISE NOTICE가 없다');
  return problems;
}

test('BAS-060 ④-c 판정 함수 자체: 42501만 잡고 알림을 남기는 블록은 맞고, 넓은 잡기·알림 없음·블록 밖 문장·한 문장 빠짐은 어긋난다', () => {
  const block = (handler) =>
    `DO $$ BEGIN\n  CREATE EXTENSION IF NOT EXISTS pgstattuple;\n  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "x_maintenance";\n${handler}\nEND $$;`;
  assert.deepEqual(pgstattupleGuardProblems(block("EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'skip: %', SQLERRM;"), 'x_maintenance'), []);
  assert.deepEqual(pgstattupleGuardProblems(block("EXCEPTION WHEN SQLSTATE '42501' THEN RAISE NOTICE 'skip';"), 'x_maintenance'), []);
  assert.notDeepEqual(pgstattupleGuardProblems(block('EXCEPTION WHEN OTHERS THEN NULL;'), 'x_maintenance'), []);
  assert.notDeepEqual(pgstattupleGuardProblems(block("EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'skip';"), 'x_maintenance'), []);
  assert.notDeepEqual(pgstattupleGuardProblems(block("EXCEPTION WHEN insufficient_privilege OR undefined_file THEN RAISE NOTICE 'skip';"), 'x_maintenance'), []);
  assert.notDeepEqual(pgstattupleGuardProblems(block("EXCEPTION WHEN insufficient_privilege THEN NULL; WHEN OTHERS THEN RAISE NOTICE 'skip';"), 'x_maintenance'), []);
  assert.notDeepEqual(pgstattupleGuardProblems(block('EXCEPTION WHEN insufficient_privilege THEN NULL;'), 'x_maintenance'), []);
  assert.notDeepEqual(pgstattupleGuardProblems('CREATE EXTENSION IF NOT EXISTS pgstattuple;\nGRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "x_maintenance";', 'x_maintenance'), []);
  assert.notDeepEqual(
    pgstattupleGuardProblems(`${block("EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'skip';")}\nGRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "x_maintenance";`, 'x_maintenance'),
    [],
  );
  assert.notDeepEqual(
    pgstattupleGuardProblems("DO $$ BEGIN\n  CREATE EXTENSION IF NOT EXISTS pgstattuple;\nEXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'skip';\nEND $$;", 'x_maintenance'),
    [],
  );
});

test('[ASVS v5.0.0-13.2.2] BAS-060 ④-c 여섯 서비스 db/roles.sql의 pgstattuple 두 문장은 42501만 잡아 알림을 남기고 건너뛰는 DO 블록 하나 안에 있다(docs/devops.md §7.2)', () => {
  const services = ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc'];
  const found = {};
  for (const service of services) {
    const db = service.replace(/-svc$/, '');
    found[service] = pgstattupleGuardProblems(readFileSync(join(REPO, 'services', service, 'db', 'roles.sql'), 'utf8'), `${db}_maintenance`);
  }
  assert.deepEqual(found, Object.fromEntries(services.map((s) => [s, []])));
});

test('[ASVS v5.0.0-13.2.2] roles 검사는 역할 분리를 어긴 db/roles.sql을 막는다', () => {
  const good = temp({
    'services/core-svc/db/roles.sql': [
      'GRANT SELECT ON outbox TO core_outbox_relay;',
      'GRANT UPDATE (sent_at) ON outbox TO core_outbox_relay;',
      'GRANT MAINTAIN ON core_order TO core_maintenance;',
      'GRANT DELETE ON core_order TO core_maintenance;',
      'CREATE EXTENSION IF NOT EXISTS pgstattuple;',
      'GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO core_maintenance;',
    ].join('\n'),
  });
  const ok = run(['roles', '--root', good]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  const bad = temp({
    'services/core-svc/db/roles.sql': [
      'GRANT UPDATE ON outbox TO core_outbox_relay;',
      'GRANT UPDATE ON order_event TO core_app;',
    ].join('\n'),
  });
  const failed = run(['roles', '--root', bad]);
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout + failed.stderr, /outbox_relay|order_event|roles/i);
});

test('마이그레이션 검사 워크플로가 ci.yml에 연결돼 있다', () => {
  const workflow = join(REPO, '.github', 'workflows', 'migration-check.yml');
  assert.ok(existsSync(workflow), 'migration-check.yml이 없다');
  const text = readFileSync(workflow, 'utf8');
  assert.match(text, /migration-check\.mjs (check|all)/);
  assert.match(text, /migration-check\.mjs squawk/);
  const ci = readFileSync(join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /migration-check/);
});

// ---- D-T8 ⑪~⑮ (F-09-2-t1): develop 푸시에서 검사가 파일 0개를 보는 결함 ----

function migrationWorkflowSteps() {
  const doc = parse(readFileSync(join(REPO, '.github', 'workflows', 'migration-check.yml'), 'utf8'));
  return { doc, steps: doc.jobs.migration.steps };
}

function stepRunning(steps, command) {
  const found = steps.find((step) => typeof step.run === 'string' && step.run.includes(command));
  assert.ok(found, `${command}를 부르는 단계가 없다`);
  return found;
}

test('D-T8 ⑪ migration-check.yml은 workflow_call inputs.base(문자열)를 받는다', () => {
  const { doc } = migrationWorkflowSteps();
  const base = doc.on?.workflow_call?.inputs?.base;
  assert.ok(base, 'on.workflow_call.inputs.base가 없다');
  assert.equal(base.type, 'string');
  assert.notEqual(base.required, true, 'base는 필수가 아니어야 PR 옛 경로가 산다');
});

test('D-T8 ⑫ n1·squawk 단계는 입력 기준을 env로 받아 비면 origin/develop로 물러선다', () => {
  const { steps } = migrationWorkflowSteps();
  for (const command of ['migration-check.mjs n1', 'migration-check.mjs squawk']) {
    const step = stepRunning(steps, command);
    const envNames = Object.entries(step.env ?? {})
      .filter(([, value]) => String(value).includes('inputs.base'))
      .map(([name]) => name);
    assert.ok(envNames.length > 0, `${command} 단계가 env로 inputs.base를 받지 않는다`);
    assert.ok(!step.run.includes('${{'), `${command} 단계 run에 식을 직접 끼웠다(주입 위험)`);
    const baseArg = step.run.match(/--base\s+("[^"]*"|\S+)/);
    assert.ok(baseArg, `${command}에 --base가 없다`);
    assert.ok(
      envNames.some((name) => baseArg[1].includes(`\${${name}`) || baseArg[1].includes(`$${name}`)),
      `${command}의 --base가 입력 기준을 쓰지 않는다: ${baseArg[1]}`,
    );
    assert.match(baseArg[1], /origin\/develop/, '기준이 비면 origin/develop로 물러서야 한다');
  }
});

test('D-T8 ⑬ ci.yml의 migration-check 잡은 node 잡과 같은 식을 with.base로 넘긴다', () => {
  const ci = parse(readFileSync(join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const job = ci.jobs['migration-check'];
  assert.equal(job.uses, './.github/workflows/migration-check.yml');
  assert.equal(job.with?.base, ci.jobs.node.with?.base, 'with.base가 node 잡의 base와 다르다');
  assert.match(String(job.with?.base), /github\.event\.before != '0000000000000000000000000000000000000000'/);
  assert.match(String(job.with?.base), /github\.event_name == 'pull_request' && 'origin\/develop'/);
  assert.match(String(job.with?.base), /origin\/develop/);
});

test('D-T8 ⑬b ci.yml의 base는 첫 푸시 0과 PR에서 origin/develop로 물러선다', () => {
  const ci = parse(readFileSync(join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const base = String(ci.jobs['migration-check'].with?.base);
  assert.match(base, /github\.event\.before != '0000000000000000000000000000000000000000' && github\.event\.before/, '첫 푸시 0은 버린다');
  assert.match(base, /github\.event_name == 'pull_request' && 'origin\/develop'/, 'PR은 개발 기준이다');
  assert.match(base, /\|\| 'origin\/develop'/, '비어 있으면 develop로 물러선다');
  assert.doesNotMatch(base, /github\.head_ref/, '신뢰할 수 없는 head_ref를 식에 쓰지 않는다');
});

// F092M ④(RV092-13): 기존 시험은 ci.yml에 'migration-check' 글자가 있는지만 봐서 주석 한 줄로도 통과했다.
// YAML을 파싱해 필수 검사(ci-summary.needs)와 잡 조건을 보고, changes.mjs를 실제 git fixture에서 돌려
// services 마이그레이션만 바뀐 커밋이 js 범위를 켜는지 본다(계획 F-09-2 §3.4).
test('F092M ④ migration-check는 ci-summary의 필수 검사이고 바뀐 services 마이그레이션에서 돈다', () => {
  const ci = parse(readFileSync(join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8'));
  const summaryNeeds = Array.isArray(ci.jobs['ci-summary']?.needs) ? ci.jobs['ci-summary'].needs : [ci.jobs['ci-summary']?.needs];
  assert.ok(summaryNeeds.includes('migration-check'), `ci-summary.needs에 migration-check가 없다: ${JSON.stringify(summaryNeeds)}`);
  const condition = String(ci.jobs['migration-check']?.if ?? '');
  assert.match(condition, /!\s*cancelled\(\)/, 'migration-check 잡이 cancelled가 아닐 때 돈다는 조건이 없다');
  for (const scope of ['js', 'tools', 'ci']) {
    assert.match(
      condition,
      new RegExp(`needs\\.changes\\.outputs\\.${scope}\\s*==\\s*'true'`),
      `migration-check 잡이 changes.${scope}의 'true'를 보지 않는다(이름만 보면 == 'false'로 뒤집어도 통과한다)`,
    );
  }
  assert.match(
    condition,
    /needs\.changes\.result\s*!=\s*'success'/,
    'changes 잡이 실패해 범위를 고르지 못했을 때 도는 대체 경로가 없다',
  );
  assert.match(String(ci.jobs['ci-summary']?.if ?? ''), /always\(\)/, 'ci-summary가 always()로 돌지 않아 필수 검사가 요약에서 빠질 수 있다');
  // 워크플로는 workflow_call이고 네 검사 단계(check·roles·n1·squawk)가 모두 있다.
  const migrationWorkflow = parse(readFileSync(join(REPO, '.github', 'workflows', 'migration-check.yml'), 'utf8'));
  assert.ok(migrationWorkflow.on?.workflow_call, 'migration-check.yml이 workflow_call이 아니다');
  const { steps } = migrationWorkflowSteps();
  for (const command of ['migration-check.mjs check', 'migration-check.mjs roles', 'migration-check.mjs n1', 'migration-check.mjs squawk']) {
    stepRunning(steps, command);
  }
  // changes.mjs는 services/ 아래만 바뀐 커밋에서 js만 켠다(docs·ci는 아니다).
  const root = temp({ 'README.md': '기준\n' });
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  const first = git('rev-parse', 'HEAD');
  mkdirSync(join(root, 'services', 'core-svc', 'migrations'), { recursive: true });
  writeFileSync(join(root, 'services', 'core-svc', 'migrations', '0001_x.sql'), 'ALTER TABLE t ADD COLUMN x int;\n', 'utf8');
  git('add', '-A');
  git('commit', '-q', '-m', 'second');
  const changed = runNode(join(REPO, 'tools', 'ci', 'changes.mjs'), ['--base', first, '--head', 'HEAD'], {
    cwd: root,
    dropEnv: ['GITHUB_OUTPUT'],
  });
  assert.equal(changed.status, 0, changed.stdout + changed.stderr);
  const scopes = JSON.parse(changed.stdout).scopes;
  assert.equal(scopes.js, true, '바뀐 services 마이그레이션이 js 범위를 켜지 않는다');
  assert.equal(scopes.docs, false, 'SQL 하나가 docs 범위를 켰다');
  assert.equal(scopes.ci, false, 'SQL 하나가 ci 범위를 켰다');
});

function gitRepo() {
  const root = temp({
    'services/core-svc/migrations/0000_a.sql': 'ALTER TABLE t ADD COLUMN a int;\n',
    'services/core-svc/migrations/0001_b.sql': 'ALTER TABLE t DROP COLUMN old_one;\n',
  });
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  const first = git('rev-parse', 'HEAD');
  // 새 가지 첫 푸시(before=0)와 릴리스 PR이 물러설 기준이다.
  git('update-ref', 'refs/remotes/origin/develop', first);
  writeFileSync(join(root, 'services/core-svc/migrations/0002_c.sql'), 'ALTER TABLE t RENAME COLUMN x TO y;\n', 'utf8');
  git('add', '-A');
  git('commit', '-q', '-m', 'second');
  return { root, first, head: git('rev-parse', 'HEAD') };
}

test('D-T8 ⑭ [보호] 기준과 HEAD 사이에 바뀐 SQL만 N-1로 본다, 같은 커밋이면 0개다', () => {
  const { root, first, head } = gitRepo();
  const changed = run(['n1', '--root', root, '--base', first]);
  assert.equal(changed.status, 1, changed.stdout + changed.stderr);
  assert.match(changed.stderr, /0002_c\.sql/);
  assert.doesNotMatch(changed.stderr, /0001_b\.sql/, '바뀌지 않은 파일은 보지 않는다');
  const same = run(['n1', '--root', root, '--base', head]);
  assert.equal(same.status, 0, same.stdout + same.stderr);
});

test('D-T8 ⑮ [보호] 첫 푸시처럼 기준이 0 채움이거나 비면 N-1이 origin/develop로 물러선다', () => {
  const { root } = gitRepo();
  for (const base of ['0'.repeat(40), '']) {
    const result = run(['n1', '--root', root, '--base', base]);
    assert.equal(result.status, 1, `${base}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /0002_c\.sql/, 'develop 뒤 바뀐 파일은 본다');
    assert.doesNotMatch(result.stderr, /0001_b\.sql/, 'develop 이전 역사 파일은 보지 않는다');
  }
});

test('D-T8 ⑯ [보호] 기준이 없는 SHA면 N-1이 전체 SQL로 물러선다', () => {
  const { root } = gitRepo();
  const result = run(['n1', '--root', root, '--base', 'f'.repeat(40)]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /0001_b\.sql/, '없는 기준이면 전체로 물러서서 옛 파일도 봐야 한다');
  assert.match(result.stderr, /0002_c\.sql/);
});

test('D-T8 ⑯b [보호] main 병합 푸시는 옛 main 기준 대신 origin/develop 기준이다', () => {
  const { root } = gitRepo();
  const result = run(
    ['n1', '--root', root, '--base', '6bcea3c71f1af94b9e4ab3667942207b83652733'],
    { env: { GITHUB_REF: 'refs/heads/main' } },
  );
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /0002_c\.sql/, 'develop 뒤 바뀐 파일은 본다');
  assert.doesNotMatch(result.stderr, /0001_b\.sql/, 'main 병합 푸시도 develop 이전 역사를 보지 않는다');
});

test('W4CI1 ③ 기준선 예외가 있는 파일의 기존 규칙은 지나가고, 예외 표에 없는 새 파일의 같은 지적은 막는다', () => {
  const root = migrationRoot({ '0000_a.sql': 'CREATE TABLE a (id int);', '0001_b.sql': 'CREATE TABLE b (id int);' });
  mkdirSync(join(root, 'tools', 'ci'), { recursive: true });
  writeFileSync(
    join(root, 'tools', 'ci', 'squawk-exceptions.json'),
    JSON.stringify({ 'services/core-svc/migrations/0000_a.sql': { rules: ['prefer-text-field'], reason: '기준선', expiresAt: '2027-06-30' } }),
    'utf8',
  );
  const both = `
console.error('services/core-svc/migrations/0000_a.sql:1: prefer-text-field: 위험 패턴');
console.error('services/core-svc/migrations/0001_b.sql:1: prefer-text-field: 위험 패턴');
process.exit(1);
`;
  const blocked = run(['squawk', '--root', root, '--base', 'HEAD', '--now', '2026-12-05', '--squawk', join(fakeSquawk(both), 'fake-squawk.mjs')]);
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr);
  assert.match(blocked.stdout + blocked.stderr, /0001_b\.sql/);
  assert.doesNotMatch(blocked.stdout + blocked.stderr, /0000_a\.sql:\d/);

  const onlyOld = `
console.error('services/core-svc/migrations/0000_a.sql:1: prefer-text-field: 위험 패턴');
process.exit(1);
`;
  const ok = run(['squawk', '--root', root, '--base', 'HEAD', '--now', '2026-12-05', '--squawk', join(fakeSquawk(onlyOld), 'fake-squawk.mjs')]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

// ---- CIFIXF5 ① F-01-11-s5가 남긴 0063의 Squawk 3건(docs/review/plans/FIX-f0111s5-ci-2026-12-09.md §3.1·§4.1) ----
// 검사기 `check`는 첫 줄 표시와 CONCURRENTLY의 짝만 보므로, 실제 파일을 읽어 색인마다 CONCURRENTLY가 있는지와
// breakpoint 덩이마다 색인 문장이 하나 이하인지까지 본다(한 덩이에 둘이면 실행기가 암묵 트랜잭션으로 보내 실패한다).
const OPS_ALERT_RECORD_0063 = join(REPO, 'services', 'ops-svc', 'migrations', '0063_ops_alert_record.sql');

test('CIFIXF5 ① 0063_ops_alert_record.sql은 첫 줄이 -- peaket:no-transaction이고 색인 셋이 모두 CONCURRENTLY이며 색인마다 문장이 하나다', () => {
  assert.ok(existsSync(OPS_ALERT_RECORD_0063), `0063 파일이 없다: ${OPS_ALERT_RECORD_0063}`);
  const sql = readFileSync(OPS_ALERT_RECORD_0063, 'utf8').replace(/\r\n/g, '\n');
  // ㉮ 첫 줄 표시(앞에 주석이 있으면 실행기가 이 파일을 트랜잭션 밖에서 돌리지 않는다)
  assert.equal(sql.split('\n')[0].trim(), '-- peaket:no-transaction', '0063 첫 줄이 -- peaket:no-transaction이 아니다');
  // ㉯ 색인 셋 모두 CONCURRENTLY(표를 잠그지 않는 색인 생성)
  const indexes = [...sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b[^;]*/gi)].map((m) => m[0]);
  assert.equal(indexes.length, 3, `0063의 색인 셋을 찾지 못했다: ${indexes.length}개`);
  for (const statement of indexes) {
    assert.match(statement, /\bCONCURRENTLY\b/i, `CONCURRENTLY가 없는 색인: ${statement.split('\n').find((l) => l.trim() !== '')}`);
  }
  // ㉰ 실행기는 --> statement-breakpoint 덩이를 한 번의 client.query로 보낸다: 한 덩이에 색인 둘이면 cannot run inside a transaction block이다
  const chunks = sql.split(/^[ \t]*-->[ \t]*statement-breakpoint[ \t]*$/m);
  chunks.forEach((chunk, i) => {
    const count = [...chunk.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b/gi)].length;
    assert.ok(count <= 1, `${i + 1}번째 breakpoint 덩이에 색인 문장이 ${count}개다(색인마다 statement-breakpoint로 나눈다)`);
  });
  // 보조 확인: 검사기 check가 실제 저장소를 통과한다(위 단언만으로 통과하지 않게 둘 다 본다)
  const result = run(['check', '--root', REPO]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

// ---- FIXT3 ① FIX-train3-2026-12-10: 0064도 0063과 같은 실행 방식(첫 줄 표시·동시 색인·문장 하나) ----
// 검사기 `check`의 concurrent 정규식은 FIXTI ⑤에서 UNIQUE 갈래까지 넓혔다(위 `CREATE UNIQUE INDEX CONCURRENTLY` 시험).
// 0064는 새 정적 사례가 직접 첫 줄 표시와 색인 둘의 CONCURRENTLY, breakpoint 덩이마다 색인 하나를 본다.
const OPS_FRAUD_GRAPH_NODE_0064 = join(REPO, 'services', 'ops-svc', 'migrations', '0064_fraud_graph_node.sql');

test('FIXT3 ① 0064_fraud_graph_node.sql은 첫 줄이 -- peaket:no-transaction이고 색인 둘이 모두 CONCURRENTLY이며 색인마다 문장이 하나다', () => {
  assert.ok(existsSync(OPS_FRAUD_GRAPH_NODE_0064), `0064 파일이 없다: ${OPS_FRAUD_GRAPH_NODE_0064}`);
  const sql = readFileSync(OPS_FRAUD_GRAPH_NODE_0064, 'utf8').replace(/\r\n/g, '\n');
  // ㉮ 첫 줄 표시(앞에 주석이 있으면 실행기가 이 파일을 트랜잭션 밖에서 돌리지 않는다)
  assert.equal(sql.split('\n')[0].trim(), '-- peaket:no-transaction', '0064 첫 줄이 -- peaket:no-transaction이 아니다');
  // ㉯ 색인 둘 모두 CONCURRENTLY(표를 잠그지 않는 색인 생성)
  const indexes = [...sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b[^;]*/gi)].map((m) => m[0]);
  assert.equal(indexes.length, 2, `0064의 색인 둘을 찾지 못했다: ${indexes.length}개`);
  for (const statement of indexes) {
    assert.match(statement, /\bCONCURRENTLY\b/i, `CONCURRENTLY가 없는 색인: ${statement.split('\n').find((l) => l.trim() !== '')}`);
  }
  // ㉰ 실행기는 --> statement-breakpoint 덩이를 한 번의 client.query로 보낸다: 한 덩이에 색인 둘이면 cannot run inside a transaction block이다
  const chunks = sql.split(/^[ \t]*-->[ \t]*statement-breakpoint[ \t]*$/m);
  chunks.forEach((chunk, i) => {
    const count = [...chunk.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b/gi)].length;
    assert.ok(count <= 1, `${i + 1}번째 breakpoint 덩이에 색인 문장이 ${count}개다(색인마다 statement-breakpoint로 나눈다)`);
  });
  // 보조 확인: 검사기 check가 실제 저장소를 통과한다(위 단언만으로 통과하지 않게 둘 다 본다)
  const result = run(['check', '--root', REPO]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
