// Squawk가 짚은 안전한 모양만 스스로 지나가는지 본다(ADR-0601, docs/devops.md §7.3).
// 검사기를 실제로 띄우고 Squawk만 가짜로 바꾼다: 가짜는 파일마다 그 규칙을 한 번씩 짚는다.
// 실행(저장소 뿌리): node --test tools/ci/squawk-safe.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./migration-check.mjs', import.meta.url));
const DIR = 'services/core-svc/migrations';
const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** 앞 파일(before)과 볼 파일(sql)을 두고, 가짜 Squawk가 rule을 짚게 한 뒤 검사기의 끝 코드를 준다 */
function judge(rule, sql, { before = '', src = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'peaket-squawk-safe-'));
  roots.push(root);
  const files = {
    [`${DIR}/0000_before.sql`]: before,
    [`${DIR}/0001_now.sql`]: sql,
    'services/core-svc/src/schema.ts': src,
    'fake.mjs': `console.log(JSON.stringify([{ file: '${DIR}/0001_now.sql', line: 1, rule_name: '${rule}' }])); process.exit(1);`,
  };
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body, 'utf8');
  }
  const r = spawnSync(process.execPath, [CLI, 'squawk', '--root', root, '--files', `${DIR}/0001_now.sql`, '--squawk', join(root, 'fake.mjs')], { encoding: 'utf8', timeout: 30_000 });
  const out = r.stdout + r.stderr;
  assert.ok(r.status === 0 || (r.status === 1 && out.includes(`막음: ${DIR}/0001_now.sql: ${rule}`)), out);
  return r.status === 0 ? '지나감' : '막음';
}
const cases = (id, rule, rows) => {
  for (const [i, [want, name, sql, options]] of rows.entries()) {
    test(`${id}-${i + 1} ${rule}: ${name} → ${want}`, () => assert.equal(judge(rule, sql, options), want));
  }
};

const OLD_TABLE = 'CREATE TABLE "a" ("id" uuid);';
cases('D-T8 ⑰', 'require-concurrent-index-creation', [
  ['지나감', '같은 파일에서 만든 새 표의 색인', 'CREATE TABLE "a" ("id" uuid);--> statement-breakpoint\nCREATE UNIQUE INDEX "a_uq" ON "a" USING btree ("id") WHERE "id" is not null;'],
  ['지나감', '스키마가 있는 새 표', 'CREATE TABLE "retention"."a" ("id" uuid);\nCREATE INDEX a_idx ON retention.a (id);'],
  ['지나감', 'IF NOT EXISTS라도 앞 파일에 없던 표', 'CREATE TABLE IF NOT EXISTS a (id uuid);\nCREATE INDEX IF NOT EXISTS a_idx\n  ON a (id);'],
  ['지나감', '옛 표를 이름만 바꾸고 같은 이름의 새 표를 세운 뒤, 붙이기 전에 다는 색인', 'ALTER TABLE a RENAME TO a_default;\nCREATE TABLE a (LIKE a_default) PARTITION BY RANGE (id);\nCREATE INDEX a_idx ON a (id);\nALTER TABLE a ATTACH PARTITION a_default DEFAULT;', { before: OLD_TABLE }],
  ['막음', '이미 있던 표의 색인', 'CREATE INDEX "a_idx" ON "a" ("id");', { before: OLD_TABLE }],
  ['막음', 'IF NOT EXISTS인데 앞 파일이 만든 표', 'CREATE TABLE IF NOT EXISTS a (id uuid);\nCREATE INDEX a_idx ON a (id);', { before: OLD_TABLE }],
  ['막음', '새 표의 색인에 옛 표의 색인이 하나 섞였다', 'CREATE TABLE b (id uuid);\nCREATE INDEX b_idx ON b (id);\nCREATE INDEX a_idx ON a (id);', { before: OLD_TABLE }],
  ['막음', '이름만 비슷한 다른 표', 'CREATE TABLE a_new (id uuid);\nCREATE INDEX a_idx ON a (id);', { before: OLD_TABLE }],
  ['막음', '행이 든 파티션을 붙인 뒤의 색인', 'CREATE TABLE b (id uuid) PARTITION BY RANGE (id);\nALTER TABLE b ATTACH PARTITION a DEFAULT;\nCREATE INDEX b_idx ON b (id);', { before: OLD_TABLE }],
  ['막음', '새 표를 치우고 옛 표에 그 이름을 준 뒤의 색인', 'CREATE TABLE b (id uuid);\nALTER TABLE b RENAME TO c;\nALTER TABLE a RENAME TO b;\nCREATE INDEX b_idx ON b (id);', { before: OLD_TABLE }],
  ['막음', '주석 속에서만 만든 표', '-- CREATE TABLE a (id uuid);\nCREATE INDEX a_idx ON a (id);', { before: OLD_TABLE }],
  ['막음', '따옴표 글 속에서만 만든 표', "COMMENT ON TABLE a IS 'x; CREATE TABLE a (id uuid)';\nCREATE INDEX a_idx ON a (id);", { before: OLD_TABLE }],
  ['막음', '트랜잭션 밖 파일', '-- peaket:no-transaction\nCREATE TABLE b (id uuid);\nCREATE INDEX b_idx ON b (id);'],
]);

const OLD_CHECK = `CREATE TABLE "a" ("kind" text, CONSTRAINT "a_kind_check" CHECK ("a"."kind" in ('X', 'Y')), CONSTRAINT "a_ref" FOREIGN KEY ("kind") REFERENCES "b"("kind"));`;
const add = (values, tail = ' NOT VALID') => `ADD CONSTRAINT "a_kind_check" CHECK ("a"."kind" in (${values}))${tail}`;
cases('D-T8 ⑱', 'ban-drop-constraint', [
  ['지나감', '값을 늘려 바로 다시 단다', `ALTER TABLE "a" DROP CONSTRAINT IF EXISTS "a_kind_check";--> statement-breakpoint\nALTER TABLE "a" ${add("'X', 'Y', 'Z'")};`, { before: OLD_CHECK }],
  ['지나감', '한 문장으로 바꾼다', `ALTER TABLE a DROP CONSTRAINT a_kind_check, ${add("'X', 'Y', 'Z'")};`, { before: OLD_CHECK }],
  ['지나감', '새 칸에 다시 돌려도 되게 다는 검사', 'ALTER TABLE a ADD COLUMN n int;\nALTER TABLE a DROP CONSTRAINT IF EXISTS a_n_check;\nALTER TABLE a ADD CONSTRAINT a_n_check CHECK (n > 0) NOT VALID;', { before: OLD_CHECK }],
  ['막음', '지우기만 한다', 'ALTER TABLE "a" DROP CONSTRAINT "a_kind_check";', { before: OLD_CHECK }],
  ['막음', '허용 값이 하나 빠졌다', `ALTER TABLE a DROP CONSTRAINT a_kind_check;\nALTER TABLE a ${add("'X', 'Z'")};`, { before: OLD_CHECK }],
  ['막음', 'NOT VALID가 없다', `ALTER TABLE a DROP CONSTRAINT a_kind_check;\nALTER TABLE a ${add("'X', 'Y'", '')};`, { before: OLD_CHECK }],
  ['막음', '다른 이름으로 단다', `ALTER TABLE a DROP CONSTRAINT a_kind_check;\nALTER TABLE a ${add("'X', 'Y'").replace('a_kind_check', 'a_other_check')};`, { before: OLD_CHECK }],
  ['막음', '다른 표에 단다', `ALTER TABLE a DROP CONSTRAINT a_kind_check;\nALTER TABLE b ${add("'X', 'Y'")};`, { before: OLD_CHECK }],
  ['막음', '사이에 다른 문장이 있다', `ALTER TABLE a DROP CONSTRAINT a_kind_check;\nUPDATE a SET kind = 'X';\nALTER TABLE a ${add("'X', 'Y'")};`, { before: OLD_CHECK }],
  ['막음', '외래 키를 지우고 검사로 바꾼다', 'ALTER TABLE a DROP CONSTRAINT a_ref;\nALTER TABLE a ADD CONSTRAINT a_ref CHECK (kind is not null) NOT VALID;', { before: OLD_CHECK }],
  ['막음', '자동 이름의 고유 키를 지운다', 'ALTER TABLE a DROP CONSTRAINT IF EXISTS a_kind_key;\nALTER TABLE a ADD CONSTRAINT a_kind_key CHECK (kind is not null) NOT VALID;', { before: OLD_CHECK }],
  ['막음', '다시 달면서 다른 일을 함께 한다', `ALTER TABLE a DROP CONSTRAINT a_kind_check, ${add("'X', 'Y'")}, DROP COLUMN n;`, { before: OLD_CHECK }],
  ['막음', '바르게 바꾼 것에 지우기만 한 것이 섞였다', `ALTER TABLE a DROP CONSTRAINT a_kind_check;\nALTER TABLE a ${add("'X', 'Y'")};\nALTER TABLE a DROP CONSTRAINT a_ref;`, { before: OLD_CHECK }],
  ['막음', 'DO 블록 안에서 지운다', `DO $$ BEGIN ALTER TABLE a DROP CONSTRAINT a_kind_check; END $$;`, { before: OLD_CHECK }],
  ['막음', '트랜잭션 밖 파일', `-- peaket:no-transaction\nALTER TABLE a DROP CONSTRAINT a_kind_check;\nALTER TABLE a ${add("'X', 'Y'")};`, { before: OLD_CHECK }],
]);

const RENAME = 'ALTER INDEX a_uq RENAME TO a_default_uq;';
cases('D-T8 ⑲', 'renaming-object', [
  ['지나감', '표 정의에만 있는 색인 이름', `ALTER TABLE a RENAME TO a_default;\n${RENAME}`, { src: "uniqueIndex('a_uq').on(t.id)" }],
  ['막음', '코드가 중복 오류를 그 이름으로 알아본다', RENAME, { src: "uniqueIndex('a_uq').on(t.id)\nif (error.constraint === 'a_uq') return 'dup';" }],
  ['막음', '색인이 아닌 것의 이름', 'ALTER VIEW a_view RENAME TO b_view;'],
  ['막음', '제약의 이름', 'ALTER TABLE a RENAME CONSTRAINT a_kind_check TO b_check;'],
  ['막음', '색인에 다른 것의 이름 바꾸기가 섞였다', `${RENAME}\nALTER TYPE t RENAME TO u;`],
]);

test('D-T8 ⑳ 안전한 모양이라도 다른 규칙의 지적은 그대로 막는다', () => {
  assert.equal(judge('ban-drop-column', 'CREATE TABLE b (id uuid);\nCREATE INDEX b_idx ON b (id);'), '막음');
  assert.equal(judge('renaming-table', `ALTER TABLE a RENAME TO b;\n${RENAME}`), '막음');
});
