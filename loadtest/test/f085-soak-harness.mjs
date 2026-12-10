// F-08-5-soak-t1 ④-9 시험용 가짜 k6 계층.
//
// `loadtest/scenarios/v1-soak.js`의 구매 경로를 실제로 불러 `setup()`·`hit()`을 돌린다.
// 바꿔 끼우는 것은 k6 런타임(k6/http·k6/execution·k6/metrics 등)과 서버 응답뿐이고,
// 시나리오·v1-common·purchase-auth의 토큰·세션 조립은 실제 코드가 돈다.
//
// 가짜 서버는 입장 토큰을 발급 시각과 함께 기억하고, `tokenTtlMinutes`가 지난 토큰의 홀드를 401로
// 거절한다. `rejectNextHold`는 다음 홀드 한 번만 401로 거절해, 나이와 무관하게 401 복구 경로를
// 결정적으로 확인한다(대기 없음). 시간은 `Date.now`를 가짜 시계로 바꿔 움직이므로 30분 예열을
// 실제로 기다리지 않는다.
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
const userOf = (headers) => headers?.['x-user-id'] ?? 'unknown';
const userFromTicket = (queueTicket) => String(queueTicket ?? '').replace(/^q-/, '') || 'unknown';

/**
 * v1-soak 구매 경로를 가짜 k6 계층에서 한 번 돌린다.
 * @param {{ users?: number, warmupMinutes?: number, tokenTtlMinutes?: number }} [o]
 * @returns {Promise<{
 *   warm: { holds: number, statuses: number[], tokens: Set<string> },
 *   body: { start: number, status: number, token: string, issuedAt: number, reusedFromWarm: boolean },
 *   expired: { status: number, token: string, admissions: number },
 *   recovered: { status: number, token: string, admissions: number, changed: boolean },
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
    admissions: [],
    holds: [],
    seq: 0,
  };

  const issueToken = (user) => {
    const jti = `f085-jti-${state.seq++}`;
    const token = `e30.${base64url({ jti })}.sig`;
    state.tokens.set(token, { jti, issuedAt: state.now, user });
    return token;
  };

  state.request = (method, url, body, params = {}) => {
    const path = new URL(url).pathname;
    const headers = params.headers ?? {};
    const verb = String(method).toUpperCase();
    if (path.endsWith('/pre-verifications')) return respond(201, { preverifyToken: `pv-${userOf(headers)}` });
    if (path.endsWith('/entries')) {
      const user = String(JSON.parse(body ?? '{}').preverifyToken ?? '').replace(/^pv-/, '');
      return respond(201, { queueTicket: `q-${user}`, seq: state.seq++, generation: 1, segment: 0 });
    }
    if (path.includes('/segment-states/')) return respond(200, { serving: 1_000_000, pollHintMs: 1 });
    if (path.endsWith('/admission')) {
      const user = userFromTicket(JSON.parse(body ?? '{}').queueTicket);
      const token = issueToken(user);
      state.admissions.push({ at: state.now, user });
      return respond(200, { status: 'ADMITTED', admissionToken: token });
    }
    if (path.endsWith('/seatmap-snapshot')) return respond(200, {});
    if (verb === 'POST' && path.endsWith('/holds')) {
      const token = headers['x-admission-token'];
      const issued = state.tokens.get(token);
      const phase = state.exec.scenario.name;
      const expired = !issued || state.now - issued.issuedAt >= state.ttlMs;
      if (expired || state.rejectNextHold) {
        state.rejectNextHold = false;
        state.holds.push({ at: state.now, phase, token, status: 401 });
        return respond(401, { code: 'admission-token-expired' });
      }
      state.holds.push({ at: state.now, phase, token, status: 201 });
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
    const warmHolds = state.holds.slice();
    const warmTokens = new Set(warmHolds.map((h) => h.token));

    // 예열 30분이 지난 본구간 시작. 본구간 코호트 0의 첫 두 계정을 쓴다
    const bodyStart = state.now + warmupMinutes * 60_000;
    state.now = bodyStart;
    state.exec.scenario = { name: 'main', startTime: bodyStart, iterationInTest: 0 };
    scenario.hit(data);
    state.exec.scenario.iterationInTest = 1;
    scenario.hit(data);
    const bodyHolds = state.holds.filter((h) => h.phase === 'main');
    const bodyFirst = bodyHolds[0];

    // 본구간 11분(가짜 토큰 수명 10분)에 계정 1의 토큰은 만료됐다. 다음 홀드 한 번을 401로 거절한다
    state.now = bodyStart + 11 * 60_000;
    state.exec.scenario.iterationInTest = 1;
    state.rejectNextHold = true;
    const admissionsBefore = state.admissions.length;
    const holdsBefore = state.holds.length;
    scenario.hit(data);
    const afterExpiry = state.holds.slice(holdsBefore);
    const expiredHold = afterExpiry.find((h) => h.status === 401) ?? afterExpiry[0];
    if (afterExpiry.at(-1).status !== 201) {
      state.now += 1_000;
      scenario.hit(data);
    }
    const recovered = state.holds.at(-1);

    return {
      warm: { holds: warmHolds.length, statuses: warmHolds.map((h) => h.status), tokens: warmTokens },
      body: {
        start: bodyStart,
        status: bodyFirst.status,
        token: bodyFirst.token,
        issuedAt: state.tokens.get(bodyFirst.token)?.issuedAt ?? Number.NaN,
        reusedFromWarm: warmTokens.has(bodyFirst.token),
      },
      expired: { status: expiredHold.status, token: expiredHold.token, admissions: admissionsBefore },
      recovered: {
        status: recovered.status,
        token: recovered.token,
        admissions: state.admissions.length,
        changed: recovered.token !== expiredHold.token,
      },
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
