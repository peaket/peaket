// 실행 도구 인자(docs/verification.md §3.9, loadtest/README.md). 클러스터를 건드리기 전에 모두 검사한다(ASVS v5.0.0-2.2.1).
//   node loadtest/run.mjs cleanup   (강제 종료 뒤 남은 발생기 파드·실행 폴더·시험 키·빈 응답 대역·실행 잠금을 지운다)
//   node loadtest/run.mjs calibrate [--cpus 4] [--memory-mi 4096] [--target-cpus 8] [--rates 1000,2000,4000,8000] [--warm 10] [--main 30] [--record] [--out <폴더>]
//   node loadtest/run.mjs v0 queue --users N --entry-rate R --admit-per-second A [공통]
//   node loadtest/run.mjs v0 seat-hold --users N --rate R [--mode spread|hot|crossed] [--hold-size 2] [--hot-count 1] [--pairs 1] [--release-ms 0] [공통]
//   node loadtest/run.mjs v0 payment --users N --rate R [--seats-per-order 2] [--fault-drop-pct 0] [--fault-delay-pct 0] [--kill-app-at S] [공통]
//   node loadtest/run.mjs v0 seat-deltas --users N --rate R --connections C [--listener-pods P] [--hold-size 2] [공통]
//   node loadtest/run.mjs v0 gate --scanners S --rate R [--cut-at 60] [--cut-s 60] [공통, --main 기본 180]
//   node loadtest/run.mjs v1 queue|seat-hold|payment …(v0와 같은 인자, docs/verification.md §3.9 'v1 경로'. --namespace·--settle·--hpa-timeline은 없다)
//     v1만: [--db-stats](queue·seat-hold·payment, purchase·payment DB 통계와 WAL 바이트) [--redis-stats](대기열·좌석 Valkey INFO memory, 계획 F-08-8 7.1) [--stage-cpu](payment, 본구간 앞뒤 cAdvisor 표본 → stage-cpu.json, F-08-10-tools)
//   node loadtest/run.mjs v1 entry-steps --replicas N --pod-cpus <몫> (--start-rate r --step-rate d | --x1-estimate X) […](진입 서버 비례 확인, 인자 규칙은 ./entry-scale.mjs parseEntryStepsArgs)
//   node loadtest/run.mjs v1 compare --config bundle|by-role|services --entry none|100|120 --rep 1..3 [--entry-max-rate N] [--payment-tps 300] [--record --run-id <ID> --out <폴더> --prom-url …](F-08-10 V-T18, ./split-compare.mjs)
//   node loadtest/run.mjs v1 compare-report [--experiment split-3way] [--runs <폴더>] [--out <comparison.json>](F-08-10 V-T18 비교 요약)
//   node loadtest/run.mjs v1 gameday-local --window 3a|3b|3c [--scenario G-xx] [--group A|B] [--record --run-id <ID>] [--partial] [--out <폴더>] [--judge <run.json>](F-08-12 계획·판정, 실행하지 않음)
//   node loadtest/run.mjs v1 gameday-recovery --window 3d|3e|3f (--scenario G-xx [--tabletop|--steps] | --drill R-xx --tabletop) [--record --run-id <ID>] [--out <폴더>] [--judge <run.json>](F-08-13 계획·판정, 실행하지 않음)
//   node loadtest/run.mjs v1 obs-compare --window 3g [--k8 <보고서.md|요약.json>] [--k9 <요약.json>] [--metrics <입력.json>] [--ops-hours <csv>] [--fx <원/달러>] [--out <폴더>] [--judge <입력.json>](F-08-14 K8/K9·OPS-510 계획·판정, 실행하지 않음)
//   node loadtest/run.mjs v1 backend-send [--plan <f0815-plan.json>] [--out <폴더>] [--check] [--report <F-08-15.md>] [--window 3h](F-08-15 보내기 비교·Sentry 판정·M4 계획, 전송하지 않음)
//   node loadtest/run.mjs gw sweep|capacity|ip-limit|limits …(게이트웨이 차단 상한·검색 IP 한도, BAT-056·BAT-058. 인자 규칙은 ./gw.mjs parseGwArgs가 맡는다)
//   공통: [--warm 30] [--main 60] [--cpus 4] [--memory-mi 4096] [--generators N] [--namespace v0|v0-base] [--settle] [--hpa-timeline]
//         [--record --run-id <ID> [--profile <이름>] [--prom-url http://127.0.0.1:9090]] [--invariants] [--out <폴더>]
//   seat-hold만: [--keep] [--db-stats], payment만: [--db-stats]

export class UsageError extends Error {
  name = 'UsageError';
}

// gw.mjs도 UsageError를 이 파일에서 가져온다(서로 가져오지만 모듈을 읽을 때 쓰지 않고 함수 안에서만 써서 순서 문제가 없다)
import { parseGwArgs } from './gw.mjs';
// entry-scale.mjs도 같은 꼴로 UsageError를 이 파일에서 가져온다(함수 안에서만 쓴다)
import { parseEntryStepsArgs } from './entry-scale.mjs';
// 6시간 장시간 시험은 runV1의 3시간 토큰·인자 상한과 따로 인자를 읽는다(F-08-5)
import { parseSoakArgs } from './soak.mjs';
// F-08-9 동결 로컬 트랙의 v1 하위 명령(계획 docs/review/plans/F-08-9.md 7.1~7.2)
import { parseRelayFaultArgs } from './relay-fault.mjs';
import { parseSearchArgs } from './search-measure.mjs';
import { parsePaymentFaultArgs } from './payment-fault.mjs';
import { parseCompareArgs, parseCompareReportArgs } from './split-compare.mjs';
import { parseGamedayLocalArgs } from './gameday-local.mjs';
import { parseRecoveryArgs } from './gameday-recovery.mjs';
import { parseF0814Args } from './observability-compare.mjs';
import { parseF0815Args } from './backend-send.mjs';
import { parseRestrictedArgs } from './restricted-admission.mjs';

/** 입구의 IP당 초당 요청 한도(deploy/envs/local/v0-gateway.yaml PEAKET_V0_RATE_PER_SECOND, 시험이 견준다) */
export const GATEWAY_RATE_PER_IP = 10;

/** 시나리오 이름 → 파일 */
export const SCENARIOS = Object.freeze({ queue: 'v0-queue.js', 'seat-hold': 'v0-seat-hold.js', payment: 'v0-payment.js', 'seat-deltas': 'v0-seat-hold.js', gate: 'v0-gate.js' });
/** v1 시나리오 이름 → 파일(§3.8 합본으로 보낸다, BUILD_ORDER PRF-215) */
export const V1_SCENARIOS = Object.freeze({ queue: 'v1-queue.js', 'seat-hold': 'v1-seat-hold.js', payment: 'v1-payment.js' });
/** v1 진입 비례 확인의 단계 하나(run.mjs v1 entry-steps가 단계마다 부른다. 사용자가 직접 고르는 시나리오가 아니라 V1_SCENARIOS에 넣지 않는다, MSR-020) */
export const V1_ENTRY_SCENARIO = 'v1-entry.js';
/** v1 입장 토큰의 최대 체류 45분 [가정](queue-svc MAX_STAY_MS). 준비부터 본구간 끝까지가 이 안이어야 구매 세션이 끝나지 않는다 */
export const V1_ADMISSION_STAY_S = 45 * 60;
/** v1 K2 좌석 홀드의 기본 예열(초, BAT-028 D). 발생기 준비가 끝난 뒤 모두 같은 시각에 시작하도록 60초를 둔다 */
export const V1_SEAT_HOLD_WARM_S = 60;

/** 기본값 [가정](docs/verification.md §3.9) */
export const DEFAULTS = Object.freeze({
  warmS: 30,
  mainS: 60,
  cpus: 4,
  memoryMi: 4096,
  mode: 'spread',
  holdSize: 2,
  hotCount: 1,
  pairs: 1,
  releaseMs: 0,
  seatsPerOrder: 2,
  namespace: 'v0',
  cutAtS: 60,
  cutS: 60,
  gateMainS: 180,
  connectionsPerPod: 500,
  calibrate: Object.freeze({ cpus: 4, memoryMi: 4096, targetCpus: 8, rates: Object.freeze([1000, 2000, 4000, 8000]), warmS: 10, mainS: 30 }),
});

const INTS = {
  '--users': ['users', 1, 131072],
  '--rate': ['rate', 1, 100000],
  '--entry-rate': ['entryRate', 1, 100000],
  '--admit-per-second': ['admitPerSecond', 1, 100000],
  '--warm': ['warmS', 1, 3600],
  '--main': ['mainS', 5, 7200],
  '--cpus': ['cpus', 1, 16],
  '--target-cpus': ['targetCpus', 1, 16],
  '--memory-mi': ['memoryMi', 256, 32768],
  '--hold-size': ['holdSize', 1, 4],
  '--hot-count': ['hotCount', 1, 1000],
  '--pairs': ['pairs', 1, 1000],
  '--release-ms': ['releaseMs', 0, 600000],
  '--seats-per-order': ['seatsPerOrder', 1, 4],
  '--generators': ['generators', 1, 64],
  '--kill-app-at': ['killAppAtS', 1, 7200],
  '--sdk-block-at': ['sdkBlockAtS', 1, 7200],
  '--sdk-block-s': ['sdkBlockS', 1, 7200],
  '--connections': ['connections', 1, 20000],
  '--listener-pods': ['listenerPods', 1, 64],
  '--scanners': ['scanners', 1, 1000],
  '--cut-at': ['cutAtS', 1, 7200],
  '--cut-s': ['cutS', 1, 7200],
};

const BOOLS = { '--record': 'record', '--invariants': 'invariants', '--settle': 'settle', '--hpa-timeline': 'hpaTimeline', '--keep': 'keep', '--db-stats': 'dbStats', '--redis-stats': 'redisStats', '--stage-cpu': 'stageCpu' };

/** 소수 한 자리까지 받는 비율(§3.9 'v1 경로' 비율 소수 한 자리, BUILD_ORDER PRF-215): 플래그 → [칸, 하한, 상한] */
const DECIMALS = {
  '--fault-drop-pct': ['faultDropPct', 0, 100],
  '--fault-delay-pct': ['faultDelayPct', 0, 100],
};

const STRINGS = { '--paired-run': 'pairedRun', '--run-id': 'runId', '--profile': 'profile', '--mode': 'mode', '--out': 'out', '--rates': 'rates', '--namespace': 'namespace', '--prom-url': 'promUrl', '--ordering-cell': 'orderingCell' };

const COMMON_RUN = ['--warm', '--main', '--cpus', '--memory-mi', '--record', '--run-id', '--profile', '--invariants', '--out', '--generators', '--namespace', '--settle', '--hpa-timeline', '--prom-url'];
const COMMON_V0 = ['--users', ...COMMON_RUN];

const ALLOWED = {
  calibrate: ['--cpus', '--memory-mi', '--target-cpus', '--rates', '--warm', '--main', '--record', '--out'],
  queue: [...COMMON_V0, '--entry-rate', '--admit-per-second'],
  'seat-hold': [...COMMON_V0, '--rate', '--mode', '--hold-size', '--hot-count', '--pairs', '--release-ms', '--keep', '--db-stats'],
  payment: [...COMMON_V0, '--rate', '--seats-per-order', '--fault-drop-pct', '--fault-delay-pct', '--kill-app-at', '--db-stats'],
  'seat-deltas': [...COMMON_V0, '--rate', '--connections', '--listener-pods', '--hold-size'],
  gate: [...COMMON_RUN, '--scanners', '--rate', '--cut-at', '--cut-s'],
};

// v1: 합본으로 보내 네임스페이스는 v1 하나이고, HPA가 없어 --settle·--hpa-timeline이 없다(§3.8 '합본의 v1 무대')
const V1_DROPPED = new Set(['--namespace', '--settle', '--hpa-timeline']);
for (const k of ['queue', 'seat-hold', 'payment']) ALLOWED[`v1:${k}`] = ALLOWED[k].filter((f) => !V1_DROPPED.has(f));
// v1 측정은 합본 CPU 목표를 실제 배포에서 확인한다(BAT-031). v0에는 없다.
for (const k of ['queue', 'seat-hold', 'payment']) ALLOWED[`v1:${k}`].push('--target-cpus');
// 좌석 Redis TLS 짝 실행(K2, docs/verification.md §3.5 7번)은 v1 좌석 홀드만 받는다(K1·K7 ②는 TLS 켬 하나, §3.10 'v1 합본 측정 규칙', 코드 리뷰 M9)
ALLOWED['v1:seat-hold'].push('--paired-run');
// v1 DB·Redis·통계(계획 F-08-8 7.1, docs/verification.md §4.1 'DB 쓰기 처리량'·'Redis 메모리'): 셋 모두 --db-stats·--redis-stats를 받는다. v0에는 --redis-stats가 없다
ALLOWED['v1:queue'].push('--db-stats');
// Game Day G-25: 본구간의 한동안 결제사 SDK가 뜨지 않은 것처럼, 결제창 준비까지만 하고 떠난다(서버 오류가 없는 장애)
ALLOWED['v1:payment'].push('--sdk-block-at', '--sdk-block-s');
// F-08-4(MSR-040): K1 모양의 부하 실행을 정렬 셀 설정으로 잰다. 회차 일정 사본의 lobbyShuffle·openBatch를 실행 전에 바꾼다
ALLOWED['v1:queue'].push('--ordering-cell');
for (const k of ['queue', 'seat-hold', 'payment']) ALLOWED[`v1:${k}`].push('--redis-stats');
// F-08-10-tools: v1 결제만 본구간 앞뒤 cAdvisor 표본을 남긴다(--stage-cpu → stage-cpu.json)
ALLOWED['v1:payment'].push('--stage-cpu');

const REQUIRED = {
  queue: ['--users', '--entry-rate', '--admit-per-second'],
  'seat-hold': ['--users', '--rate'],
  payment: ['--users', '--rate'],
  'seat-deltas': ['--users', '--rate', '--connections'],
  gate: ['--scanners', '--rate'],
};
for (const k of ['queue', 'seat-hold', 'payment']) REQUIRED[`v1:${k}`] = REQUIRED[k];

const NAMESPACES = ['v0', 'v0-base'];
const PROM_URL = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})$/;

const RUN_ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{0,80}$/;

const PROFILE = /^local-[a-z0-9-]{1,20}$/;

const MODES = ['spread', 'hot', 'crossed'];
/** 토큰 수명 상한(초, docs/verification.md §3.9 '신원') */
const TOKEN_TTL_MAX_S = 3 * 3600;

const fail = (msg) => {
  throw new UsageError(msg);
};

function decimal(flag, raw, lo, hi) {
  if (!/^\d+$/.test(raw)) fail(`${flag}는 10진수 정수다: ${raw}`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < lo || n > hi) fail(`${flag}는 ${lo}~${hi}다: ${raw}`);
  return n;
}

/** 0~상한의 소수 한 자리까지(예: 0.5, 5, 100). 부호·지수·소수 둘째 자리·공백은 받지 않는다 */
function decimal1(flag, raw, lo, hi) {
  if (!/^\d+(\.\d)?$/.test(raw)) fail(`${flag}는 소수 한 자리까지의 10진수다: ${raw}`);
  const n = Number(raw);
  if (!(n >= lo && n <= hi)) fail(`${flag}는 ${lo}~${hi}다: ${raw}`);
  return n;
}

function parseRates(raw) {
  const parts = raw.split(',');
  if (parts.length < 1 || parts.length > 20) fail('--rates는 1~20개다');
  const rates = parts.map((p) => decimal('--rates', p, 1, 100000));
  for (let i = 1; i < rates.length; i++) if (rates[i] <= rates[i - 1]) fail('--rates는 엄격히 오름차순이어야 한다');
  return rates;
}

/** v1 ordering(F-08-4 MSR-040)의 셀과 인자. V1_SCENARIOS에 넣지 않고 여기서 직접 검사한다 */
export function parseOrderingCellArgs(argv) {
  const cells = ['hybrid', 'fifo', 'prequeue', 'none'];
  const valueFlags = new Set(['--cell', '--users', '--batch-users', '--batch-rate', '--lobby-rate', '--entry-rate', '--token-rate', '--warm', '--cpus', '--memory-mi', '--generators', '--run-id', '--profile', '--out', '--round-gap']);
  const flags = new Set(['--baseline', '--record']);
  const seen = new Map();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!valueFlags.has(flag) && !flags.has(flag)) fail(`v1 ordering에 없는 인자다: ${flag}`);
    if (seen.has(flag)) fail(`${flag}를 두 번 줬다`);
    if (flags.has(flag)) {
      seen.set(flag, true);
      continue;
    }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) fail(`${flag}에 값이 없다`);
    seen.set(flag, v);
    i++;
  }
  const intOf = (flag, lo, hi, def) => {
    if (!seen.has(flag)) return def;
    return decimal(flag, seen.get(flag), lo, hi);
  };
  if (!seen.has('--cell')) fail('--cell이 필요하다(hybrid·fifo·prequeue·none)');
  const cell = seen.get('--cell');
  if (!cells.includes(cell)) fail(`--cell은 ${cells.join('·')} 가운데 하나다: ${cell}`);
  const baseline = seen.has('--baseline');
  if (cell === 'none' && !baseline) fail('기준선(none)은 운영 구성이 아니다. --baseline을 함께 준다');
  if (cell !== 'none' && baseline) fail('--baseline은 --cell none과 함께만 준다');
  const users = intOf('--users', 1, 131072, undefined);
  if (users === undefined) fail('--users가 필요하다');
  const batchUsers = intOf('--batch-users', 1, 131072, 10000);
  if (batchUsers > users) fail(`--batch-users(${batchUsers})는 --users(${users}) 이하다`);
  const out = seen.get('--out');
  if (out === undefined || out.length === 0) fail('--out이 필요하다');
  // 라운드까지의 여유: safe는 루트 공시가 늦지 않을 만큼 둔다. min은 제품의 가장 짧은 여유를 골라 공시가 제때인지 본다(ADR-0459)
  const roundGap = seen.get('--round-gap') ?? 'safe';
  if (!['safe', 'min'].includes(roundGap)) fail(`--round-gap은 safe·min 가운데 하나다: ${roundGap}`);
  const record = seen.has('--record');
  if (record && !seen.has('--run-id')) fail('--record에는 --run-id가 꼭 있어야 한다');
  if (!record && (seen.has('--run-id') || seen.has('--profile'))) fail('--run-id·--profile은 --record와 함께만 준다');
  const runId = seen.get('--run-id');
  if (runId !== undefined && !RUN_ID.test(runId)) fail(`--run-id 꼴이 틀렸다(YYYY-MM-DD-영소문자·숫자·-): ${runId}`);
  const profile = seen.get('--profile');
  if (profile !== undefined && !PROFILE.test(profile)) fail(`--profile 꼴이 틀렸다(local-…): ${profile}`);
  return {
    command: 'v1',
    scenario: 'ordering',
    cell,
    baseline,
    users,
    batchUsers,
    batchRate: intOf('--batch-rate', 1, 100000, 5000),
    lobbyRate: intOf('--lobby-rate', 1, 100000, 200),
    entryRate: intOf('--entry-rate', 1, 100000, 2000),
    tokenRate: intOf('--token-rate', 1, 100000, 2000),
    roundGap,
    warmS: intOf('--warm', 0, 3600, 10),
    cpus: intOf('--cpus', 1, 16, DEFAULTS.cpus),
    memoryMi: intOf('--memory-mi', 256, 32768, DEFAULTS.memoryMi),
    ...(seen.has('--generators') ? { generators: intOf('--generators', 1, 64, 1) } : {}),
    record,
    invariants: false,
    namespace: 'v1',
    settle: false,
    hpaTimeline: false,
    ...(runId !== undefined ? { runId } : {}),
    ...(record ? { profile: profile ?? (users <= 1000 ? 'local-1k' : users <= 10000 ? 'local-10k' : 'local-100k') } : {}),
    out,
  };
}

/** 6시간 soak 발생기 메모리 하한(MiB). 4GiB OOM + 1GiB(F-08-5 계획 §6.2) */
const SOAK_MIN_MEMORY_MI = 5120;

/**
 * `v1 soak` 전용 인자(F-08-5). runV1의 3시간 토큰·인자 상한을 쓰지 않고 6시간 실행을 받는다.
 * `parseSoakArgs`의 판정 규칙을 그대로 쓰고, 실행 도구 몫인 `--phase`·`--prom-url`만 더 읽는다.
 * @param {string[]} argv `v1 soak` 뒤의 인자
 */
function parseSoakCommandArgs(argv) {
  const rest = [];
  let phase = '4a';
  let promUrl;
  let connections;
  let holdRate;
  let memoryMi;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--memory-mi') {
      // 6시간 soak은 기본 5,120MiB다. 다른 시나리오 기본값 4,096MiB는 그대로 둔다
      const raw = argv[i + 1];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < SOAK_MIN_MEMORY_MI || n > 32768) {
        fail(`soak 발생기 메모리(--memory-mi)는 ${SOAK_MIN_MEMORY_MI.toLocaleString('en-US')}MiB 이상 32,768MiB 이하다: ${raw ?? '(없음)'}`);
      }
      memoryMi = n;
      i += 1;
    } else if (a === '--phase') {
      phase = argv[i + 1];
      if (!['4a', '4b', '4c'].includes(phase)) fail(`--phase는 4a·4b·4c 가운데 하나다: ${phase ?? '(없음)'}`);
      i += 1;
    } else if (a === '--prom-url') {
      promUrl = argv[i + 1];
      const m = PROM_URL.exec(promUrl ?? '');
      const port = m ? Number(m[2]) : 0;
      if (!m || port < 1 || port > 65535) fail(`--prom-url은 http://127.0.0.1:<포트>나 http://localhost:<포트>다: ${promUrl ?? '(없음)'}`);
      i += 1;
    } else if (a === '--connections') {
      connections = Number(argv[i + 1]);
      if (!Number.isInteger(connections) || connections < 1) fail(`--connections는 1 이상의 정수다: ${argv[i + 1] ?? '(없음)'}`);
      i += 1;
    } else if (a === '--hold-rate') {
      holdRate = Number(argv[i + 1]);
      if (!Number.isInteger(holdRate) || holdRate < 1) fail(`--hold-rate는 1 이상의 정수다: ${argv[i + 1] ?? '(없음)'}`);
      i += 1;
    } else rest.push(a);
  }
  let o;
  try {
    o = parseSoakArgs(rest);
  } catch (e) {
    if (e?.name === 'UsageError') throw new UsageError(e.message);
    throw e;
  }
  if (o.runId !== null && !RUN_ID.test(o.runId)) fail(`--run-id 꼴이 틀렸다(YYYY-MM-DD-영소문자·숫자·-): ${o.runId}`);
  return {
    command: 'v1',
    scenario: 'soak',
    target: o.target,
    rate: o.rate,
    users: 5000,
    ...(o.target === 'queue-svc' ? { admitPerSecond: 28, entryUsers: 5000, entrySeconds: 10 } : {}),
    warmS: o.warmupMin * 60,
    mainS: o.durationMin * 60,
    durationS: o.durationMin * 60,
    durationMin: o.durationMin,
    warmupMin: o.warmupMin,
    sampleSec: o.sampleSec,
    phase,
    ...(connections !== undefined ? { connections } : {}),
    ...(holdRate !== undefined ? { holdRate } : {}),
    cpus: DEFAULTS.cpus,
    // soak은 4GiB OOM을 넘기려고 5,120MiB 이상으로 잡는다(2026-11-27 4a가 31분 45초에 OOM)
    memoryMi: memoryMi ?? SOAK_MIN_MEMORY_MI,
    record: o.record,
    runId: o.runId,
    ...(o.record ? { profile: 'local-10k' } : {}),
    ...(promUrl !== undefined ? { promUrl } : {}),
    out: o.out,
    leak: o.leak,
    rehearsal: o.rehearsal,
    judged: o.judged,
    invariants: false,
    namespace: 'v1',
    dbStats: false,
    redisStats: false,
  };
}

/**
 * 인자를 읽어 검사한다. 틀리면 UsageError(메시지는 한국어, 무엇이 틀렸는지).
 * 돌려주는 꼴:
 * - cleanup: { command: 'cleanup' }(다른 인자는 받지 않는다)
 * - gw: parseGwArgs(argv.slice(1))의 결과(./gw.mjs, { command: 'gw', sub, … })
 * - calibrate: { command: 'calibrate', cpus, memoryMi, targetCpus, rates: number[], warmS, mainS, record: boolean, out?: string }
 * - v0: { command: 'v0', scenario: 'queue'|'seat-hold'|'payment', users, warmS, mainS, cpus, memoryMi, record, runId?, profile?, invariants: boolean, out?,
 *         (queue) entryRate, admitPerSecond, (seat-hold) rate, mode, holdSize, hotCount, pairs, releaseMs, (payment) rate, seatsPerOrder }
 * 규칙:
 * - 인자는 `--이름 값` 꼴만 받는다(`--이름=값`은 모르는 인자). 정수 인자는 10진수 숫자만(부호·소수점·지수·공백 없음, 앞의 0은 받는다) 받는다. 범위: users 1~131,072, rate·entry-rate·admit-per-second 1~100,000,
 *   warm 1~3,600, main 5~7,200(양 끝 1초씩 빼고 발생기 표본이 둘 이상이게), cpus·target-cpus 1~16, memory-mi 256~32,768, hold-size 1~4, hot-count 1~1,000, pairs 1~1,000,
 *   release-ms 0~600,000, seats-per-order 1~4
 * - --rates는 쉼표로 나눈 1~20개 정수(각 1~100,000)이고 엄격히 오름차순이어야 한다
 * - 모르는 인자, 값이 없는 인자(다음 인자가 '--'로 시작하거나 없음), 같은 인자 두 번, 그 시나리오에 없는 인자(예: queue의 --rate)는 거부
 * - queue는 --users·--entry-rate·--admit-per-second, seat-hold·payment는 --users·--rate가 꼭 있어야 한다
 * - --record면 v0는 --run-id가 꼭 있어야 하고(`^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{0,80}$`), --run-id·--profile은 --record 없이 줄 수 없다.
 *   --profile은 `^local-[a-z0-9-]{1,20}$`이고 --record일 때만 칸이 있으며, 기본은 사용자 수로 정한다(1,000 이하 local-1k, 10,000 이하 local-10k, 그 밖 local-100k).
 *   calibrate의 --record는 실행 ID를 도구가 단계마다 `<KST 날짜>-gen-calib-c<cpus>-r<도착률>-<실행 꼬리표>`로 만든다(--run-id를 받지 않는다. 같은 보정을 여러 번 해도 겹치지 않는다)
 * - --mode는 spread·hot·crossed, hot-count·pairs·release-ms·hold-size는 seat-hold에서만(그 방식이 쓰지 않는 값이어도 받는다)
 * - payment는 users × seats-per-order ≤ 100,000이고, 결제 시작 수의 상한(rate × (warm + main) + 2)이 users 이하여야 한다(가상 사용자 하나가 결제 하나.
 *   도착률 실행기는 구간마다 반복을 '도착률 × 시간 + 1'번까지 시작할 수 있다)
 * - seat-hold는 가상 사용자 한 명(IP 하나)이 받는 몫이 입구의 IP당 한도(초당 GATEWAY_RATE_PER_IP)의 60% 안이어야 한다(무작위로 고른 사람의
 *   요청이 몰려도 입구의 토큰 통이 비지 않게, 2차 새 맥락 리뷰 2026-11-03): rate × 2(홀드 + 해제) ≤ 0.6 × GATEWAY_RATE_PER_IP × users
 * - calibrate는 전체 길이(단계 수 × (warm + main + 30) + 600)가 파드 실행 시간 상한 11,400초 이하여야 한다
 * - v0는 예상 시간(queue: ceil(users ÷ entry-rate), 그 밖: 2 × ceil(users ÷ min(users, 200)) + 3, 여기에 warm + main + 60초)에
 *   10분을 더한 토큰 수명이 3시간(10,800초)을 넘으면 거부한다(본구간 중에 토큰이 끝나 401로 실패하지 않게)
 * - --out은 비지 않은 경로(그대로 둔다)
 * BSL-090(docs/verification.md §3.10)에서 더한 것:
 * - 모든 v0 시나리오: --generators N(1~64, 주면 그 수로 나누고 주지 않으면 실행 도구가 최고 도착률로 정한다. 돌려주는 꼴에는 줬을 때만 generators),
 *   --namespace(v0·v0-base, 기본 v0. 야간 비교의 기준판은 v0-base), --settle(시작 전 HPA가 올라와 있는 두 판의 앱 복제를 모두 최소로 줄일 때까지 기다림),
 *   --hpa-timeline(실행 동안의 HPA 사건·앱 파드 시각을 남김). --prom-url은 --record와 함께만 주고 'http://127.0.0.1:<포트>'나
 *   'http://localhost:<포트>' 꼴만 받는다(포트 1~65,535). 돌려주는 꼴: generators?, namespace, settle, hpaTimeline, promUrl?
 * - seat-hold: --keep(잡은 홀드를 놓지 않는다. 그때 IP 몫 규칙은 rate × 1 ≤ 0.6 × 한도 × users, 즉 rate × 10 ≤ 6 × 한도 × users이고
 *   --release-ms와 함께 줄 수 없다), --db-stats(실행 전후 DB 통계). 돌려주는 꼴: keep, dbStats
 * - payment: --fault-drop-pct·--fault-delay-pct(각 0~100, 합 100 이하, 기본 0), --kill-app-at(1~main 이하 정수, 본구간 시작부터 초),
 *   --db-stats. 돌려주는 꼴: faultDropPct, faultDelayPct, killAppAtS?(줬을 때만), dbStats
 * - seat-deltas(K4): --users(홀드를 보내는 가상 사용자)·--rate(홀드 도착률)·--connections(변경분 연결 1~20,000)가 꼭 있어야 하고,
 *   --listener-pods(1~64, 기본 ⌈connections ÷ 500⌉), --hold-size(기본 2)를 받는다. users + connections ≤ 131,072이고 listener-pods ≤ connections.
 *   홀드는 잡자마자 놓으므로 IP 몫 규칙은 seat-hold와 같다(rate × 20 ≤ 6 × 한도 × users). 토큰 수명 규칙의 준비 시간은
 *   2 × ceil((users + connections) ÷ min(users + connections, 200)) + 3이다.
 *   돌려주는 꼴: { …공통, scenario: 'seat-deltas', users, rate, connections, listenerPods, holdSize }
 * - gate(K10): --scanners(검표 스태프 계정 수 1~1,000)·--rate(초당 검표 1~1,000)가 꼭 있어야 하고 --users는 받지 않는다.
 *   --cut-at(본구간 시작부터 망을 끊는 초, 기본 60)·--cut-s(끊는 길이, 기본 60)이고 cut-at ≥ 1, cut-at + cut-s < main이어야 한다(main 기본 180).
 *   티켓 수 = rate × (warm + main) + 2 ≤ 100,000. IP 몫: rate × 10 ≤ 6 × 한도 × scanners. 준비 시간은 2 × ceil(scanners ÷ min(scanners, 200)) + 3.
 *   프로파일 기본은 scanners로 정한다. 돌려주는 꼴: { …공통(users 칸은 scanners와 같은 값), scenario: 'gate', scanners, rate, cutAtS, cutS, tickets }
 * @param {string[]} argv process.argv.slice(2)
 * @returns {Record<string, unknown>}
 */
export function parseArgs(argv) {
  if (!Array.isArray(argv)) fail('인자 목록이 없다');
  const [command, ...rest0] = argv;
  let kind;
  let rest;
  if (command === 'cleanup') {
    if (rest0.length > 0) fail('cleanup은 인자를 받지 않는다');
    return { command: 'cleanup' };
  }
  if (command === 'gw') return parseGwArgs(rest0);
  if (command === 'calibrate') {
    kind = 'calibrate';
    rest = rest0;
  } else if (command === 'v0') {
    const scenario = rest0[0];
    if (!Object.hasOwn(SCENARIOS, scenario ?? '')) fail(`v0 시나리오는 ${Object.keys(SCENARIOS).join('·')} 가운데 하나다: ${scenario ?? '(없음)'}`);
    kind = scenario;
    rest = rest0.slice(1);
  } else if (command === 'v1') {
    const scenario = rest0[0];
    if (scenario === 'entry-steps') return parseEntryStepsArgs(rest0.slice(1));
    // F-08-4(MSR-040) 정렬 설정 비교: V1_SCENARIOS(사용자가 고르는 K1·K2·K7 시나리오)에 넣지 않는다.
    //   node loadtest/run.mjs v1 ordering --cell hybrid --users 100000 --out <폴더> [--baseline] [--round-gap safe|min]
    if (scenario === 'ordering') return parseOrderingCellArgs(rest0.slice(1));
    if (scenario === 'soak') return parseSoakCommandArgs(rest0.slice(1));
    // Q-T59 ⑦(GAT-310): 제한된 계정 1%가 섞인 입장 확정 부하
    if (scenario === 'restricted-admission') return parseRestrictedArgs(rest0.slice(1));
    // F-08-9: 릴레이 장애 주입·검색·P-T1 추가 장애는 v1의 별도 하위 명령이다(계획 7.1~7.2)
    if (scenario === 'relay-fault') return { command: 'v1', scenario, ...parseRelayFaultArgs(rest0.slice(1)) };
    if (scenario === 'search') return { command: 'v1', scenario, ...parseSearchArgs(rest0.slice(1)) };
    if (scenario === 'payment-fault') return { command: 'v1', scenario, ...parsePaymentFaultArgs(rest0.slice(1)) };
    if (scenario === 'compare') return { command: 'v1', scenario, ...parseCompareArgs(rest0.slice(1)) };
    if (scenario === 'compare-report') return { command: 'v1', scenario, ...parseCompareReportArgs(rest0.slice(1)) };
    if (scenario === 'gameday-local') {
      const parsed = parseGamedayLocalArgs(rest0.slice(1));
      return { ...parsed, command: 'v1', scenario, gamedayScenario: parsed.scenario };
    }
    if (scenario === 'gameday-recovery') {
      const parsed = parseRecoveryArgs(rest0.slice(1));
      return { ...parsed, command: 'v1', scenario, gamedayRecoveryScenario: parsed.scenario };
    }
    if (scenario === 'obs-compare') return { command: 'v1', scenario, ...parseF0814Args(rest0.slice(1)) };
    if (scenario === 'backend-send') {
      try {
        return { command: 'v1', scenario, ...parseF0815Args(rest0.slice(1)) };
      } catch (error) {
        if (error?.name === 'UsageError') fail(error.message);
        throw error;
      }
    }
    if (!Object.hasOwn(V1_SCENARIOS, scenario ?? '')) fail(`v1 시나리오는 ${Object.keys(V1_SCENARIOS).join('·')} 가운데 하나다: ${scenario ?? '(없음)'}`);
    kind = `v1:${scenario}`;
    rest = rest0.slice(1);
  } else fail(`명령은 calibrate·v0·v1·gw·cleanup 가운데 하나다: ${command ?? '(없음)'}`);
  const v1 = command === 'v1';

  const seen = new Map();
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (!ALLOWED[kind].includes(flag)) fail(Object.hasOwn(INTS, flag) || Object.hasOwn(DECIMALS, flag) || Object.hasOwn(BOOLS, flag) || Object.hasOwn(STRINGS, flag) ? `${flag}는 ${kind}에 없는 인자다` : `모르는 인자: ${flag}`);
    if (seen.has(flag)) fail(`${flag}를 두 번 줬다`);
    if (Object.hasOwn(BOOLS, flag)) {
      seen.set(flag, true);
      continue;
    }
    const v = rest[i + 1];
    if (v === undefined || v.startsWith('--')) fail(`${flag}에 값이 없다`);
    seen.set(flag, v);
    i++;
  }

  const o = {};
  for (const [flag, raw] of seen) {
    if (Object.hasOwn(INTS, flag)) {
      const [key, lo, hi] = INTS[flag];
      o[key] = decimal(flag, raw, lo, hi);
    } else if (Object.hasOwn(DECIMALS, flag)) {
      const [key, lo, hi] = DECIMALS[flag];
      // 소수 한 자리는 v1만 받는다(v0 행은 정수 비율 그대로, 코드 리뷰 낮음)
      o[key] = v1 ? decimal1(flag, raw, lo, hi) : decimal(flag, raw, lo, hi);
    } else if (Object.hasOwn(BOOLS, flag)) o[BOOLS[flag]] = true;
    else if (flag === '--rates') o.rates = parseRates(raw);
    else o[STRINGS[flag]] = raw;
  }
  if (o.out !== undefined && o.out.length === 0) fail('--out은 비지 않은 경로다');
  if (o.namespace !== undefined && !NAMESPACES.includes(o.namespace)) fail(`--namespace는 ${NAMESPACES.join('·')} 가운데 하나다: ${o.namespace}`);
  if (o.promUrl !== undefined) {
    const m = PROM_URL.exec(o.promUrl);
    const port = m ? Number(m[2]) : 0;
    if (!m || port < 1 || port > 65535) fail(`--prom-url은 http://127.0.0.1:<포트>나 http://localhost:<포트>다: ${o.promUrl}`);
  }
  if (o.orderingCell !== undefined && !['hybrid', 'fifo', 'prequeue', 'none'].includes(o.orderingCell)) {
    fail(`--ordering-cell은 hybrid·fifo·prequeue·none 가운데 하나다: ${o.orderingCell}`);
  }

  if (kind === 'calibrate') {
    const d = DEFAULTS.calibrate;
    const nSteps = (o.rates ?? d.rates).length;
    const totalS = nSteps * ((o.warmS ?? d.warmS) + (o.mainS ?? d.mainS) + 30) + 600;
    if (totalS > 11400) fail(`보정 전체 길이(${totalS}초)가 파드 실행 시간 상한 11,400초를 넘는다`);
    return {
      command: 'calibrate',
      cpus: o.cpus ?? d.cpus,
      memoryMi: o.memoryMi ?? d.memoryMi,
      targetCpus: o.targetCpus ?? d.targetCpus,
      rates: o.rates ?? [...d.rates],
      warmS: o.warmS ?? d.warmS,
      mainS: o.mainS ?? d.mainS,
      record: o.record ?? false,
      ...(o.out !== undefined ? { out: o.out } : {}),
    };
  }

  for (const flag of REQUIRED[kind]) if (!seen.has(flag)) fail(`${kind}에는 ${flag}가 꼭 있어야 한다`);
  if (v1) kind = kind.slice(3);
  const record = o.record ?? false;
  if (!record && (o.runId !== undefined || o.profile !== undefined || o.promUrl !== undefined || o.pairedRun !== undefined)) fail('--run-id·--profile·--prom-url·--paired-run은 --record와 함께만 준다');
  if (o.pairedRun !== undefined && !RUN_ID.test(o.pairedRun)) fail(`--paired-run 꼴이 틀렸다(YYYY-MM-DD-영소문자·숫자·-): ${o.pairedRun}`);
  if (record && o.runId === undefined) fail('--record에는 --run-id가 꼭 있어야 한다');
  // v1 기록은 불변식 검사와 SKIPPED 목록 판정을 거쳐야 장부에 남긴다(재확인 리뷰 10)
  if (v1 && record && !o.invariants) fail('v1의 --record는 --invariants와 함께만 준다(불변식과 SKIPPED 목록을 판정한 실행만 장부에 남긴다)');
  if (o.runId !== undefined && !RUN_ID.test(o.runId)) fail(`--run-id 꼴이 틀렸다(YYYY-MM-DD-영소문자·숫자·-): ${o.runId}`);
  if (o.profile !== undefined && !PROFILE.test(o.profile)) fail(`--profile 꼴이 틀렸다(local-…): ${o.profile}`);

  // K2 좌석 홀드만 예열 기본을 60초로 둔다(BAT-028 D). K1·K7과 v0는 기존 30초 기본을 그대로 쓴다
  const warmS = o.warmS ?? (v1 && kind === 'seat-hold' ? V1_SEAT_HOLD_WARM_S : DEFAULTS.warmS);
  const mainS = o.mainS ?? (kind === 'gate' ? DEFAULTS.gateMainS : DEFAULTS.mainS);
  // 준비 구간에서 진입·입장시키는 가상 사용자 수(seat-deltas는 연결 쪽까지, gate는 스캐너 계정)
  const prepUsers = kind === 'seat-deltas' ? o.users + o.connections : kind === 'gate' ? o.scanners : o.users;
  const prepS = kind === 'queue' ? Math.ceil(o.users / o.entryRate) : 2 * Math.ceil(prepUsers / Math.min(prepUsers, 200)) + 3;
  if (!v1 && prepS + warmS + mainS + 60 + 600 > TOKEN_TTL_MAX_S) fail(`예상 시간(${prepS + warmS + mainS + 60}초)에 10분을 더한 토큰 수명이 3시간을 넘는다`);
  // v1은 계정 토큰이 없고(신원 머리), 준비 구간에 받은 입장 토큰의 최대 체류(45분 [가정]) 안에 본구간이 끝나야 한다(구매 세션이 끝나 401이 되지 않게)
  if (v1 && kind === 'seat-hold' && prepS + warmS + mainS + 60 > V1_ADMISSION_STAY_S) fail(`예상 시간(${prepS + warmS + mainS + 60}초)이 입장 토큰의 최대 체류 ${V1_ADMISSION_STAY_S}초를 넘는다`);
  if (o.keep && seen.has('--release-ms')) fail('--keep(놓지 않음)과 --release-ms는 함께 줄 수 없다');
  // 정수로 견준다: rate × 2 ≤ 0.6 × 한도 × users  ⇔  rate × 20 ≤ 6 × 한도 × users(놓지 않으면 rate × 10 ≤ 6 × 한도 × users)
  // v1은 입구(게이트웨이)가 없어 IP 한도가 걸리지 않는다(§3.8 '게이트웨이 없음')
  if (!v1 && (kind === 'seat-hold' || kind === 'seat-deltas') && o.rate * (o.keep ? 10 : 20) > 6 * GATEWAY_RATE_PER_IP * o.users) {
    fail(`가상 사용자 한 명의 요청(${o.rate} × ${o.keep ? 1 : 2} ÷ ${o.users})이 입구의 IP당 한도(초당 ${GATEWAY_RATE_PER_IP})의 60%를 넘는다`);
  }
  if (kind === 'gate' && o.rate > 1000) fail(`gate의 --rate는 1~1,000이다: ${o.rate}`);
  if (kind === 'gate' && o.rate * 10 > 6 * GATEWAY_RATE_PER_IP * o.scanners) fail(`스캐너 한 대의 요청(${o.rate} ÷ ${o.scanners})이 입구의 IP당 한도(초당 ${GATEWAY_RATE_PER_IP})의 60%를 넘는다`);
  if ((o.sdkBlockAtS === undefined) !== (o.sdkBlockS === undefined)) fail('--sdk-block-at과 --sdk-block-s는 함께 준다');
  if (o.sdkBlockAtS !== undefined && o.sdkBlockAtS + o.sdkBlockS >= mainS) fail(`SDK 막힘(${o.sdkBlockAtS}초부터 ${o.sdkBlockS}초)은 본구간(${mainS}초) 안에서 끝나야 한다`);
  if (o.killAppAtS !== undefined && o.killAppAtS > mainS) fail(`--kill-app-at(${o.killAppAtS})은 본구간(${mainS}초) 안이어야 한다`);
  // 합은 10배 정수로 견준다(0.1 + 0.2 같은 소수 오차 없이)
  if (Math.round((o.faultDropPct ?? 0) * 10) + Math.round((o.faultDelayPct ?? 0) * 10) > 1000) fail('--fault-drop-pct와 --fault-delay-pct의 합은 100 이하다');

  const users = kind === 'gate' ? o.scanners : o.users;
  const base = {
    command: v1 ? 'v1' : 'v0',
    scenario: kind,
    users,
    warmS,
    mainS,
    cpus: o.cpus ?? DEFAULTS.cpus,
    memoryMi: o.memoryMi ?? DEFAULTS.memoryMi,
    record,
    invariants: o.invariants ?? false,
    namespace: v1 ? 'v1' : (o.namespace ?? DEFAULTS.namespace),
    settle: o.settle ?? false,
    hpaTimeline: o.hpaTimeline ?? false,
    ...(o.generators !== undefined ? { generators: o.generators } : {}),
    ...(o.targetCpus !== undefined ? { targetCpus: o.targetCpus } : {}),
    ...(o.runId !== undefined ? { runId: o.runId } : {}),
    ...(record ? { profile: o.profile ?? (users <= 1000 ? 'local-1k' : users <= 10000 ? 'local-10k' : 'local-100k') } : {}),
    ...(o.promUrl !== undefined ? { promUrl: o.promUrl } : {}),
    ...(o.pairedRun !== undefined ? { pairedRun: o.pairedRun } : {}),
    ...(o.out !== undefined ? { out: o.out } : {}),
    // v1 통계 칸은 v1에만 둔다(v0 돌려주는 꼴은 그대로)
    ...(v1 ? { redisStats: o.redisStats ?? false } : {}),
    ...(v1 && kind === 'payment' ? { stageCpu: o.stageCpu ?? false } : {}),
  };
  if (kind === 'queue') return { ...base, entryRate: o.entryRate, admitPerSecond: o.admitPerSecond, ...(v1 ? { dbStats: o.dbStats ?? false } : {}), ...(o.orderingCell !== undefined ? { orderingCell: o.orderingCell } : {}) };
  if (kind === 'seat-deltas') {
    if (o.users + o.connections > 131072) fail(`가상 사용자(${o.users}) + 연결(${o.connections})이 131,072명을 넘는다`);
    const listenerPods = o.listenerPods ?? Math.ceil(o.connections / DEFAULTS.connectionsPerPod);
    if (listenerPods > o.connections) fail(`받는 파드(${listenerPods})가 연결(${o.connections})보다 많다`);
    return { ...base, rate: o.rate, connections: o.connections, listenerPods, holdSize: o.holdSize ?? DEFAULTS.holdSize };
  }
  if (kind === 'gate') {
    const cutAtS = o.cutAtS ?? DEFAULTS.cutAtS;
    const cutS = o.cutS ?? DEFAULTS.cutS;
    if (cutAtS + cutS >= mainS) fail(`망 끊김(${cutAtS}초부터 ${cutS}초)은 본구간(${mainS}초) 안에서 끝나야 한다`);
    const tickets = o.rate * (warmS + mainS) + 2;
    if (tickets > 100000) fail(`티켓(${tickets}장)이 100,000장을 넘는다`);
    return { ...base, scanners: o.scanners, rate: o.rate, cutAtS, cutS, tickets };
  }
  if (kind === 'seat-hold') {
    const mode = o.mode ?? DEFAULTS.mode;
    if (!MODES.includes(mode)) fail(`--mode는 ${MODES.join('·')} 가운데 하나다: ${mode}`);
    return {
      ...base,
      rate: o.rate,
      mode,
      holdSize: o.holdSize ?? DEFAULTS.holdSize,
      hotCount: o.hotCount ?? DEFAULTS.hotCount,
      pairs: o.pairs ?? DEFAULTS.pairs,
      releaseMs: o.releaseMs ?? DEFAULTS.releaseMs,
      keep: o.keep ?? false,
      dbStats: o.dbStats ?? false,
    };
  }
  const seatsPerOrder = o.seatsPerOrder ?? DEFAULTS.seatsPerOrder;
  if (o.users * seatsPerOrder > 100000) fail(`좌석이 모자란다: 사용자 ${o.users} × ${seatsPerOrder}석 > 100,000석`);
  if (o.rate * (base.warmS + base.mainS) + 2 > o.users) fail(`결제 시작 수의 상한(${o.rate} × ${base.warmS + base.mainS}초 + 2)이 가상 사용자 수(${o.users})보다 많다`);
  return {
    ...base,
    rate: o.rate,
    seatsPerOrder,
    faultDropPct: o.faultDropPct ?? 0,
    faultDelayPct: o.faultDelayPct ?? 0,
    ...(o.killAppAtS !== undefined ? { killAppAtS: o.killAppAtS } : {}),
    ...(o.sdkBlockAtS !== undefined ? { sdkBlockAtS: o.sdkBlockAtS, sdkBlockS: o.sdkBlockS } : {}),
    dbStats: o.dbStats ?? false,
  };
}
