// F-08-5-soak-t1 ④-9·④-11 시험용 가짜 k6 계층.
//
// `loadtest/scenarios/v1-soak.js`의 구매 경로를 실제로 불러 `setup()`·`hit()`을 돌린다.
// 바꿔 끼우는 것은 k6 런타임(k6/http·k6/execution·k6/metrics 등)과 서버 응답뿐이고,
// 시나리오·v1-common·purchase-auth의 토큰·세션 조립은 실제 코드가 돈다.
//
// 가짜 서버는 입장 토큰을 발급 시각과 함께 기억하고, `tokenTtlMinutes`가 지난 토큰의 홀드를 401로
// 거절한다. `rejectNextHold`는 다음 홀드 한 번만 401로 거절해, 나이와 무관하게 401 복구 경로를
// 결정적으로 확인한다(대기 없음). 시간은 `Date.now`를 가짜 시계로 바꿔 움직이므로 30분 예열을
// 실제로 기다리지 않는다.
//
// 가짜 queue는 진짜 queue-svc의 q:adm도 흉내 낸다(IR-07): 입장 확정(/admission)한 계정과 회차를
// 기억하고, 같은 계정이 같은 회차에 다시 /entries를 보내면 409 ALREADY_ADMITTED로 답한다.
// 진짜 queue-svc는 q:adm이 있으면 진입을 409로 막고(enter-queue의 preempt), 같은 대기표로 다시
// 입장(admission)하는 것은 허용한다(confirm-admission의 again). 이 흉내가 없으면 예열 계정과
// 본구간 계정이 겹치는 결함이 시험에서 드러나지 않는다(④-9의 거짓 초록불, IR-07).
import { registerHooks } from 'node:module';

const SCENARIO = new URL('../scenarios/v1-soak.js', import.meta.url).href;
const EPOCH = 1_700_000_000_000;

let imports = 0;

/** k6 기본 모듈 대역. `globalThis.__F085_SOAK_STUB__` 하나로 상태를 공유한다 */
const STUB_SOURCES = {
  'stub:k6/http': `export default {
  request: (method, url, body, params) => globalThis.__F085_SOAK_STUB_HTTP__.request(method, url, body, params),
  batch: (reqs) => reqs.map(([method, url, body, params]) => globalThis.__F085_SOAK_STUB_HTTP__.request(method, url, body, params)),
  get: (url, params) => globalThis.__F085_SOAK_STUB_HTTP__.request('GET', url, null, params),
  post: (url, body, params) => globalThis.__F085_SOAK_STUB_HTTP__.request('POST', url, body, params),
  expectedStatuses: () => undefined,
};`,
  'stub:k6': 'export const check = (r, checks) => Object.values(checks).every((f) => f(r)); export const sleep = () => {};',
  'stub:k6/execution': 'export default globalThis.__F085_SOAK_STUB__.exec;',
  'stub:k6/metrics': 'export class Counter { constructor(name) { this.name = name; } add() {} } export class Trend { constructor(name) { this.name = name; } add() {} }',
  'stub:k6/encoding': 'export default { b64encode: () => "AA==" };',
  'stub:k6/crypto': `import nodeCrypto from 'node:crypto';
export default {
  hmac: (alg, key, data, enc) => nodeCrypto.createHmac(alg, Buffer.from(key)).update(Buffer.from(data)).digest(enc),
  sha256: (data, enc) => nodeCrypto.createHash('sha256').update(Buffer.from(data)).digest(enc),
  randomBytes: (n) => nodeCrypto.randomBytes(n),
};`,
  'stub:k6/data': 'export class SharedArray { constructor(name, fn) { return fn(); } }',
  'stub:k6/ws': 'export default { connect() {} };',
};

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const respond = (status, body) => ({ status, body: body === undefined ? '' : JSON.stringify(body), timings: { duration: 1 }, headers: {} });
/** `x-user-pid`(`pid-lt-<runTag>-<i>`)의 가상 사용자 번호 i. 진짜 queue-svc도 이 pid로 q:adm을 가른다 */
const accountOfHeader = (headers) => {
  const m = /^pid-lt-.+-(\d+)$/.exec(String(headers?.['x-user-pid'] ?? ''));
  return m ? Number(m[1]) : null;
};
/** `/v1/queues/<eventId>/(pre-verifications|entries|admission)`의 회차 ID */
const eventIdOf = (path) => {
  const m = /^\/v1\/queues\/([^/]+)\/(?:pre-verifications|entries|admission)$/.exec(path);
  return m ? decodeURIComponent(m[1]) : 'unknown';
};
/** 가짜 대기표 `q-<계정 번호>`의 계정 번호 */
const accountOfTicket = (ticket) => {
  const m = /^q-(\d+)$/.exec(String(ticket ?? ''));
  return m ? Number(m[1]) : null;
};
/** 가짜 사전 검증 토큰 `pv-<계정 번호>`의 계정 번호 */
const accountOfPreverify = (token) => {
  const m = /^pv-(\d+)$/.exec(String(token ?? ''));
  return m ? Number(m[1]) : null;
};
const numbersOf = (...groups) => [...new Set(groups.flat().filter((v) => Number.isInteger(v)))];

/**
 * v1-soak 구매 경로를 가짜 k6 계층에서 한 번 돌린다.
 * @param {{ users?: number, warmupMinutes?: number, tokenTtlMinutes?: number }} [o]
 * @returns {Promise<{
 *   warm: { holds: number, statuses: number[], tokens: Set<string>, accounts: number[] },
 *   body: { start: number, status: number | null, token: string | null, issuedAt: number, reusedFromWarm: boolean | null, account: number | null, accounts: number[], entryStatus: number | null },
 *   expired: { status: number | null, token: string | null, account: number | null, at: number | null, admissions: number },
 *   recovered: { status: number | null, token: string | null, account: number | null, admissions: number, changed: boolean | null },
 *   entries: { at: number, phase: string, eventId: string, account: number | null, requestAccount: number | null, status: number, code: string | null }[],
 *   recoveryEntries: { at: number, phase: string, eventId: string, account: number | null, requestAccount: number | null, status: number, code: string | null }[],
 *   admissions: { at: number, phase: string, eventId: string, account: number, requestAccount: number | null, again: boolean }[],
 *   sameAccountReentry: { account: number, status: number, code: string | null } | null,
 * }>}
 */
export async function runPurchaseTokenScenario({ users = 20, warmupMinutes = 30, tokenTtlMinutes = 10 } = {}) {
  const state = {
    now: EPOCH,
    ttlMs: tokenTtlMinutes * 60_000,
    rejectNextHold: false,
    exec: {
      scenario: { name: 'warm', startTime: EPOCH, iterationInTest: 0 },
      vu: { idInTest: 1, idInInstance: 1, iterationInInstance: 0 },
    },
    tokens: new Map(),
    // 진짜 queue-svc의 q:adm:{pid}:{eventId}. 입장 확정한 계정·회차만 담는다
    admitted: new Set(),
    entries: [],
    admissions: [],
    holds: [],
    seq: 0,
  };

  const issueToken = (account) => {
    const jti = `f085-jti-${state.seq++}`;
    const token = `e30.${base64url({ jti })}.sig`;
    state.tokens.set(token, { jti, issuedAt: state.now, account });
    return token;
  };

  state.request = (method, url, body, params = {}) => {
    const path = new URL(url).pathname;
    const headers = params.headers ?? {};
    const verb = String(method).toUpperCase();
    const phase = state.exec.scenario.name;
    if (path.endsWith('/pre-verifications')) {
      const account = accountOfHeader(headers);
      if (account === null) throw new Error(`가짜 queue가 사전 검증 요청의 계정을 읽지 못했다: ${headers['x-user-id']}`);
      return respond(201, { preverifyToken: `pv-${account}` });
    }
    if (path.endsWith('/entries')) {
      const eventId = eventIdOf(path);
      const account = accountOfPreverify(JSON.parse(body ?? '{}').preverifyToken);
      const requestAccount = accountOfHeader(headers);
      if (account === null) throw new Error('가짜 queue가 진입 요청의 사전 검증 토큰에서 계정을 읽지 못했다');
      // q:adm이 있으면 진짜 queue-svc는 enter-queue를 409 ALREADY_ADMITTED로 막는다(IR-07)
      if (state.admitted.has(`${eventId}:${account}`)) {
        state.entries.push({ at: state.now, phase, eventId, account, requestAccount, status: 409, code: 'ALREADY_ADMITTED' });
        return respond(409, { code: 'ALREADY_ADMITTED', title: '이 회차에 이미 입장했습니다' });
      }
      state.entries.push({ at: state.now, phase, eventId, account, requestAccount, status: 201, code: null });
      return respond(201, { queueTicket: `q-${account}`, seq: state.seq++, generation: 1, segment: 0 });
    }
    if (path.includes('/segment-states/')) return respond(200, { serving: 1_000_000, pollHintMs: 1 });
    if (path.endsWith('/admission')) {
      const eventId = eventIdOf(path);
      const account = accountOfTicket(JSON.parse(body ?? '{}').queueTicket);
      const requestAccount = accountOfHeader(headers);
      if (account === null) throw new Error('가짜 queue가 입장 요청의 대기표에서 계정을 읽지 못했다');
      // 같은 대기표로 다시 입장하는 것은 진짜 queue-svc도 허용한다(again). q:adm은 여기서 남는다
      const key = `${eventId}:${account}`;
      const again = state.admitted.has(key);
      state.admitted.add(key);
      const token = issueToken(account);
      state.admissions.push({ at: state.now, phase, eventId, account, requestAccount, again });
      return respond(200, { status: 'ADMITTED', admissionToken: token });
    }
    if (path.endsWith('/seatmap-snapshot')) return respond(200, {});
    if (verb === 'POST' && path.endsWith('/holds')) {
      const token = headers['x-admission-token'];
      const issued = state.tokens.get(token);
      const expired = !issued || state.now - issued.issuedAt >= state.ttlMs;
      const requestAccount = accountOfHeader(headers);
      if (expired || state.rejectNextHold) {
        state.rejectNextHold = false;
        state.holds.push({ at: state.now, phase, token, account: issued?.account ?? null, requestAccount, status: 401 });
        return respond(401, { code: 'admission-token-expired' });
      }
      state.holds.push({ at: state.now, phase, token, account: issued?.account ?? null, requestAccount, status: 201 });
      return respond(201, { holdId: `hold-${state.seq++}` });
    }
    if (verb === 'DELETE' && path.includes('/holds/')) return respond(204);
    if (verb === 'POST' && path.endsWith('/orders')) return respond(201, { orderId: `order-${state.seq++}`, amount: 1000 });
    if (verb === 'POST' && path.endsWith('/payments')) return respond(201, { attemptId: `attempt-${state.seq++}`, checkout: { orderId: 'order', amount: 1000, orderName: 'F-08' }, pg: 'sim' });
    if (path.endsWith('/sim/authenticate')) return respond(200, { paymentKey: 'payment-key' });
    if (path.endsWith('/payment-acceptance')) return respond(202);
    throw new Error(`가짜 k6 계층이 모르는 요청: ${verb} ${path}`);
  };

  globalThis.__F085_SOAK_STUB__ = state;
  globalThis.__F085_SOAK_STUB_HTTP__ = { request: state.request };
  globalThis.open = () => '[]';
  globalThis.__ENV = {
    TARGET: 'purchase-svc',
    RATE: '1',
    EVENT_ID: 'evt-f085-t1',
    SECTIONS: 'A',
    ROWS: '20',
    PER_ROW: '20',
    USERS: String(users),
    RUN_TAG: 'f085t1',
    OUT_DIR: 'out',
    QUEUE_BASE: 'http://queue.invalid',
    STATE_BASE: 'http://state.invalid',
    PURCHASE_BASE: 'http://purchase.invalid',
    HOLD_BASE: 'http://hold.invalid',
    SIM_URL: 'http://sim.invalid',
    CLIENT_KEY: 'client-key',
    SHARED_SECRET_HEX: '00',
  };

  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('k6')) return { url: `stub:${specifier}`, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('stub:')) return { format: 'module', source: STUB_SOURCES[url], shortCircuit: true };
      return next(url, context);
    },
  });

  const realNow = Date.now;
  const realLog = console.log;
  Date.now = () => state.now;
  // 시나리오의 record()는 100건마다 한 줄을 찍는다. 시험 출력(TAP)을 지표 줄로 어지럽히지 않는다
  console.log = () => {};
  try {
    const scenario = await import(`${SCENARIO}?f085-soak-t1=${imports++}`);
    const data = scenario.setup();

    state.exec.scenario = { name: 'warm', startTime: state.now, iterationInTest: 0 };
    for (let i = 0; i < users; i += 1) {
      state.exec.scenario.iterationInTest = i;
      scenario.hit(data);
    }
    const warmHolds = state.holds.filter((h) => h.phase === 'warm');
    const warmTokens = new Set(warmHolds.map((h) => h.token));
    const warmEntries = state.entries.filter((e) => e.phase === 'warm');
    const warmAdmissions = state.admissions.filter((a) => a.phase === 'warm');
    // 예열 구간에 실제로 쓴 계정: 진입·입장 확정·홀드의 요청 계정을 모두 본다. 진입만 보고
    // 홀드가 다른 계정으로 가는 결함(예열 토큰을 본구간 계정 번호로 쓰는 것)을 놓치지 않는다
    const warmAccounts = numbersOf(
      warmEntries.map((e) => e.account),
      warmAdmissions.map((a) => a.requestAccount),
      warmHolds.map((h) => h.requestAccount),
    );

    // 예열 30분이 지난 본구간 시작. 본구간 코호트 0의 첫 두 계정을 쓴다
    const bodyStart = state.now + warmupMinutes * 60_000;
    state.now = bodyStart;
    state.exec.scenario = { name: 'main', startTime: bodyStart, iterationInTest: 0 };
    scenario.hit(data);
    state.exec.scenario.iterationInTest = 1;
    scenario.hit(data);
    const bodyHolds = state.holds.filter((h) => h.phase === 'main');
    const bodyEntries = state.entries.filter((e) => e.phase === 'main');
    const bodyAdmissions = state.admissions.filter((a) => a.phase === 'main');
    const bodyFirst = bodyHolds[0] ?? null;
    const bodyEntry = bodyEntries[0] ?? null;
    const bodyAccounts = numbersOf(
      bodyEntries.map((e) => e.account),
      bodyAdmissions.map((a) => a.requestAccount),
      bodyHolds.map((h) => h.requestAccount),
    );

    // 본구간 11분(가짜 토큰 수명 10분)에 계정 1의 토큰은 만료됐다. 다음 홀드 한 번을 401로 거절한다
    const expiryAt = bodyStart + 11 * 60_000;
    state.now = expiryAt;
    state.exec.scenario.iterationInTest = 1;
    state.rejectNextHold = true;
    const admissionsBefore = state.admissions.length;
    scenario.hit(data);
    const afterExpiry = state.holds.filter((h) => h.at >= expiryAt);
    const expiredHold = afterExpiry.find((h) => h.status === 401) ?? null;
    if (afterExpiry.at(-1)?.status !== 201) {
      state.now += 1_000;
      scenario.hit(data);
    }
    const recovered = state.holds.filter((h) => h.at >= expiryAt).at(-1) ?? null;

    // ④-11: 이미 입장한 계정의 두 번째 진입은 409여야 한다. 로더가 보낸 기록과 섞이지 않게 먼저 뜬다
    const entries = state.entries.slice();
    const recoveryEntries = entries.filter((e) => e.at >= expiryAt);
    const probeAccount = state.admissions[0]?.account ?? null;
    let sameAccountReentry = null;
    if (probeAccount !== null) {
      const probe = state.request('POST', 'http://queue.invalid/v1/queues/evt-f085-t1/entries', JSON.stringify({ preverifyToken: `pv-${probeAccount}` }), {});
      sameAccountReentry = { account: probeAccount, status: probe.status, code: JSON.parse(probe.body || '{}').code ?? null };
    }

    return {
      warm: { holds: warmHolds.length, statuses: warmHolds.map((h) => h.status), tokens: warmTokens, accounts: warmAccounts },
      body: {
        start: bodyStart,
        status: bodyFirst?.status ?? null,
        token: bodyFirst?.token ?? null,
        issuedAt: bodyFirst ? (state.tokens.get(bodyFirst.token)?.issuedAt ?? Number.NaN) : Number.NaN,
        reusedFromWarm: bodyFirst ? warmTokens.has(bodyFirst.token) : null,
        account: bodyEntry?.account ?? bodyFirst?.requestAccount ?? null,
        accounts: bodyAccounts,
        entryStatus: bodyEntry?.status ?? null,
      },
      expired: {
        status: expiredHold?.status ?? null,
        token: expiredHold?.token ?? null,
        account: expiredHold?.requestAccount ?? null,
        at: expiredHold?.at ?? null,
        admissions: admissionsBefore,
      },
      recovered: {
        status: recovered?.status ?? null,
        token: recovered?.token ?? null,
        account: recovered?.requestAccount ?? null,
        admissions: state.admissions.length,
        changed: recovered && expiredHold ? recovered.token !== expiredHold.token : null,
      },
      entries,
      recoveryEntries,
      admissions: state.admissions.slice(),
      sameAccountReentry,
    };
  } finally {
    Date.now = realNow;
    console.log = realLog;
    hooks.deregister();
    delete globalThis.__F085_SOAK_STUB__;
    delete globalThis.__F085_SOAK_STUB_HTTP__;
    delete globalThis.__ENV;
    delete globalThis.open;
  }
}
