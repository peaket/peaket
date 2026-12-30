// 표마다 이어진 입장 기기 규칙(ADR-0685, docs/features/offline-gate.md §11 O-T57 ⑤~⑦).
// 바꿔 끼우는 것은 팬 API(주입한 fetch)·재인증 토큰 받기(pickup)·탭 저장소뿐이다.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// shared/lib/reauth-return.ts가 확장자 없는 가져오기를 써서 이 시험에서만 붙인다(reauth-return.test.mjs와 같은 방법)
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const withExtension = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(withExtension)) return next(withExtension.href, context);
    }
    return next(specifier, context);
  },
});
const { finishTicketConnect, ticketQrStateOf } = await import('./ticket-connect.ts');
const { entryStartedAt } = await import('./entry-started.ts');

const TICKET = '0190f3a1-7c2e-7a00-8000-000000000511';
const KEY_ID = 'AAAAAAAAAAA';
const OTHER_KEY_ID = 'BBBBBBBBBBB';
const NOW = Date.parse('2026-12-30T09:00:00.000Z');
const MINUTE = 60_000;

const facts = (over) => ({ boundKeyId: null, deviceKeyId: KEY_ID, isActiveDevice: true, entryStarted: true, ...over });

test('O-T57 ⑤ 입장 시작 뒤에는 이 기기에 이어진 표만 QR이고, 이어진 기기가 없으면 다시 로그인, 다른 기기에 이어졌으면 부스다', () => {
  assert.equal(ticketQrStateOf(facts({ boundKeyId: KEY_ID })), 'ready');
  assert.equal(ticketQrStateOf(facts({ boundKeyId: KEY_ID, isActiveDevice: false })), 'ready');
  assert.equal(ticketQrStateOf(facts({ boundKeyId: null })), 'connect');
  assert.equal(ticketQrStateOf(facts({ boundKeyId: null, isActiveDevice: false })), 'connect');
  assert.equal(ticketQrStateOf(facts({ boundKeyId: OTHER_KEY_ID })), 'booth');
});

test('O-T57 ⑤ 입장 전이거나 서버가 이어진 키를 알려 주지 않으면 활성 기기인지만 본다', () => {
  for (const boundKeyId of [null, OTHER_KEY_ID]) {
    assert.equal(ticketQrStateOf(facts({ boundKeyId, entryStarted: false })), 'ready');
    assert.equal(ticketQrStateOf(facts({ boundKeyId, entryStarted: false, isActiveDevice: false })), 'standby');
  }
  assert.equal(ticketQrStateOf(facts({ boundKeyId: undefined })), 'ready');
  assert.equal(ticketQrStateOf(facts({ boundKeyId: undefined, isActiveDevice: false })), 'standby');
});

test('O-T57 ⑤ 입장 시작은 회차의 입장 시작으로, 모르면 공연 시작으로 본다. 정각부터 시작이고 둘 다 모르면 시작 전이다', () => {
  const opens = '2026-12-30T09:00:00.000Z';
  const later = '2026-12-30T11:00:00.000Z';
  assert.equal(entryStartedAt({ entryOpensAt: opens, startsAt: later }, NOW), true);
  assert.equal(entryStartedAt({ entryOpensAt: opens, startsAt: later }, NOW - 1), false);
  assert.equal(entryStartedAt({ entryOpensAt: null, startsAt: opens }, NOW), true);
  assert.equal(entryStartedAt({ entryOpensAt: null, startsAt: null }, NOW), false);
});

function world({ marker, answer, token = { kind: 'token', token: 'reauth-token' } }) {
  const items = new Map(marker ? [['peaket.wallet.reauth', JSON.stringify(marker)]] : []);
  const calls = [];
  return {
    calls,
    marker: () => items.get('peaket.wallet.reauth'),
    run: () =>
      finishTicketConnect(TICKET, {
        key: { keyId: KEY_ID, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } },
        store: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v), removeItem: (k) => void items.delete(k) },
        now: () => NOW,
        pickup: async () => token,
        origin: 'https://api.connect.test',
        fetch: async (url, init) => {
          calls.push({ url, headers: new Headers(init.headers), body: JSON.parse(init.body) });
          return answer();
        },
      }),
  };
}
const issueMarker = { v: 1, ticketId: TICKET, reason: 'ISSUE', at: NOW - MINUTE };
const boothMarker = { v: 1, ticketId: TICKET, reason: 'BOOTH', boothRequestId: 'booth-1', at: NOW - MINUTE };
const created = () => new Response(JSON.stringify({ keyId: KEY_ID }), { status: 201, headers: { 'content-type': 'application/json' } });
const forbidden = (name) => () => new Response(JSON.stringify({ type: `https://peaket.example/problems/${name}` }), { status: 403, headers: { 'content-type': 'application/problem+json' } });

test('O-T57 ⑥ 재인증에서 돌아오면 이 기기의 키를 ISSUE와 토큰으로 한 번 보내고 이어진다. 표시는 지워 새로고침이 다시 보내지 않는다', async () => {
  const w = world({ marker: issueMarker, answer: created });
  assert.deepEqual(await w.run(), { kind: 'connected' });
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, `https://api.connect.test/v1/tickets/${TICKET}/device-keys`);
  assert.equal(w.calls[0].headers.get('x-reauth-token'), 'reauth-token');
  assert.equal(w.calls[0].body.reason, 'ISSUE');
  assert.equal(w.marker(), undefined);
  assert.deepEqual(await w.run(), { kind: 'none' });
  assert.equal(w.calls.length, 1);
});

test('O-T57 ⑥ 이미 다른 기기로 이어졌던 표는 부스로 보내고, 토큰을 받지 못하거나 오래됐으면 보내지 않고 다시 로그인하게 한다', async () => {
  assert.deepEqual(await world({ marker: issueMarker, answer: forbidden('reissue-at-booth') }).run(), { kind: 'booth' });
  assert.equal((await world({ marker: issueMarker, answer: forbidden('reauth-required') }).run()).kind, 'again');

  const canceled = world({ marker: issueMarker, answer: created, token: { kind: 'failed', reason: 'failed' } });
  assert.equal((await canceled.run()).kind, 'again');
  assert.equal(canceled.calls.length, 0);

  const old = world({ marker: { ...issueMarker, at: NOW - 11 * MINUTE }, answer: created });
  assert.equal((await old.run()).kind, 'again');
  assert.equal(old.calls.length, 0);
});

test('O-T57 ⑦ 부스 재발급은 같은 부스 요청으로 보내고, 책임자가 아직 찍지 않았으면 표시를 되남겨 이어 간다', async () => {
  const done = world({ marker: boothMarker, answer: created });
  assert.deepEqual(await done.run(), { kind: 'connected' });
  assert.equal(done.calls[0].body.reason, 'BOOTH');
  assert.equal(done.calls[0].body.boothRequestId, 'booth-1');

  const waiting = world({ marker: boothMarker, answer: forbidden('booth-not-authorized') });
  assert.deepEqual(await waiting.run(), { kind: 'booth-waiting', boothRequestId: 'booth-1' });
  assert.deepEqual(JSON.parse(waiting.marker()), { ...boothMarker, at: NOW });
});
