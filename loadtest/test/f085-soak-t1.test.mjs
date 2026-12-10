// F-08-5-soak-t1: 6시간 purchase 창의 토큰 만료·30초 다시 잡기·발생기 OOM·queue main 0을 넘는 도구 시험
// (F-08-5, NFR-027, V-T10, MSR-050).
// 계획: docs/review/plans/F-08-t1-2026-12-11.md §3.1 ④, F-08-5 계획 §6.1~§6.4·§9.
// 근거: docs/review/measurements/F-08-5-soak.md §2·§4·§6 —
//   purchase 4a가 발생기 4GiB OOM으로 31분 45초에 끝났고, 같은 두 좌석을 5초마다 다시 잡아 409가 75.5%였으며,
//   45분 입장 토큰 만료·q:adm 재입장 차단으로 6시간 유효 부하를 유지할 수 없었다.
//   queue 4a는 6시간을 채웠지만 본구간 http_reqs{phase:main}가 0으로 집계됐다.
//
// 이 시험은 Docker·kind·k6를 쓰지 않는다. 새 모듈은 시험마다 동적으로 불러 구현 전 트리에서도
// 모듈 연결 오류 없이 그 시험만 실패하게 한다. 10분 사전 점검·6시간 실행 자체는 측정 창 몫이다(계획 §10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as soak from '../runner/soak.mjs';
import * as args from '../runner/args.mjs';
import { runPurchaseTokenScenario } from './f085-soak-harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

/** 새 실행 계획 모듈(구현 몫) */
const planModule = () => import('../lib/soak-plan.mjs');

const WARMUP_MINUTES = 30;
const SOAK_MINUTES = 360;

/** 예열 뒤 표본 n개(min 30부터 1분 간격) */
function windowSamples(n, { start = 100, perHour = 0.5 } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const min = WARMUP_MINUTES + i;
    const value = start + perHour * ((min - WARMUP_MINUTES) / 60);
    return { min, heapAfterGcMb: value, rssMb: value, openFds: value, activeHandles: value, dbConns: value, redisConns: value };
  });
}

/** judgeNFR027 입력 하나(nfr 통과 값). 바꿀 칸만 덮어 쓴다 */
function nfrRun(over = {}) {
  return {
    target: 'queue-svc',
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

// ---------------------------------------------------------------------------------------------
// ④-1: 45분 토큰 만료를 피하는 코호트 순환

test('F08T1 ④-1 6시간 purchase는 5,000명 코호트 10개를 36분마다 바꿔 어떤 토큰도 45분을 넘기지 않는다', async () => {
  const p = await planModule();
  assert.equal(typeof p.cohortPlan, 'function', 'lib/soak-plan.mjs에 cohortPlan이 없다');
  assert.equal(typeof p.cohortIndexAt, 'function', 'lib/soak-plan.mjs에 cohortIndexAt이 없다');
  assert.equal(typeof p.accountOf, 'function', 'lib/soak-plan.mjs에 accountOf가 없다');

  const plan = p.cohortPlan();
  assert.equal(plan.cohorts, 10);
  assert.equal(plan.rotateMin, 36);
  assert.equal(plan.usersPerCohort, 5000);
  assert.equal(plan.durationMin, 360);
  assert.equal(plan.tokenLifetimeMin, 45);
  assert.equal(plan.accounts, 50_000);
  assert.equal(plan.windows.length, 10);
  for (const [i, w] of plan.windows.entries()) {
    assert.equal(w.index, i);
    assert.equal(w.fromMin, i * 36);
    assert.equal(w.toMin, Math.min((i + 1) * 36, 360));
    assert.ok(w.toMin - w.fromMin <= 36, `코호트 ${i} 창 ${w.toMin - w.fromMin}분`);
    assert.ok(w.toMin - w.fromMin < plan.tokenLifetimeMin, `코호트 ${i} 창이 토큰 수명 45분을 넘는다`);
  }

  // 경계: 35:59까지 0번, 36:00부터 1번, 5:59:59는 9번, 6:00:00은 실행 밖
  assert.equal(p.cohortIndexAt(0), 0);
  assert.equal(p.cohortIndexAt(35 * 60 + 59), 0);
  assert.equal(p.cohortIndexAt(36 * 60), 1);
  assert.equal(p.cohortIndexAt(359 * 60 + 59), 9);
  assert.equal(p.cohortIndexAt(360 * 60), null);

  // 계정 50,000개는 코호트·자리마다 겹치지 않고 0..49,999를 한 번씩 쓴다
  const ids = new Set();
  for (let c = 0; c < 10; c += 1) {
    for (let slot = 0; slot < 5000; slot += 1) {
      const id = p.accountOf(c, slot);
      assert.ok(Number.isInteger(id) && id >= 0 && id < 50_000, `계정 ${id}`);
      assert.equal(ids.has(id), false, `계정 ${id}가 겹친다`);
      ids.add(id);
    }
  }
  assert.equal(ids.size, 50_000);
  assert.equal(p.accountOf(0, 0), 0);
  assert.equal(p.accountOf(1, 0), 5000);
  assert.equal(p.accountOf(9, 4999), 49_999);
});

// ---------------------------------------------------------------------------------------------
// ④-2: 30초 다시 잡기(REHOLD_WAIT) 예산

test('F08T1 ④-2 purchase 좌석 고르기는 30초 안에 같은 좌석을 다시 잡지 않고, 지금 모양(2석·1,000/s)은 넓은 풀에서도 모자란다', async () => {
  const p = await planModule();
  assert.equal(typeof p.purchaseSeatPlan, 'function', 'lib/soak-plan.mjs에 purchaseSeatPlan이 없다');
  assert.equal(typeof p.seatPairAt, 'function', 'lib/soak-plan.mjs에 seatPairAt이 없다');

  // 지금 모양: 5,000명이 1,000/s면 한 사람이 5초마다 홀드한다. 30초를 채우려면 6번의 다른 좌석이 필요하다
  const current = p.purchaseSeatPlan({ rate: 1000, users: 5000, holdSize: 2, seats: 50_000, reholdWaitMs: 30_000 });
  assert.equal(current.userIntervalMs, 5000);
  assert.equal(current.rotationsNeeded, 6);
  assert.equal(current.seatsNeeded, 60_000);
  assert.equal(current.feasible, false, '2석×1,000/s×5,000명은 50,000석으로 30초를 채울 수 없다');
  assert.ok(Math.abs(current.limitHitRate - 1 / 6) < 1e-9, `30초 다시 잡기 예상 ${current.limitHitRate}`);

  // 고른 모양: 1석으로 돌리면 6자리×5,000명=30,000석이라 30초를 채운다(예상 409 0)
  const oneSeat = p.purchaseSeatPlan({ rate: 1000, users: 5000, holdSize: 1, seats: 50_000, reholdWaitMs: 30_000 });
  assert.equal(oneSeat.seatsNeeded, 30_000);
  assert.equal(oneSeat.feasible, true);
  assert.equal(oneSeat.limitHitRate, 0);
  assert.equal(p.purchaseSeatPlan({ rate: 800, users: 5000, holdSize: 2, seats: 50_000, reholdWaitMs: 30_000 }).feasible, true);
  assert.equal(p.purchaseSeatPlan({ rate: 1000, users: 5000, holdSize: 1, seats: 50_000, reholdWaitMs: 30_000 }).limitHitRate, 0);

  // 공식 T1 모양은 1석·1,000/s·6자리다. 2석 모양은 참고 실행으로만 남긴다
  const shape = p.purchaseSoakShape();
  assert.equal(shape.rate, 1000);
  assert.equal(shape.holdSize, 1);
  assert.equal(shape.rotationsNeeded, 6);
  assert.equal(shape.seatsNeeded, 30_000);
  assert.equal(shape.feasible, true);
  assert.equal(shape.limitHitRate, 0);

  // 좌석 고르기: 한 사람의 6회 홀드는 서로 다른 좌석이고, 30초 뒤(7번째)에 처음 자리로 돌아온다
  const cfg = { users: 5, holdSize: 2, seats: 120, rotations: 6 };
  for (let user = 0; user < cfg.users; user += 1) {
    const seen = new Set();
    for (let i = 0; i < cfg.rotations; i += 1) {
      const seats = p.seatPairAt({ ...cfg, user, iteration: i });
      assert.equal(seats.length, cfg.holdSize);
      for (const s of seats) {
        assert.ok(Number.isInteger(s) && s >= 0 && s < cfg.seats, `좌석 ${s}`);
        assert.equal(seen.has(s), false, `사용자 ${user}가 30초 안에 좌석 ${s}를 다시 골랐다`);
        seen.add(s);
      }
    }
    assert.deepEqual(p.seatPairAt({ ...cfg, user, iteration: cfg.rotations }), p.seatPairAt({ ...cfg, user, iteration: 0 }));
  }
});

// ---------------------------------------------------------------------------------------------
// ④-3: 본구간 main 요청 0은 무효

test('F08T1 ④-3 judgeNFR027은 본구간 main 요청이 0이면 무효로, 값이 있으면 그대로 판정한다', () => {
  const zero = soak.judgeNFR027(nfrRun({ mainRequests: 0 }));
  assert.equal(zero.verdict, '무효');
  assert.match(zero.reasons.join(' '), /본구간|main/, '본구간 요청 0의 까닭이 없다');

  assert.equal(soak.judgeNFR027(nfrRun({ mainRequests: 12_000 })).verdict, '통과');
  // 옛 산출물(mainRequests 없음)은 새 규칙을 적용하지 않는다
  assert.equal(soak.judgeNFR027(nfrRun()).verdict, '통과');
  // WebSocket 대상은 http_reqs 대신 연결 수를 보므로 main 요청 0 규칙을 적용하지 않는다
  assert.equal(soak.judgeNFR027(nfrRun({ target: 'realtime-gw', mainRequests: 0 })).verdict, '통과');
});

// ---------------------------------------------------------------------------------------------
// ④-4: 기대 409를 오류·무효와 가른다

test('F08T1 ④-4 limit_hit는 계획 예산 안이면 판정을 막지 않고, 예산을 넘으면 판정 못 함이다', () => {
  const within = soak.judgeNFR027(nfrRun({ limitHits: 100, limitHitBudget: 100 }));
  assert.equal(within.verdict, '통과');
  assert.equal(within.validity.limitHits, 100);
  assert.equal(within.validity.limitHitBudget, 100);

  const over = soak.judgeNFR027(nfrRun({ limitHits: 101, limitHitBudget: 100 }));
  assert.equal(over.verdict, '판정 못 함');
  assert.match(over.reasons.join(' '), /limit_hit/);

  // 예산이 없으면 지금처럼 1건도 판정을 막는다
  assert.equal(soak.judgeNFR027(nfrRun({ limitHits: 1 })).verdict, '판정 못 함');
  assert.equal(soak.judgeNFR027(nfrRun({ limitHits: 0, limitHitBudget: 0 })).verdict, '통과');
});

// ---------------------------------------------------------------------------------------------
// ④-5: 발생기 메모리 1GiB 증량

test('F08T1 ④-5 6시간 soak 발생기는 4GiB OOM보다 1GiB 이상 크게 잡고, 작은 값을 거부한다', () => {
  const a = args.parseArgs(['v1', 'soak', '--target', 'purchase-svc', '--rate', '1000', '--out', '.cache/x']);
  assert.ok(Number.isInteger(a.memoryMi) && a.memoryMi >= 5120, `soak 발생기 메모리 ${a.memoryMi}Mi < 5,120Mi`);
  assert.equal(a.command, 'v1');
  assert.equal(a.scenario, 'soak');

  // 다른 시나리오의 기본값은 바꾸지 않는다
  const hold = args.parseArgs(['v1', 'seat-hold', '--users', '100', '--rate', '200', '--out', '.cache/x']);
  assert.equal(hold.memoryMi, 4096);

  // soak에서 4GiB 이하를 명시하면 조용히 받지 않는다
  assert.throws(
    () => args.parseArgs(['v1', 'soak', '--target', 'purchase-svc', '--rate', '1000', '--out', '.cache/x', '--memory-mi', '4096']),
    (e) => e?.name === 'UsageError' && /memory|메모리/.test(e.message),
  );
  const big = args.parseArgs(['v1', 'soak', '--target', 'purchase-svc', '--rate', '1000', '--out', '.cache/x', '--memory-mi', '6144']);
  assert.equal(big.memoryMi, 6144);
});

// ---------------------------------------------------------------------------------------------
// ④-6: queue 본구간 요청 집계

test('F08T1 ④-6 queue soak도 phase:main 표시가 있는 시나리오를 쓰고, k6 요약에서 본구간 요청 수를 읽는다', () => {
  const scenario = read('loadtest', 'scenarios', 'v1-soak.js');
  assert.match(scenario, /http_reqs\{phase:main\}/, "v1-soak.js에 http_reqs{phase:main} 임계·집계가 없다");
  assert.match(scenario, /mainRequests/, 'v1-soak.js 요약에 mainRequests가 없다');

  const summary = { metrics: { 'http_reqs{phase:main}': { values: { count: 12_345 } } } };
  assert.equal(soak.mainRequestsOf(summary), 12_345);
  assert.equal(soak.mainRequestsOf({ metrics: {} }), null, '지표가 없으면 0으로 채우지 않는다');
  assert.equal(soak.mainRequestsOf(null), null);

  const run = read('loadtest', 'run.mjs');
  assert.match(run, /a\.scenario === 'soak' \? 'v1-soak\.js'/, 'soak은 대상과 관계없이 v1-soak.js를 써야 한다');
  assert.doesNotMatch(run, /a\.target === 'queue-svc' \? V1_SCENARIOS\.queue : 'v1-soak\.js'/, 'queue soak이 phase:main 표시가 없는 v1-queue.js로 간다');
});

// ---------------------------------------------------------------------------------------------
// ④-7: 10분 사전 점검

test('F08T1 ④-7 10분 사전 점검은 표본·main 요청·dropped 0·발생기 자원을 모두 보고 하나라도 어기면 시작하지 않는다', () => {
  assert.equal(typeof soak.preflightOf, 'function', 'runner/soak.mjs에 preflightOf가 없다');
  const good = {
    target: 'purchase-svc',
    durationMin: 10,
    summary: { dropped: 0, setupFailed: 0, mainRequests: 6_000, records: 6_000 },
    samples: Array.from({ length: 11 }, (_, min) => ({ min, heapAfterGcMb: 100, rssMb: 200, openFds: 50, activeHandles: 10, dbConns: 16, redisConns: 4 })),
    generator: { cpuPct: 50, memoryPct: 60 },
    host: { cpuPct: 50, procsRunning: 8, logicalCpus: 32 },
  };
  assert.deepEqual(soak.preflightOf(good), { ok: true, reasons: [] });

  const cases = [
    ['dropped', { summary: { ...good.summary, dropped: 1 } }],
    ['main 요청', { summary: { ...good.summary, mainRequests: 0 } }],
    ['setup 실패', { summary: { ...good.summary, setupFailed: 1 } }],
    ['표본 수', { samples: good.samples.slice(0, 5) }],
    [
      '표본 간격',
      {
        samples: [
          ...Array.from({ length: 6 }, (_, min) => ({ ...good.samples[0], min })), // 0~5분
          ...Array.from({ length: 5 }, (_, k) => ({ ...good.samples[0], min: 9 + k })), // 9~13분(4분 빔)
        ],
      },
    ],
    ['발생기 CPU', { generator: { cpuPct: 81, memoryPct: 60 } }],
    ['발생기 메모리', { generator: { cpuPct: 50, memoryPct: 91 } }],
    ['호스트 CPU', { host: { cpuPct: 85, procsRunning: 8, logicalCpus: 32 } }],
  ];
  for (const [where, over] of cases) {
    const r = soak.preflightOf({ ...good, ...over });
    assert.equal(r.ok, false, `${where}를 통과로 세면 안 된다`);
    assert.ok(r.reasons.length > 0, `${where}의 까닭이 없다`);
  }
  // realtime-gw는 본구간 main 요청 대신 연결을 본다(연결 0은 ④-10이 막는다)
  assert.equal(
    soak.preflightOf({ ...good, target: 'realtime-gw', summary: { dropped: 0, setupFailed: 0, mainRequests: 0, wsConnections: 5 } }).ok,
    true,
  );
});

// ---------------------------------------------------------------------------------------------
// ④-8: 시나리오가 새 계획을 실제로 쓴다

test('F08T1 ④-8 v1-soak.js가 코호트·좌석 고르기 계획을 가져다 쓰고, 실행 도구가 1석 모양을 넘긴다', () => {
  const scenario = read('loadtest', 'scenarios', 'v1-soak.js');
  assert.match(scenario, /from '\.\.\/lib\/soak-plan\.mjs'/, 'v1-soak.js가 lib/soak-plan.mjs를 가져오지 않는다');
  assert.match(scenario, /\bcohortIndexAt\s*\(/, 'v1-soak.js가 cohortIndexAt을 부르지 않는다');
  assert.match(scenario, /\baccountOf\s*\(/, 'v1-soak.js가 accountOf를 부르지 않는다');
  assert.match(scenario, /\bseatPairAt\s*\(/, 'v1-soak.js가 seatPairAt을 부르지 않는다');

  const run = read('loadtest', 'run.mjs');
  assert.match(run, /HOLD_SIZE:\s*'1'/, 'soak 실행 도구가 purchase 홀드 크기 1을 넘기지 않는다');
});

// ---------------------------------------------------------------------------------------------
// ④-9: 예열 30분을 넘긴 토큰과 401 복구(구현 리뷰 IR-01)

test('F08T1 ④-9 purchase 토큰은 예열 30분을 본구간에 넘기지 않고, 401이면 만료 토큰을 버리고 새로 입장한다', async () => {
  // 시나리오를 가짜 k6 계층에서 실제로 돌린다. 서버 응답과 가짜 시계만 바꾸고
  // setup()·hit()의 토큰·세션 조립은 실제 코드가 돈다(30분을 기다리지 않는다)
  const r = await runPurchaseTokenScenario({ users: 20, warmupMinutes: 30, tokenTtlMinutes: 10 });

  assert.equal(r.warm.holds, 20, '예열 20명이 모두 홀드를 보내야 한다');
  assert.deepEqual([...new Set(r.warm.statuses)], [201], `예열 홀드 상태 ${r.warm.statuses.join(',')}`);

  // (a)(c) 본구간 첫 토큰이 예열 토큰이 아니고, 본구간 시작 뒤에 열렸다.
  // setup이 예열 전에 연 토큰을 본구간 코호트 0이 그대로 쓰면 토큰 나이가 30분부터 시작해
  // 45분 수명을 본구간 15분에 넘긴다(준비 1분 45초면 13분 15초, F-08-5 4a).
  assert.equal(r.body.reusedFromWarm, false, '본구간 코호트 0이 예열 30분에 쓴 토큰을 그대로 다시 쓴다(IR-01)');
  assert.ok(
    r.body.issuedAt >= r.body.start,
    `본구간 토큰이 본구간 시작보다 ${r.body.start - r.body.issuedAt}ms 일찍 열렸다(예열 30분이 토큰 수명에 들어간다, IR-01)`,
  );
  assert.equal(r.body.status, 201, '본구간 첫 홀드가 201이 아니다');

  // (b) 401이 나면 만료 토큰을 다시 쓰지 않고 새 입장으로 바꾼다
  assert.equal(r.expired.status, 401, '만료 토큰 홀드가 401이어야 한다');
  assert.ok(r.recovered.admissions > r.expired.admissions, '401 뒤에 새 입장이 없다(만료 토큰을 다시 쓴다, IR-01)');
  assert.equal(r.recovered.changed, true, '401 뒤에도 같은 만료 토큰을 다시 쓴다(IR-01)');
  assert.equal(r.recovered.status, 201, '401 복구 뒤 홀드가 201이 아니다');
});

// ---------------------------------------------------------------------------------------------
// ④-10: realtime-gw 사전 점검의 연결 조건(구현 리뷰 IR-02)

test('F08T1 ④-10 realtime-gw 사전 점검은 WebSocket 연결이 0이면 시작하지 않고, 연결이 있으면 통과한다', () => {
  assert.equal(typeof soak.preflightOf, 'function', 'runner/soak.mjs에 preflightOf가 없다');
  const base = {
    target: 'realtime-gw',
    durationMin: 10,
    summary: { dropped: 0, setupFailed: 0, wsConnections: 5 },
    samples: Array.from({ length: 11 }, (_, min) => ({ min, heapAfterGcMb: 100, rssMb: 200, openFds: 50, activeHandles: 10, dbConns: 16, redisConns: 4 })),
    generator: { cpuPct: 50, memoryPct: 60 },
    host: { cpuPct: 50, procsRunning: 8, logicalCpus: 32 },
  };
  assert.deepEqual(soak.preflightOf(base), { ok: true, reasons: [] });

  const zero = soak.preflightOf({ ...base, summary: { ...base.summary, wsConnections: 0 } });
  assert.equal(zero.ok, false, 'WebSocket 연결 0인 realtime-gw 사전 점검을 통과로 세면 안 된다(IR-02)');
  assert.match(zero.reasons.join(' '), /연결|ws/i, '연결 0의 까닭이 없다');

  const missing = soak.preflightOf({ ...base, summary: { dropped: 0, setupFailed: 0 } });
  assert.equal(missing.ok, false, '연결 수를 읽지 못한 realtime-gw 사전 점검을 통과로 세면 안 된다(IR-02)');
  assert.match(missing.reasons.join(' '), /연결|ws/i, '연결 수를 읽지 못한 까닭이 없다');

  // HTTP 대상은 이 조건을 적용하지 않는다(본구간 main 요청 > 0이 그 몫이다)
  const http = { ...base, target: 'purchase-svc', summary: { dropped: 0, setupFailed: 0, wsConnections: 0, mainRequests: 1 } };
  assert.equal(soak.preflightOf(http).ok, true);
});

// ---------------------------------------------------------------------------------------------
// ④-11: queue의 q:adm 재입장 차단과 예열·본구간 계정 분리(구현 리뷰 IR-07)

test('F08T1 ④-11 예열 계정 50,000..54,999와 본구간 0..49,999를 가르고, q:adm 409를 성공으로 세지 않는다', async () => {
  // 시나리오를 가짜 k6 계층에서 실제로 돌린다. 가짜 queue는 진짜 queue-svc처럼 입장 확정한
  // 계정·회차를 기억하고, 같은 계정의 두 번째 진입을 409 ALREADY_ADMITTED로 막는다(IR-07)
  const r = await runPurchaseTokenScenario({ users: 20, warmupMinutes: 30, tokenTtlMinutes: 10 });

  // (a) 가짜 queue의 q:adm: 이미 입장한 계정의 두 번째 /entries는 409 ALREADY_ADMITTED다.
  // 이 흉내가 없으면 ④-9는 항상 201을 받아 같은 계정 재입장 결함을 거짓 초록불로 통과시킨다
  assert.equal(
    r.sameAccountReentry?.status,
    409,
    `이미 입장한 계정 ${r.sameAccountReentry?.account}의 재입장이 ${r.sameAccountReentry?.status}다 — 가짜 queue가 q:adm을 흉내 내지 않는다(IR-07)`,
  );
  assert.equal(
    r.sameAccountReentry?.code,
    'ALREADY_ADMITTED',
    `재입장 거절 코드가 ${r.sameAccountReentry?.code}다(진짜 queue-svc는 ALREADY_ADMITTED)`,
  );

  // (b) 예열(setup·warm) 계정과 본구간 계정이 겹치지 않는다. 예열은 50,000..54,999만,
  // 본구간은 0..49,999만 쓴다. 겹치면 본구간 첫 진입부터 q:adm 409로 막힌다(IR-07)
  const warm = [...new Set(r.warm.accounts)].sort((a, b) => a - b);
  assert.equal(warm.length, 20, `예열에 쓴 계정이 ${warm.length}개다: ${warm.join(',')}`);
  for (const id of warm) {
    assert.ok(
      id >= 50_000 && id < 55_000,
      `예열 계정 ${id}가 50,000..54,999 밖이다 — 본구간 0..49,999와 겹치면 q:adm 409로 본구간이 막힌다(IR-07)`,
    );
  }
  const body = [...new Set(r.body.accounts)];
  for (const id of body) assert.ok(id >= 0 && id < 50_000, `본구간 계정 ${id}가 0..49,999 밖이다`);
  assert.deepEqual(warm.filter((id) => body.includes(id)), [], '예열 계정과 본구간 계정이 겹친다(IR-07)');

  // (c) 로더는 409를 성공으로 세지 않는다: 시나리오가 보낸 /entries에 409가 없고 본구간 첫 홀드가 201이다
  const rejected = r.entries.filter((e) => e.status === 409);
  assert.deepEqual(rejected, [], `로더가 이미 입장한 계정으로 다시 진입해 409 ALREADY_ADMITTED를 받았다: ${JSON.stringify(rejected)}(IR-07)`);
  assert.equal(r.body.entryStatus, 201, `본구간 첫 진입이 ${r.body.entryStatus}다 — q:adm 409로 입장이 막혔다(IR-07)`);
  assert.equal(r.body.status, 201, `본구간 첫 홀드가 ${r.body.status}다 — q:adm 409로 입장이 막혔다(IR-07)`);

  // (d) 401 복구는 같은 계정으로 queue에 다시 들어가지 않는다(있는 입장을 다시 쓰거나 새 계정을 쓴다)
  assert.equal(r.expired.status, 401, '만료 토큰 홀드가 401이어야 한다');
  const reentries = r.recoveryEntries.filter((e) => e.account === r.expired.account);
  assert.deepEqual(reentries, [], `401 복구가 같은 계정 ${r.expired.account}으로 /entries를 다시 보냈다 — q:adm 409(IR-07)`);
  assert.equal(r.recovered.status, 201, '401 복구 뒤 홀드가 201이 아니다');

  // (e) 계획 계약: 본구간 코호트 계정 50,000개(0..49,999)와 예열 전용 5,000개(50,000..54,999)를 가른다
  const p = await planModule();
  assert.equal(
    typeof p.warmupAccountOf,
    'function',
    'lib/soak-plan.mjs에 warmupAccountOf가 없다 — 예열 계정을 따로 두지 않으면 본구간이 q:adm 409로 막힌다(IR-07)',
  );
  const plan = p.cohortPlan();
  assert.equal(plan.accounts, 50_000, '본구간 코호트 계정 수');
  assert.equal(plan.warmupAccounts, 5_000, '예열 전용 계정 수');
  assert.equal(plan.totalAccounts, 55_000, '예열 5,000 + 본구간 50,000');
  const warmIds = new Set();
  for (let slot = 0; slot < 5_000; slot += 1) {
    const id = p.warmupAccountOf(slot);
    assert.ok(Number.isInteger(id) && id >= 50_000 && id < 55_000, `예열 계정 ${id}가 50,000..54,999 밖이다(IR-07)`);
    warmIds.add(id);
  }
  assert.equal(warmIds.size, 5_000);
  assert.equal(p.warmupAccountOf(0), 50_000);
  assert.equal(p.warmupAccountOf(4_999), 54_999);
  const bodyIds = new Set();
  for (let c = 0; c < 10; c += 1) for (let slot = 0; slot < 5_000; slot += 1) bodyIds.add(p.accountOf(c, slot));
  assert.deepEqual([...warmIds].filter((id) => bodyIds.has(id)), [], '예열 계정과 본구간 계정이 겹친다(IR-07)');
});
