// ci-node.yml node 잡 시간 한도(FIX-ci-node-timeout, INF-010). 2026-12-11 실행 48762362265가 60분 상한(60분 18초)에
// 취소됐고, 같은 단계들의 걸린 시간(실행 48685162643)으로 남은 일을 더하면 약 72분이다. 90분은 여유가 18분뿐이라
// 120분으로 올렸다. 이 시험은 그 결정을 값·상한·까닭 주석 셋으로 고정한다. 상한은 목표가 아니라 행 걸림을 끊는 값이고,
// 180분을 넘겨야 하면 잡을 나눈다. Docker는 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = '.github/workflows/ci-node.yml';
const raw = readFileSync(join(ROOT, FILE), 'utf8').replaceAll('\r\n', '\n');

function nodeJob() {
  const doc = parse(raw);
  const job = doc?.jobs?.node;
  assert.ok(job && typeof job === 'object', 'ci-node.yml에 node 잡이 없다');
  return job;
}

/** node 잡의 `timeout-minutes` 줄과 바로 위 주석 줄들(빈 줄이 나오면 멈춘다). 다른 잡(integration·asvs, FIX-ci-split)의 상한은 보지 않는다 */
function timeoutWithComment() {
  const all = raw.split('\n');
  const from = all.indexOf('  node:');
  assert.ok(from >= 0, 'ci-node.yml에 node 잡이 없다');
  const next = all.findIndex((l, i) => i > from && /^ {2}[A-Za-z][\w-]*:\s*$/.test(l));
  const lines = all.slice(from, next < 0 ? undefined : next);
  const at = lines.flatMap((l, i) => (/^    timeout-minutes:\s*\d+\s*$/.test(l) ? [i] : []));
  assert.equal(at.length, 1, `node 잡의 timeout-minutes 줄이 하나가 아니다(${at.length})`);
  const comment = [];
  for (let j = at[0] - 1; j >= 0 && /^ {4}#/.test(lines[j]); j -= 1) comment.unshift(lines[j]);
  return { minutes: Number(lines[at[0]].split(':')[1].trim()), comment: comment.join('\n') };
}

test('FIXNT ① ⓐ ci-node node 잡 시간 한도는 120분이다', () => {
  assert.equal(nodeJob()['timeout-minutes'], 120, '2026-12-11 실행이 60분 상한에 취소됐다. 전체 범위 실행 약 72분에 여유를 두어 120분으로 고정한다');
});

test('FIXNT ① ⓑ ci-node node 잡 시간 한도는 행 걸림을 끊는 상한이다: 180분을 넘기지 않는다', () => {
  const minutes = nodeJob()['timeout-minutes'];
  assert.ok(Number.isInteger(minutes) && minutes >= 60, `시간 한도가 60분 이상의 정수가 아니다(${minutes})`);
  assert.ok(minutes <= 180, `시간 한도가 180분을 넘는다(${minutes}). 넘겨야 하면 통합 시험을 병렬 잡으로 나눈다`);
});

test('FIXNT ① ⓒ 한도 위 주석이 2026-12-11 취소와 약 72분 필요를 적는다', () => {
  const { comment } = timeoutWithComment();
  for (const token of ['2026-12-11', '취소', '60분', '72분', '여유', '통합']) {
    assert.ok(comment.includes(token), `timeout-minutes 위 주석에 '${token}'이 없다: ${comment}`);
  }
});
