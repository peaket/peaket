// 공연장 템플릿 파일이 생성기와 같은가(ADR-0609). 손으로 고친 파일이 다음 생성 때 사라지지 않게 한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('ADR-0609 VT-01 공연장 템플릿 JSON과 개략도는 생성기의 결과와 같다', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./venue-templates.mjs', import.meta.url))], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
