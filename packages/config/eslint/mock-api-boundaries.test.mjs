// 가짜 API의 가져오기 방향 린트 시험(mock-api-boundaries.mjs, ADR-0634 결정 2). 실행: pnpm --filter @peaket/config test
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { mockApiBoundaryConfigs } from './mock-api-boundaries.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd: REPO, overrideConfigFile: true, overrideConfig: mockApiBoundaryConfigs() });

/** 가짜 API 폴더의 그 자리에 있는 것처럼 린트해 걸린 규칙을 돌려준다 */
async function lint(file, code) {
  const [result] = await eslint.lintText(code, { filePath: path.join(REPO, 'apps/web/scripts/mock-api', file) });
  return result.messages.map((m) => `${m.ruleId}:${m.messageId}`);
}
const FEATURE = 'peaket-mock-api/feature-isolation:feature';
const COMMON = 'peaket-mock-api/feature-isolation:common';
const HTTP = 'peaket-mock-api/rules-without-http:http';

for (const [n, what, file, code, expected] of [
  ['①', '다른 기능의 파일', 'seats/handlers.ts', "import { hold } from '../purchase/holds.ts';", FEATURE],
  ['②', '다른 기능의 타입', 'seats/handlers.ts', "import type { Hold } from '../purchase/holds.ts';", FEATURE],
  ['③', '다른 기능의 다시 내보내기', 'seats/handlers.ts', "export { hold } from '../purchase/holds.ts';", FEATURE],
  ['④', '다른 기능의 늦은 가져오기', 'seats/handlers.ts', "const m = await import('../purchase/holds.ts');", FEATURE],
  ['⑤', '기능을 잇는 뿌리 파일', 'seats/handlers.ts', "import { startMockApi } from '../server.ts';", FEATURE],
  ['⑥', '공용 폴더가 가져온 기능', 'fixtures/cards.ts', "import { homeFeed } from '../catalog/home.ts';", COMMON],
  ['⑦', '업무 규칙이 가져온 MSW', 'queue/rules.ts', "import { HttpResponse } from 'msw';", HTTP],
  ['⑧', '업무 규칙이 가져온 node:http', 'queue/rules.ts', "import { createServer } from 'node:http';", HTTP],
  ['⑨', '업무 규칙이 가져온 요청 도구', 'queue/rules.ts', "import { readJson } from '../shared/request.ts';", HTTP],
]) {
  test(`ADR-0634 가짜 API 린트 ${n} ${what}을(를) 막는다`, async () => assert.deepEqual(await lint(file, code), [expected]));
}

for (const [n, what, file, code] of [
  ['⑩', '처리기가 쓰는 MSW·공용 도구·고정 자료·자기 규칙', 'seats/handlers.ts', "import { http } from 'msw';\nimport { problem } from '../shared/problem.ts';\nimport { CARDS } from '../fixtures/cards.ts';\nimport { a } from './rules.ts';"],
  ['⑪', '업무 규칙이 쓰는 거절·그림·시각 도구와 바깥 패키지', 'queue/rules.ts', "import { reject } from '../shared/rejection.ts';\nimport { iso } from '../shared/time.ts';\nimport { x } from '../../../../../packages/seatmap/src/wire.ts';"],
  ['⑫', '뿌리 파일이 잇는 기능', 'server.ts', "import { createQueueMock } from './queue/handlers.ts';"],
]) {
  test(`ADR-0634 가짜 API 린트 ${n} ${what}은(는) 받는다`, async () => assert.deepEqual(await lint(file, code), []));
}

test('ADR-0634 가짜 API 린트 ⑬ 지금 코드에는 어긴 곳이 없다', async () => {
  const results = await eslint.lintFiles(['apps/web/scripts/mock-api']);
  assert.ok(results.length > 30, `린트한 파일이 ${results.length}개뿐이다`);
  assert.deepEqual(results.flatMap((r) => r.messages.map((m) => `${path.relative(REPO, r.filePath)}: ${m.message}`)), []);
});
