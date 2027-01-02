// 로컬 서버가 없어서 못 보던 화면을 여는 대역과 도구(ADR-0728). 저마다 진짜로 부르는 쪽의 모양으로 부른다.
// 실행: node --test tools/local/local-stand-ins.test.mjs
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { depositWaiting } from './dev-deposit.mjs';
import { eventPlan, parseArgs } from './dev-event.mjs';
import { scheduleOf } from './flows/lib/event.mjs';
import { HOSTING_ASN, LOCAL_ASN_TABLE, setNetwork } from './dev-network.mjs';
import { readFaults, setFault } from './dev-nogo.mjs';
import { collectReadiness, READINESS_FAULTS, withFaults } from './dev-readiness.mjs';
import { LOCAL_WAF_IP_SETS, startLocalEdge } from './local-edge.mjs';
import { startLocalErrors } from './local-errors.mjs';
import { REVIEW_MS, templateDesk } from './local-solapi-templates.mjs';
import { isSigned, startWebhookReceiver } from './local-webhook-receiver.mjs';

const LOCAL = { PEAKET_ENV: 'local' };
const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-stand-in-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('C-T33 통신망을 정한 계정만 표에 남고, 보통으로 되돌리면 빠진다', (t) => {
  const file = join(folder(t), 'deep', 'networks.json');
  assert.deepEqual(setNetwork(file, 'a', 'hosting'), { a: HOSTING_ASN });
  assert.deepEqual(setNetwork(file, 'b', 'hosting'), { a: HOSTING_ASN, b: HOSTING_ASN });
  assert.deepEqual(setNetwork(file, 'a', 'home'), { b: HOSTING_ASN });
  assert.ok(LOCAL_ASN_TABLE.hosting.includes(HOSTING_ASN));
});

test('C-T25 진행 불가로 정한 항목만 실패 값을 내고, 끄면 실제로 잰다', async (t) => {
  const file = join(folder(t), 'faults.json');
  const measures = withFaults({ redis: async () => ['redis_up{instance="valkey"} 1'], postgres: async () => ['pg_up{instance="postgres"} 1'] }, () => readFaults(file), () => 0);
  assert.equal(await collectReadiness(measures), 'redis_up{instance="valkey"} 1\npg_up{instance="postgres"} 1\n');
  setFault(file, 'redis');
  assert.equal(await collectReadiness(measures), 'redis_up{instance="valkey"} 0\npg_up{instance="postgres"} 1\n');
  setFault(file, 'off');
  assert.match(await collectReadiness(measures), /redis_up\{instance="valkey"\} 1/);
  assert.throws(() => setFault(file, 'disk'), /모르는 항목/);
  for (const { lines } of Object.values(READINESS_FAULTS)) assert.ok(lines(0).length > 0);
});

test('C-T33 엣지 대역의 차단 목록은 실제 WAF처럼 잠금 토큰이 맞을 때만 바뀐다', async (t) => {
  const edge = await startLocalEdge({ arrivalKey: 'dev:secret', webOrigin: 'http://localhost:3000', env: LOCAL });
  t.after(() => edge.close());
  const { WAFV2Client, GetIPSetCommand, UpdateIPSetCommand } = createRequire(new URL('../../services/ops-svc/package.json', import.meta.url))('@aws-sdk/client-wafv2');
  const waf = new WAFV2Client({ region: 'ap-northeast-2', endpoint: edge.url, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
  const set = { Name: LOCAL_WAF_IP_SETS.IPV4, Id: LOCAL_WAF_IP_SETS.IPV4, Scope: 'REGIONAL' };
  const first = await waf.send(new GetIPSetCommand(set));
  assert.deepEqual([first.IPSet.IPAddressVersion, first.IPSet.Addresses], ['IPV4', []]);
  await waf.send(new UpdateIPSetCommand({ ...set, Addresses: ['192.0.2.0/24'], LockToken: first.LockToken }));
  await assert.rejects(waf.send(new UpdateIPSetCommand({ ...set, Addresses: [], LockToken: first.LockToken })), { name: 'WAFOptimisticLockException' });
  assert.deepEqual((await waf.send(new GetIPSetCommand(set))).IPSet.Addresses, ['192.0.2.0/24']);
});

test('SCR-073 알림톡 템플릿은 등록, 심사, 승인 차례로 바뀌고 다시 켜도 남는다', (t) => {
  const file = join(folder(t), 'templates.json');
  let nowMs = Date.parse('2027-01-02T00:00:00Z');
  const open = () => {
    const desk = templateDesk({ file, now: () => nowMs });
    return (method, path, body) => desk({ method, url: new URL(path, 'http://sim'), ...(body ? { body: JSON.stringify(body) } : {}) });
  };
  const BASE = '/messages/v4/send-many/detail/kakao/v2/templates';
  const registered = open()('POST', BASE, { name: 'cancel-ko-v1', channelId: 'KA', content: '취소', categoryCode: '001' }).body;
  assert.equal(registered.status, 'PENDING');
  assert.equal(open()('PUT', `${BASE}/${registered.templateId}/inspection`, {}).body.status, 'INSPECTING');
  nowMs += REVIEW_MS;
  assert.equal(open()('GET', `${BASE}/${registered.templateId}`).body.status, 'APPROVED');
  assert.deepEqual(open()('GET', `${BASE}/?channelId=KA&name=cancel-ko-v1`).body.templateList.map((r) => r.templateId), [registered.templateId]);
  // 시드의 번호를 '지워졌다'고 답하면 관제가 쓰던 템플릿을 멈춘다
  assert.equal(open()('GET', `${BASE}/SIMTPLCANCEL`).body.status, 'APPROVED');
  assert.equal(open()('POST', '/messages/v4/send-many/detail', {}), undefined);
});

test('SCR-029 오류 모음은 로그의 오류 줄을 묶어 세고, 지난번까지 본 적 없는 것만 새 오류다', async (t) => {
  const dir = folder(t);
  const logs = join(dir, 'logs');
  mkdirSync(logs);
  const line = (msg, level = 'error') => `${JSON.stringify({ level, ts: '2027-01-02T00:00:00Z', service: 'core-svc', msg })}\n`;
  const open = async () => {
    const s = await startLocalErrors({ logs, seenFile: join(dir, 'seen.json'), env: LOCAL, now: () => Date.parse('2027-01-02T01:00:00Z') });
    t.after(() => s.close());
    return async (query) => (await fetch(`${s.url}/api/0/organizations/o/issues/?${new URLSearchParams(query)}`)).json();
  };
  writeFileSync(join(logs, 'core-svc.log'), line('앞선 오류') + line('앞선 오류') + line('알림', 'info'));
  const first = await open();
  assert.deepEqual((await first({ query: 'is:unresolved' })).map((i) => [i.title, i.count]), [['core-svc: 앞선 오류', '2']]);
  appendFileSync(join(logs, 'core-svc.log'), line('앞선 오류'));
  assert.equal((await first({ query: 'is:unresolved' }))[0].count, '3');

  appendFileSync(join(logs, 'core-svc.log'), line('처음 난 오류'));
  const afterRestart = await open();
  assert.deepEqual((await afterRestart({ query: 'is:unresolved first-release:latest' })).map((i) => i.title), ['core-svc: 처음 난 오류']);
});

test('ADR-0641 웹훅 수신 서버는 공개 규격의 서명을 확인하고, 화면에 본문을 글자로만 보인다', async (t) => {
  const receiver = await startWebhookReceiver({ env: LOCAL });
  t.after(() => receiver.close());
  const secret = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
  const body = '{"note":"<script>alert(1)</script>"}';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v1,${createHmac('sha256', Buffer.alloc(32, 7)).update(`msg_1.${timestamp}.${body}`).digest('base64')}`;
  assert.equal(isSigned({ id: 'msg_1', timestamp, signature, body }, secret), true);
  assert.equal(isSigned({ id: 'msg_1', timestamp, signature, body: `${body} ` }, secret), false);

  const send = (path) => fetch(`${receiver.url}${path}`, { method: 'POST', headers: { 'webhook-id': 'msg_1', 'webhook-timestamp': timestamp, 'webhook-signature': signature }, body });
  assert.equal((await send('/orders')).status, 200);
  assert.equal((await send('/orders/fail')).status, 500);
  await fetch(`${receiver.url}/__secret`, { method: 'POST', body: new URLSearchParams({ secret }), redirect: 'manual' });
  const html = await (await fetch(receiver.url)).text();
  assert.equal(html.match(/서명이 맞습니다/g).length, 2);
  assert.equal(html.includes('<script>alert(1)'), false);
});

test('P-T36 입금은 고른 주문에만 하고, 결제사처럼 마지막 입금 통보를 결제 서버로 보낸다', async () => {
  const waiting = [{ paymentKey: 'k1', orderId: 'order-1', orderName: '가', amount: 1 }, { paymentKey: 'k2', orderId: 'order-2', orderName: '나', amount: 2 }];
  const posted = [];
  const send = async (url, init = {}) => {
    if (init.method === 'POST') posted.push([url, init.body]);
    if (url.endsWith('/sim/deposits')) return Response.json({ items: waiting });
    if (url.includes('/sim/deposit-callbacks')) return Response.json([{ status: 'WAITING_FOR_DEPOSIT' }, { status: 'DONE', orderId: 'order-2' }]);
    return Response.json({});
  };
  const done = await depositWaiting({ orderId: 'order-2', secretKey: 's', simulator: 'http://sim', payment: 'http://pay', fetch: send });
  assert.deepEqual(done.map((p) => p.orderId), ['order-2']);
  assert.deepEqual(posted, [['http://sim/sim/deposits/k2', undefined], ['http://pay/v1/webhooks/toss', JSON.stringify({ status: 'DONE', orderId: 'order-2' })]]);
});

test('SCR-007 대기실 회차는 등록하자마자 대기실이 열려 있고, 흉내 결제 회차는 가상계좌 입금 기한이 남는다', () => {
  const openAt = Date.now() + 15 * 60_000;
  const lobby = eventPlan(parseArgs(['lobby', '--minutes', '15']));
  assert.ok(openAt - lobby.eventOptions.lobbyMinutes * 60_000 < Date.now());
  const { entryOpensAt } = scheduleOf(openAt, eventPlan(parseArgs(['sale', '--pay', 'simulator'])).schedule);
  assert.ok(Date.parse(entryOpensAt) - 24 * 3_600_000 > Date.now() + 2 * 3_600_000);
  for (const argv of [[], ['party'], ['lobby', '--minutes', '0'], ['sale', '--pay', 'card']]) assert.throws(() => parseArgs(argv), /쓰는 법/);
});
