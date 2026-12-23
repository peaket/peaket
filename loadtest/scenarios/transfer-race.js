// R-T5 양도 경합 1,000회 k6 시나리오(docs/features/transfer-refund.md §11 R-T5). 측정 창에서만 돌린다.
// 반복마다 표 한 장을 두고 두 동작을 http.batch로 한꺼번에 보낸다. 갈래 여섯(수락·철회, 거절·철회, 돌려주기 둘, 수락·회차 취소, 입장 스캔·회차 취소, 수락·입장 스캔)과
// 응답 가르기는 ../lib/transfer-race.mjs에 있다. 표·재인증 토큰·기기 증명은 모두 한 번만 쓰므로 loadtest/runner/transfer-race.mjs가 미리 만들어 INPUT_FILE로 준다.
// 판정은 여기서 끝나지 않는다: 반복마다 한 줄(type transfer_race)을 남기고, 끝난 뒤 DB 상태와 함께 `transfer-race.mjs judge`가 정한다.
// 환경 값: INPUT_FILE TICKET_BASE PURCHASE_BASE RATE ITERATIONS OUT_DIR RECIPIENT_REF 또는 LOAD_MEMBER_CODE_B, PEAKET_INTERNAL_TOKEN SCANNER_ORIGIN
// 실행: loadtest/README.md '양도 경합(R-T5)'. common.js는 가상 사용자 토큰 파일을 열어서 가져오지 않는다.
import http from 'k6/http';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';
import { handleSummary as ledgerSummary } from '../../tools/perf-ledger/k6-summary.js';
import { classify, expectedStatusesOf, flipped, httpWinnerProblem, RACE_BRANCHES } from '../lib/transfer-race.mjs';

const env = (name, def) => (__ENV[name] === undefined || __ENV[name] === '' ? def : __ENV[name]);
const TICKET_BASE = env('TICKET_BASE', 'http://ticket-svc.default.svc.cluster.local:8080');
const PURCHASE_BASE = env('PURCHASE_BASE', 'http://purchase-svc.default.svc.cluster.local:8080');
const SCANNER_ORIGIN = env('SCANNER_ORIGIN', 'https://scanner.peaket.example');
const INTERNAL_TOKEN = env('PEAKET_INTERNAL_TOKEN', '');
const RECIPIENT_REF = env('RECIPIENT_REF', '');
const MEMBER_CODE_B = env('LOAD_MEMBER_CODE_B', '');
const INPUT_FILE = env('INPUT_FILE', '/work/input.json');
const OUT_DIR = env('OUT_DIR', '.');
const ITERATIONS = Number(env('ITERATIONS', '1000'));
const RATE = Number(env('RATE', '20'));
if (!(Number.isSafeInteger(ITERATIONS) && ITERATIONS > 0 && Number.isSafeInteger(RATE) && RATE > 0)) throw new Error('ITERATIONS·RATE는 1 이상 정수다');
const DURATION_S = Math.ceil(ITERATIONS / RATE);

const rows = new SharedArray('transferRaceRows', () => JSON.parse(open(INPUT_FILE)).rows);
/** 행을 뺀 나머지(계정·세션·만료). VU마다 큰 파일을 다시 풀지 않게 따로 나눠 둔다 */
const [meta] = new SharedArray('transferRaceMeta', () => {
  const { rows: _rows, ...rest } = JSON.parse(open(INPUT_FILE));
  return [rest];
});

const won = new Counter('transfer_race_ok');
const lost = new Counter('transfer_race_expected_loss');
const unexpected = new Counter('transfer_race_unexpected');
const notOne = new Counter('transfer_race_not_one_winner');
const duration = new Trend('transfer_race_action_ms', true);

export const options = {
  scenarios: {
    transfer_race: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: `${DURATION_S}s`,
      preAllocatedVUs: RATE * 2,
      maxVUs: RATE * 5,
      exec: 'race',
    },
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: {
    transfer_race_unexpected: ['count==0'], // gate
    transfer_race_not_one_winner: ['count==0'], // gate
    dropped_iterations: ['count==0'], // gate
    http_req_failed: ['rate==0'], // gate
  },
};

/** 요청 하나의 꼴. 동작 이름마다 경로·머리·본문이 정해진다 */
function requestOf(row, action, recipientRef) {
  const fan = (accountId, key, reauth) => ({
    'content-type': 'application/json',
    'x-user-id': accountId,
    'x-session-id': meta.sessionId,
    'x-user-aud': 'fan',
    'idempotency-key': key,
    ...(reauth ? { 'x-reauth-token': reauth } : {}),
  });
  const { a, b } = meta.accounts;
  const offer = `${TICKET_BASE}/v1/transfers/${row.offerId}`;
  const make = {
    offer: () => [`${TICKET_BASE}/v1/tickets/${row.ticketId}/transfers`, { recipientRef }, fan(a, row.offerId, row.reauth.offer)],
    accept: () => [`${offer}/acceptance`, {}, fan(b, row.keys.accept)],
    reject: () => [`${offer}/rejection`, {}, fan(b, row.keys.reject)],
    withdraw: () => [`${offer}/withdrawal`, {}, fan(a, row.keys.withdraw)],
    return1: () => [`${TICKET_BASE}/v1/tickets/${row.ticketId}/returns`, {}, fan(b, row.keys.return1, row.reauth.return1)],
    return2: () => [`${TICKET_BASE}/v1/tickets/${row.ticketId}/returns`, {}, fan(b, row.keys.return2, row.reauth.return2)],
    // 회차 취소: purchase 내부 입구가 ticket-svc EventCancelTickets로 그 회차의 진행 중 요청을 철회하고 표를 끝낸다
    cancel: () => [
      `${PURCHASE_BASE}/internal/v1/event-refunds`,
      { eventId: row.eventId, requestId: row.keys.cancel, fault: 'ORGANIZER', ruledBy: 'load-commander', confirmedBy: 'load-operator', kind: 'CANCEL' },
      { 'content-type': 'application/json', ...(INTERNAL_TOKEN ? { 'x-peaket-internal-token': INTERNAL_TOKEN } : {}) },
    ],
    // 입장 스캔: 기기 증명만으로 올리는 묶음 하나(offline-gate §6.1). QR은 양도 전 보유자의 키다
    scan: () => [
      `${TICKET_BASE}/v1/scanner/scans`,
      [{ id: row.keys.scan, eventId: row.eventId, ticketId: row.ticketId, scannerSessionId: meta.scannerSessionId, direction: 'IN', method: 'QR', result: 'PASS', gateZone: row.gateZone, keyId: row.keyId, scannedAtDevice: new Date().toISOString(), clockOffsetMs: 0, knownSeq: 0, deviceSeq: row.i }],
      { 'content-type': 'application/json', origin: SCANNER_ORIGIN, dpop: row.dpop },
    ],
  }[action];
  const [url, body, headers] = make();
  return {
    method: 'POST',
    url,
    body: JSON.stringify(body),
    params: { headers, tags: { name: action, action, branch: row.branch }, responseCallback: http.expectedStatuses(...expectedStatusesOf(row.branch, action)) },
  };
}

const bodyOf = (r) => {
  try {
    return JSON.parse(r.body);
  } catch {
    return undefined;
  }
};

/** 응답을 가르고 세어 기록에 넣는다 */
function note(record, action, r) {
  const body = bodyOf(r);
  const result = classify(record.branch, action, r.status, body?.type);
  const tags = { action, branch: record.branch };
  ({ ok: won, lost, error: unexpected })[result].add(1, tags);
  duration.add(r.timings.duration, tags);
  record.results[action] = result;
  record.responses[action] = { status: r.status, ...(r.status >= 400 || r.status === 0 ? { type: body?.type ?? null } : {}) };
  return result;
}

/** 받는 사람 참조를 한 번만 만들고(조회 한도 계정당 10회/60분), 준비한 표와 토큰이 끝까지 닿는지 본다 */
export function setup() {
  if (rows.length < ITERATIONS) throw new Error(`준비한 표가 모자란다: ${rows.length} < ${ITERATIONS}. transfer-race.mjs seed를 --iterations ${ITERATIONS}로 다시 만든다`);
  const endsAt = Date.now() + (DURATION_S + 5) * 1000;
  if (endsAt > meta.expiresAtMs) throw new Error(`재인증 토큰이 끝나기 전에 만료된다(${Math.ceil((endsAt - meta.expiresAtMs) / 1000)}초 모자람). transfer-race.mjs sign을 다시 돌리고 바로 시작한다`);
  const ref = RECIPIENT_REF || meta.recipientRef;
  if (ref) return { recipientRef: ref };
  if (!MEMBER_CODE_B) throw new Error('받는 사람 참조가 없다. sign에 --transfer-ref-secret을 주거나 RECIPIENT_REF·LOAD_MEMBER_CODE_B를 준다');
  const r = http.post(`${TICKET_BASE}/v1/transfer-recipient-lookups`, JSON.stringify({ memberCode: MEMBER_CODE_B }), {
    headers: { 'content-type': 'application/json', 'x-user-id': meta.accounts.a, 'x-session-id': meta.sessionId, 'x-user-aud': 'fan' },
    responseCallback: http.expectedStatuses(200),
  });
  if (r.status !== 200) throw new Error(`받는 사람 조회 실패: ${r.status}`);
  return { recipientRef: bodyOf(r).recipientRef };
}

export function race(data) {
  const i = exec.scenario.iterationInTest;
  // 도착률 실행기는 계획보다 한 번 더 시작할 수 있다
  if (i >= ITERATIONS) return;
  const row = rows[i];
  const { before, race: contenders } = RACE_BRANCHES[row.branch];
  const record = { type: 'transfer_race', i: row.i, branch: row.branch, ticketId: row.ticketId, eventId: row.eventId, offerId: row.offerId, startedMs: Date.now(), results: {}, responses: {} };
  const ready = before.every((action) => {
    const q = requestOf(row, action, data.recipientRef);
    return note(record, action, http.request(q.method, q.url, q.body, q.params)) === 'ok';
  });
  if (ready) {
    const order = flipped(row.i) ? [...contenders].reverse() : contenders;
    const answers = http.batch(order.map((action) => requestOf(row, action, data.recipientRef)));
    order.forEach((action, k) => note(record, action, answers[k]));
    if (httpWinnerProblem(row.branch, record.results)) notOne.add(1, { branch: row.branch });
  }
  record.endedMs = Date.now();
  console.log(JSON.stringify(record));
}

export function handleSummary(data) {
  const out = ledgerSummary(data);
  return { [`${OUT_DIR}/summary.json`]: out['summary.json'], stdout: out.stdout };
}
