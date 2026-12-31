// 파트너 로컬 게이트웨이 대역(tools/local/partner-gateway.mjs)이 내 세션 정보를 identity-svc로 보내는가.
// 계획 FEAT-partner-shell-account-2026-12-22 SA-13, ADR-0508 결정 1.
// real-time: 게이트웨이가 node:http로 뒤 서비스를 부르는 것이 시험 대상이라 루프백 포트를 실제로 연다(0번 포트, 끝나면 닫는다) SA-13
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { parseAllDocuments } from 'yaml';
import { partnerGateway, partnerServiceOf } from './partner-gateway.mjs';

const ORIGIN = 'http://localhost:3001';
const ISSUER = 'https://identity.peaket.example';
const PATH = '/v1/partner/auth/sessions/me';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
function accessToken(claims) {
  const body = `${b64({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-sa13' })}.${b64({ iss: ISSUER, aud: 'partner', exp: Math.floor(Date.now() / 1000) + 300, ...claims })}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}
async function stage(t) {
  const seen = { identity: [], core: [], purchase: [] };
  const backend = (name) => (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/internal/jwks/admin.json') return res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'admin-sa13' }] }));
    seen[name].push({ method: req.method, url: req.url, user: req.headers['x-user-id'], session: req.headers['x-session-id'], aud: req.headers['x-user-aud'] });
    return res.end('{"displayName":null,"emailMasked":"ha***@haeoreum.example","role":"partner_admin"}');
  };
  const identity = await listen(t, backend('identity'));
  const core = await listen(t, backend('core'));
  const purchase = await listen(t, backend('purchase'));
  const gateway = await listen(t, partnerGateway({ PEAKET_IDENTITY_HTTP: identity, PEAKET_CORE_HTTP: core, PEAKET_PURCHASE_HTTP: purchase, PEAKET_PARTNER_APP_ORIGIN: ORIGIN, PEAKET_IDENTITY_ISSUER: ISSUER }));
  return { seen, gateway };
}

test('SA-13 ② 로컬 게이트웨이는 로그인한 GET을 identity-svc에만 보내고, 머리로 온 신원은 버리고 토큰의 신원을 싣는다', async (t) => {
  const { seen, gateway } = await stage(t);
  const sub = randomUUID();
  const sid = randomUUID();
  const r = await fetch(gateway + PATH, { headers: { origin: ORIGIN, cookie: `__Secure-peaket_partner_at=${accessToken({ sub, sid })}`, 'x-user-id': randomUUID() } });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { displayName: null, emailMasked: 'ha***@haeoreum.example', role: 'partner_admin' });
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  assert.deepEqual(seen, { identity: [{ method: 'GET', url: PATH, user: sub, session: sid, aud: 'partner' }], core: [], purchase: [] });
});

test('SA-13 ③ 로컬 게이트웨이는 토큰 없는 GET을 뒤로 넘기지 않고 401로 막는다', async (t) => {
  const { seen, gateway } = await stage(t);
  const r = await fetch(gateway + PATH, { headers: { origin: ORIGIN } });
  assert.equal(r.status, 401);
  assert.deepEqual(seen, { identity: [], core: [], purchase: [] });
});

test('BX-T20 ⑩ 로컬 게이트웨이는 매표소의 현황과 판매 기록을 purchase-svc에 보낸다', async (t) => {
  const { seen, gateway } = await stage(t);
  const cookie = `__Secure-peaket_partner_at=${accessToken({ sub: randomUUID(), sid: randomUUID() })}`;
  const paths = ['box-office', 'box-office-sales?cursor=a', 'reserved-seats', 'reservable-seats?sectionId=a', 'reserved-seat-releases', 'reserved-seat-schedule', 'invitations', 'invitation-cancellations'].map((path) => `/v1/partner/events/${randomUUID()}/${path}`);
  for (const path of paths) await (await fetch(gateway + path, { headers: { origin: ORIGIN, cookie } })).json();
  assert.deepEqual(seen.purchase.map((r) => r.url), paths);
  assert.deepEqual(seen.core, []);
});

test('GAT-360 로컬 게이트웨이는 운영 게이트웨이의 파트너 경로를 모두 같은 서비스에 보낸다', () => {
  const routes = parseAllDocuments(readFileSync(new URL('../../deploy/gateways/routes/gw-partner.yaml', import.meta.url), 'utf8')).flatMap((doc) => doc.toJS()?.spec?.rules ?? []);
  const expected = routes.flatMap((rule) =>
    (rule.matches ?? [])
      .map((m) => m.path?.value)
      .filter((path) => path?.startsWith('/v1/partner/'))
      .map((path) => [path, rule.backendRefs[0].name.replace(/-svc$/, '')]),
  );
  assert.ok(expected.length > 30);
  const actual = expected.map(([path]) => [path, partnerServiceOf(path.replace(/\{[^}]+\}/g, randomUUID()))]);
  assert.deepEqual(actual, expected);
});
