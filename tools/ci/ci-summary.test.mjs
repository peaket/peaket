// ci-summary.mjs 시험(D-T47 ①). 실행: node --test "tools/ci/*.test.mjs"
// CI의 요약 잡이 needs에 적힌 잡 결과를 모아, 하나라도 실패하거나 취소되면 함께 실패하게 하는지 본다(건너뜀은 실패가 아니다).
// 그래야 중간 잡이 실패했는데 요약만 초록이라 병합되는 일이 없다(D-T47 ①).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'ci-summary.mjs');
const run = (needs) => {
  const env = { ...process.env };
  if (needs === undefined) delete env.NEEDS;
  else env.NEEDS = typeof needs === 'string' ? needs : JSON.stringify(needs);
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout + r.stderr };
};
/** GitHub의 needs 항목 하나를 흉내 낸다. outputs는 이 스크립트가 읽지 않지만 실제 모양을 따른다 */
const job = (result) => ({ result, outputs: {} });

test('D-T47 ① 성공과 건너뜀만 있으면 통과한다', () => {
  assert.equal(run({ changes: job('success'), 'docs-check': job('success'), 'iac-check': job('skipped') }).code, 0);
});

test('실패나 취소가 하나라도 있으면 실패한다', () => {
  for (const result of ['failure', 'cancelled']) {
    const r = run({ changes: job('success'), 'iac-check': job(result) });
    assert.equal(r.code, 1, result);
    assert.match(r.out, /성공하지 못한 잡: iac-check/);
  }
});

test('결과를 읽지 못하면 실패한다', () => {
  for (const needs of [undefined, '', 'not json', {}, 'null']) assert.equal(run(needs).code, 1, String(needs));
});
