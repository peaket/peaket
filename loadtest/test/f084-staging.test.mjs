// F-08-4 측정 창 도구 시험: 발생기 입력 파일을 임시 폴더에 준비할 때 하위 경로의 부모 폴더를 만든다.
// 정본: docs/review/plans/FIX-f084-staging-2026-12-17.md. 실행: node --test loadtest/test/f084-staging.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

test('F084ST ① 하위 경로 파일을 임시 폴더에 준비할 때 부모 폴더를 만든다', async () => {
  const m = await import('../runner/staging.mjs');
  assert.equal(typeof m.writeStagedFile, 'function', 'staging.mjs의 writeStagedFile이 없다');
  const root = mkdtempSync(join(tmpdir(), 'f084-stage-test-'));
  try {
    const content = '{"i":0,"token":"abc"}\n';
    const file = m.writeStagedFile(root, 'out/prep.ndjson', content);
    assert.equal(file, join(root, 'out', 'prep.ndjson'));
    assert.equal(dirname(file), join(root, 'out'));
    assert.equal(statSync(dirname(file)).isDirectory(), true);
    assert.equal(readFileSync(file, 'utf8'), content);
    const plain = m.writeStagedFile(root, 'run.env', 'USERS=100000\n');
    assert.equal(plain, join(root, 'run.env'));
    assert.equal(readFileSync(plain, 'utf8'), 'USERS=100000\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
