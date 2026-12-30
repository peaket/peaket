// 현장 스태프의 스캐너 로그아웃 흐름 시험(docs/features/identity.md §12 I-T90, d5 §5.35, ADR-0541). 경계(fetch·탭 저장소·양식 제출)만 가짜다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScannerSessionApi, finishLogout, leaveForReauth, scannerNameOf, takePending } from './flow.ts';

const KEY = 'peaket.staff.scanner-logout';
const TEN_MIN = 10 * 60_000;
const ROW = {
  sessionId: '0190f3a1-7c2e-7a00-8000-00000000c901',
  deviceName: '서문-14',
  eventId: '0190f3a1-7c2e-7a00-8000-00000000e901',
  role: 'gate_lead',
  proxy: false,
  approvedAt: '2026-12-04T05:00:00.000Z',
  expiresAt: '2026-12-04T13:00:00.000Z',
  lastSeenAt: null,
};
const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status, type) => json(status, { type: `https://peaket.example/problems/${type}`, status });
function fakeFetch(handler) {
  const calls = [];
  const f = async (input, init = {}) => {
    calls.push({ url: input, method: init.method ?? 'GET', headers: init.headers ?? {}, cache: init.cache });
    return handler(input, init, calls.length);
  };
  f.calls = calls;
  return f;
}
const memoryStore = () => {
  const m = new Map();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k), m };
};
const api = (handler) => createScannerSessionApi({ fetch: fakeFetch(handler) });

test('I-T90 ① 본인 스캐너와 대리로 켠 스캐너를 스태프 호스트의 같은 출처에서 모두 읽고, 없으면 빈 목록이다(ADR-0686)', async () => {
  const proxied = { ...ROW, sessionId: '0190f3a1-7c2e-7a00-8000-00000000c902', deviceName: '동문-02', role: 'gate_staff', proxy: true };
  const f = fakeFetch(() => json(200, { items: [proxied, ROW] }));
  const r = await createScannerSessionApi({ fetch: f }).current();
  assert.equal(r.kind, 'ok');
  assert.deepEqual(r.scanners.map((s) => [s.deviceName, s.proxy]), [['동문-02', true], ['서문-14', false]]);
  assert.deepEqual([f.calls[0].url, f.calls[0].method, f.calls[0].cache], ['/v1/identity/scanner-sessions', 'GET', 'no-store']);
  assert.deepEqual(await api(() => json(200, { items: [] })).current(), { kind: 'ok', scanners: [] });
  assert.equal(scannerNameOf({ deviceName: null }), '현장 스캐너');
  // 모양이 틀림·5xx·끊김은 error
  for (const bad of [() => json(200, { items: [{ sessionId: 1 }] }), () => json(200, {}), () => json(503), () => { throw new TypeError('끊김'); }]) assert.deepEqual(await api(bad).current(), { kind: 'error' });
});

test('I-T90 ① 401이면 스태프 토큰만 갱신해 한 번 더 부르고, 갱신도 401이면 login이다', async () => {
  const f = fakeFetch((url, _i, n) => (url === '/v1/staff/identity/access-tokens' ? json(204) : n === 1 ? json(401) : json(200, { items: [ROW] })));
  assert.equal((await createScannerSessionApi({ fetch: f }).current()).kind, 'ok');
  assert.deepEqual(f.calls.map((c) => c.url), ['/v1/identity/scanner-sessions', '/v1/staff/identity/access-tokens', '/v1/identity/scanner-sessions']);
  assert.deepEqual(await api(() => json(401)).current(), { kind: 'login' });
});

test('I-T90 ② 떠나기 전에 토큰을 갱신하고, 탭 저장소에는 ID·이름·시각만 남긴다 [ASVS v5.0.0-14.3.3]', async () => {
  const run = async (refresh, cancelled = false) => {
    const storage = memoryStore();
    let submitted = 0;
    const out = await leaveForReauth({ api: { refresh: async () => refresh }, storage, now: () => 7777, scanner: ROW, submit: () => submitted++, cancelled: () => cancelled });
    return { out, submitted, saved: storage.m.get(KEY) };
  };
  const ok = await run('ok');
  assert.deepEqual([ok.out, ok.submitted], [{ kind: 'left' }, 1]);
  assert.deepEqual(JSON.parse(ok.saved), { sessionId: ROW.sessionId, name: '서문-14', at: 7777 });
  for (const [r, kind] of [[await run('rejected'), 'login'], [await run('unavailable'), 'failed'], [await run('ok', true), 'cancelled']]) {
    assert.equal(r.out.kind, kind);
    assert.deepEqual([r.submitted, r.saved], [0, undefined]);
  }
});

test('I-T90 ② 표시는 한 번 읽으면 지워지고 10분이 지나거나 모양이 틀리면 버린다', () => {
  const s = memoryStore();
  const p = { sessionId: 's', name: 'n', at: 1000 };
  s.set(KEY, JSON.stringify(p));
  assert.deepEqual(takePending(s, 1000 + TEN_MIN), p);
  assert.equal(takePending(s, 1000), null);
  for (const [v, now] of [[JSON.stringify(p), 1001 + TEN_MIN], [JSON.stringify(p), 999], ['{', 1000], ['null', 1000], ['{"sessionId":"s"}', 1000]]) {
    s.set(KEY, v);
    assert.equal(takePending(s, now), null, v);
    assert.equal(s.m.size, 0);
  }
});

test('I-T90 ③ 돌아오면 재인증 토큰을 한 번 받아 끝내고, 답마다 다른 안내를 준다 [ASVS v5.0.0-7.5.2]', async () => {
  const pending = { sessionId: ROW.sessionId, name: '서문-14', at: 1 };
  const run = async (answer) => {
    const f = fakeFetch((url) => (url === '/staff/auth/reauth/token' ? json(200, { reauthToken: 'tok-sc' }) : answer()));
    return { out: await finishLogout(createScannerSessionApi({ fetch: f }), pending), calls: f.calls };
  };
  const done = await run(() => json(204));
  assert.deepEqual(done.out, { kind: 'notice', tone: 'success', text: '서문-14에서 로그아웃했습니다' });
  assert.deepEqual(done.calls.map((c) => [c.method, c.url]), [['POST', '/staff/auth/reauth/token'], ['DELETE', `/v1/identity/scanner-sessions/${ROW.sessionId}`]]);
  assert.equal(done.calls[1].headers['x-reauth-token'], 'tok-sc');
  assert.deepEqual((await run(() => problem(404, 'session-not-found'))).out, { kind: 'notice', tone: 'info', text: '이미 로그아웃된 스캐너입니다' });
  assert.match((await run(() => problem(403, 'reauth-required'))).out.text, /만료되었거나 이미 쓰였습니다/);
  assert.match((await run(() => json(500))).out.text, /지금은 로그아웃할 수 없습니다/);
  assert.deepEqual((await run(() => json(401))).out, { kind: 'login' });
});

test('I-T90 ③ 재인증에 실패하면 끝내기를 보내지 않고 이유를 말한다 [ASVS v5.0.0-7.5.2]', async () => {
  for (const [answer, text] of [
    [() => problem(409, 'reauth-account-mismatch'), /다른 계정으로 다시 로그인했습니다/],
    [() => problem(409, 'reauth-stale'), /제공자 계정에서 로그아웃한 뒤/],
    [() => problem(404, 'reauth-result-missing'), /다시 로그인하지 못했습니다/],
    [() => json(200, {}), /다시 로그인하지 못했습니다/],
    [() => { throw new TypeError('끊김'); }, /다시 로그인하지 못했습니다/],
  ]) {
    const f = fakeFetch(answer);
    const out = await finishLogout(createScannerSessionApi({ fetch: f }), { sessionId: 's', name: 'n', at: 1 });
    assert.equal(out.tone, 'danger');
    assert.match(out.text, text);
    assert.equal(f.calls.length, 1);
  }
});
