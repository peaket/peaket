// 매표소를 로컬에서 이어 주는 것(ADR-0648): 문지기 대역의 길과 흉내 단말기에 카드 대기.
// real-time: 문지기 대역과 흉내 결제사가 node:http로 말하는 것이 시험 대상이라 루프백 포트를 실제로 연다(0번 포트, 끝나면 닫는다) BX-T15
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { tapWaitingPayments } from './dev-terminal.mjs';
import { scannerServiceOf } from './scanner-gateway.mjs';

test('BX-T15 ① 스캐너 문지기 대역은 매표소 경로를 purchase-svc로, 나머지는 지금처럼 나눈다', () => {
  const table = [
    ['/v1/scanner/box-offices/ev-1', 'purchase'],
    ['/v1/scanner/box-offices/ev-1/seats', 'purchase'],
    ['/v1/scanner/walkup-sales', 'purchase'],
    ['/v1/scanner/walkup-sales/s-1/payment', 'purchase'],
    ['/v1/scanner/invitations', 'purchase'],
    ['/v1/scanner/invitations/i-1/tickets', 'purchase'],
    ['/v1/scanner/walkup-sales-old', 'ticket'],
    ['/v1/scanner/paper-exchange/lookups', 'purchase'],
    ['/v1/scanner/shift', 'ticket'],
    ['/v1/scanner/token', 'identity'],
    ['/v1/scanner/sessions/s-1', 'identity'],
  ];
  assert.deepEqual(table.map(([path]) => scannerServiceOf(path)), table.map(([, service]) => service));
  // 운영 문지기(gw-scanner)의 라우트 원천도 같은 두 갈래를 purchase-svc로 보낸다
  const routes = readFileSync(new URL('../../deploy/gateways/routes/gw-scanner.yaml', import.meta.url), 'utf8');
  assert.match(routes, /box-offices/);
  assert.match(routes, /walkup-sales/);
});

test('BX-T15 ② 흉내 단말기 명령은 기다리는 결제마다 한 번씩 카드를 대고, 기다리는 것이 없으면 아무것도 보내지 않는다', async (t) => {
  let waiting = [{ paymentKey: 'onsite_a', orderName: '매표소 2석', amount: 100_000 }, { paymentKey: 'onsite_b', orderName: '매표소 1석', amount: 50_000 }];
  const taps = [];
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, `Basic ${Buffer.from('sim_sk_x:').toString('base64')}`);
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ items: waiting }));
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      taps.push([req.url, JSON.parse(body)]);
      res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const o = { origin: `http://127.0.0.1:${server.address().port}`, secretKey: 'sim_sk_x' };
  assert.deepEqual(await tapWaitingPayments('APPROVE', o), [{ orderName: '매표소 2석', amount: 100_000 }, { orderName: '매표소 1석', amount: 50_000 }]);
  assert.deepEqual(taps, [['/sim/onsite/payments/onsite_a/tap', { result: 'APPROVE' }], ['/sim/onsite/payments/onsite_b/tap', { result: 'APPROVE' }]]);
  waiting = [];
  assert.deepEqual(await tapWaitingPayments('DECLINE', o), []);
  assert.equal(taps.length, 2);
});
