// F-05-9 K10 하네스의 '실제 파일 계약' 시험(계획 docs/review/plans/F-05-9.md §8·§13).
// 목(mock)이 아니라 저장소에 있는 계획·실행 파일·설정을 그대로 읽어, 측정 준비가 빠지지 않았는지 본다.
// 측정값을 판정하지 않는다. 실제 판정은 측정 창의 k10-measure.spec.mjs가 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 어느 폴더에서 돌려도 tools/web-checks를 기준으로 읽는다
const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(resolve(here, p), 'utf8');
const plan = read('../../docs/review/plans/F-05-9.md');
const report = read('../../docs/review/measurements/F-05-9-k10.md');
const blog = read('../../docs/blog/m5-offline-gate.md');
const spec = read('scanner-k10/k10-measure.spec.mjs');
const fixture = read('scanner-k10/fixture.mjs');
const lib = read('scanner-k10/k10-lib.mjs');
const config = read('playwright.scanner-k10.config.mjs');

test('K10 시나리오 6종 계약: 계획에 S1~S6이 있고 하네스에 S3~S6이 있다', () => {
  for (const id of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']) assert.match(plan, new RegExp(`\\| ${id} \\|`), `계획 §4에 ${id}이 없다`);
  for (const id of ['K10-S3', 'K10-S4', 'K10-S5', 'K10-S6']) assert.match(spec, new RegExp(id), `실행 파일에 ${id}이 없다`);
  // S1·S2는 기존 시험을 쓴다. 계획이 그 명령을 가리키는지 본다.
  assert.match(plan, /scanner-scan/, 'S1이 기존 scanner-scan 시험을 가리키지 않는다');
  assert.match(plan, /scanner-f054\.int\.test\.ts/, 'S2가 기존 통합 시험을 가리키지 않는다');
});

// 계획 §15가 남긴 첫 측정(2026-11-27)의 실행 ID. 지난 기록이라 값과 라벨을 바꾸지 않는다.
const FIRST_RUN_ID = '2026-11-27-f059-k10-r2';
// 블로그가 인용하는 유효한 최신 실행. 다시 재서 보고서가 바뀌면 블로그와 함께 바꾼다.
const OT40_RUN_ID = '2026-12-11-f059-k10-r6';
const OT41_RUN_ID = '2026-12-24-f059-k10-r7';
const runJson = (runId, file) => JSON.parse(read(`../../docs/perf-ledger/runs/${runId}/${file}`));

test('O-T40 계약: 전환 실행 3회·업로드 중·변경분 중·판정 시험이 있고, 계획에는 첫 측정의 라벨이, 블로그에는 유효한 최신 실행의 미달이 적혀 있다', () => {
  assert.match(spec, /K10-O-T40-a 전환 사이에 끊기 r1/);
  assert.match(spec, /K10-O-T40-a 전환 사이에 끊기 r2/);
  assert.match(spec, /K10-O-T40-a 전환 사이에 끊기 r3/);
  assert.match(spec, /K10-O-T40-b 업로드가 진행 중일 때/);
  assert.match(spec, /K10-O-T40-c 변경분 받기가 진행 중일 때/);
  assert.match(spec, /test\('O-T40 전환 앞뒤 판정이/);
  const label = '**미달(150ms) + 무효(2초 간격)**';
  assert.ok(plan.includes(`| O-T40 (a) 전환 사이 | \`${FIRST_RUN_ID}\` | ${label} |`), '계획 §15에 O-T40 통합 라벨이 없다');
  assert.ok(report.includes(label), '보고서에 O-T40 통합 라벨이 없다');
  // 블로그는 첫 측정의 무효 라벨이 아니라 유효한 최신 실행의 미달을 적고, 그 숫자는 장부 실행의 값이다.
  assert.ok(!blog.includes(label) && !blog.includes(FIRST_RUN_ID), '블로그에 첫 측정(2026-11-27)의 라벨이나 실행 ID가 남아 있다');
  assert.ok(blog.includes(OT40_RUN_ID) && report.includes(OT40_RUN_ID), '블로그나 보고서에 O-T40 최신 실행 ID가 없다');
  assert.ok(blog.includes('**미달(150ms, 받아들임)**'), '블로그에 O-T40 미달이 없다');
  const transitions = runJson(OT40_RUN_ID, 'o-t40-summary.json').verdicts;
  assert.equal(transitions.length, 3);
  assert.ok(transitions.every((v) => v.pass === false), 'O-T40 최신 실행이 미달이 아니다');
  const p95s = transitions.map((v) => v.metrics.normalP95Ms.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })).join('·');
  assert.ok(blog.includes(`${p95s}ms`), `블로그의 O-T40 평소 p95가 장부(${p95s})와 다르다`);
  assert.match(lib, /export function judgeTransition/);
  // MR-07: runTransition은 간격 초과에서 멈추지 않고, judgeTransition이 그 사유를 낸다.
  assert.match(spec, /MR-07: 간격 초과는 runTransition 안에서 expect로 멈추지 않고 invalidReasons에 남긴다/);
  assert.match(lib, /stats\.overruns > 0/);
  const summaryAt = spec.indexOf("writeRun('o-t40-summary.json'");
  const failedAt = spec.indexOf('expect(failed');
  assert.ok(summaryAt > 0 && summaryAt < failedAt, '요약을 실패 단언보다 먼저 쓴다');
});

test('O-T41 계약: 온라인·오프라인 3회 실행과 판정 시험이 있고 90% 경계·측정 결과가 적혀 있다', () => {
  for (const condition of ['온라인', '오프라인']) {
    for (const run of [1, 2, 3]) assert.match(spec, new RegExp(`K10-O-T41 ${condition} r${run}`), `${condition} r${run} 시험이 없다`);
  }
  assert.match(spec, /test\('O-T41 오프라인 분당 통과 인원 중앙값이 온라인의 90% 이상이다'/);
  assert.match(lib, /laneRatioPercent: 90/);
  assert.match(lib, /export function judgeLane/);
  assert.ok(plan.includes(`| O-T41 온라인 | \`${FIRST_RUN_ID}\` | 통과(상대) |`), '계획 §15에 O-T41 온라인 결과가 없다');
  assert.ok(plan.includes(`| O-T41 오프라인 | \`${FIRST_RUN_ID}\` | 통과(상대) |`), '계획 §15에 O-T41 오프라인 결과가 없다');
  assert.ok(blog.includes(OT41_RUN_ID) && report.includes(OT41_RUN_ID), '블로그나 보고서에 O-T41 최신 실행 ID가 없다');
  const median = {};
  for (const condition of ['online', 'offline']) {
    const runs = [1, 2, 3].map((run) => runJson(OT41_RUN_ID, `o-t41-${condition}-r${run}.json`));
    assert.ok(runs.every((r) => r.valid === true), `O-T41 ${condition}에 무효 실행이 있다`);
    const perMinute = runs.map((r) => r.perMinute);
    const written = perMinute.map((v) => v.toFixed(2)).join('·');
    assert.ok(blog.includes(`${written}명/분`), `블로그의 O-T41 ${condition} 분당 인원이 장부(${written})와 다르다`);
    median[condition] = perMinute.toSorted((a, b) => a - b)[1];
  }
  const ratio = ((median.offline / median.online) * 100).toFixed(2);
  assert.ok(blog.includes(`**${ratio}%**`), `블로그의 O-T41 비율이 장부(${ratio}%)와 다르다`);
});

test('K10 측정 실행 계약: 측정 창에서만 돌고, 스캐너 빌드·Chromium·가짜 API를 쓴다', () => {
  assert.match(spec, /K10_MEASURE === '1'/);
  assert.match(spec, /test\.skip\(!RUN/);
  assert.match(fixture, /scanner-api\.peaket\.example/);
  assert.match(fixture, /BarcodeDetector/);
  assert.match(config, /a\.name === 'scanner'/);
  assert.match(config, /testMatch: \/k10-measure\\\.spec\\\.mjs\$/);
  assert.match(config, /devices\['Desktop Chrome'\]/);
  assert.match(plan, /## 14\. 검증/);
  assert.match(plan, /30k\/s\(F-04-8\), 100만·K1·K2·K7\(F-08-2·F-08-8\)/);
});
