// F-04-8-segv 10회 시작 드릴 CLI 시험(F-04-8, SEG-040).
// 계획: docs/review/plans/F-08-tooling-2026-12-11.md §3.1~§3.8.
// 근거: docs/review/measurements/F-04-8.md §10·§11 — 2026-12-08에 하네스 본체가
//   작업자를 띄운 직후 출력 없이 종료 코드 139로 세 번 죽었고, 그 실패를 실제로 10회 돌려 가르는 명령이 없었다.
//
// 이 시험은 Docker·Kafka·ClickHouse를 쓰지 않는다. 순수 함수·원문 계약만 본다.
// 구현 전 트리에는 loadtest/analytics/drill.mjs가 없어 시험마다 ERR_MODULE_NOT_FOUND로 따로 실패한다.
// 재시도·고정 대기·skip·only·todo를 쓰지 않는다. 드릴 자체(10회×2 실행)는 측정 창 몫이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DRILL_FILE = resolve(HERE, '..', 'analytics', 'drill.mjs');
const RUN_FILE = resolve(HERE, '..', 'analytics', 'run.mjs');

/** 구현 몫인 새 드라이버. 구현 전 트리에는 없다 */
const drillModule = () => import('../analytics/drill.mjs');
/** T1에서 고정된 계약(드릴 계획·분류·요약·호스트 문·치명 오류 깃발)은 그대로 쓴다 */
const crashModule = () => import('../analytics/crash.mjs');
/** 자식 실행기. `--run-id`를 받는지 원문 계약으로 본다 */
const runModule = () => import('../analytics/run.mjs');

const drillSource = () => readFileSync(DRILL_FILE, 'utf8');

const HOST_OK = Object.freeze({ ok: true, p95: 12.3, samples: 12, reason: '' });
const HOST_BAD = Object.freeze({ ok: false, p95: 91.2, samples: 12, reason: '호스트 CPU p95 91.2% ≥ 80%: 공식 S4를 시작하지 않는다' });
const STARTED = '2026-12-12T01:00:00.000Z';
const ENDED = '2026-12-12T02:30:00.000Z';
const COMMAND = 'node loadtest/analytics/drill.mjs --reps 10 --out .cache/f048/segv-drill-test';
const HEAD = '0ef3250b0a1969ae9f02819a557fbc28eef7ccce';

/** 회차 하나의 정상 기록. `exit.kind: 'ok'`는 '시작이 살아 끝까지 돌았다'는 뜻이다 */
function okRun(item, extra = {}) {
  return {
    rep: item.rep,
    mode: item.mode,
    runId: item.runId,
    out: item.out,
    log: `${item.out}/../logs/${item.runId}.log`,
    startedAt: STARTED,
    endedAt: ENDED,
    code: 0,
    signal: null,
    timedOut: false,
    exit: { kind: 'ok', code: 0, signal: null },
    runStatus: 'pass',
    runVerdict: 'pass',
    ...extra,
  };
}

/** classifyDrillRun이 `{kind,...}`를 내든 `{exit:{kind},...}`를 내든 같은 뜻으로 읽는다(계획 §3.4가 반환 모양을 정하지 않았다) */
const kindOf = (r) => r?.kind ?? r?.exit?.kind;
const runStatusOf = (r) => r?.runStatus ?? r?.exit?.runStatus;
const runVerdictOf = (r) => r?.runVerdict ?? r?.exit?.runVerdict;

test('F08T3 ①-1 드릴 CLI 인자는 기본값(reps 10·hot-duration 60·timeout-min 10)을 쓰고, 범위 밖·모르는 인자·--help를 가른다', async () => {
  const m = await drillModule();
  assert.equal(typeof m.parseDrillArgs, 'function', 'drill.mjs에 parseDrillArgs가 없다');
  assert.equal(typeof m.main, 'function', 'drill.mjs에 main이 없다');

  const defaults = m.parseDrillArgs([]);
  assert.equal(defaults.reps, 10, '공식 드릴은 10회다');
  assert.equal(defaults.hotDuration, 60, '드릴 hot은 60초 시작 드릴이다(S4 30분이 아니다)');
  assert.equal(defaults.timeoutMin, 10, '자식 한 실행의 시간 상한 기본은 10분이다');
  assert.equal(defaults.keep, false, '기본은 회차마다 컨테이너를 지운다');
  assert.match(defaults.out, /^\.cache[\\/]f048[\\/]segv-drill-\d{8}-\d{6}$/, '기본 산출물 폴더는 .cache/f048/segv-drill-<YYYYMMDD-HHmmss>다');

  const given = m.parseDrillArgs(['--reps', '10', '--out', '.cache/f048/segv-drill-test', '--hot-duration', '60', '--timeout-min', '10', '--keep']);
  assert.equal(given.reps, 10);
  assert.equal(given.out, '.cache/f048/segv-drill-test');
  assert.equal(given.hotDuration, 60);
  assert.equal(given.timeoutMin, 10);
  assert.equal(given.keep, true);

  assert.equal(m.parseDrillArgs(['--reps', '1']).reps, 1);
  assert.equal(m.parseDrillArgs(['--reps', '100']).reps, 100);
  for (const bad of [['--reps', '0'], ['--reps', '101'], ['--reps', '1.5'], ['--reps', 'abc'], ['--nope'], ['--out']]) {
    assert.throws(() => m.parseDrillArgs(bad), `인자 ${JSON.stringify(bad)}를 받아들이면 안 된다`);
  }

  assert.equal(m.parseDrillArgs(['--help']).help, true);
  assert.equal(await m.main(['--help']), 0, '--help는 사용법을 찍고 0으로 끝난다');
  assert.equal(await m.main(['--reps', '0']), 2, '사용법 오류는 2로 끝난다(드릴을 시작하지 않는다)');
});

test('F08T3 ①-2 계획은 10회×(스모크→hot) 20 실행이고, 회차마다 다른 폴더·실행 ID를 쓰며 드릴 보고에 그대로 실린다', async () => {
  const m = await drillModule();
  const crash = await crashModule();
  assert.equal(typeof crash.startupDrillPlan, 'function');

  const outRoot = '.cache/f048/segv-drill-test';
  const plan = crash.startupDrillPlan({ reps: 10, outRoot });
  assert.equal(plan.length, 20, '10회 × (스모크 → hot) = 20 실행이어야 한다');
  for (let i = 0; i < 10; i += 1) {
    assert.deepEqual(plan.slice(i * 2, i * 2 + 2).map((r) => r.mode), ['smoke', 'hot'], `${i + 1}회차 순서`);
  }
  assert.equal(new Set(plan.map((r) => r.out)).size, 20, '회차·모드마다 산출물 폴더가 달라야 한다');
  assert.equal(new Set(plan.map((r) => r.runId)).size, 20, '회차·모드마다 실행 ID가 달라야 한다');
  for (const item of plan) {
    assert.equal(item.rep, Math.floor(plan.indexOf(item) / 2) + 1);
    assert.match(item.runId, /^segv-drill-r\d{2}-(smoke|hot)$/);
    assert.ok(item.out.startsWith(`${outRoot}/r`), item.out);
  }

  assert.equal(typeof m.drillReportOf, 'function', 'drill.mjs에 drillReportOf가 없다');
  const report = m.drillReportOf({ plan, runs: [], hostGate: HOST_OK, startedAt: STARTED, endedAt: ENDED, command: COMMAND, head: HEAD });
  assert.equal(report.reps, 10, '보고의 reps는 회차(10)다');
  assert.deepEqual(report.plan, plan, '보고의 plan은 실행 계획 그대로다');
  assert.equal(report.retries, 0, '드릴은 실패한 회차를 다시 띄우지 않는다');
});

test('F08T3 ②-1 자식 명령은 하네스 본체에도 치명 오류 보고서 깃발을 붙이고, run.mjs·--run-id·--out을 넘긴다', async () => {
  const m = await drillModule();
  const crash = await crashModule();
  assert.equal(typeof m.drillChildCommand, 'function', 'drill.mjs에 drillChildCommand가 없다');
  assert.equal(typeof crash.fatalNodeFlags, 'function');

  const outRoot = '.cache/f048/segv-drill-test';
  const item = { rep: 1, mode: 'smoke', runId: 'segv-drill-r01-smoke', out: `${outRoot}/r01-smoke` };
  const raw = m.drillChildCommand({ item, outRoot, node: 'node', runFile: RUN_FILE });
  const cmd = Array.isArray(raw) ? { command: null, args: raw } : raw;
  assert.ok(Array.isArray(cmd.args), 'drillChildCommand는 args 배열을 내야 한다');
  if (cmd.command !== null) assert.equal(cmd.command, 'node', '자식 명령은 node다');

  const args = cmd.args;
  const runFileAt = args.indexOf(RUN_FILE);
  assert.ok(runFileAt >= 3, '치명 오류 깃발 바로 뒤에 run.mjs가 없다');
  assert.deepEqual(args.slice(runFileAt - 3, runFileAt), ['--report-on-fatalerror', args[runFileAt - 2], '--report-compact'], '치명 오류 보고서 깃발이 하네스 본체 명령 앞에 없다');
  assert.match(args[runFileAt - 2], /^--report-dir=/, '보고서 폴더 깃발이 없다');
  assert.match(args[runFileAt - 2], /segv-drill-test/, '보고서 폴더는 드릴 산출물 아래다');
  assert.match(args[runFileAt - 2], /crash$/, '보고서 폴더 이름은 crash다');
  assert.equal(args[runFileAt + 1], 'smoke', '스모크는 추가 인자 없이 smoke다');

  const runIdAt = args.indexOf('--run-id');
  const outAt = args.indexOf('--out');
  assert.ok(runIdAt > runFileAt, '--run-id가 모드 뒤에 없다');
  assert.equal(args[runIdAt + 1], item.runId, '계획의 실행 ID를 그대로 넘긴다');
  assert.ok(outAt > runFileAt, '--out이 모드 뒤에 없다');
  assert.equal(args[outAt + 1], item.out, '회차 산출물 폴더를 그대로 넘긴다');
  assert.ok(runIdAt < outAt, '자식 회차 ID가 산출물 폴더보다 먼저다');
});

test('F08T3 ②-2 hot 자식은 S4와 같은 모양(4500·60·11·12·2)이고, run.mjs가 --run-id를 받는다', async () => {
  const m = await drillModule();
  const outRoot = '.cache/f048/segv-drill-test';
  const hot = { rep: 2, mode: 'hot', runId: 'segv-drill-r02-hot', out: `${outRoot}/r02-hot` };
  const raw = m.drillChildCommand({ item: hot, outRoot, hotDuration: 60, node: 'node', runFile: RUN_FILE });
  const args = Array.isArray(raw) ? raw : raw.args;
  const runFileAt = args.indexOf(RUN_FILE);
  assert.ok(runFileAt >= 0, '자식 명령에 run.mjs가 없다');
  const valueOf = (flag) => {
    const at = args.indexOf(flag);
    assert.ok(at >= 0, `hot 자식에 ${flag}가 없다`);
    return args[at + 1];
  };
  assert.equal(args[runFileAt + 1], 'hot');
  assert.equal(valueOf('--hot-rate'), '4500', 'S4와 같은 핫 초당 4,500건');
  assert.equal(valueOf('--duration'), '60', '드릴 hot은 60초만 돈다(30분 S4가 아니다)');
  assert.equal(valueOf('--background-events'), '11');
  assert.equal(valueOf('--partitions'), '12');
  assert.equal(valueOf('--workers'), '2');
  assert.equal(args[args.indexOf('--run-id') + 1], hot.runId);
  assert.equal(args[args.indexOf('--out') + 1], hot.out);

  const smokeRaw = m.drillChildCommand({ item: { rep: 2, mode: 'smoke', runId: 'segv-drill-r02-smoke', out: `${outRoot}/r02-smoke` }, outRoot, hotDuration: 60, node: 'node', runFile: RUN_FILE });
  const smokeArgs = Array.isArray(smokeRaw) ? smokeRaw : smokeRaw.args;
  const smokeRunFileAt = smokeArgs.indexOf(RUN_FILE);
  assert.ok(smokeRunFileAt >= 0, '스모크 자식 명령에 run.mjs가 없다');
  assert.equal(smokeArgs[smokeRunFileAt + 1], 'smoke');
  assert.ok(!smokeArgs.includes('--hot-rate'), '스모크에 hot 인자를 붙이지 않는다');
  assert.ok(!smokeArgs.includes('--duration'), '스모크는 run.mjs 기본 30초를 쓴다');

  const run = await runModule();
  const parsed = run.parseArgs(['hot', '--run-id', 'segv-drill-r02-hot']);
  assert.equal(parsed.runId, 'segv-drill-r02-hot', 'run.mjs parseArgs가 --run-id를 받아야 한다');
  assert.equal(run.parseArgs(['smoke', '--run-id', 'x', '--out', 'y']).runId, 'x');
});

test('F08T3 ③-1 회차 분류는 세그폴트·시간 초과를 먼저 가르고, run.json의 pass·fail·invalid는 종료 1·3이어도 시작 생존(ok)이다', async () => {
  const m = await drillModule();
  const crash = await crashModule();
  assert.equal(typeof m.classifyDrillRun, 'function', 'drill.mjs에 classifyDrillRun이 없다');

  // ① 세그폴트 먼저: POSIX 139·Windows 0xC0000005(부호 없음/있음)·SIGSEGV
  for (const code of [139, 3221225477, -1073741819, 0xc0000005]) {
    assert.equal(kindOf(m.classifyDrillRun({ code, signal: null })), 'segv', `종료 코드 ${code}`);
  }
  assert.equal(kindOf(m.classifyDrillRun({ code: null, signal: 'SIGSEGV' })), 'segv');
  assert.equal(kindOf(m.classifyDrillRun({ code: '0xC0000005', signal: null })), 'segv', '문자열 종료 코드도 같은 뜻이다');
  // 세그폴트가 시간 초과보다 먼저다(죽은 까닭을 덮지 않는다)
  assert.equal(kindOf(m.classifyDrillRun({ code: 139, signal: null, timedOut: true, runJson: { status: 'pass' } })), 'segv');

  // ② 시간 초과
  assert.equal(kindOf(m.classifyDrillRun({ code: null, signal: 'SIGKILL', timedOut: true })), 'timeout');
  assert.equal(kindOf(m.classifyDrillRun({ code: 1, timedOut: true, runJson: { status: 'pass' } })), 'timeout', '시간 초과가 run.json보다 먼저다');

  // ③ 시작 생존(ok): run.json status가 pass·fail·invalid이고 시그널이 없으면 종료 1·3도 시작 실패가 아니다
  const okCases = [
    { code: 0, runJson: { status: 'pass', verdict: 'pass' } },
    { code: 1, runJson: { status: 'fail', verdict: 'fail' } },
    { code: 3, runJson: { status: 'invalid', verdict: 'invalid' } },
    { code: 1, runJson: { status: 'pass', verdict: 'pass' } },
  ];
  for (const c of okCases) {
    const r = m.classifyDrillRun({ code: c.code, signal: null, runJson: c.runJson });
    assert.equal(kindOf(r), 'ok', `status ${c.runJson.status}·종료 ${c.code}는 시작 생존이다`);
    assert.equal(runStatusOf(r), c.runJson.status, 'runStatus를 함께 남긴다');
    assert.equal(runVerdictOf(r), c.runJson.verdict, 'runVerdict를 함께 남긴다');
  }

  // ④ 그 밖은 실패: run.json 없음·error·starting, 종료 2(사용법 오류), 세그폴트 아닌 시그널
  for (const c of [
    { code: 1, runJson: null },
    { code: 0, runJson: { status: 'error' } },
    { code: 1, runJson: { status: 'starting' } },
    { code: 2, runJson: { status: 'pass' } },
    { code: null, signal: 'SIGTERM', runJson: { status: 'pass' } },
  ]) {
    assert.equal(kindOf(m.classifyDrillRun(c)), 'failed', JSON.stringify(c));
  }

  // crash.mjs의 기존 계약도 드릴이 그대로 쓴다
  assert.equal(crash.classifyStartupExit({ code: 139 }).kind, 'segv');
  assert.equal(crash.classifyStartupExit({ code: '0xC0000005' }).kind, 'segv');
  assert.equal(crash.classifyStartupExit({ code: null, signal: 'SIGSEGV' }).kind, 'segv');
  assert.equal(crash.classifyStartupExit({ code: null, timedOut: true }).kind, 'timeout');
  assert.equal(crash.classifyStartupExit({ code: 0 }).kind, 'ok');
  assert.equal(crash.classifyStartupExit({ code: 1 }).kind, 'failed');
});

test('F08T3 ③-2 요약은 세그폴트 1회라도 tool-defect로 공식 S4를 막고, 20/20 생존만 clean·officialAllowed true다', async () => {
  const m = await drillModule();
  const crash = await crashModule();
  assert.equal(typeof crash.summarizeStartupDrill, 'function');
  assert.match(drillSource(), /summarizeStartupDrill/, 'drill.mjs가 기존 드릴 요약을 쓰지 않는다');

  const plan = crash.startupDrillPlan({ reps: 10, outRoot: '.cache/f048/segv-drill-test' });
  const cleanRuns = plan.map((item) => okRun(item));
  const clean = crash.summarizeStartupDrill(cleanRuns);
  assert.equal(clean.verdict, 'clean');
  assert.equal(clean.officialAllowed, true, '20/20 생존만 30분 S4를 시작할 수 있다');
  assert.equal(clean.runs, 20);
  assert.equal(clean.reps, 10);
  assert.equal(clean.segv, 0);
  assert.equal(clean.reproduced, '0/10');
  assert.equal(clean.retries, 0, '재시도로 덮지 않는다');

  const segvRuns = plan.map((item) => okRun(item));
  segvRuns[3] = okRun(plan[3], { code: 139, exit: { kind: 'segv', code: 139, signal: null }, runStatus: 'error', runVerdict: null });
  const segv = crash.summarizeStartupDrill(segvRuns);
  assert.equal(segv.verdict, 'tool-defect', '세그폴트 1회라도 나오면 도구 결함이다');
  assert.equal(segv.officialAllowed, false, '세그폴트가 나면 공식 S4를 하지 않는다');
  assert.equal(segv.segv, 1);
  assert.equal(segv.reproduced, '1/10', '재현률은 실행 20개가 아니라 회차 10회 기준이다');
  assert.equal(segv.retries, 0);

  const failedRuns = plan.map((item) => okRun(item));
  failedRuns[0] = okRun(plan[0], { code: 1, exit: { kind: 'failed', code: 1, signal: null }, runStatus: 'error', runVerdict: null });
  const failed = crash.summarizeStartupDrill(failedRuns);
  assert.equal(failed.verdict, 'failed', '세그폴트가 아닌 시작 실패는 failed다');
  assert.equal(failed.officialAllowed, false);
  assert.equal(failed.segv, 0);

  const timeoutRuns = plan.map((item) => okRun(item));
  timeoutRuns[1] = okRun(plan[1], { code: null, signal: 'SIGKILL', timedOut: true, exit: { kind: 'timeout', code: null, signal: 'SIGKILL' }, runStatus: null, runVerdict: null });
  const timeout = crash.summarizeStartupDrill(timeoutRuns);
  assert.equal(timeout.verdict, 'failed');
  assert.equal(timeout.timeouts, 1);
  assert.equal(timeout.officialAllowed, false);

  const empty = crash.summarizeStartupDrill([]);
  assert.equal(empty.verdict, 'failed', '실행이 없으면 clean이 아니다');
  assert.equal(empty.officialAllowed, false);
});

test('F08T3 ④-1 드릴 보고는 batch·plan·runs·summary·hostGate·retries 0·status를 싣고, ndjson·admin-calls·로그를 남긴다', async () => {
  const m = await drillModule();
  const crash = await crashModule();
  const plan = crash.startupDrillPlan({ reps: 10, outRoot: '.cache/f048/segv-drill-test' });
  const runs = plan.map((item) => okRun(item));
  const report = m.drillReportOf({ plan, runs, hostGate: HOST_OK, startedAt: STARTED, endedAt: ENDED, command: COMMAND, head: HEAD });

  assert.equal(report.batch, 'F-04-8-segv');
  assert.equal(report.command, COMMAND);
  assert.equal(report.head, HEAD);
  assert.equal(report.startedAt, STARTED);
  assert.equal(report.endedAt, ENDED);
  assert.equal(report.reps, 10);
  assert.deepEqual(report.plan, plan);
  assert.equal(report.runs.length, 20);
  assert.deepEqual(report.hostGate, HOST_OK);
  assert.equal(report.summary.verdict, 'clean');
  assert.equal(report.summary.officialAllowed, true);
  assert.equal(report.summary.runs, 20);
  assert.equal(report.retries, 0);
  assert.equal(report.status, 'clean');

  const first = report.runs[0];
  for (const key of ['rep', 'mode', 'runId', 'exit', 'runStatus']) {
    assert.ok(Object.hasOwn(first, key), `drill.json runs 줄에 ${key}가 없다`);
  }
  assert.equal(first.rep, 1);
  assert.equal(first.mode, 'smoke');
  assert.equal(first.runId, plan[0].runId);
  assert.equal(first.exit.kind, 'ok');
  assert.equal(first.runStatus, 'pass');

  const segvRuns = plan.map((item) => okRun(item));
  segvRuns[4] = okRun(plan[4], { code: 139, exit: { kind: 'segv', code: 139, signal: null }, runStatus: 'error', runVerdict: null });
  const bad = m.drillReportOf({ plan, runs: segvRuns, hostGate: HOST_OK, startedAt: STARTED, endedAt: ENDED, command: COMMAND, head: HEAD });
  assert.equal(bad.summary.verdict, 'tool-defect');
  assert.equal(bad.summary.officialAllowed, false);
  assert.equal(bad.summary.reproduced, '1/10');
  assert.equal(bad.status, 'tool-defect', '보고 status도 요약 판정을 따른다');
  assert.equal(bad.retries, 0);

  // 파일 계약(원문): drill-runs.ndjson 한 줄, 합친 admin-calls.ndjson, logs/<runId>.log, drill.json
  const src = drillSource();
  assert.match(src, /drill-runs\.ndjson/, '회차별 ndjson을 쓰지 않는다');
  for (const key of ['rep', 'mode', 'runId', 'out', 'log', 'startedAt', 'endedAt', 'code', 'signal', 'timedOut', 'exit', 'runStatus', 'runVerdict']) {
    assert.match(src, new RegExp(`\\b${key}\\b`), `drill-runs.ndjson 줄 모양의 ${key}가 원문에 없다`);
  }
  assert.match(src, /admin-calls\.ndjson/, '회차 관리 클라이언트 호출을 합치지 않는다');
  assert.match(src, /runId/, '합친 admin-calls.ndjson 줄에 실행 ID를 붙이지 않는다');
  assert.match(src, /logs/, '자식 stdout·stderr를 logs/<runId>.log에 남기지 않는다');
  assert.match(src, /drill\.json/, '최종 drill.json을 쓰지 않는다');
});

test('F08T3 ④-2 끝 코드는 clean 0·도구 결함/실패 1·호스트 문 실패 3이고, 실패 회차 컨테이너만 지우며 재시도하지 않는다', async () => {
  const m = await drillModule();
  const crash = await crashModule();
  assert.equal(typeof m.drillExitCodeOf, 'function', 'drill.mjs에 drillExitCodeOf가 없다');

  const plan = crash.startupDrillPlan({ reps: 10, outRoot: '.cache/f048/segv-drill-test' });
  const cleanRuns = plan.map((item) => okRun(item));
  const clean = m.drillReportOf({ plan, runs: cleanRuns, hostGate: HOST_OK, startedAt: STARTED, endedAt: ENDED, command: COMMAND, head: HEAD });
  assert.equal(m.drillExitCodeOf({ summary: clean.summary, hostGate: HOST_OK }), 0, 'officialAllowed true만 0이다');
  assert.equal(m.drillExitCodeOf({ summary: { ...clean.summary, verdict: 'tool-defect', officialAllowed: false, segv: 1 }, hostGate: HOST_OK }), 1);
  assert.equal(m.drillExitCodeOf({ summary: { ...clean.summary, verdict: 'failed', officialAllowed: false }, hostGate: HOST_OK }), 1);
  assert.equal(m.drillExitCodeOf({ summary: clean.summary, hostGate: HOST_BAD }), 3, '호스트 CPU 문 실패는 실행 전 거부(3)다');

  const refused = m.drillReportOf({ plan, runs: [], hostGate: HOST_BAD, startedAt: STARTED, endedAt: ENDED, command: COMMAND, head: HEAD });
  assert.equal(refused.status, 'refused', '호스트 문 실패는 회차를 시작하지 않고 refused로 남긴다');
  assert.equal(refused.hostGate.ok, false);
  assert.deepEqual(refused.runs, [], '거부하면 실행 기록이 없다');
  assert.equal(refused.retries, 0);

  // 30분 S4 문: 드릴 기본 hot은 60초이고 자식 상한은 10분이다. S4(1800초)는 드릴이 아니다
  const defaults = m.parseDrillArgs([]);
  assert.equal(defaults.hotDuration, 60);
  assert.equal(defaults.timeoutMin, 10);

  // 실패·시간 초과 뒤에는 그 회차 ID의 컨테이너만 지운다(다른 측정 창의 peaket.f048 컨테이너를 건드리지 않는다)
  const src = drillSource();
  assert.match(src, /cleanupContainers\s*\(/, '회차 컨테이너를 지우지 않는다');
  assert.match(src, /cleanupContainers\s*\(\s*(?:[A-Za-z_$][\w$]*\.)?runId\s*\)/, '회차 ID로만 컨테이너를 지우지 않는다');
  assert.match(src, /timedOut/, '시간 초과를 기록하지 않는다');
});
