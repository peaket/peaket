// Q-T59 ⑦ 예매 제한 계정이 섞인 입장 부하 도구 시험(GAT-310). k6 모듈과 Redis만 대역이고 시나리오·준비·판정 코드와 대기표 서명은 진짜를 돌린다.
// 정본: docs/features/queue-admission.md §6 '예매 제한 확인'·Q-T59 ⑦, docs/data.md §3.
// Docker·k6·클러스터를 쓰지 않는다. 실행(저장소 뿌리): node --test loadtest/test/restricted-admission.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { before, describe, test } from 'node:test';
import { isRestricted, outcomeOf, ticketNeed } from '../lib/restricted-admission.mjs';
import { v1AccountId, v1Pid } from '../lib/v1.mjs';
import { parseArgs } from '../runner/args.mjs';
import { judgeArm, judgeRestricted, splitRestricted, stageScript } from '../runner/restricted-admission.mjs';
import { claimsOf, cleanStage, EVENT_KEYS, readStage, seedStage } from '../runner/restricted-stage.mjs';
import { K6_STATE, loadScenario } from './k6-stub.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
// 서비스 원본의 '.js' 가져오기를 '.ts'로 읽는다(빌드하지 않고 진짜 서명 부품을 쓰려고)
registerHooks({ resolve: (s, ctx, next) => next(ctx.parentURL?.includes('/services/queue-svc/src/') && s.startsWith('.') ? s.replace(/\.js$/, '.ts') : s, ctx) });
const { HmacQueueTokens } = await import('../../services/queue-svc/src/modules/entry/adapters/hmac-tokens.ts');
const tokens = new HmacQueueTokens({ kid: 'test', key: Buffer.alloc(32, 7) });

/** 이 도구가 쓰는 명령만 아는 Redis 대역 */
function fakeRedis() {
  const db = new Map();
  const hash = (k) => db.get(k) ?? db.set(k, new Map()).get(k);
  const ops = {
    SET: (k, v) => db.set(k, v),
    GET: (k) => db.get(k) ?? null,
    HSET: (k, f, v) => hash(k).set(f, v),
    HGET: (k, f) => db.get(k)?.get(f) ?? null,
    ZADD: (k, score, m) => hash(k).set(m, score),
    ZSCORE: (k, m) => db.get(k)?.get(m) ?? null,
    ZCARD: (k) => db.get(k)?.size ?? 0,
    PEXPIREAT: (k) => assert.ok(db.has(k), `없는 키에 수명을 건다: ${k}`),
    UNLINK: (k) => db.delete(k),
  };
  return {
    db, hash,
    command: async ([name, ...args], o) => {
      assert.equal(o.key, args[0], '클러스터가 슬롯을 고르는 키가 명령의 키와 다르다');
      return ops[name](...args);
    },
  };
}
const fakeRestrictions = (redis) => ({
  apply: async (i) => {
    const key = `q:rst:${i.accountId}`;
    if (redis.db.has(key)) return { changed: false };
    redis.db.set(key, new Map([['st', i.state]]));
    return { changed: true };
  },
  read: async (a) => (redis.db.has(`q:rst:${a}`) ? { st: redis.db.get(`q:rst:${a}`).get('st') } : undefined),
});

/**
 * 준비 → 시나리오 → 상태 읽기를 한 번 돌려 실행 도구가 남기는 arm.json과 같은 꼴을 만든다.
 * reads가 거짓이면 사본을 읽지 않는 판이다. leak(i)가 참인 제한 계정은 확인을 빠져나간다. reply는 답을 바꿔 끼운다.
 */
async function runArm({ reads = true, leak = () => false, reply, plan: size = { rate: 1000, warmS: 1, mainS: 5 }, p99 = 20 } = {}) {
  // v1-common.js는 프로세스에서 한 번만 읽혀 처음 꼬리표를 계속 쓴다. 그래서 시험은 꼬리표 하나로 돈다
  const runTag = 'run';
  const redis = fakeRedis();
  const deps = { redis, tokens, restrictions: fakeRestrictions(redis), nowMs: Date.now() };
  const plan = { eventId: 'ev', runTag, need: ticketNeed(size), untilMs: Date.now() + 3600_000 };
  let file = '';
  await seedStage({ ...deps, append: (t) => { file += t; } }, plan);
  const state = await readStage(deps, plan);
  const m = await loadScenario('v1-restricted-admission.js', {
    env: { EVENT_ID: 'ev', RUN_TAG: runTag, RATE: String(size.rate), WARM_S: String(size.warmS), MAIN_S: String(size.mainS), VUS: '10', READS_COPY: reads ? '1' : '0', TICKETS_FILE: '/t', CLIENT_KEY: '' },
    files: { '/work/users.json': '["v1"]', '/t': file },
  });
  const key = (n) => `q:{event:ev}:${n}`;
  K6_STATE.request = (q) => {
    const ticket = JSON.parse(q.body).queueTicket;
    const c = tokens.readTicket(ticket);
    const i = c.s - 1;
    assert.equal(c.a, q.params.headers['x-user-id'], '대기표의 계정과 신원 머리가 다르다');
    const custom = reply?.(i);
    if (custom) return custom;
    if (reads && redis.db.has(`q:rst:${c.a}`) && !leak(i)) return { status: 403, body: JSON.stringify({ type: 'https://peaket.example/problems/booking-restricted' }) };
    redis.hash(key('slot_of')).set(tokens.hash(ticket), 'jti');
    redis.db.set(`q:adm:{${v1Pid(runTag, i)}}:ev`, 'x');
    redis.db.set(key('admitted'), String(Number(redis.db.get(key('admitted')) ?? 0) + 1));
    return { status: 200, body: JSON.stringify({ status: 'ADMITTED', admissionToken: 'jwt' }) };
  };
  const go = (name, n) => {
    for (let i = 0; i < n; i += 1) {
      K6_STATE.exec.scenario = { name, iterationInTest: i };
      m.admit();
    }
  };
  go('warm', size.rate * size.warmS);
  const warm = K6_STATE.requests.length;
  go('main', size.rate * size.mainS);
  const sent = (acct) => K6_STATE.requests.slice(warm).filter((q) => q.params.tags.acct === acct).length;
  const metrics = {
    ...K6_STATE.metrics(),
    'http_reqs{phase:main,acct:open}': { values: { count: sent('open') } },
    'http_reqs{phase:main,acct:restricted}': { values: { count: sent('restricted') } },
    'http_req_duration{phase:main,acct:open}': { values: { 'p(99)': p99 } },
  };
  const arm = {
    runTag: reads ? 'readrun' : 'baserun', variant: reads ? 'read' : 'no-read', ...size, tickets: plan.need, generatorCpus: 4, stage: { replicas: 4, podCpus: 1, redisTls: true, services: ['queue-svc'] },
    before: state, after: await readStage(deps, plan), metrics, records: splitRestricted(K6_STATE.logs.join('\n')).records, generator: { valid: true, reasons: [] }, host: { tags: [] },
  };
  return { arm, m, redis, deps, plan, requests: K6_STATE.requests };
}

let good;
let base;
before(async () => {
  good = await runArm({ p99: 23.5 });
  base = await runArm({ reads: false, p99: 21 });
});
const changed = (arm, f) => {
  const a = structuredClone(arm);
  f(a);
  return a;
};
const judge = (f = () => {}, g = () => {}) => judgeRestricted({ read: [changed(good.arm, f)], noRead: [changed(base.arm, g)] });

describe('시나리오와 준비', () => {
  test('Q-T59 ⑦ 초당 1,000건 도착률로 보내고 100명마다 한 명이 제한 계정이다', () => {
    const { warm, main } = good.m.options.scenarios;
    assert.deepEqual([warm, main].map((s) => [s.executor, s.rate, s.timeUnit, s.duration, s.startTime]), [['constant-arrival-rate', 1000, '1s', '1s', '0s'], ['constant-arrival-rate', 1000, '1s', '5s', '1s']]);
    assert.deepEqual(good.arm.metrics['http_reqs{phase:main,acct:restricted}'].values, { count: 50 });
    assert.equal(good.arm.metrics['http_reqs{phase:main,acct:open}'].values.count, 4950);
    assert.ok('http_req_duration{phase:main,acct:open}' in good.m.options.thresholds, '이 꼬리표를 걸지 않으면 요약에 p99가 없다');
  });

  test('Q-T59 ⑦ 계정·사람·대기표를 두 번 쓰지 않는다', () => {
    for (const pick of [(q) => q.body, (q) => q.params.headers['x-user-id'], (q) => q.params.headers['x-user-pid']]) assert.equal(new Set(good.requests.map(pick)).size, 6000);
  });

  test('Q-T59 ⑦ 정상 거절은 k6의 실패로 세지 않고, 기준선 판에서는 같은 계정도 200을 기대한다', () => {
    const one = (run) => run.requests.find((q) => q.params.tags.acct === 'restricted').params.responseCallback;
    assert.deepEqual([one(good), one(base)], [[403], [200]]);
    assert.deepEqual(good.requests.find((q) => q.params.tags.acct === 'open').params.responseCallback, [200]);
  });

  test('Q-T59 ⑦ 대기표가 모자라거나 번호가 어긋난 파일이면 시작하지 않는다', async () => {
    const env = { EVENT_ID: 'e', RUN_TAG: 't', RATE: '100', WARM_S: '1', MAIN_S: '5', VUS: '10', READS_COPY: '1', TICKETS_FILE: '/t' };
    const lines = Array.from({ length: 1300 }, (_, i) => JSON.stringify({ i, ticket: `t${i}` }));
    const load = (rows) => loadScenario('v1-restricted-admission.js', { env, files: { '/work/users.json': '["v1"]', '/t': rows.join('\n') } });
    await load(lines);
    await assert.rejects(load(lines.slice(1)), /모자란다: 1299 < 1300/);
    await assert.rejects(load([lines[1], lines[0], ...lines.slice(2)]), /1번째 줄이 틀렸다/);
  });

  test('Q-T59 ⑦ 기록에 대기표와 입장 토큰을 싣지 않는다', () => {
    const text = JSON.stringify(good.arm);
    assert.ok(!text.includes('v1.test.') && !text.includes('jwt'));
  });

  test('Q-T59 ⑦ 준비는 모든 번호의 차례를 열고, 앞 실행의 사본이 남았으면 멈추고, 끝나면 만든 키를 지운다', async () => {
    const { redis, deps, plan } = await runArm({ plan: { rate: 100, warmS: 1, mainS: 5 } });
    assert.equal(redis.db.get('q:{event:ev}:serving'), '1300');
    await assert.rejects(seedStage({ ...deps, append: () => {} }, plan), /제한 사본을 쓰지 못한/);
    await cleanStage(deps, plan);
    assert.deepEqual([...redis.db.keys()].filter((k) => !k.startsWith('q:adm:')), []);
  });

  test('Q-T59 ⑦ 쓰는 Redis 키와 칸이 서비스 원본에 있다', () => {
    const src = ['entry/adapters/redis-entry-store.ts', 'admission/adapters/redis-admission-store.ts'].map((f) => read(`services/queue-svc/src/modules/${f}`)).join('');
    for (const k of EVENT_KEYS) assert.ok(src.includes(`q:{event:\${e}}:${k}\``), `${k} 키가 서비스에 없다`);
    assert.ok(src.includes('`q:adm:{${pid}}:${e}`'));
    assert.ok(read('services/queue-svc/src/modules/admission/domain/booking-restriction.ts').includes('`q:rst:${accountId}`'));
    assert.ok(read('services/queue-svc/src/modules/admission/adapters/admission-lua.ts').includes("KEYS[10], 'targetNow'"));
    assert.equal(tokens.readTicket(tokens.ticket(claimsOf({ eventId: 'ev', runTag: 't' }, 50))).a, v1AccountId('t', 50));
  });

  test('Q-T59 ⑦ 기준선 패치가 사본 읽기 한 줄만 지금 원본에서 뺀다', () => {
    const removed = read('loadtest/gat310/no-restriction-read.patch').split('\n').filter((l) => /^-(?!--)/.test(l)).map((l) => l.slice(1));
    assert.equal(removed.length, 1);
    assert.ok(removed[0].includes('this.restrictions.read('));
    assert.ok(read('services/queue-svc/src/modules/admission/application/confirm-admission.ts').includes(removed[0]), '원본이 바뀌어 패치가 맞지 않는다');
  });
});

test('Q-T59 ⑦ 응답 가르기: 403은 booking-restricted만 정상 거절이다', () => {
  assert.equal(outcomeOf(200, { status: 'ADMITTED', admissionToken: 't' }), 'admitted');
  assert.equal(outcomeOf(200, { status: 'SOON' }), 'waiting');
  assert.equal(outcomeOf(403, { type: 'booking-restricted' }), 'restricted');
  for (const [status, body] of [[403, { type: 'queue-ticket-invalid' }], [403, undefined], [200, { status: 'ADMITTED' }], [200, undefined], [410, { type: 'queue-ticket-expired' }], [429, {}], [503, {}], [0, undefined]]) assert.equal(outcomeOf(status, body), 'error', `${status}`);
});

describe('판정', () => {
  test('Q-T59 ⑦ 제한 계정이 자리를 하나도 쓰지 않고 두 판이 갖춰지면 통과이고 나빠진 값을 적는다', () => {
    const v = judge();
    assert.equal(v.verdict, '통과', JSON.stringify(v.reasons));
    assert.deepEqual(v.p99Ms, { read: [23.5], noRead: [21], worseByMs: 2.5 });
    assert.deepEqual(v.arms[0].answers, { open: { admitted: 5940, restricted: 0, waiting: 0, error: 0 }, restricted: { admitted: 0, restricted: 60, waiting: 0, error: 0 } });
    assert.equal(v.warnings.length, 1, '한 번씩 잰 차이는 흔들림과 가르지 못한다고 알린다');
  });

  test('Q-T59 ⑦ 제한 계정 하나가 새어 들면 실패다', async () => {
    let done = false;
    const { arm } = await runArm({ leak: (i) => isRestricted(i) && !done && (done = true) });
    const v = judgeRestricted({ read: [arm], noRead: [base.arm] });
    assert.equal(v.verdict, '실패');
    for (const why of ['제한 계정 1명이 403 booking-restricted가 아니라', '제한 계정 1명이 입장 자리를', '제한 계정 1명이 1인 1순번 키를']) assert.ok(v.reasons.some((r) => r.includes(why)), why);
    assert.equal(v.arms[0].examples.length, 1);
  });

  test('Q-T59 ⑦ 응답은 403인데 Redis에 자리가 남았거나, 멀쩡한 계정이 막히면 실패다', () => {
    const cases = [
      ['자리', (a) => { a.after.restricted.slots = 1; }],
      ['곧 입장 대기열', (a) => { a.after.restricted.soon = 1; }],
      ['1인 1순번 키', (a) => { a.after.restricted.claims = 1; }],
      ['응답보다 많은 입장 수', (a) => { a.after.admitted += 1; }],
      ['제한 없는 계정의 403', (a) => { a.metrics.admission_open_restricted = { values: { count: 1 } }; }],
    ];
    for (const [name, f] of cases) assert.equal(judge(f).verdict, '실패', name);
  });

  test('Q-T59 ⑦ 다른 사유가 함께 있어도 새어 든 계정은 실패로 남는다', () => {
    assert.equal(judge((a) => { a.after.restricted.slots = 1; a.generator = { valid: false, reasons: ['x'] }; }).verdict, '실패');
  });

  test('Q-T59 ⑦ 표본이나 자료가 모자라면 통과가 아니라 판정 못 함이다', () => {
    const cases = [
      ['도착률 미달', (a) => { a.metrics['http_reqs{phase:main,acct:open}'].values.count -= 10; }, /도착률 미달/],
      ['제한 계정이 1%보다 적다', (a) => { a.metrics['http_reqs{phase:main,acct:restricted}'].values.count = 40; a.metrics['http_reqs{phase:main,acct:open}'].values.count = 4960; }, /1%에 못 미친다/],
      ['대기표 부족', (a) => { a.metrics.admission_no_ticket = { values: { count: 1 } }; }, /대기표가 모자라/],
      ['대기표를 덜 만들었다', (a) => { a.tickets -= 1; }, /계획과 다르다/],
      ['정본보다 낮은 도착률', (a) => { a.rate = 500; }, /리허설/],
      ['뜻밖 응답', (a) => { a.metrics.admission_open_error = { values: { count: 1 } }; }, /뜻밖 응답 1건/],
      ['발생기 무효(놓친 반복)', (a) => { a.generator = { valid: false, reasons: ['dropped_iterations 1'] }; }, /dropped_iterations 1/],
      ['발생기 지표 없음', (a) => { delete a.generator; }, /지표 없음/],
      ['호스트 포화', (a) => { a.host.tags = ['호스트 포화']; }, /호스트 포화/],
      ['호스트 지표 없음', (a) => { a.host = null; }, /호스트 지표 없음/],
      ['p99 없음', (a) => { a.metrics['http_req_duration{phase:main,acct:open}'].values = {}; }, /p99가 없다/],
      ['사본이 사라졌다', (a) => { a.after.restricted.active -= 1; }, /부하 뒤에 제한 사본이/],
      ['입장 제어가 끼어들었다', (a) => { a.after.targetNow = 5000; }, /입장 제어/],
      ['기록이 잘렸다', (a) => { a.records.pop(); }, /콘솔이 잘렸다/],
      ['자리가 모자라 기다렸다', (a) => { a.metrics.admission_open_waiting = { values: { count: 1 } }; }, /자리를 받지 못했다/],
    ];
    for (const [name, f, why] of cases) {
      const v = judge(f);
      assert.equal(v.verdict, '판정 못 함', `${name}: ${v.reasons}`);
      assert.ok(v.reasons.some((r) => why.test(r)), `${name}: ${v.reasons}`);
      assert.equal(v.p99Ms.worseByMs, null, `${name}: 쓸 수 없는 실행으로 차이를 적는다`);
    }
  });

  test('Q-T59 ⑦ 5xx가 섞인 실행은 끝까지 돌려도 통과하지 않는다', async () => {
    const { arm } = await runArm({ reply: (i) => (i === 7000 ? { status: 503, body: '{"type":"dependency-unavailable"}' } : undefined) });
    const v = judgeArm(arm);
    assert.deepEqual([v.failures, v.problems], [[], ['뜻밖 응답 1건']]);
    assert.deepEqual(v.examples.map((e) => [e.i, e.status, e.type]), [[7000, 503, 'dependency-unavailable']]);
  });

  test('Q-T59 ⑦ 기준선이 없거나, 패치하지 않은 판이거나, 조건이 다르면 판정 못 함이다', () => {
    assert.equal(judgeRestricted({ read: [good.arm], noRead: [] }).verdict, '판정 못 함');
    assert.equal(judgeRestricted({ read: [], noRead: [base.arm] }).verdict, '판정 못 함');
    assert.match(judge(undefined, (a) => { a.metrics.admission_restricted_restricted = { values: { count: 60 } }; }).reasons.join(), /기준선 판이 제한 사본을 읽는다/);
    assert.match(judge(undefined, (a) => { a.stage.replicas = 2; }).reasons.join(), /견줄 수 없다/);
    assert.throws(() => judgeRestricted({ read: [base.arm], noRead: [good.arm] }), /바꿔 줬다/);
    assert.throws(() => judgeRestricted({ read: [good.arm, good.arm], noRead: [base.arm] }), /두 번/);
  });

  test('Q-T59 ⑦ 여러 번 재면 판마다 p99의 중앙값을 뺀다', () => {
    const arms = (arm, list) => list.map((p, k) => changed(arm, (a) => { a.runTag = `${arm.variant}${k}`; a.metrics['http_req_duration{phase:main,acct:open}'].values['p(99)'] = p; }));
    const v = judgeRestricted({ read: arms(good.arm, [30, 24, 25]), noRead: arms(base.arm, [22, 40, 21]) });
    assert.deepEqual([v.verdict, v.p99Ms.worseByMs, v.warnings], ['통과', 3, []]);
  });
});

test('Q-T59 ⑦ 인자: 판을 꼭 고르고 모르는 인자·범위 밖 값은 클러스터를 건드리기 전에 거절한다', () => {
  const parse = (...x) => parseArgs(['v1', 'restricted-admission', ...x]);
  assert.deepEqual(parse('--variant', 'read'), { command: 'v1', scenario: 'restricted-admission', rate: 1000, warmS: 30, mainS: 60, replicas: 4, cpus: 4, memoryMi: 4096, variant: 'read', podCpus: 1 });
  for (const bad of [[], ['--variant', 'x'], ['--variant', 'read', '--rate', '0'], ['--variant', 'read', '--users', '1'], ['--variant', 'read', '--main'], ['--variant', 'read', '--variant', 'read']]) assert.throws(() => parse(...bad), { name: 'UsageError' }, bad.join(' '));
});

test('Q-T59 ⑦ 파드 스크립트는 명령마다 준비 함수를 부르고 Windows 명령줄 한도보다 짧다', () => {
  const plan = { eventId: 'e', runTag: 't', need: 1, untilMs: 1 };
  for (const [mode, fn] of [['seed', 'seedStage'], ['read', 'readStage'], ['clean', 'cleanStage']]) {
    const s = stageScript(mode, plan, '/var/peaket/batch-results/gat310-t');
    assert.ok(s.includes(`await ${fn}(deps, {"eventId":"e"`) && s.length < 8000, mode);
  }
  assert.throws(() => stageScript('x', plan, '/d'), /모르는/);
});
