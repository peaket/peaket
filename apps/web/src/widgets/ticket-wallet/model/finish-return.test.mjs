// SCR-013 돌려주기 재인증에서 돌아온 뒤 마치기. 바꿔 끼우는 것은 앱 서버·팬 API로 나가는 fetch뿐이다
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickupReauthToken } from '../../../shared/lib/reauth-return.ts';
import { finishReturn } from './finish-return.ts';

const MARK = { ticketId: '0190f3a1-7c2e-7a00-8000-000000052013', eventId: '0190f3a1-7c2e-7a00-8000-0000000520e1', key: '3f6a8c1e-5b7d-4e9f-8a2c-0f5205213001' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup({ token = json(200, { reauthToken: 'once' }), answer = json(200, { ticketId: MARK.ticketId, status: 'RETURNED' }) } = {}) {
  const sent = [];
  const pickups = [];
  const net = { origin: 'https://api.example.test', fetch: async (url, init) => (sent.push({ url, headers: new Headers(init.headers) }), answer) };
  const pickup = () => pickupReauthToken(async (url) => (pickups.push(url), token));
  return { sent, pickups, net, pickup };
}

test('SCR-013 IR-24 재인증에서 돌아오면 받은 토큰과 남긴 키로 한 번 돌려주고 성공으로 알린다', async () => {
  const s = setup();
  assert.deepEqual(await finishReturn(JSON.stringify(MARK), s.net, s.pickup), { returned: true, text: '결제한 분에게 돌려주었습니다' });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].url, `https://api.example.test/v1/tickets/${MARK.ticketId}/returns`);
  assert.equal(s.sent[0].headers.get('x-reauth-token'), 'once');
  assert.equal(s.sent[0].headers.get('idempotency-key'), MARK.key);
  assert.equal(s.sent[0].headers.get('x-peaket-event-id'), MARK.eventId);
});

test('SCR-013 토큰을 받지 못하면 돌려주기를 보내지 않고 까닭을 알린다', async () => {
  const s = setup({ token: json(409, { type: 'https://peaket.example/problems/reauth-stale' }) });
  const out = await finishReturn(JSON.stringify(MARK), s.net, s.pickup);
  assert.equal(out.returned, false);
  assert.match(out.text, /^다시 로그인하지 못했습니다: ./);
  assert.equal(s.sent.length, 0);
});

test('SCR-013 서버가 거절하면 성공으로 알리지 않는다', async () => {
  const s = setup({ answer: json(409, { type: 'https://peaket.example/problems/entry-started' }) });
  assert.deepEqual(await finishReturn(JSON.stringify(MARK), s.net, s.pickup), { returned: false, text: '입장이 시작되어 돌려줄 수 없습니다' });
});

test('SCR-013 남긴 값의 모양이 다르면 토큰도 받지 않고 아무것도 알리지 않는다', async () => {
  for (const raw of ['{', 'null', '{}', JSON.stringify({ ...MARK, key: 1 })]) {
    const s = setup();
    assert.equal(await finishReturn(raw, s.net, s.pickup), null, raw);
    assert.equal(s.pickups.length + s.sent.length, 0, raw);
  }
});
