// R-T5 양도 경합 도구 시험(GAT-050-race-tool-2026-12-24, 단계 GAT-050, F-05-11). k6 모듈만 대역이고 시나리오·판정 코드는 진짜를 돌린다.
// 정본: docs/features/transfer-refund.md §4(행 잠금으로 하나만 성공)·§5('진행 중인 양도 요청')·§9 4번(스캔이 먼저면 수락 409)·§11 R-T5, docs/features/offline-gate.md §6.1(기기 증명).
// Docker·k6·DB를 쓰지 않는다. 실행(저장소 뿌리): node --test loadtest/test/transfer-race.test.mjs
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { before, describe, test } from 'node:test';
import { BRANCH_NAMES, classify, httpWinnerProblem } from '../lib/transfer-race.mjs';
import { judgeTransferRace, purchaseSeedSql, raceRecords, racePlan, signedInput, stateSql, ticketSeedSql } from '../runner/transfer-race.mjs';
import { K6_STATE, loadScenario } from './k6-stub.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(resolve(REPO, p), 'utf8');
const SCAN_URL = 'http://ticket:8080/v1/scanner/scans';

/** 시험용 키(고정 값이 아니라 그때 만든다) */
const key = (kid) => ({ ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid });
const KEYS = { reauth: key('r'), device: key('d') };
const inputOf = (plan, o = {}) => signedInput(plan, KEYS, { issuer: 'https://id.test', scanUrl: SCAN_URL, nowMs: Date.now(), recipientRef: 'ref', ...o });
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url'));
const header = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[0], 'base64url'));

const problem = (status, type) => ({ status, body: JSON.stringify({ type, status }) });
const LOST = { accept: problem(409, 'transfer-not-offered'), withdraw: problem(409, 'transfer-not-offered'), return2: problem(404, 'not-found') };

/** 정본대로 움직이는 서버의 답: 갈래마다 첫째 동작이 이긴다 */
const good = ({ params: { tags: { action, branch } } }) => {
  if (action === 'offer') return { status: 201, body: '{}' };
  if ((branch === 'accept-withdraw' || branch === 'reject-withdraw') && action === 'withdraw') return LOST.withdraw;
  if (action === 'return2') return LOST.return2;
  if (branch === 'accept-scan' && action === 'accept') return problem(409, 'entry-recorded');
  return { status: 200, body: '{}' };
};

/** 그 답에 맞는 끝난 뒤 DB 상태 */
function stateOf(plan) {
  const { a, b } = plan.accounts;
  const s = { tickets: [], offers: [], returns: [], scans: [], cancellations: [], activeKeys: [] };
  for (const r of plan.rows) {
    const [first] = r.branch.split('-');
    const status = { 'accept-withdraw': 'ACCEPTED', 'reject-withdraw': 'REJECTED', 'return-return': 'ACCEPTED', 'accept-cancel': 'ACCEPTED', 'accept-scan': 'EXPIRED' }[r.branch];
    s.tickets.push({ ticketId: r.ticketId, accountId: first === 'accept' && r.branch !== 'accept-scan' ? b : a, status: 'ACTIVE', transferPending: false });
    if (status) s.offers.push({ offerId: r.offerId, ticketId: r.ticketId, status, withdrawReason: null });
    if (r.branch === 'return-return') s.returns.push({ ticketId: r.ticketId });
    if (r.branch === 'accept-scan') s.scans.push({ ticketId: r.ticketId, result: 'PASS', reason: null, scannedAtMs: 100 });
    if (r.branch === 'scan-cancel') s.scans.push({ ticketId: r.ticketId, result: 'REJECT', reason: 'TICKET_CANCELLED', scannedAtMs: 100 });
    if (r.branch.endsWith('-cancel')) s.cancellations.push({ ticketId: r.ticketId, result: 'EVENT_CANCELED', cancelledAtMs: 90 });
  }
  return s;
}

async function play(plan, reply, env = {}) {
  const m = await loadScenario('transfer-race.js', {
    env: { INPUT_FILE: '/in.json', TICKET_BASE: 'http://ticket:8080', PURCHASE_BASE: 'http://purchase:8080', ITERATIONS: String(plan.iterations), ...env },
    files: { '/in.json': JSON.stringify(inputOf(plan)) },
  });
  K6_STATE.request = reply;
  const data = m.setup();
  for (let i = 0; i < plan.iterations + 1; i += 1) {
    K6_STATE.exec.scenario.iterationInTest = i;
    m.race(data);
  }
  return { m, records: raceRecords(K6_STATE.logs.join('\n')), requests: K6_STATE.requests, metrics: K6_STATE.metrics() };
}

describe('시나리오', () => {
  let plan;
  let ran;
  before(async () => {
    plan = racePlan(12);
    ran = await play(plan, good);
  });

  test('R-T5 여섯 갈래마다 다른 표에 두 동작을 함께 보내고 바퀴마다 차례를 뒤집는다', () => {
    assert.deepEqual(BRANCH_NAMES, ['accept-withdraw', 'reject-withdraw', 'return-return', 'accept-cancel', 'scan-cancel', 'accept-scan']);
    assert.deepEqual(ran.records.map((r) => r.branch), [...BRANCH_NAMES, ...BRANCH_NAMES]);
    const sent = (n) => ran.requests.filter((q) => q.url.includes(plan.rows[n].ticketId) || q.url.includes(plan.rows[n].offerId) || q.body.includes(plan.rows[n].ticketId) || (q.params.tags.action === 'cancel' && q.body.includes(plan.rows[n].eventId))).map((q) => q.params.tags.action);
    assert.deepEqual(sent(0), ['offer', 'accept', 'withdraw']);
    assert.deepEqual(sent(2), ['offer', 'accept', 'return1', 'return2']);
    assert.deepEqual(sent(4), ['scan', 'cancel']);
    assert.deepEqual(sent(6), ['offer', 'withdraw', 'accept']);
    assert.deepEqual(sent(10), ['cancel', 'scan']);
  });

  test('R-T5 도착률 실행기로 보내고 뜻밖 응답·승자 수·놓친 반복이 하나라도 있으면 실패한다', () => {
    const s = ran.m.options.scenarios.transfer_race;
    assert.deepEqual([s.executor, s.rate, s.timeUnit, s.duration], ['constant-arrival-rate', 20, '1s', '1s']);
    assert.deepEqual(ran.m.options.thresholds, { transfer_race_unexpected: ['count==0'], transfer_race_not_one_winner: ['count==0'], dropped_iterations: ['count==0'], http_req_failed: ['rate==0'] });
  });

  test('R-T5 재인증 토큰·멱등 키·기기 증명을 두 번 쓰지 않는다', () => {
    const used = (name) => ran.requests.map((q) => q.params.headers[name]).filter(Boolean);
    for (const [name, n] of [['x-reauth-token', 10 + 4], ['dpop', 4]]) {
      assert.equal(used(name).length, n, name);
      assert.equal(new Set(used(name).map((t) => claims(t).jti)).size, n, `${name}의 jti가 겹친다`);
    }
    assert.equal(new Set(used('idempotency-key')).size, used('idempotency-key').length);
    const scan = ran.requests.find((q) => q.params.tags.action === 'scan');
    assert.equal(scan.params.headers.authorization, undefined);
    assert.equal(scan.params.headers['x-user-id'], undefined, '기기 증명만 하는 경로에 팬 신원을 싣지 않는다');
    assert.equal(JSON.parse(scan.body)[0].keyId, plan.rows[4].keyId);
  });

  test('R-T5 정상 거절과 진짜 오류를 따로 센다', async () => {
    // 갈래 둘씩: 철회 409 넷, 돌려주기 404 둘, 스캔에 진 수락 409 둘
    assert.equal(ran.metrics.transfer_race_expected_loss.values.count, 8);
    assert.equal(ran.metrics.transfer_race_unexpected, undefined);
    assert.equal(ran.metrics.transfer_race_not_one_winner, undefined);
    const bad = await play(racePlan(1), (q) => (q.params.tags.action === 'withdraw' ? problem(409, 'transfer-pending') : good(q)));
    assert.equal(bad.metrics.transfer_race_unexpected.values.count, 1);
    assert.deepEqual(bad.records[0].responses.withdraw, { status: 409, type: 'transfer-pending' });
    const both = await play(racePlan(1), (q) => ({ status: q.params.tags.action === 'offer' ? 201 : 200, body: '{}' }));
    assert.equal(both.metrics.transfer_race_not_one_winner.values.count, 1);
  });

  test('R-T5 양도 요청이 만들어지지 않으면 뒤 동작을 보내지 않고 오류로 센다', async () => {
    const r = await play(racePlan(1), () => problem(403, 'reauth-required'));
    assert.equal(r.requests.length, 1);
    assert.equal(r.records[0].results.offer, 'error');
  });

  test('R-T5 토큰이 모자라거나 끝나기 전에 만료되면 시작하지 않는다', async () => {
    await assert.rejects(play(racePlan(3), good, { ITERATIONS: '4' }), /모자란다: 3 < 4/);
    const p = racePlan(1);
    const m = await loadScenario('transfer-race.js', { env: { INPUT_FILE: '/in.json', ITERATIONS: '1' }, files: { '/in.json': JSON.stringify(inputOf(p, { nowMs: Date.now() - 296_000 })) } });
    assert.throws(() => m.setup(), /만료/);
  });
});

test('R-T5 응답 가르기: 졌을 때의 답만 정상이고 앞 단계에는 정상 거절이 없다', () => {
  assert.equal(classify('accept-withdraw', 'accept', 200), 'ok');
  assert.equal(classify('accept-withdraw', 'accept', 409, 'transfer-not-offered'), 'lost');
  assert.equal(classify('accept-withdraw', 'accept', 409, 'https://peaket.example/problems/transfer-not-offered'), 'lost');
  for (const [status, type] of [[409, 'entry-started'], [409, undefined], [403, 'reauth-required'], [429, 'server-busy'], [503, 'dependency-unavailable'], [0, undefined], [201, undefined]]) {
    assert.equal(classify('accept-withdraw', 'accept', status, type), 'error', `${status} ${type}`);
  }
  assert.equal(classify('return-return', 'accept', 409, 'transfer-not-offered'), 'error', '앞 단계의 수락은 질 상대가 없다');
  assert.equal(classify('accept-cancel', 'cancel', 409, 'x'), 'error', '회차를 따로 쓰므로 취소 409는 준비 잘못이다');
  assert.equal(httpWinnerProblem('accept-withdraw', { accept: 'lost', withdraw: 'lost' }), true);
  assert.equal(httpWinnerProblem('scan-cancel', { scan: 'ok', cancel: 'ok' }), false, '스캔 200은 받았다는 뜻일 뿐이다');
});

describe('준비', () => {
  test('R-T5 회차 취소가 끼는 반복은 회차를 혼자 쓴다', () => {
    const plan = racePlan(1000);
    const count = Map.groupBy(plan.rows, (r) => r.eventId);
    for (const r of plan.rows) if (r.branch.endsWith('-cancel')) assert.equal(count.get(r.eventId).length, 1, r.branch);
    assert.equal(new Set(plan.rows.map((r) => r.ticketId)).size, 1000);
    for (const bad of [0, 1.5, NaN]) assert.throws(() => racePlan(bad), /iterations/);
  });

  test('R-T5 토큰과 기기 증명은 서버가 보는 칸을 갖고 서명이 맞다', () => {
    const plan = racePlan(6);
    const input = inputOf(plan);
    const offer = input.rows[0].reauth.offer;
    assert.deepEqual(header(offer), { alg: 'ES256', typ: 'reauth+jwt', kid: 'r' });
    const { jti, iat, exp, ...rest } = claims(offer);
    assert.deepEqual(rest, { iss: 'https://id.test', aud: 'fan', sub: plan.accounts.a, sid: plan.sessionId, act: 'FAN_HIGH_RISK', op: 'TRANSFER_REQUEST' });
    assert.equal(exp - iat, 300);
    assert.match(jti, /^[0-9a-f-]{36}$/);
    const back = claims(input.rows[2].reauth.return1);
    assert.deepEqual([back.sub, back.act, back.op], [plan.accounts.b, 'FAN_SENSITIVE', 'TICKET_RETURN']);
    const dpop = input.rows[4].dpop;
    assert.deepEqual(header(dpop), { alg: 'ES256', typ: 'dpop+jwt', jwk: { kty: 'EC', crv: 'P-256', x: KEYS.device.x, y: KEYS.device.y } }, '개인키(d)를 싣지 않는다');
    assert.deepEqual([claims(dpop).htm, claims(dpop).htu], ['POST', SCAN_URL]);
    for (const [jwt, k] of [[offer, KEYS.reauth], [dpop, KEYS.device]]) {
      const at = jwt.lastIndexOf('.');
      const { kty, crv, x, y } = k;
      assert.ok(verify('sha256', Buffer.from(jwt.slice(0, at)), { key: createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(jwt.slice(at + 1), 'base64url')));
    }
    assert.ok(!JSON.stringify(input).includes(KEYS.device.d) && !JSON.stringify(input).includes(KEYS.reauth.d), '개인키가 k6 입력에 있다');
  });

  test('R-T5 넣을 SQL과 읽을 SQL의 칸이 서비스 표 정의에 있다', () => {
    const plan = racePlan(6);
    const schema = {
      ticket: read('services/ticket-svc/src/modules/ticket/adapters/db/schema.ts') + read('services/ticket-svc/src/modules/scanner/adapters/db/schema.ts'),
      purchase: read('services/purchase-svc/src/modules/booking/adapters/db/schema.ts'),
    };
    const seeds = [[ticketSeedSql(plan, KEYS.device), schema.ticket], [purchaseSeedSql(plan), schema.purchase]];
    const tables = [];
    for (const [sql, src] of seeds) {
      for (const [, table, cols] of sql.matchAll(/insert into (\w+) \(([^)]+)\)/g)) {
        tables.push(table);
        const at = src.search(new RegExp(`pgTable\\(\\s*'${table}'`));
        assert.ok(at >= 0, `${table} 표가 없다`);
        const next = src.indexOf('pgTable(', at + 10);
        const def = src.slice(at, next < 0 ? undefined : next);
        for (const c of cols.split(', ')) assert.ok(def.includes(`('${c}'`), `${table}.${c} 칸이 없다`);
      }
    }
    assert.deepEqual(tables, ['ticket', 'device_key', 'scanner_device', 'scanner_placement', 'purchase_order', 'order_event', 'order_item', 'payment_attempt']);
    // 회차 취소 갈래의 표만 주문을 갖는다
    assert.equal(seeds[1][0].match(/'CONFIRMED', 10000/g).length, 2);
    const jkt = createHash('sha256').update(`{"crv":"P-256","kty":"EC","x":"${KEYS.device.x}","y":"${KEYS.device.y}"}`).digest('hex');
    assert.ok(seeds[0][0].includes(`'\\x${jkt}'`), '기기 원장의 지문이 증명의 키와 다르다');
    for (const c of ['payer_account_id', 'withdraw_reason', 'scanned_at_device', 'cancelled_at', 'revoked_at']) assert.ok(stateSql(plan).includes(c) && schema.ticket.includes(`('${c}')`), c);
  });
});

describe('판정', () => {
  let plan;
  let records;
  const judge = (change = () => {}, o = {}) => {
    const input = structuredClone({ records, state: stateOf(plan) });
    change(input);
    return judgeTransferRace({ plan, dropped: 0, ...input, ...o });
  };
  const at = (list, i) => list.find((x) => x.ticketId === plan.rows[i].ticketId);
  before(async () => {
    plan = racePlan(12);
    ({ records } = await play(plan, good));
  });

  test('R-T5 모두 하나만 성공하고 주인이 하나이면 통과다', () => {
    const v = judge();
    assert.equal(v.verdict, '통과', JSON.stringify(v.reasons));
    assert.deepEqual(v.owners, { checked: 12, violations: 0 });
    assert.deepEqual([v.expectedLosses, v.unexpected], [8, 0]);
    assert.deepEqual(v.branches['scan-cancel'], { total: 2, one: 2, fail: 0, undecided: 0, error: 0, winners: { cancel: 2 } });
    assert.equal(v.warnings.length, 6, '한쪽만 이긴 갈래는 겹침을 확인하라고 알린다');
  });

  test('R-T5 한 티켓의 주인이 하나가 아니면 실패다', () => {
    const cases = [
      ['보유자가 응답과 다르다', (x) => { at(x.state.tickets, 0).accountId = plan.accounts.a; }],
      ['모르는 계정이 가졌다', (x) => { at(x.state.tickets, 0).accountId = 'someone'; }],
      ['표가 사라졌다', (x) => { x.state.tickets.shift(); }],
      ['옛 보유자의 입장 키가 살아 있다', (x) => { x.state.activeKeys.push({ ticketId: plan.rows[0].ticketId, accountId: plan.accounts.a }); }],
      ['요청이 열린 채다', (x) => { at(x.state.tickets, 0).transferPending = true; }],
      ['수락이 둘이다', (x) => { x.state.offers.push({ offerId: 'o2', ticketId: plan.rows[0].ticketId, status: 'ACCEPTED' }); }],
    ];
    for (const [name, change] of cases) {
      const v = judge(change);
      assert.equal(v.verdict, '실패', name);
      assert.equal(v.owners.violations, 1, name);
    }
  });

  test('R-T5 둘 다 성공하거나 응답과 DB가 다르면 실패다', () => {
    const cases = [
      ['수락과 철회가 둘 다 200', (x) => { x.records[0].results.withdraw = 'ok'; }],
      ['둘 다 졌다', (x) => { x.records[1].results.reject = 'lost'; }],
      ['돌려주기 기록이 둘', (x) => { x.state.returns.push({ ticketId: plan.rows[2].ticketId }); }],
      ['수락했는데 요청은 철회', (x) => { Object.assign(at(x.state.offers, 3), { status: 'WITHDRAWN', withdrawReason: 'EVENT_CANCELLED' }); }],
      ['취소 뒤에 찍은 스캔이 통과', (x) => { Object.assign(at(x.state.scans, 4), { result: 'PASS', reason: null }); }],
      ['스캔 통과 뒤 수락도 성공', (x) => { x.records[5].results.accept = 'ok'; at(x.state.tickets, 5).accountId = plan.accounts.b; }],
    ];
    for (const [name, change] of cases) {
      const v = judge(change);
      assert.equal(v.verdict, '실패', name);
      assert.ok(v.reasons.includes('하나만 성공하지 않은 반복 1번'), `${name}: ${v.reasons}`);
    }
  });

  test('R-T5 뜻밖 응답은 갈래·동작·상태·종류로 모으고 실패다', () => {
    const v = judge((x) => { x.records[0].results.withdraw = 'error'; x.records[0].responses.withdraw = { status: 503, type: 'dependency-unavailable' }; });
    assert.equal(v.verdict, '실패');
    assert.deepEqual(v.errors, { 'accept-withdraw withdraw 503 dependency-unavailable': 1 });
  });

  test('R-T5 자료가 모자라거나 정본이 가르지 못하면 통과가 아니라 판정 못 함이다', () => {
    const cases = [
      ['스캔이 취소보다 먼저 통과했다', (x) => { Object.assign(at(x.state.scans, 4), { result: 'PASS', reason: null, scannedAtMs: 80 }); }, {}],
      ['취소가 표에 닿지 않았다', (x) => { x.state.cancellations.shift(); }, {}],
      ['기록이 모자란다', (x) => { x.records.pop(); }, {}],
      ['반복을 놓쳤다', undefined, { dropped: 1 }],
      ['요약이 없다', undefined, { dropped: undefined }],
      ['기록이 없다', (x) => { x.records = []; }, {}],
    ];
    for (const [name, change, o] of cases) assert.equal(judge(change, o).verdict, '판정 못 함', name);
  });

  test('R-T5 다른 실행의 기록이 섞이면 판정하지 않는다', () => {
    assert.throws(() => judge((x) => { x.records.push(x.records[0]); }), /두 번/);
    assert.throws(() => judge((x) => { x.records[0].ticketId = 'other'; }), /계획과 다르다/);
  });
});
