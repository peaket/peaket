// F-08-10-tools-2026-12-14(HOT-500, V-T18): 진짜 k6로 여정 몇 개를 가짜 서버에 보내, 시나리오가 남긴 여정 기록이 서버가 센 수와 같은지 본다.
// 함수가 맞아도 시나리오가 실패한 단계를 기록하지 않으면 '어디서 왜 무너졌나'를 다시 모르게 된다(2026-12-02·03 실행이 그랬다).
// 정본: docs/verification.md §3.9 '발생기 지표와 무효 판정'(pay_step). 계획: docs/review/plans/F-08-10-tools-2026-12-14.md §5 F0810T-7.
// 부하 시험이 아니다: 초당 4개·7초이고 속도와 시계는 보지 않는다. Docker가 없으면 건너뛰고(v1.test.mjs와 같은 법) CI loadtest-check에서는 늘 돈다.
// 실행(저장소 뿌리): node --test loadtest/test/f0810-k6-small.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { v1AccountId } from '../lib/v1.mjs';
import { K6_IMAGE } from '../runner/manifests.mjs';
import { splitConsole } from '../runner/results.mjs';
import { need, ROOT, STEPS } from './fixtures/f0810/journey.mjs';

const DOCKER_ENV = { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' };
const K6_USER = typeof process.getuid === 'function' ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
const mountPath = (p) => (process.platform === 'win32' ? p.replaceAll('\\', '/') : p);
let SKIP = false;
try {
  execFileSync('docker', ['version', '--format', '{{.Server.Version}}'], { env: DOCKER_ENV, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
} catch (e) {
  SKIP = `Docker가 없어 k6 여정 기록 검사를 건너뛴다(${e.code ?? e.status})`;
}

const RUN_TAG = 'f0810t';
const [USERS, RATE, WARM_S, MAIN_S] = [40, 4, 1, 6];
/** 콘솔 기록에 나오면 안 되는 값 */
const SECRETS = { preverify: 'pv-secret-0001', ticket: 'qt-secret-0002', paymentKey: 'pk-secret-0003', detail: 'detail-secret-0004' };
const JWT = `${Buffer.from('{"alg":"ES256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ jti: '01934b2e-7c1a-7d3e-9f40-6b2a8c1d5e70' })).toString('base64url')}.c2ln`;
/** 본구간에서 그 단계의 n번째 요청을 이렇게 거절한다. 'cut'은 답 없이 연결을 끊는다 */
const REFUSE = {
  preverify: [4, 503, 'dependency-unavailable'],
  entry: [7, 429, 'queue-request-limited'],
  session: [5, 'cut'],
  hold: [6, 409, 'seat-taken'],
  order: [5, 503, 'dependency-unavailable'],
  pay_start: [6, 503, 'new-payment-paused'],
  sim_auth: [4, 500, 'about:blank'],
  payment: [3, 503, 'payment-unavailable'],
};

const stepOfUrl = (u) =>
  u.includes('pre-verifications') ? 'preverify'
  : u.includes('/entries') ? 'entry'
  : u.includes('segment-states') ? 'turn'
  : u.includes('/admission') ? 'admission'
  : u.includes('seatmap-snapshot') ? 'session'
  : u.includes('/holds') ? 'hold'
  : u.endsWith('/v1/orders') ? 'order'
  : u.endsWith('/payments') ? 'pay_start'
  : u.includes('/sim/authenticate') ? 'sim_auth'
  : u.includes('payment-acceptance') ? 'payment'
  : u.includes('payment-status') ? 'confirm'
  : null;

/** 가짜 서버. 단계마다 본구간 사람의 요청 수와 거절 수를 센다(사람은 x-user-id로 안다. 본구간은 앞 번호, 예열은 뒤 번호다) */
function fakeStage() {
  const accounts = new Map(Array.from({ length: USERS }, (_, i) => [v1AccountId(RUN_TAG, i), i]));
  const seen = Object.fromEntries(STEPS.map((s) => [s, { attempts: 0, failed: 0 }]));
  const unknown = [];
  let seq = 0;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const step = stepOfUrl(req.url ?? '');
      const send = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(obj === undefined ? '' : JSON.stringify(obj));
      };
      if (step === null) return unknown.push(`${req.method} ${req.url}`), send(404, {});
      const user = accounts.get(req.headers['x-user-id']);
      // 대기 상태 파일과 시험 인증에는 사람 머리가 없다: 예열과 본구간을 가릴 수 없어 시험이 따로 견준다
      const main = user === undefined ? null : user < RATE * MAIN_S;
      const c = seen[step];
      if (main !== false) c.attempts += 1;
      const refuse = REFUSE[step];
      if (main !== false && refuse && c.attempts === refuse[0]) {
        c.failed += 1;
        if (refuse[1] === 'cut') return void req.socket.destroy();
        return send(refuse[1], { type: refuse[2], title: '거절', status: refuse[1], detail: SECRETS.detail });
      }
      const ok = {
        preverify: () => send(201, { preverifyToken: SECRETS.preverify }),
        entry: () => send(201, { queueTicket: `${SECRETS.ticket}-${++seq}`, seq, generation: 1, segment: 0 }),
        turn: () => send(200, { serving: 1_000_000, pollHintMs: 200 }),
        admission: () => send(200, { status: 'ADMITTED', admissionToken: JWT }),
        session: () => send(200, {}),
        hold: () => send(201, { holdId: 'h1' }),
        order: () => send(201, { orderId: 'o1', amount: 1000 }),
        pay_start: () => send(201, { attemptId: 'a1', pg: 'SIMULATOR', checkout: { orderId: 'o1', amount: 1000, orderName: 'x' } }),
        sim_auth: () => send(200, { paymentKey: SECRETS.paymentKey }),
        payment: () => send(202),
        confirm: () => send(200, { status: 'CONFIRMED' }),
      };
      return ok[step]();
    });
  });
  return { server, seen, unknown };
}

test('F0810T-7 ① 작은 가짜 서버에 여정을 보내면 k6가 남긴 기록이 서버가 센 수와 같다', { skip: SKIP }, async () => {
  const { splitPaySteps, summarizeJourney } = await need('lib/journey.mjs', 'splitPaySteps', 'summarizeJourney');
  const { server, seen, unknown } = fakeStage();
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  const out = mkdtempSync(join(tmpdir(), 'f0810t-k6-'));
  try {
    const base = `http://host.docker.internal:${server.address().port}`;
    const env = {
      RUN_TAG, OUT_DIR: '/out', USERS_FILE: '/repo/loadtest/test/fixtures/users.json', EVENT_ID: '0193a4b2-7c1a-7d3e-9f40-6b2a8c1d5e70',
      QUEUE_BASE: base, STATE_BASE: base, PURCHASE_BASE: base, SIM_URL: base, USERS, RATE, WARM_S, MAIN_S, PRE_VUS: 10, MAX_VUS: 20, ADMIT_WAIT_S: 10,
      SECTIONS: 'A,B', ROWS: 4, PER_ROW: 10, SEATS_PER_ORDER: 1, CLIENT_KEY: 'B'.repeat(87), SHARED_SECRET_HEX: '8f1c4a2be05d97316ac4e2b7d0938f5a1e6b2c7d40f9a3851be7c62d04a9f315',
      FAULT_DROP_PCT: '0', FAULT_DELAY_PCT: '0', PG_SIMULATOR_SECRET_KEY: 'sim_sk_test_0000000000000000',
    };
    const args = ['run', '--rm', ...K6_USER, '--add-host=host.docker.internal:host-gateway', '--mount', `type=bind,source=${mountPath(ROOT)},target=/repo,readonly`, '--mount', `type=bind,source=${mountPath(out)},target=/out`, '-w', '/repo'];
    for (const [k, v] of Object.entries(env)) args.push('-e', `${k}=${v}`);
    args.push(K6_IMAGE, 'run', '--quiet', '--no-usage-report', '--log-format=raw', '--console-output=/out/console.ndjson', 'loadtest/scenarios/v1-payment.js');
    await new Promise((ok, no) => {
      const child = spawn('docker', args, { env: DOCKER_ENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let err = '';
      child.stdout.resume();
      child.stderr.on('data', (d) => (err += d));
      child.on('error', no);
      child.on('exit', (code) => (code === 0 || code === 99 ? ok() : no(new Error(`k6 ${code}: ${err.slice(-1500)}`))));
    });
    const console_ = readFileSync(join(out, 'console.ndjson'), 'utf8');
    const { metrics } = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'));
    assert.deepEqual(unknown, []);

    const { rest, steps } = splitPaySteps(console_);
    const { marks } = splitConsole(rest);
    const j = summarizeJourney(steps, metrics, { mainS: MAIN_S, rate: RATE, mainStartMs: marks.main_start });
    // 거절 여덟을 실제로 만났다(서버가 그 차례까지 요청을 받았다)
    for (const step of Object.keys(REFUSE)) assert.equal(seen[step].failed, 1, `${step}: 서버가 거절한 적이 없다`);
    for (const { step, attempts, ok, failed } of j.steps) {
      assert.equal(attempts, ok + failed, step);
      if (step === 'turn' || step === 'sim_auth') continue;
      assert.deepEqual([attempts, failed], [seen[step].attempts, seen[step].failed], step);
    }
    // 사람 머리가 없는 두 단계는 예열까지 합쳐 견준다
    const total = (step) => ['warm', 'main'].flatMap((p) => ['true', 'false'].map((ok) => metrics[`pay_step_total{phase:${p},step:${step},ok:${ok}}`]?.values?.count ?? Number.NaN)).reduce((a, b) => a + b, 0);
    for (const step of ['turn', 'sim_auth']) assert.equal(total(step), seen[step].attempts, step);

    const failures = steps.filter((r) => !['preverify', 'entry', 'hold', 'order', 'pay_start'].includes(r.step) ? ![200, 202].includes(r.status) : r.status !== 201);
    assert.deepEqual(
      failures.map((r) => `${r.step}/${r.status}/${r.type}`).sort(),
      Object.entries(REFUSE).map(([step, [, status, type]]) => `${step}/${status === 'cut' ? 0 : status}/${status === 'cut' || type === 'about:blank' ? 'none' : type}`).sort(),
    );
    assert.equal(j.firstBroken, 'preverify');
    for (const r of steps) assert.ok(r.startedMs > 1_700_000_000_000 && r.ms >= 0, JSON.stringify(r));
    for (const secret of [...Object.values(SECRETS), JWT, v1AccountId(RUN_TAG, 0)]) assert.ok(!console_.includes(secret), '여정 기록에 토큰이나 본문이 있다');
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
});
