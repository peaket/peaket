// 데모 승인자 도우미로 넘기는 길과 도우미(C-T47 ②, ADR-0095 결정 4). 실제 HTTP 서버 둘로 본다. 가짜는 관제 서버에 로그인해 승인하는 함수뿐이다.
// 실행(저장소 뿌리): node --test apps/console-host/scripts/demo-approver-proxy.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createDemoApprover } from '../../../tools/local/demo-approver.mjs';
import { demoApproverMiddleware } from './demo-approver-proxy.mjs';

const CONSOLE = 'http://localhost:3002';
const COMMAND = '0190f3a1-7c2e-7a00-8b2a-6c1d5e700001';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}
async function stage(t, approve) {
  const helper = await listen(t, createDemoApprover({ consoleOrigin: CONSOLE, approve }));
  const proxy = demoApproverMiddleware({ PEAKET_CONSOLE_DEMO: '1', PEAKET_DEMO_APPROVER_TARGET: helper });
  const base = await listen(t, createServer(proxy));
  return (o = {}) => fetch(`${base}/demo/approvals`, { method: 'POST', headers: { origin: CONSOLE, 'content-type': 'application/json', ...o.headers }, body: JSON.stringify(o.body ?? { commandId: COMMAND }) });
}

test('C-T47 ② 콘솔이 넘긴 명령을 한 번에 하나씩 승인하고, 서버가 거절하면 그 까닭을 그대로 돌려준다', async (t) => {
  const asked = [];
  let release;
  const waiting = new Promise((r) => (release = r));
  const call = await stage(t, async (id) => {
    asked.push(id);
    if (asked.length === 1) await waiting;
    return asked.length === 1 ? { status: 200 } : { status: 409, title: '이미 처리한 명령입니다' };
  });
  const first = call();
  while (asked.length === 0) await new Promise((r) => setImmediate(r));
  assert.equal((await call()).status, 409, '앞 승인이 끝나기 전');
  assert.deepEqual(asked, [COMMAND]);
  release();
  assert.equal((await first).status, 200);
  const refused = await call();
  assert.deepEqual([refused.status, await refused.json()], [409, { title: '이미 처리한 명령입니다' }]);
});

test('C-T47 ② 다른 사이트에서 온 요청과 명령 번호가 아닌 값은 승인하지 않고, 실패 글에 안쪽 사정을 싣지 않는다 [ASVS v5.0.0-3.5.1]', async (t) => {
  const asked = [];
  const call = await stage(t, async (id) => {
    asked.push(id);
    throw new Error('http://127.0.0.1:4011 second@peaket.test');
  });
  assert.equal((await call({ headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call({ headers: { 'content-type': 'text/plain' } })).status, 403);
  assert.equal((await call({ body: { commandId: '../approvals' } })).status, 400);
  assert.deepEqual(asked, []);
  const failed = await call();
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /127\.0\.0\.1|second@/);
});

test('C-T47 ④ 데모 빌드가 아니거나 local·ci 밖이면 길이 없고, 이 PC 밖의 주소는 받지 않는다', () => {
  const on = { PEAKET_CONSOLE_DEMO: '1', PEAKET_DEMO_APPROVER_TARGET: 'http://127.0.0.1:4020' };
  assert.equal(typeof demoApproverMiddleware(on), 'function');
  for (const off of [{ PEAKET_CONSOLE_DEMO: undefined }, { PEAKET_CONSOLE_DEMO: 'true' }, { PEAKET_DEMO_APPROVER_TARGET: undefined }, { PEAKET_ENV: 'prod' }, { PEAKET_ENV: 'staging' }]) assert.equal(demoApproverMiddleware({ ...on, ...off }), undefined, JSON.stringify(off));
  assert.throws(() => demoApproverMiddleware({ ...on, PEAKET_DEMO_APPROVER_TARGET: 'http://ops.example:4020' }), /이 PC/);
});
