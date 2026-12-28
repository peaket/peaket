// 콘솔 로컬 넘김의 core-svc 갈래(F-03-5-close T22, OPS-410, 계획 docs/review/plans/F-03-5-close.md §4.4).
// 정본: deploy/gateways/routes/gw-ops.yaml(gw-ops 라우트 원천)에서 backendRefs가 core-svc인 규칙의 PathPrefix가 core로 가는 관제 경로다.
// 로컬·CI에는 gw-ops가 없어 미리보기 서버의 넘김(scripts/ops-proxy.mjs)이 같은 나눔을 흉내 낸다. 목록을 이 파일에 옮겨 적지 않고
// 라우트 원천을 읽어 견준다(T22 ②). 공개 이름(계획 §4.4): isCoreOpsPath(path), opsProxyMiddleware(env)의 PEAKET_CORE_PROXY_TARGET(루프백 http만).
// 구현 전 트리(38ede3934)에는 isCoreOpsPath가 없어 ①②가 부르는 자리에서 실패하고, ③은 루프백 밖 주소를 던지지 않아 실패한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as proxy from './ops-proxy.mjs';

const GW_OPS_ROUTES = fileURLToPath(new URL('../../../deploy/gateways/routes/gw-ops.yaml', import.meta.url));
const EVENT = '0194b000-0000-7000-8000-000000000e01';
const DEV_ACCOUNT = '0194b000-0000-7000-8000-0000000000a1';
const DEV_SESSION = '0194b000-0000-7000-8000-0000000000a2';

/**
 * gw-ops 라우트 원천의 규칙(경로·백엔드)을 읽는다. 이 작업 공간에는 YAML 읽기 패키지가 없어 원천 파일의 고정된 들여쓰기 꼴로 읽는다
 * (HTTPRoute.spec.rules의 항목은 4칸 '- ', 경로는 matches[].path의 type·value, 백엔드는 backendRefs[].name).
 * 꼴이 바뀌어 읽은 것이 비면 아래 전제 단언이 멈춘다(빈 목록으로 통과하지 않게).
 * @returns {{ prefixes: string[]; exacts: string[]; backends: string[] }[]}
 */
function gatewayRules() {
  const rules = [];
  let inRules = false;
  let rule;
  let pathType;
  let inBackends = false;
  for (const raw of readFileSync(GW_OPS_ROUTES, 'utf8').split(/\r?\n/)) {
    if (/^\s*#/.test(raw) || raw.trim() === '') continue;
    if (raw.trim() === '---' || /^\S/.test(raw)) {
      inRules = false;
      rule = undefined;
      continue;
    }
    if (/^ {2}rules:\s*$/.test(raw)) {
      inRules = true;
      continue;
    }
    if (!inRules) continue;
    if (/^ {2}\S/.test(raw)) {
      inRules = false;
      rule = undefined;
      continue;
    }
    if (/^ {4}- /.test(raw)) {
      rule = { prefixes: [], exacts: [], backends: [] };
      rules.push(rule);
      inBackends = false;
      pathType = undefined;
    }
    if (!rule) continue;
    const key = /^ {4}(?:- | {2})([A-Za-z]+):/.exec(raw);
    if (key) inBackends = key[1] === 'backendRefs';
    const type = /^\s*(?:- )?type:\s*(PathPrefix|Exact|RegularExpression)\s*$/.exec(raw);
    if (type) {
      pathType = type[1];
      continue;
    }
    const value = /^\s*(?:- )?value:\s*(\S+)\s*$/.exec(raw);
    if (value && pathType) {
      if (pathType === 'PathPrefix') rule.prefixes.push(value[1]);
      else if (pathType === 'Exact') rule.exacts.push(value[1]);
      pathType = undefined;
      continue;
    }
    const backend = /^\s*(?:- )?name:\s*(\S+)\s*$/.exec(raw);
    if (inBackends && backend) rule.backends.push(backend[1]);
  }
  return rules;
}

/** 경로 틀({eventId})을 실제 마디 하나로 채운다 */
const sample = (path) => path.replace(/\{[^}]+\}/g, EVENT);

/** 기록하는 가짜 상류 HTTP 서버(ops-svc·core-svc 자리). 받은 요청의 경로·머리·본문을 모은다 */
async function upstream(name) {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ upstream: name }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { seen, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

/** 넘김 미들웨어를 앞에 둔 서버(미리보기 서버 자리) */
async function front(middleware) {
  const server = createServer((req, res) => middleware(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

/** 상류 둘과 앞 서버를 띄워 fn을 돌리고 닫는다 */
async function withStage(env, fn) {
  // real-time: 넘김은 실제 HTTP 소켓으로 상류에 붙는 코드라 루프백 포트 0 서버 셋(앞·ops·core)으로 경계에서 본다. 끝나면 닫는다 F-03-5-close T22
  const ops = await upstream('ops');
  const core = await upstream('core');
  const mw = proxy.opsProxyMiddleware(env({ ops: ops.base, core: core.base }));
  assert.equal(typeof mw, 'function', '넘김이 켜져야 한다(PEAKET_OPS_PROXY_TARGET)');
  const gate = await front(mw);
  try {
    await fn({ ops, core, base: gate.base });
  } finally {
    await gate.close();
    await ops.close();
    await core.close();
  }
}

const identityOf = (headers) => ({
  'x-user-id': headers['x-user-id'],
  'x-session-id': headers['x-session-id'],
  'x-user-aud': headers['x-user-aud'],
  'x-peaket-app': headers['x-peaket-app'],
});

test('F-03-5 T22 ① OPS-410 콘솔 로컬 넘김은 gw-ops가 core-svc로 보내는 관제 경로를 core로 보낸다', async () => {
  // gw-ops 라우트 원천에서 core-svc로 가는 접두사(계획 §4.4의 여덟과 ops-promoters 규칙의 /v1/ops/promoters)와 그 하위 경로
  const core = [
    '/v1/ops/artists',
    '/v1/ops/places/0194b000-0000-7000-8000-00000000p001',
    '/v1/ops/productions',
    `/v1/ops/productions/${EVENT}/aliases`,
    // 회차 고르기 목록만 core다(ADR-0645). 회차 하나 아래의 경로는 ops-svc 것이 섞여 있다
    '/v1/ops/events',
    `/v1/ops/events/${EVENT}/scale-changes`,
    '/v1/ops/reviews',
    '/v1/ops/sale-reviews',
    `/v1/ops/sale-reviews/${EVENT}/decisions`,
    '/v1/ops/search',
    '/v1/ops/promoters',
  ];
  for (const path of core) assert.equal(proxy.isCoreOpsPath(path), true, `${path}는 core-svc로 가야 한다`);
  const notCore = [
    '/v1/ops/home-layout',
    '/v1/ops/notice-templates',
    '/v1/ops/commands',
    '/v1/ops/auth/sessions',
    // 공연 리포트는 ops-svc가 낸다(gw-ops 라우트 원천 ops-event-readiness 규칙, docs/features/analytics.md §2, CIFIX-mq L·CIFIX-mq2 MQ2-01)
    `/v1/ops/events/${EVENT}/reports`,
    `/v1/ops/events/${EVENT}/reports/daily`,
    // 경로 마디 경계: 접두사 글자만 같은 이웃 경로, 회차 아래의 다른 경로, 회차 마디가 둘인 경로
    '/v1/ops/productionsx',
    '/v1/ops/searches',
    `/v1/ops/events/${EVENT}`,
    `/v1/ops/events/${EVENT}/readiness`,
    `/v1/ops/events/${EVENT}/extra/reports`,
  ];
  for (const path of notCore) assert.equal(proxy.isCoreOpsPath(path), false, `${path}는 core-svc로 가면 안 된다`);

  // 미들웨어: core 주소를 주면 core 경로는 core 상류로, 나머지는 ops 상류로 가고, 둘 다 같은 신원 머리를 싣는다(바깥에서 온 신원 머리는 지운다)
  await withStage(
    ({ ops, core: coreBase }) => ({
      PEAKET_ENV: 'ci',
      PEAKET_OPS_PROXY_TARGET: ops,
      PEAKET_CORE_PROXY_TARGET: coreBase,
      PEAKET_OPS_DEV_IDENTITY: `${DEV_ACCOUNT}:${DEV_SESSION}`,
    }),
    async ({ ops, core: coreUp, base }) => {
      const spoofed = { 'x-user-id': '0194b000-0000-7000-8000-0000000000ff', 'x-session-id': 'spoofed' };
      const toCore = await fetch(`${base}/v1/ops/sale-reviews?status=APPROVED&limit=100`, { headers: spoofed });
      assert.deepEqual(await toCore.json(), { upstream: 'core' });
      const body = JSON.stringify({ alias: '피켓 콘서트' });
      const postCore = await fetch(`${base}/v1/ops/productions/${EVENT}/aliases`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      assert.deepEqual(await postCore.json(), { upstream: 'core' });
      const toOps = await fetch(`${base}/v1/ops/home-layout`, { headers: spoofed });
      assert.deepEqual(await toOps.json(), { upstream: 'ops' });

      assert.deepEqual(
        coreUp.seen.map((r) => [r.method, r.url, r.body]),
        [
          ['GET', '/v1/ops/sale-reviews?status=APPROVED&limit=100', ''],
          ['POST', `/v1/ops/productions/${EVENT}/aliases`, body],
        ],
      );
      assert.deepEqual(ops.seen.map((r) => [r.method, r.url]), [['GET', '/v1/ops/home-layout']]);
      const want = { 'x-user-id': DEV_ACCOUNT, 'x-session-id': DEV_SESSION, 'x-user-aud': 'ops', 'x-peaket-app': 'console' };
      for (const r of [...coreUp.seen, ...ops.seen]) assert.deepEqual(identityOf(r.headers), want, `${r.url}의 신원 머리`);
    },
  );
});

test('F-03-5 T22 ② OPS-410 core 넘김 목록은 gw-ops 라우트 파일과 같다', () => {
  const rules = gatewayRules();
  // 전제: 원천을 읽었다(규칙마다 경로와 백엔드가 있고, core-svc·ops-svc·identity-svc 규칙이 모두 있다)
  assert.ok(rules.length >= 5, `gw-ops 규칙을 ${rules.length}개밖에 읽지 못했다(파일 꼴이 바뀌었는지 본다)`);
  for (const [i, r] of rules.entries()) {
    assert.ok(r.prefixes.length + r.exacts.length > 0, `${i}번째 규칙에서 경로를 읽지 못했다`);
    assert.ok(r.backends.length > 0, `${i}번째 규칙에서 백엔드를 읽지 못했다`);
  }
  const backends = new Set(rules.flatMap((r) => r.backends));
  for (const name of ['core-svc', 'ops-svc', 'identity-svc']) assert.ok(backends.has(name), `${name} 규칙을 읽지 못했다`);

  // 원천의 모든 경로에 대해 'core-svc 규칙의 경로인가'와 isCoreOpsPath가 같아야 한다(빠진 core 경로·덧붙은 경로를 모두 잡는다)
  const byPath = new Map();
  for (const r of rules) {
    for (const p of [...r.prefixes, ...r.exacts]) {
      const isCore = r.backends.includes('core-svc');
      const prev = byPath.get(p);
      byPath.set(p, prev === undefined ? isCore : prev === isCore ? isCore : 'mixed');
    }
  }
  const mixed = [...byPath].filter(([, v]) => v === 'mixed').map(([p]) => p);
  assert.deepEqual(mixed, [], 'core-svc와 다른 백엔드가 같은 경로를 나눠 받는다(메서드로 나눈 core 경로는 이 시험을 고쳐야 한다)');
  const coreRules = rules.filter((r) => r.backends.includes('core-svc'));
  assert.ok(coreRules.some((r) => r.prefixes.length > 0), 'core-svc 규칙의 PathPrefix를 읽지 못했다');
  const corePaths = new Set(coreRules.flatMap((r) => [...r.prefixes, ...r.exacts]));
  const truePrefixes = new Set([...byPath.keys()].filter((p) => proxy.isCoreOpsPath(sample(p))));
  assert.deepEqual([...truePrefixes].sort(), [...corePaths].sort());
});

test('ADR-0602 ① 로컬 넘김에서 로그인(POST)만 토큰 없이 지나가고, 같은 경로의 기기 목록(GET)은 게이트웨이처럼 토큰이 있어야 한다', () => {
  assert.equal(proxy.isPublicOpsPath('POST', '/v1/ops/auth/sessions'), true);
  assert.equal(proxy.isPublicOpsPath('GET', '/v1/ops/auth/sessions'), false);
  assert.equal(proxy.isPublicOpsPath('DELETE', `/v1/ops/auth/sessions/${DEV_SESSION}`), false);
  assert.equal(proxy.isPublicOpsPath('POST', '/v1/ops/auth/unlocks'), true);
  assert.equal(proxy.isIdentityOpsPath('GET', '/v1/ops/auth/sessions'), true);
  assert.equal(proxy.isIdentityOpsPath('GET', '/v1/ops/auth/sessions/me'), false);
});

test('F-03-5 T22 ③ OPS-410 core 주소는 루프백 http만 받고, 없으면 지금처럼 ops-svc로 보낸다', async () => {
  // core 주소가 없으면 core 경로도 지금처럼 ops-svc로 간다(지금 동작을 지키는 몫)
  await withStage(
    ({ ops }) => ({ PEAKET_ENV: 'ci', PEAKET_OPS_PROXY_TARGET: ops, PEAKET_OPS_DEV_IDENTITY: `${DEV_ACCOUNT}:${DEV_SESSION}` }),
    async ({ ops, core, base }) => {
      const r = await fetch(`${base}/v1/ops/sale-reviews?status=APPROVED`);
      assert.deepEqual(await r.json(), { upstream: 'ops' });
      assert.deepEqual(ops.seen.map((x) => x.url), ['/v1/ops/sale-reviews?status=APPROVED']);
      assert.equal(core.seen.length, 0);
    },
  );

  // 루프백 밖·https·다른 이름은 미들웨어를 만들 때 멈춘다(ops·identity 주소와 같은 규칙)
  for (const target of ['http://10.0.0.5:3000', 'http://core-svc.core:8080', 'https://127.0.0.1:3000']) {
    assert.throws(
      () => proxy.opsProxyMiddleware({ PEAKET_ENV: 'ci', PEAKET_OPS_PROXY_TARGET: 'http://127.0.0.1:3000', PEAKET_CORE_PROXY_TARGET: target }),
      /PEAKET_CORE_PROXY_TARGET/,
      `${target}을(를) 받으면 안 된다`,
    );
  }
  // 루프백 http는 받는다
  for (const target of ['http://127.0.0.1:3100', 'http://localhost:3100', 'http://[::1]:3100']) {
    assert.equal(typeof proxy.opsProxyMiddleware({ PEAKET_ENV: 'ci', PEAKET_OPS_PROXY_TARGET: 'http://127.0.0.1:3000', PEAKET_CORE_PROXY_TARGET: target }), 'function', target);
  }
});
