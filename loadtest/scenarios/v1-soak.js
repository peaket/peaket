// F-08-5(MSR-050) 6시간 장시간 시험 k6 시나리오.
//
// 정본: docs/verification.md §3.6·§3.5, 계획 docs/review/plans/F-08-5.md §6.1·§6.3.
// 열린 모델(constant-arrival-rate)로 정한 도착률을 6시간 유지한다. 구매·결제·Outbox는
// v1-common의 사전 검증→진입→차례→입장 확정→구매 세션 열기(스냅샷)를 거친 뒤 서명 요청을 보낸다.
// 준비가 실패하면 setup_failed·scenario_errors로 남기고 setup을 실패시켜 측정을 무효로 만든다.
import http from 'k6/http';
import ws from 'k6/ws';
import exec from 'k6/execution';
import encoding from 'k6/encoding';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { seatCount, userSeats } from '../lib/seats.mjs';
import { accountOf, cohortIndexAt, seatPairAt, warmupAccountOf, WARMUP_ACCOUNT_BASE } from '../lib/soak-plan.mjs';
import { v1Headers, v1SeatIds, v1SeatUuid } from '../lib/v1.mjs';
import {
  admitAndOpen,
  admitV1,
  CLIENT_KEY,
  CONSENT_VERSION,
  enterV1,
  envInt,
  envStr,
  HOLD_BASE,
  jsonOf,
  markScenarios,
  PURCHASE_BASE,
  QUEUE_BASE,
  RUN_TAG,
  STATE_BASE,
  stateServing,
  scenarioErrors,
  V1Session,
} from './v1-common.js';

export { markEnd, markStart } from './v1-common.js';

const TARGET = envStr('TARGET');
const RATE = envInt('RATE');
const DURATION_S = envInt('DURATION_S', 21600);
const WARM_S = envInt('WARM_S', 1800);
const EVENT_ID = envStr('EVENT_ID');
const USERS = envInt('USERS', 5000);
const PREP_BATCH = envInt('PREP_BATCH', 100);
const PREP_TIMEOUT_S = envInt('PREP_TIMEOUT_S', 1800);
const ENTRY_SECONDS = envInt('ENTRY_SECONDS', 10);
const GRID = { sections: envStr('SECTIONS').split(','), rows: envInt('ROWS'), perRow: envInt('PER_ROW') };
// 공식 T1 모양: 1석·1,000/s·6회전(30초 다시 잡기). 2석 모양은 참고 실행으로만 남긴다(F-08-5 계획 §6.2)
const HOLD_SIZE = envInt('HOLD_SIZE', 1);
const SEAT_ROTATIONS = envInt('SEAT_ROTATIONS', 6);
const SEAT_COUNT = seatCount(GRID);
const SEATS_PER_ORDER = envInt('SEATS_PER_ORDER', 2);
const OUT_DIR = envStr('OUT_DIR', '/work/out');
const CONNECTIONS = envInt('CONNECTIONS', 2500);
const HOLD_RATE = envInt('HOLD_RATE', 63);
const SIM_URL = envStr('SIM_URL', 'http://pg-simulator.v1.svc.cluster.local:8790');
const SIM_SECRET = __ENV.PG_SIMULATOR_SECRET_KEY ?? '';
const SIM_AUTH = `Basic ${encoding.b64encode(`${SIM_SECRET}:`)}`;
const TARGETS = ['queue-svc', 'purchase-svc', 'payment-svc', 'realtime-gw', 'outbox-relay'];
if (!TARGETS.includes(TARGET)) throw new Error(`TARGET은 ${TARGETS.join('|')} 가운데 하나다: ${TARGET}`);
if (!Number.isFinite(RATE) || RATE < 1) throw new Error('RATE는 1 이상이다');
if (!Number.isFinite(DURATION_S) || DURATION_S < 360 * 60) throw new Error('DURATION_S는 6시간(21600초) 이상이다');
if (!Number.isFinite(USERS) || USERS < 1 || USERS > 5000) throw new Error('USERS는 1~5,000이다(동시 입장 목표)');

const records = new Counter('soak_records_total');
const latency = new Trend('soak_request_duration_ms', true);
const setupFailed = new Counter('setup_failed');
const limitHit = new Counter('limit_hit');
const wsConnections = new Counter('ws_connections');
const wsDisconnects = new Counter('ws_disconnects');
const wsReconnects = new Counter('ws_reconnects');
const prepUsers = TARGET === 'realtime-gw' ? Math.min(CONNECTIONS, USERS) : TARGET === 'queue-svc' ? 0 : USERS;
const warmRate = Math.max(1, Math.floor(RATE / 2));
// 실행 도구가 메모리(4GiB)로 계산한 가상 사용자 상한을 그대로 쓴다. 시나리오가 RATE만큼(1,000 VU) 늘리면
// 발생기가 OOM으로 죽는다(2026-11-27 r7). 기본값은 도구 없이 돌릴 때의 옛 값이다.
const PRE_VUS = envInt('PRE_VUS', Math.max(10, Math.ceil(RATE / 10)));
// 4GiB 발생기에서 400·250 VU도 OOM이었다(2026-11-27 r8·r9). 1,000/s는 미리 만든 100 VU로 충분하다
const MAX_VUS = Math.min(envInt('MAX_VUS', Math.max(50, RATE)), 100);

// realtime-gw는 열린 도착률이 아니라 VU마다 긴 연결을 유지한다(constant-vus). 나머지는 열린 모델이다.
const scenarios = TARGET === 'realtime-gw'
  ? {
      warm: {
        executor: 'constant-vus',
        vus: CONNECTIONS,
        duration: `${WARM_S}s`,
        exec: 'stream',
        tags: { phase: 'warm', target: TARGET },
      },
      main: {
        executor: 'constant-vus',
        vus: CONNECTIONS,
        startTime: `${WARM_S}s`,
        duration: `${DURATION_S}s`,
        exec: 'stream',
        tags: { phase: 'main', target: TARGET },
      },
      ...markScenarios(WARM_S, WARM_S + DURATION_S),
    }
  : {
      warm: {
        executor: 'constant-arrival-rate',
        rate: warmRate,
        timeUnit: '1s',
        duration: `${WARM_S}s`,
        preAllocatedVUs: Math.max(10, Math.ceil(warmRate / 10)),
        maxVUs: Math.min(MAX_VUS, Math.max(50, warmRate)),
        exec: 'hit',
        tags: { phase: 'warm', target: TARGET },
      },
      main: {
        executor: 'constant-arrival-rate',
        rate: RATE,
        timeUnit: '1s',
        startTime: `${WARM_S}s`,
        duration: `${DURATION_S}s`,
        preAllocatedVUs: PRE_VUS,
        maxVUs: MAX_VUS,
        exec: 'hit',
        tags: { phase: 'main', target: TARGET },
      },
      ...markScenarios(WARM_S, WARM_S + DURATION_S),
    };

export const options = {
  setupTimeout: `${PREP_TIMEOUT_S}s`,
  // 경로에 홀드 ID가 들어가는 요청이 6시간 1,000/s로 쌓이면 기본 url 태그가 고유 시계열을 수천만 개 만들어
  // 발생기(4GiB)가 OOM으로 죽는다(2026-11-27 r5). url 태그를 끄고 route·name·status로만 가른다.
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response', 'error', 'error_code'],
  // 본구간 경계는 markScenarios가 markStart/markEnd로 남긴다(실행 도구가 host·records 창을 자른다).
  scenarios,
  thresholds: {
    dropped_iterations: ['count==0'],
    setup_failed: ['count==0'],
    limit_hit: ['count>=0'],
    http_req_failed: ['rate<0.01'],
    // 본구간 요청이 0이면 6시간을 채워도 유효 부하가 없다(queue 4a의 회귀, F-08-5 측정 보고 §2).
    // realtime-gw는 WebSocket이라 http_reqs 대신 연결 수를 본다
    ...(TARGET === 'realtime-gw' ? {} : { 'http_reqs{phase:main}': ['count>0'] }),
  },
};

/** 사전 검증·진입·입장·스냅샷을 묶음으로 한다. 한 사람이라도 실패하면 setup_failed를 남긴다 */
/** http.batch에 넘길 요청 서술자(사전 검증·진입·입장을 묶음으로 보낸다) */
function post(base, path, i, body, route) {
  return ['POST', `${base}${path}`, JSON.stringify(body), {
    headers: v1Headers(RUN_TAG, i, { json: true }),
    tags: { phase: 'prep', route },
  }];
}

export function setup() {
  if (TARGET === 'queue-svc') {
    const entries = new Array(USERS).fill(null);
    for (let from = 0; from < USERS; from += PREP_BATCH) {
      const ids = Array.from({ length: Math.min(PREP_BATCH, USERS - from) }, (_, k) => from + k);
      const pv = http.batch(ids.map((i) => post(QUEUE_BASE, `/v1/queues/${EVENT_ID}/pre-verifications`, i, {}, 'preverify')));
      const en = http.batch(ids.map((i, k) => post(QUEUE_BASE, `/v1/queues/${EVENT_ID}/entries`, i, { preverifyToken: jsonOf(pv?.[k])?.preverifyToken ?? '' }, 'entry')));
      en.forEach((r, k) => {
        if (r?.status === 201) entries[ids[k]] = jsonOf(r);
      });
      // 5,000명을 10초에 나눠 넣는다(500/s). 마지막 묶음 뒤에는 쉬지 않는다.
      if (from + PREP_BATCH < USERS) sleep((PREP_BATCH * ENTRY_SECONDS) / USERS);
    }
    if (entries.filter(Boolean).length !== USERS) {
      setupFailed.add(1, { target: TARGET });
      scenarioErrors.add(1);
      throw new Error(`setup_failed: queue entry ${entries.filter(Boolean).length}/${USERS}`);
    }
    return { entries, tokens: null, openedAt: null };
  }

  const tokens = new Array(prepUsers).fill(null);
  const openedAt = new Array(prepUsers).fill(0);
  // 예열(setup·warm)이 쓴 대기표. 본구간 401 복구가 /entries를 다시 부르지 않고 이 대기표의 /admission을 다시 받는다(IR-07)
  const preentries = new Array(prepUsers).fill(null);
  // 예열 전용 계정(50,000..54,999). 본구간 코호트 계정(0..49,999)과 겹치지 않는다(IR-07)
  const warmAccount = (slot) => warmupAccountOf(slot);
  // 한 묶음(100명)을 사전 검증→진입한다. queue의 503 dependency-unavailable은 짧게 지나가므로
  // 실패한 사람만 한 번 더 보낸다(2026-11-27 r6 묶음 2,600의 503).
  const enterBatch = (slots) => {
    const accounts = slots.map(warmAccount);
    const pv = http.batch(accounts.map((account) => post(QUEUE_BASE, `/v1/queues/${EVENT_ID}/pre-verifications`, account, {}, 'preverify')));
    const en = http.batch(accounts.map((account, k) => post(QUEUE_BASE, `/v1/queues/${EVENT_ID}/entries`, account, { preverifyToken: jsonOf(pv?.[k])?.preverifyToken ?? '' }, 'entry')));
    return en.map((r) => (r?.status === 201 ? jsonOf(r) : undefined));
  };
  for (let from = 0; from < prepUsers; from += PREP_BATCH) {
    const ids = Array.from({ length: Math.min(PREP_BATCH, prepUsers - from) }, (_, k) => from + k);
    let entries = enterBatch(ids);
    for (let attempt = 0; attempt < 2 && entries.some((e) => !e); attempt += 1) {
      const left = ids.filter((_, k) => !entries[k]);
      const more = enterBatch(left);
      left.forEach((i, k) => {
        if (more[k]) entries[ids.indexOf(i)] = more[k];
      });
      if (entries.some((e) => !e)) sleep(1);
    }
    if (entries.some((e) => !e)) {
      setupFailed.add(1, { target: TARGET });
      scenarioErrors.add(1);
      throw new Error(`setup_failed: queue entry 일부 실패(묶음 ${from})`);
    }
    ids.forEach((slot, k) => {
      preentries[slot] = entries[k];
    });
    const maxSeq = Math.max(...entries.map((e) => e.seq));
    const segment = Math.max(0, Math.floor((maxSeq - 1) / 1000));
    const until = Date.now() + 120_000;
    for (;;) {
      const s = jsonOf(http.get(`${STATE_BASE}/v1/queues/${EVENT_ID}/segment-states/${segment}.json`, { tags: { phase: 'prep', route: 'status' } }));
      if ((s?.serving ?? -1) >= maxSeq || Date.now() > until) break;
      sleep(0.5);
    }
    let left = ids.map((i, k) => ({ i, e: entries[k] }));
    for (let attempt = 0; attempt < 20 && left.length > 0; attempt += 1) {
      const ad = http.batch(left.map((x) => post(QUEUE_BASE, `/v1/queues/${EVENT_ID}/admission`, warmAccount(x.i), { queueTicket: x.e.queueTicket }, 'admission')));
      const next = [];
      left.forEach((x, k) => {
        const b = jsonOf(ad[k]);
        if (b?.status === 'ADMITTED' && typeof b.admissionToken === 'string') {
          tokens[x.i] = b.admissionToken;
          openedAt[x.i] = Date.now();
        } else next.push(x);
      });
      left = next;
      if (left.length) sleep(0.5);
    }
    const open = ids.filter((i) => tokens[i]);
    const sn = http.batch(open.map((slot) => {
      const account = warmAccount(slot);
      return ['GET', `${PURCHASE_BASE}/v1/events/${EVENT_ID}/seatmap-snapshot`, null, {
        headers: { ...v1Headers(RUN_TAG, account), 'x-admission-token': tokens[slot], 'x-client-ephemeral-key': CLIENT_KEY },
        tags: { phase: 'prep', route: 'snapshot' },
      }];
    }));
    open.forEach((i, k) => {
      if (sn?.[k]?.status !== 200) tokens[i] = null;
    });
  }
  const ready = tokens.filter(Boolean).length;
  if (ready !== prepUsers) {
    setupFailed.add(1, { target: TARGET });
    scenarioErrors.add(1);
    throw new Error(`setup_failed: 구매 세션 ${ready}/${prepUsers}`);
  }
  return { entries: null, tokens, openedAt, preentries };
}

/**
 * VU 안의 구매 세션. 준비(setup)가 연 5,000개 토큰은 **예열 전용**이다.
 * 본구간은 시작 시각에 코호트 0 계정을 새로 입장시키고, 36분마다 다음 코호트(계정 5,000개씩)도
 * 처음 쓸 때 한 번만 새로 입장한다(토큰 수명 45분, 예열 30분은 수명에 넣지 않는다, IR-01).
 * 같은 회차에 이미 입장한 계정의 재진입은 409 already-admitted로 막히므로 계정마다 한 번만 입장한다.
 */
const sessions = new Map();

/**
 * 실행 위치의 계정과 회전 번호. 예열은 예열 전용 계정(50,000..54,999), 본구간은 코호트 계정(0..49,999)이다(IR-07).
 * 공식 T1: 36분 코호트·1석·6회전(30초 다시 잡기).
 */
function accountAt(iterationInTest) {
  const now = Date.now();
  // main 시나리오의 시작 시각(epoch ms)부터 센다. 본구간 첫 토큰의 나이도 본구간 시작부터다
  const elapsedSec = Math.max(0, (now - exec.scenario.startTime) / 1000);
  const cohort = cohortIndexAt(elapsedSec) ?? 0;
  // 예열 시나리오가 계획(WARM_S)을 넘겼으면(단계 초과·가짜 시계) 본구간으로 본다(IR-01).
  // 시계가 시나리오 시작보다 이르면(가짜 시계가 다시 시작한 경우) 아직 예열이다
  const warmOver = exec.scenario.name === 'warm' && now >= (exec.scenario.startTime ?? 0) + WARM_S * 1000;
  const beforeStart = now < (exec.scenario.startTime ?? 0);
  const pastWarm = !beforeStart && (exec.scenario.name === 'main' || warmOver);
  return pastWarm
    ? { account: accountOf(cohort, iterationInTest % USERS), rotation: Math.floor(iterationInTest / USERS) }
    : { account: warmupAccountOf(iterationInTest % USERS), rotation: Math.floor(iterationInTest / USERS) };
}

/**
 * 계정의 세션. `fresh`면 캐시와 예열 토큰을 쓰지 않고 새로 입장한다(401 복구).
 * 본구간(`main`)은 setup 토큰을 쓰지 않는다. setup 토큰은 예열 30분 전에 열려 45분 수명을
 * 본구간 15분 만에 넘길 수 있다(IR-01).
 */
function sessionFor(account, data, fresh = false) {
  const now = Date.now();
  // 예열 시나리오가 계획(WARM_S)을 넘겨 돌고 있으면(단계 초과·가짜 시계) 예열 토큰과 세션은 쓸 수 없다.
  // 본구간은 이름으로 가르고, 예열 초과도 본구간으로 본다(IR-01). 시계가 시작보다 이르면 아직 예열이다
  const warmOver = exec.scenario.name === 'warm' && now >= (exec.scenario.startTime ?? 0) + WARM_S * 1000;
  const beforeStart = now < (exec.scenario.startTime ?? 0);
  const pastWarm = !beforeStart && (exec.scenario.name === 'main' || warmOver);
  if (!fresh) {
    const s = sessions.get(account);
    // 예열에서 만든 세션은 본구간에 그대로 쓰지 않는다(예열 토큰 나이 30분)
    if (s && !(pastWarm && s.warm)) return s;
    if (s) sessions.delete(account);
  }
  // 예열 계정(50,000..54,999)은 setup 배열의 자리 번호(0..4,999)로 토큰·대기표를 찾는다
  const warmSlot = account >= WARMUP_ACCOUNT_BASE ? account - WARMUP_ACCOUNT_BASE : null;
  const token = !fresh && !pastWarm && warmSlot !== null ? data.tokens?.[warmSlot] : undefined;
  if (typeof token === 'string') {
    const at = data.openedAt?.[warmSlot] ?? now;
    const opened = { session: new V1Session(account, token), at, warm: true, entry: data.preentries?.[warmSlot] };
    sessions.set(account, opened);
    return opened;
  }
  // 본구간 코호트 0~9는 처음 쓸 때 입장한다(준비 꼬리표라 판정 창 밖이다)
  const opened = admitAndOpen(EVENT_ID, account, { phase: 'prep', waitS: 120 });
  if (!opened) {
    setupFailed.add(1, { target: TARGET });
    return undefined;
  }
  const freshSession = { session: new V1Session(account, opened.admissionToken), at: now, warm: !pastWarm, entry: opened.entry };
  sessions.set(account, freshSession);
  return freshSession;
}

/**
 * 401 복구(IR-07): 같은 계정으로 `/entries`를 다시 부르면 q:adm 409 ALREADY_ADMITTED다.
 * 가진 대기표의 `/admission`만 다시 받아 새 토큰을 만들고, 없으면 복구하지 않는다.
 * @returns {{ session: V1Session, at: number, warm: boolean, entry: object } | undefined}
 */
function recoverSession(account, data, previous) {
  if (!previous?.entry) return undefined;
  const body = admitV1(EVENT_ID, account, previous.entry, { phase: previous.warm ? 'warm' : 'main', record: false });
  if (body?.status !== 'ADMITTED' || typeof body.admissionToken !== 'string') return undefined;
  const rec = { session: new V1Session(account, body.admissionToken), at: Date.now(), warm: previous.warm, entry: previous.entry };
  sessions.set(account, rec);
  return rec;
}

let loggedRecords = 0;
function record(target, route, started, status, ok) {
  if (status === 409 || status === 422) limitHit.add(1, { target, route, status: String(status) });
  records.add(1, { target, route });
  latency.add(Date.now() - started, { target, route });
  // 6시간 1,000/s의 모든 요청을 파일로 남기면 실행 도구가 끝에서 읽지 못한다. 100건마다 한 줄만 남기고
  // 개수·limit_hit·지연은 k6 지표(요약)가 정확히 센다(records.ndjson은 표본이다)
  loggedRecords += 1;
  if (loggedRecords % 100 === 0) console.log(`record ${JSON.stringify({ kind: 'request', target, route, at: started, ms: Date.now() - started, status, ok, run: RUN_TAG })}`);
}

/** 한 사람의 회전 좌석. 6회전은 서로 다른 좌석이고 7번째(30초 뒤)에 처음 자리로 돌아온다 */
function seatsFor(account, rotation, holdSize) {
  return seatPairAt({ user: account, iteration: rotation, holdSize, seats: SEAT_COUNT, rotations: SEAT_ROTATIONS }).map(v1SeatUuid);
}

function holdAndRelease(account, rotation, data, order = false) {
  let s = sessionFor(account, data);
  if (!s) return;
  const seats = seatsFor(account, rotation, order ? SEATS_PER_ORDER : HOLD_SIZE);
  const started = Date.now();
  const hold = () => s.session.call('POST', `/v1/events/${EVENT_ID}/holds`, { seatIds: seats }, { route: 'hold', name: 'hold', expected: [201, 409, 422], base: HOLD_BASE });
  let held = hold();
  if (held.status === 401) {
    // 입장 토큰 만료(45분)다. 같은 계정으로 /entries를 다시 부르지 않고 가진 대기표의 /admission만 다시 받는다(IR-07)
    const previous = s;
    sessions.delete(account);
    s = recoverSession(account, data, previous);
    if (!s) {
      scenarioErrors.add(1);
      return;
    }
    held = hold();
    if (held.status === 401) {
      sessions.delete(account);
      scenarioErrors.add(1);
      return;
    }
  }
  let ok = check(held, { '홀드 201/409/422': (r) => [201, 409, 422].includes(r.status) });
  if (held.status === 422 && String(held.body).includes('invalid-seat')) scenarioErrors.add(1);
  record(TARGET, 'hold', started, held.status, ok);
  const holdId = held.status === 201 ? jsonOf(held)?.holdId : undefined;
  if (order && typeof holdId === 'string') {
    const ostarted = Date.now();
    const ordered = s.session.call('POST', '/v1/orders', {
      holdId,
      buyer: { name: 'Load Test', phone: '010-1234-5678' },
      consents: { provisionToSeller: true, salesTerms: true, consentVersion: CONSENT_VERSION },
    }, { route: 'order', name: 'order', expected: [201] });
    ok = check(ordered, { '주문 201': (r) => r.status === 201 });
    record(TARGET, 'order', ostarted, ordered.status, ok);
    return;
  }
  if (typeof holdId === 'string') {
    const rstarted = Date.now();
    const released = s.session.call('DELETE', `/v1/holds/${holdId}`, undefined, { route: 'release', name: 'release', expected: [204], base: HOLD_BASE });
    ok = check(released, { '해제 204': (r) => r.status === 204 });
    record(TARGET, 'release', rstarted, released.status, ok);
  }
}

function pay(account, data) {
  let s = sessionFor(account, data);
  if (!s) return;
  // 결제는 주문마다 2석을 잡는다. 좌석 풀을 넘는 계정 번호는 슬롯으로 접어 같은 자리를 다시 쓰지 않게 한다
  const slots = Math.max(1, Math.floor(SEAT_COUNT / SEATS_PER_ORDER));
  const seats = v1SeatIds(GRID, userSeats(GRID, account % slots, SEATS_PER_ORDER));
  const hold = () => s.session.call('POST', `/v1/events/${EVENT_ID}/holds`, { seatIds: seats }, { route: 'hold', name: 'hold', expected: [201], base: HOLD_BASE });
  let held = hold();
  if (held.status === 401) {
    // 홀드와 같은 규칙: 같은 계정 /entries 없이 가진 대기표의 /admission만 다시 받는다(IR-07)
    const previous = s;
    sessions.delete(account);
    s = recoverSession(account, data, previous);
    if (!s) {
      scenarioErrors.add(1);
      return;
    }
    held = hold();
    if (held.status === 401) {
      sessions.delete(account);
      scenarioErrors.add(1);
      return;
    }
  }
  const holdId = held.status === 201 ? jsonOf(held)?.holdId : undefined;
  record(TARGET, 'hold', Date.now(), held.status, typeof holdId === 'string');
  if (typeof holdId !== 'string') return;
  const ordered = s.session.call('POST', '/v1/orders', {
    holdId,
    buyer: { name: 'Load Test', phone: '010-1234-5678' },
    consents: { provisionToSeller: true, salesTerms: true, consentVersion: CONSENT_VERSION },
  }, { route: 'order', name: 'order', expected: [201] });
  const order = ordered.status === 201 ? jsonOf(ordered) : undefined;
  record(TARGET, 'order', Date.now(), ordered.status, typeof order?.orderId === 'string');
  if (typeof order?.orderId !== 'string') return;
  const startedRes = s.session.call('POST', `/v1/orders/${order.orderId}/payments`, {}, { route: 'pay_start', name: 'pay_start', expected: [201] });
  const attempt = startedRes.status === 201 ? jsonOf(startedRes) : undefined;
  record(TARGET, 'pay_start', Date.now(), startedRes.status, typeof attempt?.attemptId === 'string');
  if (typeof attempt?.attemptId !== 'string') return;
  const auth = http.post(`${SIM_URL}/sim/authenticate`, JSON.stringify({
    orderId: attempt.checkout.orderId,
    amount: attempt.checkout.amount,
    orderName: attempt.checkout.orderName,
  }), { headers: { authorization: SIM_AUTH, 'content-type': 'application/json' }, tags: { route: 'sim_auth' } });
  const paymentKey = auth.status === 200 ? jsonOf(auth)?.paymentKey : undefined;
  record(TARGET, 'sim_auth', Date.now(), auth.status, typeof paymentKey === 'string');
  if (typeof paymentKey !== 'string') return;
  const accepted = s.session.call('POST', `/v1/orders/${order.orderId}/payment-acceptance`, {
    pg: attempt.pg,
    paymentKey,
    amount: order.amount,
    attemptId: attempt.attemptId,
  }, { route: 'payment', name: 'payment', expected: [202] });
  record(TARGET, 'payment', Date.now(), accepted.status, accepted.status === 202);
}

function stream(data) {
  const u = exec.vu.idInInstance % prepUsers;
  const token = data.tokens?.[u];
  if (!token) {
    setupFailed.add(1, { target: TARGET });
    scenarioErrors.add(1);
    return;
  }
  const started = Date.now();
  let opened = false;
  const phase = exec.scenario.name === 'main' ? 'main' : 'warm';
  ws.connect(`${envStr('WS_BASE', 'ws://realtime-gw.realtime-gw.svc.cluster.local:8080')}/v1/seats/stream?eventId=${EVENT_ID}&run=${RUN_TAG}`, {
    headers: { 'x-admission-token': token },
    tags: { route: 'stream', target: TARGET, phase },
  }, (socket) => {
    socket.on('open', () => {
      opened = true;
      wsConnections.add(1, { target: TARGET, phase });
      if (exec.vu.iterationInInstance > 0) wsReconnects.add(1, { target: TARGET, phase });
      // 연결을 6시간 유지하면서 30초마다 ping을 보낸다(프록시 유휴 끊김 방지, 끊기면 close로 센다)
      socket.setInterval(() => socket.send(JSON.stringify({ type: 'ping', at: Date.now() })), 30_000);
    });
    socket.on('message', () => {});
    socket.on('close', () => {
      if (opened) wsDisconnects.add(1, { target: TARGET, phase });
    });
    socket.on('error', () => scenarioErrors.add(1));
    sleep(DURATION_S + 60);
    socket.close();
  });
  if (!opened) scenarioErrors.add(1);
  record(TARGET, 'stream', started, opened ? 101 : 0, opened);
}


function queueHit(data) {
  const u = exec.scenario.iterationInTest % USERS;
  let entry = data.entries?.[u];
  if (!entry) {
    entry = enterV1(EVENT_ID, u, { phase: 'main', record: false });
    if (!entry) return;
    data.entries[u] = entry;
  }
  const s = stateServing(EVENT_ID, entry.segment, { phase: 'main' });
  if (s.serving >= entry.seq) {
    const admitted = admitV1(EVENT_ID, u, entry, { phase: 'main', record: false });
    record(TARGET, 'admission', Date.now(), admitted?.status === 'ADMITTED' ? 200 : 0, admitted?.status === 'ADMITTED');
  } else {
    record(TARGET, 'status', Date.now(), 200, true);
  }
}

export function hit(data) {
  if (TARGET === 'queue-svc') return queueHit(data);
  if (TARGET === 'realtime-gw') return stream(data);
  const it = exec.scenario.iterationInTest;
  const { account, rotation } = accountAt(it);
  if (TARGET === 'purchase-svc') return holdAndRelease(account, rotation, data, false);
  if (TARGET === 'outbox-relay') return holdAndRelease(account, rotation, data, true);
  if (TARGET === 'payment-svc') return pay(account, data);
  return undefined;
}

/** 요약(본구간 main 요청 수 포함)과 records.ndjson. 실행 도구는 OUT_DIR/summary.json을 읽는다 */
export function handleSummary(data) {
  const mainRequests = data.metrics['http_reqs{phase:main}']?.values?.count ?? null;
  const summary = {
    target: TARGET,
    rate: RATE,
    durationS: DURATION_S,
    warmS: WARM_S,
    connections: CONNECTIONS,
    holdRate: HOLD_RATE,
    holdSize: HOLD_SIZE,
    seatRotations: SEAT_ROTATIONS,
    records: data.metrics.soak_records_total?.values?.count ?? 0,
    dropped: data.metrics.dropped_iterations?.values?.count ?? 0,
    setupFailed: data.metrics.setup_failed?.values?.count ?? 0,
    limitHits: data.metrics.limit_hit?.values?.count ?? 0,
    mainRequests,
    wsConnections: data.metrics.ws_connections?.values?.count ?? 0,
    wsDisconnects: data.metrics.ws_disconnects?.values?.count ?? 0,
    wsReconnects: data.metrics.ws_reconnects?.values?.count ?? 0,
  };
  return {
    [`${OUT_DIR}/summary.json`]: JSON.stringify(
      { generated_at: new Date().toISOString(), mainRequests, metrics: data.metrics, root_group: data.root_group, options: data.options, state: data.state },
      null,
      2,
    ),
    [`${OUT_DIR}/records.ndjson`]: `${JSON.stringify({ kind: 'summary', ...summary })}\n`,
    stdout: `${JSON.stringify(summary)}\n`,
  };
}
