// 관제 콘솔 화면 진입 게이트(scripts/access-gate.mjs) 시험.
// 비로그인·틀린 토큰 화면 요청은 /login으로 보내고, 로그인 화면·정적 자산·진짜 토큰 요청은 그대로 통과하는지 본다.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { consoleAccessGate, isProtectedConsolePath } from './access-gate.mjs';

const ISSUER = 'https://identity.peaket.example';
const b64u = (v) => Buffer.from(v).toString('base64url');

function tokenOf(privateKey, { aud = 'ops', exp = Math.floor(Date.now() / 1000) + 60 } = {}) {
  const header = b64u(JSON.stringify({ alg: 'ES256', typ: 'at+jwt', kid: 'test-key' }));
  const payload = b64u(
    JSON.stringify({
      iss: ISSUER,
      aud,
      sub: randomUUID(),
      sid: randomUUID(),
      scope: '',
      exp,
    }),
  );
  const input = `${header}.${payload}`;
  const sig = sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64u(sig)}`;
}

async function withJwks(fn) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'ES256', use: 'sig' };
  const server = createServer((req, res) => {
    if (req.url !== '/internal/jwks/admin.json') {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn({ privateKey, target: `http://127.0.0.1:${server.address().port}` });
  } finally {
    await new Promise((r) => server.close(r));
  }
}

function requestGate(gate, req) {
  return new Promise((resolve) => {
    const headers = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) {
        headers[k] = v;
      },
      writeHead(code, h = {}) {
        this.statusCode = code;
        Object.assign(headers, h);
      },
      end() {
        resolve({ kind: 'response', status: this.statusCode, headers });
      },
    };
    gate.middleware(
      { method: 'GET', url: '/dashboard', headers: {}, ...req },
      res,
      () => resolve({ kind: 'next' }),
    );
  });
}

test('화면 경로와 공개·정적 경로를 가른다', () => {
  for (const p of ['/', '/dashboard', '/commands', '/accounts']) assert.equal(isProtectedConsolePath(p), true, p);
  for (const p of ['/login', '/preview', '/assets/main.js', '/remotes.json', '/v1/ops/live', '/_t/csp', '/favicon.ico', '/main.js']) {
    assert.equal(isProtectedConsolePath(p), false, p);
  }
});

test('identity 주소가 없으면 쿠키 유무로 비로그인 화면 요청만 /login으로 보낸다', async () => {
  const gate = consoleAccessGate({});
  const denied = await requestGate(gate, { url: '/dashboard' });
  assert.equal(denied.kind, 'response');
  assert.equal(denied.status, 302);
  assert.equal(denied.headers.location, '/login');
  assert.equal((await requestGate(gate, { url: '/dashboard', headers: { cookie: '__Host-peaket_ops_at=any' } })).kind, 'next');
  assert.equal((await requestGate(gate, { url: '/login' })).kind, 'next');
  assert.equal((await requestGate(gate, { url: '/assets/main.js' })).kind, 'next');
  assert.equal((await requestGate(gate, { method: 'POST', url: '/dashboard' })).kind, 'next');
});

test('identity 주소가 있으면 서명·만료·대상을 확인하고 맞는 토큰만 통과시킨다', async () => {
  await withJwks(async ({ privateKey, target }) => {
    const gate = consoleAccessGate({ PEAKET_IDENTITY_PROXY_TARGET: target, PEAKET_IDENTITY_ISSUER: ISSUER });
    const ok = tokenOf(privateKey);
    assert.equal((await requestGate(gate, { headers: { cookie: `__Host-peaket_ops_at=${ok}` } })).kind, 'next');
    for (const bad of [
      'not-a-jwt',
      tokenOf(privateKey, { exp: Math.floor(Date.now() / 1000) - 1 }),
      tokenOf(privateKey, { aud: 'partner' }),
    ]) {
      const r = await requestGate(gate, { headers: { cookie: `__Host-peaket_ops_at=${bad}` } });
      assert.equal(r.kind, 'response');
      assert.equal(r.status, 302);
      assert.equal(r.headers.location, '/login');
    }
  });
});
