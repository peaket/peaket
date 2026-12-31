// 해시를 UUID 자리수로 잘라 붙이기만 하면 판과 변형이 맞지 않아 받는 쪽의 UUID 검사가 여덟에 일곱을 거절한다.
// 2026-12-31에 이런 곳이 일곱이었고 회차 취소·연기 알림이 팬에게 가지 않았다. 새로 만들 때는 모듈의 domain/hash-uuid.ts를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** 16진수 글을 8-4-4로 자르는 틀 */
const CUT = /\$\{(\w+)\.slice\(0, 8\)\}-\$\{\1\.slice\(8, 12\)\}-(.*)/;
/** 판을 글자로 박거나(-8${…}), 앞에서 바이트에 판과 변형을 넣었다 */
const LOOK_BACK = 14;
const setsVersion = (rest, before) => /^[1-8]\$\{/.test(rest) || (/\[6\] = /.test(before) && /\[8\] = /.test(before)) || /^const format = /m.test(before);

function rawHashUuids(source) {
  const lines = source.split(/\r?\n/);
  return lines.flatMap((line, i) => {
    const cut = CUT.exec(line);
    return cut === null || setsVersion(cut[2], lines.slice(Math.max(0, i - LOOK_BACK), i + 1).join('\n')) ? [] : [i + 1];
  });
}

test('R-T24 판과 변형을 넣지 않은 해시 UUID를 가려낸다', () => {
  const tail = '${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;';
  assert.deepEqual(rawHashUuids(`const h = hash();\nreturn \`\${h.slice(0, 8)}-\${h.slice(8, 12)}-${tail}`), [2]);
  assert.deepEqual(rawHashUuids(`b[6] = 1;\nb[8] = 2;\nreturn \`\${h.slice(0, 8)}-\${h.slice(8, 12)}-${tail}`), []);
  assert.deepEqual(rawHashUuids('return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}`;'), []);
});

test('R-T24 서비스와 공용 패키지의 원본에 판과 변형이 없는 해시 UUID가 없다', () => {
  const files = execFileSync('git', ['ls-files', 'services/*/src/*.ts', 'packages/*/src/*.ts'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
  assert.ok(files.length > 500, '원본 파일을 찾지 못했다');
  const found = files.flatMap((f) => rawHashUuids(readFileSync(`${ROOT}/${f}`, 'utf8')).map((line) => `${f}:${line}`));
  assert.deepEqual(found, []);
});
