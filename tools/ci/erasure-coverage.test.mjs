// V-T32 ⑨ 개인정보를 지우는 자리마다 파기 기록 여부가 정해져 있다(ADR-0555, FR-044).
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCoverage, deletedTables, loadCoverage, recordedTargets, scanDeletes, targetNames } from './erasure-coverage.mjs';

const real = () => ({ deletes: scanDeletes(), coverage: loadCoverage(), targets: targetNames(), recorded: recordedTargets() });

test('V-T32 ⑨ 행을 지우는 표는 모두 기록하거나 까닭이 적혀 있고, 다시 지울 대상은 모두 기록하는 자리가 있다', () => {
  const input = real();
  assert.ok(Object.keys(input.deletes).length >= 6, '서비스 원본을 읽지 못했다');
  const { errors, gaps } = checkCoverage(input);
  assert.deepEqual(errors, []);
  assert.ok(gaps.some((g) => g.startsWith('inv-ingest')), '빠진 곳이 목록에 드러나지 않는다');
});

test('V-T32 ⑨-2 새로 지우는 표, 사라진 표, 기록하지 않는 대상을 찾는다', () => {
  const input = real();
  const added = structuredClone(input.deletes);
  added['purchase-svc'].order_buyer = ['services/purchase-svc/src/x.ts'];
  assert.match(checkCoverage({ ...input, deletes: added }).errors.join(), /purchase-svc order_buyer: 지우는데/);
  const gone = structuredClone(input.deletes);
  delete gone['core-svc'].wish;
  assert.match(checkCoverage({ ...input, deletes: gone }).errors.join(), /core-svc wish: 더는 지우지 않는데/);
  assert.match(checkCoverage({ ...input, recorded: new Set() }).errors.join(), /identity-svc account: 다시 지울 대상인데/);
  const vague = structuredClone(input.coverage);
  vague.tables['core-svc'].wish = 'none';
  assert.match(checkCoverage({ ...input, coverage: vague }).errors.join(), /core-svc wish: 'none'를 읽지 못했다/);
});

test('V-T32 ⑨-3 SQL·drizzle·파티션 떼기를 찾고 주석은 세지 않는다', () => {
  const tables = deletedTables("tx.delete(accountProvider)\nsql`delete from retention.verification_record a`\nthis.db.db.delete(wish)\n// delete from ghost\nspec = { table: 'scan_event', key: 'uuidv7' }; dropMonthlyPartitions(");
  assert.deepEqual([...tables].sort(), ['account_provider', 'scan_event', 'verification_record', 'wish']);
});

test('V-T32 ⑨-4 docs/data.md §6이 지운다고 적은 정비 일은 모두 서비스 원본에 있다', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const retention = readFileSync(`${root}/docs/data.md`, 'utf8').split('\n## 6.')[1].split('\n## 7.')[0];
  const promised = new Set([...retention.matchAll(/정비 일 `([a-z_-]+)`/g)].map((m) => m[1]));
  assert.ok(promised.size >= 8, `§6에서 읽은 정비 일이 ${promised.size}개뿐이다`);
  const source = globSync('services/*/src/**/*.ts', { cwd: root }).map((f) => readFileSync(`${root}/${f}`, 'utf8')).join('\n');
  assert.deepEqual([...promised].filter((name) => !source.includes(`'${name}'`)), []);
});
