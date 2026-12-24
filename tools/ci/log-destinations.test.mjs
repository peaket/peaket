// 서비스 로그가 표준 출력 하나로만 나가는지(ASVS v5.0.0-16.2.3, docs/observability.md §7·§9). 표준 출력 뒤는 수집기가 맡고,
// 수집기가 목록 밖으로 내보내지 않는지는 inf020-observability.test.mjs가 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'services/*/src/*.ts', 'packages/platform/src/*.ts'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .map((path) => ({ path, text: readFileSync(ROOT + path, 'utf8') }));
const withPattern = (re) => sources.filter((s) => re.test(s.text)).map((s) => s.path);

test('[ASVS v5.0.0-16.2.3] 로거를 만드는 곳은 공용 뼈대 하나이고 기본 목적지는 표준 출력이다', () => {
  assert.ok(sources.length > 500, '원본을 읽지 못했다');
  assert.deepEqual(withPattern(/from 'pino'|require\('pino'\)/).sort(), ['packages/platform/src/log.ts', 'packages/platform/src/openapi.ts']);
  // openapi.ts는 문서를 만들 때만 돌고 로거를 끈다
  assert.match(sources.find((s) => s.path.endsWith('platform/src/openapi.ts')).text, /pino\(\{ enabled: false \}\)/);
  assert.match(sources.find((s) => s.path.endsWith('platform/src/log.ts')).text, /o\.destination \?\? pino\.destination\(\{ dest: 1, sync: true \}\)/);
});

test('[ASVS v5.0.0-16.2.3] 서비스는 로그 수송기나 다른 로그 목적지를 붙이지 않는다', () => {
  assert.deepEqual(withPattern(/pino\.transport|pino-(?:loki|elasticsearch|datadog|http-send|socket)|winston|transport:\s*\{\s*target/), []);
  // 실행 파일이 목적지를 바꾸지 않는다(logDestination은 시험이 넘기는 칸이다)
  const mains = sources.filter((s) => /\/src\/(?:main|[a-z-]+-main)\.ts$/.test(s.path));
  assert.ok(mains.length > 10);
  assert.deepEqual(mains.filter((s) => /logDestination/.test(s.text)).map((s) => s.path), []);
});
