// F-08-t1 IR-03·IR-04: k6 summary.json에서 soak 사전 점검·판정 입력을 잇는 변환·호출 경로와
// parseSoakCommandArgs JSDoc 위치를 고정하는 시험 (F-08-5, NFR-027, OPS-170).
// 계획: docs/review/plans/F-08-soak-summary-2026-12-16.md.
// Docker·kind·k6를 쓰지 않고 Node 표준 라이브러리만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as soak from '../runner/soak.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

const WARMUP_MINUTES = 30;
const SOAK_MINUTES = 360;

/** k6가 v1-soak.js의 handleSummary로 쓰는 summary.json 꼴. metrics 아래에 카운터를 두고 맨 위에는 mainRequests만 둔다 */
function k6Summary({
  mainRequests = 6_000,
  includeMainTop = true,
  includeMainMetric = true,
  dropped = 0,
  setupFailed = 0,
  limitHits = 0,
  wsConnections = 0,
} = {}) {
  const metrics = {
    dropped_iterations: { values: { count: dropped } },
    setup_failed: { values: { count: setupFailed } },
    limit_hit: { values: { count: limitHits } },
    ws_connections: { values: { count: wsConnections } },
    soak_records_total: { values: { count: 6_000 } },
  };
  if (includeMainMetric) metrics['http_reqs{phase:main}'] = { values: { count: mainRequests } };
  return {
    generated_at: '2026-12-16T02:30:00.000Z',
    ...(includeMainTop ? { mainRequests } : {}),
    metrics,
    root_group: {},
    options: {},
    state: {},
  };
}

/** 예열 뒤 1분 간격 표본 n개 */
function windowSamples(n, { start = 100, perHour = 0.5 } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const min = WARMUP_MINUTES + i;
    const value = start + perHour * ((min - WARMUP_MINUTES) / 60);
    return { min, heapAfterGcMb: value, rssMb: value, openFds: value, activeHandles: value, dbConns: value, redisConns: value };
  });
}

/** judgeNFR027 입력 하나(nfr 통과 값). 요약에서 읽을 dropped·mainRequests·limitHits는 빼 둔다 */
function nfrRun(over = {}) {
  return {
    target: 'purchase-svc',
    durationMin: SOAK_MINUTES,
    warmupMin: WARMUP_MINUTES,
    samples: windowSamples(331),
    restarts: 0,
    dropped: 0,
    generator: { cpuPct: 50, memoryPct: 50 },
    host: { cpuPct: 50, procsRunning: 8, logicalCpus: 32 },
    dependencyRestarts: 0,
    p99: {
      startWindow: { fromMin: 30, toMin: 60, p99Ms: 150 },
      endWindow: { fromMin: 330, toMin: 360, p99Ms: 160 },
      overallMs: 999,
    },
    errors: { trials: 10_000, violations: 1, expectedRejections: 100, cpUpper: 0.0005 },
    rehearsal: false,
    ...over,
  };
}

/** run.summary에 원문 k6 요약을 넣고, 맨 위 dropped를 뺀 판정 입력 */
function runWithSummary(summary, over = {}) {
  const base = nfrRun();
  delete base.dropped;
  return { ...base, summary, ...over };
}

/** 사전 점검 입력(표본 11개·발생기·호스트 통과 값). summary는 따로 넣는다 */
function preflightInput(over = {}) {
  return {
    target: 'purchase-svc',
    durationMin: 10,
    samples: Array.from({ length: 11 }, (_, min) => ({ min, heapAfterGcMb: 100, rssMb: 200, openFds: 50, activeHandles: 10, dbConns: 16, redisConns: 4 })),
    generator: { cpuPct: 50, memoryPct: 60 },
    host: { cpuPct: 50, procsRunning: 8, logicalCpus: 32 },
    ...over,
  };
}

// ---------------------------------------------------------------------------------------------
// F08SS ①: k6 요약 변환

test('F08SS ① soakSummaryOf는 k6 요약의 metrics와 옛 맨 위 칸을 읽고 없는 값을 0으로 채우지 않는다', () => {
  assert.equal(typeof soak.soakSummaryOf, 'function', 'runner/soak.mjs에 soakSummaryOf가 없다');

  // metrics 아래 카운터를 읽는다. 맨 위 mainRequests가 없어도 metrics의 0을 0으로 읽는다
  const raw = k6Summary({ mainRequests: 12_345, includeMainTop: false, dropped: 2, setupFailed: 3, limitHits: 4, wsConnections: 5 });
  assert.deepEqual(soak.soakSummaryOf(raw), { dropped: 2, setupFailed: 3, limitHits: 4, mainRequests: 12_345, wsConnections: 5 });
  assert.deepEqual(
    soak.soakSummaryOf(k6Summary({ mainRequests: 0, includeMainTop: false, dropped: 0, setupFailed: 0, limitHits: 0, wsConnections: 0 })),
    { dropped: 0, setupFailed: 0, limitHits: 0, mainRequests: 0, wsConnections: 0 },
    '0을 null이나 다른 수로 바꾸면 0건 규칙이 빠진다',
  );

  // metrics와 맨 위 값이 다르면 k6 지표인 metrics를 먼저 믿는다
  assert.equal(
    soak.soakSummaryOf({ ...k6Summary({ mainRequests: 0, includeMainTop: true }), mainRequests: 9_999 }).mainRequests,
    0,
    '맨 위 mainRequests가 남아 있어도 metrics의 0건을 덮으면 안 된다',
  );

  // 옛 맨 위 칸만 있는 입력도 읽는다
  assert.deepEqual(
    soak.soakSummaryOf({ dropped: 0, setupFailed: 0, mainRequests: 500, wsConnections: 7, limitHits: 2 }),
    { dropped: 0, setupFailed: 0, limitHits: 2, mainRequests: 500, wsConnections: 7 },
  );

  // 없는 값·비정상 값은 0으로 채우지 않고 null이다
  const missing = soak.soakSummaryOf({ metrics: {}, mainRequests: 99 });
  assert.equal(missing.dropped, null);
  assert.equal(missing.setupFailed, null);
  assert.equal(missing.limitHits, null);
  assert.equal(missing.mainRequests, 99, 'metrics의 main 지표가 없으면 옛 맨 위 mainRequests로 내려간다');
  assert.equal(missing.wsConnections, null);

  for (const empty of [null, undefined, {}, { metrics: {} }]) {
    assert.deepEqual(
      soak.soakSummaryOf(empty),
      { dropped: null, setupFailed: null, limitHits: null, mainRequests: null, wsConnections: null },
      `${JSON.stringify(empty)}를 0으로 채우면 안 된다`,
    );
  }
  const bad = soak.soakSummaryOf({
    dropped: '0',
    metrics: {
      dropped_iterations: { values: { count: NaN } },
      setup_failed: { values: { count: '1' } },
      limit_hit: { values: { count: Infinity } },
      'http_reqs{phase:main}': { values: { count: '0' } },
      ws_connections: { values: { count: null } },
    },
  });
  assert.deepEqual(bad, { dropped: null, setupFailed: null, limitHits: null, mainRequests: null, wsConnections: null });
});

// ---------------------------------------------------------------------------------------------
// F08SS ②: 사전 점검의 실제 요약 입력

test('F08SS ② preflightOf는 k6 summary.json 원문을 그대로 받아 맨 위 mainRequests 유무와 무관하게 0건·dropped·setup 실패를 막는다', () => {
  // 맨 위 mainRequests가 있는 원문과 없는 원문 모두 통과해야 한다
  assert.deepEqual(
    soak.preflightOf({ ...preflightInput(), summary: k6Summary({ mainRequests: 6_000, includeMainTop: true }) }),
    { ok: true, reasons: [] },
  );
  assert.deepEqual(
    soak.preflightOf({ ...preflightInput(), summary: k6Summary({ mainRequests: 6_000, includeMainTop: false }) }),
    { ok: true, reasons: [] },
    'summary.json을 그대로 넣으면 dropped·setupFailed를 맨 위에서 못 읽어 늘 막힌다',
  );

  // 맨 위 mainRequests가 빠져도 metrics의 0건을 읽어 막는다
  const zero = soak.preflightOf({ ...preflightInput(), summary: k6Summary({ mainRequests: 0, includeMainTop: false }) });
  assert.equal(zero.ok, false, '본구간 main 요청 0건을 통과로 세면 안 된다');
  assert.match(zero.reasons.join(' '), /본구간|main/);

  // 맨 위 mainRequests가 6,000이어도 metrics가 0이면 막는다
  const staleTop = soak.preflightOf({
    ...preflightInput(),
    summary: { ...k6Summary({ mainRequests: 0, includeMainTop: true }), mainRequests: 6_000 },
  });
  assert.equal(staleTop.ok, false, '맨 위 mainRequests만 보고 metrics의 0건을 지나치면 안 된다');

  const dropped = soak.preflightOf({ ...preflightInput(), summary: k6Summary({ mainRequests: 6_000, dropped: 1, includeMainTop: false }) });
  assert.equal(dropped.ok, false);
  assert.match(dropped.reasons.join(' '), /dropped/);

  const setupFailed = soak.preflightOf({ ...preflightInput(), summary: k6Summary({ mainRequests: 6_000, setupFailed: 1, includeMainTop: false }) });
  assert.equal(setupFailed.ok, false);
  assert.match(setupFailed.reasons.join(' '), /setup/);

  // main 지표가 없고 맨 위 값도 없으면 0으로 채우지 않고 막는다
  const missing = soak.preflightOf({ ...preflightInput(), summary: k6Summary({ includeMainMetric: false, includeMainTop: false }) });
  assert.equal(missing.ok, false);
  assert.match(missing.reasons.join(' '), /본구간|main/);

  // metrics의 main 지표가 없어도 옛 맨 위 mainRequests가 있으면 그 값을 쓴다
  assert.equal(
    soak.preflightOf({ ...preflightInput(), summary: k6Summary({ mainRequests: 5_000, includeMainMetric: false, includeMainTop: true }) }).ok,
    true,
  );

  // realtime-gw는 metrics의 ws_connections를 연결 수로 본다
  const wsBase = { ...preflightInput(), target: 'realtime-gw' };
  assert.equal(
    soak.preflightOf({ ...wsBase, summary: k6Summary({ mainRequests: 0, includeMainTop: false, wsConnections: 1 }) }).ok,
    true,
  );
  const wsZero = soak.preflightOf({ ...wsBase, summary: k6Summary({ mainRequests: 0, includeMainTop: false, wsConnections: 0 }) });
  assert.equal(wsZero.ok, false);
  assert.match(wsZero.reasons.join(' '), /연결|ws/i);
});

// ---------------------------------------------------------------------------------------------
// F08SS ③: 판정의 실제 요약 입력

test('F08SS ③ judgeNFR027은 run.summary의 k6 요약에서 dropped·limit_hit·mainRequests를 읽어 0건 규칙과 예산을 적용한다', () => {
  // 맨 위 mainRequests 없이 metrics의 http_reqs{phase:main} 0이면 무효다
  const zero = soak.judgeNFR027(runWithSummary(k6Summary({ mainRequests: 0, includeMainTop: false })));
  assert.equal(zero.verdict, '무효', 'metrics의 본구간 main 요청 0건이 옛 산출물 예외로 빠지면 안 된다');
  assert.match(zero.reasons.join(' '), /본구간|main/);
  assert.equal(zero.validity.mainRequests, 0);

  assert.equal(soak.judgeNFR027(runWithSummary(k6Summary({ mainRequests: 12_000, includeMainTop: false }))).verdict, '통과');
  assert.equal(soak.judgeNFR027(runWithSummary(k6Summary({ mainRequests: 12_000, includeMainTop: false }))).validity.mainRequests, 12_000);

  // dropped_iterations도 metrics에서 읽는다
  const dropped = soak.judgeNFR027(runWithSummary(k6Summary({ mainRequests: 12_000, dropped: 1, includeMainTop: false })));
  assert.equal(dropped.verdict, '무효');
  assert.match(dropped.reasons.join(' '), /dropped/);
  assert.equal(dropped.validity.dropped, 1);

  // limit_hit도 metrics에서 읽어 예산과 견준다
  const within = soak.judgeNFR027(
    runWithSummary(k6Summary({ mainRequests: 12_000, limitHits: 100, includeMainTop: false }), { limitHitBudget: 100 }),
  );
  assert.equal(within.verdict, '통과');
  assert.equal(within.validity.limitHits, 100);
  assert.equal(within.validity.limitHitBudget, 100);
  const over = soak.judgeNFR027(
    runWithSummary(k6Summary({ mainRequests: 12_000, limitHits: 101, includeMainTop: false }), { limitHitBudget: 100 }),
  );
  assert.equal(over.verdict, '판정 못 함');
  assert.match(over.reasons.join(' '), /limit_hit/);

  // 옛 산출물처럼 main 지표가 없으면 0건 규칙을 적용하지 않는다(나머지가 유효하면 통과)
  const oldSummary = {
    metrics: {
      dropped_iterations: { values: { count: 0 } },
      setup_failed: { values: { count: 0 } },
      limit_hit: { values: { count: 0 } },
    },
  };
  const old = soak.judgeNFR027(runWithSummary(oldSummary));
  assert.equal(old.verdict, '통과');
  assert.equal(old.validity.mainRequests, null);

  // WebSocket 대상은 main 요청 0건 규칙을 적용하지 않는다
  assert.equal(
    soak.judgeNFR027(runWithSummary(k6Summary({ mainRequests: 0, includeMainTop: false }), { target: 'realtime-gw' })).verdict,
    '통과',
  );

  // 맨 위에 같은 이름의 유한수가 있으면 그 값을 먼저 쓴다
  const explicit = soak.judgeNFR027(
    nfrRun({
      dropped: 0,
      mainRequests: 12_000,
      limitHits: 0,
      summary: k6Summary({ mainRequests: 0, dropped: 1, limitHits: 999, includeMainTop: false }),
    }),
  );
  assert.equal(explicit.verdict, '통과');
  assert.equal(explicit.validity.dropped, 0);
  assert.equal(explicit.validity.limitHits, 0);
  assert.equal(explicit.validity.mainRequests, 12_000);
});

// ---------------------------------------------------------------------------------------------
// F08SS ④: 실제 명령 호출 경로

test('F08SS ④ soak 명령이 summary.json 파일을 읽어 preflight와 judge를 실제로 부른다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'f085-soak-summary-'));
  try {
    const writeJson = (name, value) => {
      const path = join(dir, name);
      writeFileSync(path, JSON.stringify(value, null, 2));
      return path;
    };
    const summaryGood = writeJson('summary-good.json', k6Summary({ mainRequests: 6_000, includeMainTop: false }));
    const summaryZero = writeJson('summary-zero.json', k6Summary({ mainRequests: 0, includeMainTop: false }));
    const summaryDropped = writeJson('summary-dropped.json', k6Summary({ mainRequests: 6_000, dropped: 1, includeMainTop: true }));
    const summaryLimit = writeJson('summary-limit.json', k6Summary({ mainRequests: 6_000, limitHits: 101, includeMainTop: false }));

    const preflightPath = writeJson('preflight-input.json', preflightInput());
    const preflightEmbeddedPath = writeJson('preflight-embedded.json', {
      ...preflightInput(),
      summary: k6Summary({ mainRequests: 6_000, includeMainTop: false }),
    });

    const judgeInput = nfrRun();
    delete judgeInput.dropped;
    const judgePath = writeJson('judge-input.json', judgeInput);
    const judgeBudgetPath = writeJson('judge-budget-input.json', { ...judgeInput, limitHitBudget: 100 });

    const cli = (...args) =>
      spawnSync(process.execPath, ['loadtest/runner/soak.mjs', ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
      });

    // preflight: 원문 summary.json 파일을 --summary로 넘긴다
    const good = cli('preflight', '--input', preflightPath, '--summary', summaryGood);
    assert.equal(good.status, 0, `preflight가 실패했다: ${good.stderr}`);
    assert.deepEqual(JSON.parse(good.stdout), { ok: true, reasons: [] });

    // summary가 입력 JSON 안에 있어도 된다(--summary 없음)
    const embedded = cli('preflight', '--input', preflightEmbeddedPath);
    assert.equal(embedded.status, 0, `preflight(입력 안 summary)가 실패했다: ${embedded.stderr}`);
    assert.deepEqual(JSON.parse(embedded.stdout), { ok: true, reasons: [] });

    const zero = cli('preflight', '--input', preflightPath, '--summary', summaryZero);
    assert.equal(zero.status, 1, '사전 점검이 ok:false면 끝 코드 1이어야 한다');
    const zeroOut = JSON.parse(zero.stdout);
    assert.equal(zeroOut.ok, false);
    assert.match(zeroOut.reasons.join(' '), /본구간|main/);

    const dropped = cli('preflight', '--input', preflightPath, '--summary', summaryDropped);
    assert.equal(dropped.status, 1);
    assert.match(JSON.parse(dropped.stdout).reasons.join(' '), /dropped/);

    // judge: 원문 summary.json에서 dropped·limit_hit·mainRequests를 읽는다
    const judged = cli('judge', '--input', judgePath, '--summary', summaryGood);
    assert.equal(judged.status, 0, `judge가 실패했다: ${judged.stderr}`);
    const judgedOut = JSON.parse(judged.stdout);
    assert.equal(judgedOut.verdict, '통과');
    assert.equal(judgedOut.validity.mainRequests, 6_000);

    const judgedZero = cli('judge', '--input', judgePath, '--summary', summaryZero);
    assert.equal(judgedZero.status, 0);
    const judgedZeroOut = JSON.parse(judgedZero.stdout);
    assert.equal(judgedZeroOut.verdict, '무효');
    assert.match(judgedZeroOut.reasons.join(' '), /본구간|main/);
    assert.equal(judgedZeroOut.validity.mainRequests, 0);

    const judgedDropped = cli('judge', '--input', judgePath, '--summary', summaryDropped);
    assert.equal(judgedDropped.status, 0);
    assert.equal(JSON.parse(judgedDropped.stdout).verdict, '무효');

    const judgedLimit = cli('judge', '--input', judgeBudgetPath, '--summary', summaryLimit);
    assert.equal(judgedLimit.status, 0);
    const judgedLimitOut = JSON.parse(judgedLimit.stdout);
    assert.equal(judgedLimitOut.verdict, '판정 못 함');
    assert.equal(judgedLimitOut.validity.limitHits, 101);

    // 인자 오류는 UsageError로 2다
    const missingInput = cli('preflight', '--summary', summaryGood);
    assert.equal(missingInput.status, 2);
    assert.match(missingInput.stderr, /--input/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------
// F08SS ⑤: IR-04 JSDoc 위치

test('F08SS ⑤ parseSoakCommandArgs JSDoc이 함수에 붙고 상수 SOAK_MIN_MEMORY_MI에는 상수 설명만 붙는다', () => {
  const src = read('loadtest', 'runner', 'args.mjs');

  const constAt = src.indexOf('const SOAK_MIN_MEMORY_MI');
  assert.ok(constAt > 0, 'args.mjs에 SOAK_MIN_MEMORY_MI 선언이 없다');
  const beforeConst = src.slice(0, constAt).trimEnd();
  assert.ok(beforeConst.endsWith('*/'), 'SOAK_MIN_MEMORY_MI 바로 위에 설명 주석이 없다');
  const constDoc = beforeConst.slice(beforeConst.lastIndexOf('/**'));
  assert.match(constDoc, /메모리/, 'SOAK_MIN_MEMORY_MI 설명에 무엇을 뜻하는지 없다');
  assert.doesNotMatch(constDoc, /@param|parseSoakArgs/, 'parseSoakCommandArgs의 JSDoc이 아직 SOAK_MIN_MEMORY_MI 앞에 붙어 있다(IR-04)');

  const fnAt = src.indexOf('function parseSoakCommandArgs(');
  assert.ok(fnAt > 0, 'args.mjs에 parseSoakCommandArgs가 없다');
  const beforeFn = src.slice(0, fnAt).trimEnd();
  assert.ok(beforeFn.endsWith('*/'), 'parseSoakCommandArgs 바로 위에 JSDoc이 없다(IR-04)');
  const fnDoc = beforeFn.slice(beforeFn.lastIndexOf('/**'));
  assert.match(fnDoc, /@param \{string\[\]\} argv/, 'parseSoakCommandArgs JSDoc에 argv 설명이 없다');
  assert.match(fnDoc, /parseSoakArgs/, 'parseSoakCommandArgs JSDoc이 parseSoakArgs 규칙을 쓴다고 설명하지 않는다');
});
