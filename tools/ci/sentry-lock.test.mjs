// ADR-0552: 오류 도구로 가는 길이 공용 잠금 하나뿐인지 모든 화면과 서비스의 원본에서 본다.
// 화면은 @peaket/telemetry/sentry가 같은 출처 터널(/_t/err)로만 보내고, 터널(telemetry-ingest)과 서비스는 @peaket/platform의 lockEvent를 지난다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'apps', 'packages', 'services'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter((f) => /\.(?:ts|tsx|mjs|js)$/.test(f) && !/\/(?:test|test-int|gen|dist)\/|\.(?:test|spec)\./.test(f));
const read = (f) => readFileSync(join(REPO, f), 'utf8');

test('ADR-0552 ① Sentry SDK는 공용 잠금 두 파일만 가져온다', () => {
  const direct = files.filter((f) => /from ['"]@sentry\/|import\(['"]@sentry\//.test(read(f)));
  assert.deepEqual(direct.sort(), ['packages/platform/src/error-reporting.ts', 'packages/telemetry/src/sentry.ts']);
});

test('ADR-0552 ② 오류 도구에 이용자 가명이나 추적 ID를 붙이는 코드가 없다', () => {
  const lock = read('packages/platform/src/error-reporting.ts');
  assert.ok(!/setUser\(/.test(lock));
  assert.ok(!/setTag\('(?:traceId|browserTraceId|accountRef)'/.test(lock));
  assert.ok(!files.some((f) => f.startsWith('services/') && /\bsetUser\(/.test(read(f))));
});

test('ADR-0552 ③ 브라우저 사건을 나라 밖으로 넘기는 곳은 허용 칸 다시 만들기와 서버 잠금을 모두 지난다', () => {
  const forward = read('services/telemetry-ingest/src/sentry-forward.ts');
  assert.match(forward, /rebuildBrowserEvent\(event\)/);
  assert.match(forward, /lockEvent\(cleaned/);
});
