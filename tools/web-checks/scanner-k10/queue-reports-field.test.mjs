// F-05-9 O-T40 실행 JSON의 queueReports 계측 시험(F-05-9, SEG-040).
// 계획: docs/review/plans/F-08-tooling-2026-12-11.md §4.1~§4.2.
// 근거: 대역 API는 `PUT /v1/scanner/queue-reports/{eventId}`를 받아 `{eventId, pendingUploads, at}`을
//   기록하지만(T1 ②), k10-measure.spec.mjs의 O-T40 회차 JSON·요약에 그 기록이 실리지 않아
//   "몇 건 보고됐나"를 숫자로 적지 못했다. 필드를 더해도 판정(150ms·unknownPaths)은 바꾸지 않는다.
//
// 이 시험은 Playwright·브라우저·Docker를 띄우지 않는다. 순수 함수(`queueReportSummaryOf`)와
// 실행 파일 원문 계약만 본다. 구현 전 트리에는 함수·필드가 없어 시험마다 따로 실패한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SPEC_FILE = resolve(HERE, 'k10-measure.spec.mjs');
const LIB_FILE = resolve(HERE, 'k10-lib.mjs');

const specSource = () => readFileSync(SPEC_FILE, 'utf8');
const libModule = () => import('./k10-lib.mjs');

const EMPTY = Object.freeze({ count: 0, pendingUploads: [], lastPendingUploads: null });

test('F08T3 ⑤-1 queueReportSummaryOf는 빈 기록·없는 칸에도 던지지 않고, [0, 2, 0]의 수·마지막 값을 정확히 낸다', async () => {
  const lib = await libModule();
  assert.equal(typeof lib.queueReportSummaryOf, 'function', 'k10-lib.mjs에 queueReportSummaryOf가 없다');

  assert.deepEqual(lib.queueReportSummaryOf({ queueReports: [] }), EMPTY, '빈 기록');
  assert.deepEqual(lib.queueReportSummaryOf({}), EMPTY, 'queueReports 칸이 없다');
  assert.deepEqual(lib.queueReportSummaryOf(undefined), EMPTY, '실행 JSON이 없다');
  assert.deepEqual(lib.queueReportSummaryOf({ queueReports: null }), EMPTY, '기록이 null이다');

  const original = [
    { eventId: 'evt-1', pendingUploads: 0, at: 1 },
    { eventId: 'evt-1', pendingUploads: 2, at: 2 },
    { eventId: 'evt-1', pendingUploads: 0, at: 3 },
  ];
  const run = { queueReports: original };
  assert.deepEqual(lib.queueReportSummaryOf(run), { count: 3, pendingUploads: [0, 2, 0], lastPendingUploads: 0 });
  assert.equal(run.queueReports, original, '원문 배열을 새 배열로 바꾸지 않는다');
  assert.deepEqual(run.queueReports.map((r) => r.pendingUploads), [0, 2, 0], '원문 기록을 지우거나 줄이지 않는다');
  assert.equal(run.queueReports[0].eventId, 'evt-1');
  assert.equal(run.queueReports[2].at, 3);

  assert.deepEqual(lib.queueReportSummaryOf({ queueReports: [{ pendingUploads: 7 }] }), { count: 1, pendingUploads: [7], lastPendingUploads: 7 });
});

test('F08T3 ⑤-2 O-T40 회차 JSON은 queueReports 원문 배열과 수를 싣고, 요약은 queueReportSummaryOf로 회차별 수를 낸다', async () => {
  const lib = await libModule();
  assert.equal(typeof lib.queueReportSummaryOf, 'function', 'k10-lib.mjs에 queueReportSummaryOf가 없다');

  const spec = specSource();
  assert.match(spec, /queueReports:\s*api\.queueReports,/, '회차 runData에 queueReports: api.queueReports가 없다');
  assert.match(spec, /queueReportsCount:\s*api\.queueReports\.length,/, '회차 runData에 queueReportsCount가 없다');

  const importBlock = /import\s*\{([\s\S]*?)\}\s*from\s*'\.\/k10-lib\.mjs'/.exec(spec);
  assert.ok(importBlock, 'k10-measure.spec.mjs가 k10-lib.mjs에서 가져오지 않는다');
  const namespaceImport = /import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*'\.\/k10-lib\.mjs'/.exec(spec);
  const namespaced = namespaceImport && spec.includes(`${namespaceImport[1]}.queueReportSummaryOf`);
  assert.ok(
    /\bqueueReportSummaryOf\b/.test(importBlock[1]) || namespaced,
    'k10-lib.mjs의 queueReportSummaryOf를 가져와 쓰지 않는다',
  );

  assert.match(spec, /o-t40-summary\.json/, '요약 실행 파일을 쓰지 않는다');
  assert.match(
    spec,
    /queueReports:\s*runs\.map\(\(run\)\s*=>\s*\(\{\s*run:\s*run\.run,\s*\.\.\.(?:[A-Za-z_$][\w$]*\.)?queueReportSummaryOf\(run\)\s*\}\)\)/,
    'o-t40-summary.json에 회차별 queueReports 수가 없다',
  );

  // 필드가 실제 회차 JSON 모양으로 요약되는지(순수 함수로 같은 값을 확인한다)
  const run = { run: 2, queueReports: [{ pendingUploads: 0 }, { pendingUploads: 2 }, { pendingUploads: 0 }] };
  const row = { run: run.run, ...lib.queueReportSummaryOf(run) };
  assert.deepEqual(row, { run: 2, count: 3, pendingUploads: [0, 2, 0], lastPendingUploads: 0 });
});

test('F08T3 ⑤-3 queueReports는 무효 사유가 아니고 unknownPaths 0 규칙은 그대로이며, 요약에 회차별 count가 실린다', async () => {
  const lib = await libModule();
  assert.equal(typeof lib.queueReportSummaryOf, 'function', 'k10-lib.mjs에 queueReportSummaryOf가 없다');

  const spec = specSource();
  const reasonsStart = spec.indexOf('const invalidReasons = []');
  const runDataStart = spec.indexOf('const runData = {');
  assert.ok(reasonsStart > 0 && runDataStart > reasonsStart, 'runTransition의 invalidReasons·runData 구간을 찾지 못했다');
  const reasons = spec.slice(reasonsStart, runDataStart);
  assert.doesNotMatch(reasons, /queueReports/, 'queueReports를 무효 사유로 넣으면 안 된다(증거이지 판정 조건이 아니다)');
  assert.doesNotMatch(reasons, /queueReportsCount/, 'queueReportsCount를 무효 사유로 넣으면 안 된다');
  assert.match(reasons, /api\.unknownPaths\.length\s*>\s*0/, '예상 밖 API 경로 무효 규칙이 사라졌다');
  assert.match(reasons, /예상 밖 API 경로/, 'unknownPaths 무효 사유 문구가 사라졌다');
  assert.match(spec, /unknownPaths:\s*api\.unknownPaths\.length,/, '회차 JSON에 unknownPaths 수가 없다');

  // 보고 0건이어도 유효성은 바뀌지 않는다. 요약은 0건을 0으로 적는다
  const zero = lib.queueReportSummaryOf({ queueReports: [], unknownPaths: 0 });
  assert.deepEqual(zero, EMPTY);
  assert.equal(zero.count, 0);
});
