// F-05-4 스캐너 API 클라이언트의 기기 인증만 업로드와 401 가르기 시험(계획 docs/review/plans/F-05-4.md §4 api/client.ts(바꿈)·uploader.ts authErrorOf, O-T21 ③).
// 정본: docs/features/offline-gate.md §6.5 '업로드 첫 구현'(401은 WWW-Authenticate의 error로 가른다)·'무효·만료된 스태프 토큰이 붙은 업로드'(토큰 없이 기기 키 DPoP 증명만),
// RFC 9449(토큰이 없으면 증명에 ath 없음). fetch는 시험이 요청을 적는 대역이다(실제 서버 연결은 services/ticket-svc/test-int/scanner-f054.int.test.ts).
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ScannerApi as ScannerApiType, ScannerApiError as ScannerApiErrorType } from '../src/shared/api/client.ts';
import { generateDpopKey } from '../src/shared/api/dpop.ts';

const CLIENT = '../src/shared/api/client.ts';
// client.ts는 동적으로 읽는다: Node 형식 벗기기로 읽지 못하는 문법(매개변수 속성·확장자 없는 가져오기)이면 각 시험이 이 단언에서 떨어진다
const client = (await import(CLIENT).catch(() => ({}))) as { ScannerApi?: typeof ScannerApiType; ScannerApiError?: typeof ScannerApiErrorType };
function api(): { ScannerApi: typeof ScannerApiType; ScannerApiError: typeof ScannerApiErrorType } {
  assert.equal(typeof client.ScannerApi, 'function', `${CLIENT}를 Node(node --test)가 읽지 못한다`);
  return client as { ScannerApi: typeof ScannerApiType; ScannerApiError: typeof ScannerApiErrorType };
}
type AuthErrorOf = (wwwAuthenticate: string | null) => 'invalid_token' | 'invalid_dpop_proof' | undefined;
const MODULE = '../src/features/scan-sync/model/uploader.ts';
const loaded = (await import(MODULE).catch(() => ({}))) as { authErrorOf?: AuthErrorOf };
function authErrorOf(): AuthErrorOf {
  assert.equal(typeof loaded.authErrorOf, 'function', `${MODULE}의 authErrorOf가 없다`);
  return loaded.authErrorOf!;
}

const API = 'https://scanner-api.peaket.example';
const key = await generateDpopKey();
const payloadOf = (jwt: string): Record<string, unknown> => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;

function recording(status = 200, body?: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) {
  const calls: { url: string; init: RequestInit; headers: Headers }[] = [];
  const effective = body === undefined && status !== 204 ? { acceptedIds: [], resyncRequired: false, staleIds: [] } : body;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {}, headers: new Headers(init?.headers) });
    // 서버의 204는 본문이 없다(queue-reports). `recording(204, undefined)`도 빈 본문이어야 한다
    return new Response(effective === undefined ? null : JSON.stringify(effective), { status, headers });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

/** 토큰 칸을 빼고 만든다(계획 §4: ScannerApiOptions.token?) */
function apiWithout(fetchImpl: typeof fetch): ScannerApiType {
  return new (api().ScannerApi)({ origin: API, key, fetch: fetchImpl });
}

test('O-T21 ③ [ASVS v5.0.0-3.4.2] 토큰 없이 만든 ScannerApi의 업로드는 Authorization 머리가 없고, DPoP 증명에 ath가 없으며 자격 증명을 싣지 않는다', async () => {
  const r = recording();
  const scans = [{ id: 'a' }, { id: 'b' }];
  await apiWithout(r.fetch).uploadScans(scans);
  assert.equal(r.calls.length, 1);
  const c = r.calls[0]!;
  assert.equal(c.url, `${API}/v1/scanner/scans`);
  assert.equal(c.init.method, 'POST');
  assert.equal(c.headers.get('authorization'), null);
  const proof = c.headers.get('dpop');
  assert.ok(proof, 'DPoP 증명은 늘 싣는다');
  const p = payloadOf(proof);
  assert.equal(p.ath, undefined);
  assert.equal(p.htm, 'POST');
  assert.equal(p.htu, `${API}/v1/scanner/scans`);
  assert.equal(c.init.credentials, 'omit');
  assert.deepEqual(JSON.parse(String(c.init.body)), scans);
});

// ---- F-05-12 SCR-052 실제 API·큐 비움 보고 ----
interface LiveMethods {
  queueReport(eventId: string, pendingUploads: number): Promise<void>;
  devices(eventId: string): Promise<Record<string, unknown>>;
  resolveFlag(flagId: string, status: 'OK' | 'SUSPECT' | 'UNDETERMINED', note?: string): Promise<void>;
  boothAuthorization(boothCode: string): Promise<Record<string, unknown>>;
  overridePasses(eventId: string): Promise<{ items: Record<string, unknown>[] }>;
}
const liveApi = (fetchImpl: typeof fetch): LiveMethods => apiWithout(fetchImpl) as unknown as LiveMethods; // type-escape: 메서드는 구현 뒤 생긴다

test('O-T29 ⑤ 큐 비움 보고는 PUT /v1/scanner/queue-reports/{eventId}에 pendingUploads 0을 싣고, 서버의 204 빈 본문을 그대로 받는다', async () => {
  // 서버는 204(본문 없음)로 답한다(openapi putScannerEventQueueReport). 200·JSON 대역은 #json으로 읽는 구현도 통과시킨다(TR-13)
  const r = recording(204, undefined, {});
  await liveApi(r.fetch).queueReport('ev-1', 0);
  assert.equal(r.calls.length, 1);
  const c = r.calls[0]!;
  assert.equal(c.url, `${API}/v1/scanner/queue-reports/ev-1`);
  assert.equal(c.init.method, 'PUT');
  assert.equal(c.headers.get('content-type'), 'application/json');
  assert.equal(c.headers.get('authorization'), null);
  assert.equal(c.init.credentials, 'omit');
  assert.deepEqual(JSON.parse(String(c.init.body)), { pendingUploads: 0 });
  const p = payloadOf(c.headers.get('dpop')!);
  assert.equal(p.htm, 'PUT');
  assert.equal(p.htu, `${API}/v1/scanner/queue-reports/ev-1`);
  assert.equal(p.ath, undefined);
});

test('SCR-052 API 메서드는 기기·부스·이상 표시·내 예외 통과 경로를 바르게 부르고 DPoP 증명의 htm·htu를 맞춘다', async () => {
  const status = { devices: [], entriesByZone: {}, rejectsByReason: {}, openFlags: 0, boothCount: 0, overrideCount: 0 };
  const r = recording(200, status);
  await liveApi(r.fetch).devices('ev-1');
  assert.equal(r.calls[0]!.url, `${API}/v1/scanner/events/ev-1/devices`);
  assert.equal(r.calls[0]!.init.method, 'GET');
  assert.equal(r.calls[0]!.init.credentials, 'omit');
  {
    const p = payloadOf(r.calls[0]!.headers.get('dpop')!);
    assert.equal(p.htm, 'GET');
    assert.equal(p.htu, `${API}/v1/scanner/events/ev-1/devices`);
    assert.equal(p.ath, undefined);
  }

  const r2 = recording(200, { ticketId: 't-1', seatLabel: 'R구역 12열 7번', allowUntil: '2026-11-26T03:10:00Z' });
  const auth = await liveApi(r2.fetch).boothAuthorization('K7QD2M9X');
  assert.deepEqual(auth, { ticketId: 't-1', seatLabel: 'R구역 12열 7번', allowUntil: '2026-11-26T03:10:00Z' });
  assert.equal(r2.calls[0]!.url, `${API}/v1/scanner/booth-authorizations`);
  assert.equal(r2.calls[0]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(r2.calls[0]!.init.body)), { boothCode: 'K7QD2M9X' });
  {
    const p = payloadOf(r2.calls[0]!.headers.get('dpop')!);
    assert.equal(p.htm, 'POST');
    assert.equal(p.htu, `${API}/v1/scanner/booth-authorizations`);
    assert.equal(p.ath, undefined);
  }

  const r3 = recording(200, { flagId: 'f-1', status: 'OK' });
  await liveApi(r3.fetch).resolveFlag('f-1', 'OK', '좌석 확인');
  assert.equal(r3.calls[0]!.url, `${API}/v1/scanner/flags/f-1/resolution`);
  assert.equal(r3.calls[0]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(r3.calls[0]!.init.body)), { status: 'OK', note: '좌석 확인' });
  {
    const p = payloadOf(r3.calls[0]!.headers.get('dpop')!);
    assert.equal(p.htm, 'POST');
    assert.equal(p.htu, `${API}/v1/scanner/flags/f-1/resolution`);
    assert.equal(p.ath, undefined);
  }

  const r4 = recording(200, { items: [] });
  assert.deepEqual(await liveApi(r4.fetch).overridePasses('ev-1'), { items: [] });
  assert.equal(r4.calls[0]!.url, `${API}/v1/scanner/events/ev-1/override-passes`);
  assert.equal(r4.calls[0]!.init.method, 'GET');
  {
    const p = payloadOf(r4.calls[0]!.headers.get('dpop')!);
    assert.equal(p.htm, 'GET');
    assert.equal(p.htu, `${API}/v1/scanner/events/ev-1/override-passes`);
    assert.equal(p.ath, undefined);
  }
});

test('O-T21 ③ 토큰이 있으면 Authorization: DPoP <토큰>과 ath를 싣는다(지금과 같다)', async () => {
  const r = recording();
  await new (api().ScannerApi)({ origin: API, key, token: 'staff-token', fetch: r.fetch }).uploadScans([{ id: 'a' }]);
  const c = r.calls[0]!;
  assert.equal(c.headers.get('authorization'), 'DPoP staff-token');
  assert.match(String(payloadOf(c.headers.get('dpop')!).ath), /^[A-Za-z0-9_-]{43}$/);
});

test('O-T21 ③ 다시 보낼 때마다 새 증명(다른 jti)을 만든다', async () => {
  const r = recording();
  const api = apiWithout(r.fetch);
  await api.uploadScans([{ id: 'a' }]);
  await api.uploadScans([{ id: 'a' }]);
  const [j1, j2] = r.calls.map((c) => payloadOf(c.headers.get('dpop')!).jti);
  assert.equal(typeof j1, 'string');
  assert.notEqual(j1, j2);
});

test('O-T21 ③ 401의 WWW-Authenticate error 값을 ScannerApiError.authError로 싣는다(invalid_token·invalid_dpop_proof·없음)', async () => {
  for (const [header, want] of [
    ['DPoP error="invalid_token", error_description="scanner session ended"', 'invalid_token'],
    ['DPoP algs="ES256", error="invalid_dpop_proof"', 'invalid_dpop_proof'],
    [undefined, undefined],
  ] as const) {
    const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
    if (header) headers['www-authenticate'] = header;
    const r = recording(401, { type: 'https://peaket.example/problems/unauthorized', title: '인증 필요', status: 401 }, headers);
    const err = await new (api().ScannerApi)({ origin: API, key, token: 'staff-token', fetch: r.fetch }).uploadScans([{ id: 'a' }]).then(
      () => assert.fail('401이면 던진다'),
      (e: unknown) => e,
    );
    assert.ok(err instanceof api().ScannerApiError);
    assert.equal(err.status, 401);
    assert.equal((err as ScannerApiErrorType & { authError?: string }).authError, want, String(header));
  }
});

test('O-T21 ③ authErrorOf는 DPoP 머리의 error 값 둘만 고르고 나머지는 undefined다', () => {
  const f = authErrorOf();
  assert.equal(f('DPoP error="invalid_token"'), 'invalid_token');
  assert.equal(f('DPoP algs="ES256", error="invalid_dpop_proof", error_description="x"'), 'invalid_dpop_proof');
  assert.equal(f('DPoP error="insufficient_scope"'), undefined);
  assert.equal(f('DPoP algs="ES256"'), undefined);
  assert.equal(f(''), undefined);
  assert.equal(f(null), undefined);
});

// ---- O-T54 스캐너 웹 고침: 배치 바꾸기·이상 표시 쪽·Retry-After ----
interface FixMethods {
  putPlacement(eventId: string, deviceId: string, body: { gateZone: string; mode: 'IN' | 'OUT' }, version?: number): Promise<unknown>;
  flags(eventId: string): Promise<{ flagId: string }[]>;
}
const fixApi = (fetchImpl: typeof fetch): FixMethods => apiWithout(fetchImpl) as unknown as FixMethods; // type-escape: putPlacement는 구현 뒤 생긴다 SW-11

test('O-T54 SW-11 ① 배치 바꾸기는 PUT device-placements에 구역·모드만 싣고, If-Match는 배치 판("3")이며 배치가 없던 기기는 "0"이다', async () => {
  const r = recording(200, { gateZone: '북문', mode: 'IN', version: 4 });
  assert.equal(typeof fixApi(r.fetch).putPlacement, 'function', 'ScannerApi.putPlacement가 없다');
  await fixApi(r.fetch).putPlacement('ev-1', 'dev-2', { gateZone: '북문', mode: 'IN' }, 3);
  await fixApi(r.fetch).putPlacement('ev-1', 'dev-3', { gateZone: '북문', mode: 'OUT' });
  assert.deepEqual(
    r.calls.map((c) => [c.init.method, c.url, c.headers.get('if-match'), JSON.parse(String(c.init.body))]),
    [
      ['PUT', `${API}/v1/scanner/events/ev-1/device-placements/dev-2`, '"3"', { gateZone: '북문', mode: 'IN' }],
      ['PUT', `${API}/v1/scanner/events/ev-1/device-placements/dev-3`, '"0"', { gateZone: '북문', mode: 'OUT' }],
    ],
  );
});

/** 이상 표시 total건을 요청한 limit씩 커서로 나눠 주는 서버(openapi GateFlagPage) */
function flagServer(total: number) {
  const queries: (string | null)[][] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    queries.push([url.searchParams.get('cursor'), url.searchParams.get('limit')]);
    const from = Number((url.searchParams.get('cursor') ?? 'c0').slice(1));
    const limit = Number(url.searchParams.get('limit') ?? '20');
    const items = Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => ({ flagId: `f-${from + i}` }));
    const next = from + items.length;
    return new Response(JSON.stringify({ items, nextCursor: next < total ? `c${next}` : null }), { status: 200 });
  }) as typeof fetch;
  return { fetch: fetchImpl, queries };
}

test('O-T54 SW-12 ① 이상 표시는 100건씩 다음 쪽을 끝까지 받는다(100건이면 한 쪽, 101건이면 두 쪽)', async () => {
  const one = flagServer(100);
  assert.equal((await fixApi(one.fetch).flags('ev-1')).length, 100);
  assert.deepEqual(one.queries, [[null, '100']]);
  const two = flagServer(101);
  const items = await fixApi(two.fetch).flags('ev-1');
  assert.deepEqual([items.length, items[0]!.flagId, items[100]!.flagId], [101, 'f-0', 'f-100']);
  assert.deepEqual(two.queries, [[null, '100'], ['c100', '100']]);
});

test('O-T54 SW-12 ② 이상 표시는 5쪽(500건)에서 멈춘다', async () => {
  const many = flagServer(1_000);
  assert.equal((await fixApi(many.fetch).flags('ev-1')).length, 500);
  assert.equal(many.queries.length, 5);
});

test('O-T54 SW-02 ④ 429 오류는 Retry-After 초를 싣고, 머리가 없거나 숫자가 아니면 칸이 없다', async () => {
  const errorWith = async (headers: Record<string, string>) => {
    const r = recording(429, { type: 'https://peaket.example/problems/scanner-package-rate-limited', title: '제한', status: 429 }, headers);
    return apiWithout(r.fetch).package('ev-1').then(
      () => assert.fail('던지지 않았다'),
      (e: unknown) => e as { status: number; retryAfterSec?: number },
    );
  };
  assert.equal((await errorWith({ 'retry-after': '37' })).retryAfterSec, 37);
  assert.equal((await errorWith({})).retryAfterSec, undefined);
  assert.equal((await errorWith({ 'retry-after': 'soon' })).retryAfterSec, undefined);
});

// ---- 앱 구현 리뷰 재현 IR-15·IR-18 ----
/** 가짜 시계를 켠다. AbortSignal.timeout은 가짜 시계를 따르지 않으므로 같은 뜻을 setTimeout으로 바꿔 둔다(구현이 어느 쪽을 써도 된다) */
function fakeClock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('시간이 지났다', 'TimeoutError')), ms);
    return c.signal;
  });
}
/** 답하지 않는 서버. 신호가 끊기면 진짜 fetch처럼 그 까닭으로 거절한다. stalledBody면 머리는 바로 주고 본문이 멈춘다 */
function silentServer(stalledBody: boolean) {
  let asked = 0;
  const fetchImpl = ((_url: unknown, init?: RequestInit) => {
    asked += 1;
    if (stalledBody) {
      const body = new ReadableStream({ start: (c) => void init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason)) });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
  }) as typeof fetch;
  return { fetch: fetchImpl, asked: () => asked };
}
const turns = async (until: () => boolean) => {
  for (let i = 0; i < 1_000 && !until(); i++) await new Promise<void>((r) => setImmediate(r));
};
/** 답이 없는 요청이 limitMs 정각에 끝나는지 본다. 끝난 까닭은 서버의 답(ScannerApiError)이 아니어야 한다 */
async function assertTimesOut(t: TestContext, label: string, limitMs: number, call: (f: typeof fetch) => Promise<unknown>, { stalledBody = false } = {}) {
  const server = silentServer(stalledBody);
  let ended: unknown;
  void call(server.fetch).then(
    () => (ended = 'answered'),
    (e: unknown) => (ended = e ?? 'rejected'),
  );
  await turns(() => server.asked() > 0);
  assert.equal(server.asked(), 1, label);
  t.mock.timers.tick(limitMs - 1);
  await turns(() => ended !== undefined);
  assert.equal(ended, undefined, `${label}: ${limitMs - 1}ms에는 기다린다`);
  t.mock.timers.tick(1);
  await turns(() => ended !== undefined);
  assert.ok(ended instanceof Error, `${label}: ${limitMs}ms에 끝나지 않았다`);
  assert.equal(ended instanceof api().ScannerApiError, false, `${label}: 연결 끊김과 같게 다룬다`);
}

test('O-T54 SW-03 IR-15 답이 없는 요청은 보통 10초, 업로드 20초, 전체 목록 30초에 연결 끊김처럼 끝난다', async (t) => {
  fakeClock(t);
  await assertTimesOut(t, 'shift', 10_000, (f) => apiWithout(f).shift());
  await assertTimesOut(t, 'changes', 10_000, (f) => apiWithout(f).changes('ev-1', 1));
  await assertTimesOut(t, 'queueReport', 10_000, (f) => apiWithout(f).queueReport('ev-1', 0));
  await assertTimesOut(t, 'uploadScans', 20_000, (f) => apiWithout(f).uploadScans([{ id: 'a' }]));
  await assertTimesOut(t, 'package', 30_000, (f) => apiWithout(f).package('ev-1'));
  // 머리만 오고 본문이 멈춘 목록(5MB까지 [가정])도 같은 제한에 든다
  await assertTimesOut(t, 'package 본문', 30_000, (f) => apiWithout(f).package('ev-1'), { stalledBody: true });
});

test('O-T54 SW-15 IR-15 로그인(확인 코드·승인 확인)과 기기 등록 요청도 10초에 끝난다', async (t) => {
  fakeClock(t);
  const { enrollDevice, pollDeviceToken, startDeviceAuthorization } = await import('../src/shared/api/device-login.ts');
  await assertTimesOut(t, 'device-authorizations', 10_000, (f) => startDeviceAuthorization({ origin: API, key, fetch: f }));
  await assertTimesOut(t, 'token', 10_000, (f) => pollDeviceToken({ origin: API, key, deviceCode: 'd', fetch: f }));
  await assertTimesOut(t, 'device-enrollments', 10_000, (f) => enrollDevice({ origin: API, key, code: 'c', fetch: f }));
});

test('O-T54 SW-17 IR-18 ① 큐 비움 보고는 204에 실린 Date(서버 시각, ms)를 주고, 없거나 깨졌으면 undefined다', async () => {
  const report = (headers: Record<string, string>) => apiWithout(recording(204, undefined, headers).fetch).queueReport('ev-1', 0) as Promise<unknown>;
  assert.equal(await report({ date: 'Wed, 23 Dec 2026 13:00:00 GMT' }), Date.parse('2026-12-23T13:00:00.000Z'));
  assert.equal(await report({}), undefined);
  assert.equal(await report({ date: 'soon' }), undefined);
});

// ---- 매표소(ADR-0648) ----
test('BX-T7 ⑬ 표 다시 뽑기는 계약대로 멱등 키를 싣고, 답의 새 표 목록을 준다', async () => {
  const item = { ticketId: 't-1', seatLabel: 'R1-1-1', tierName: 'R', price: 88_000, gateZone: '동문', qr: 'QR-NEW' };
  const r = recording(200, { items: [item] });
  const tickets = await apiWithout(r.fetch).reissueTickets('sale/1', 'LOST', 'key-1');
  const c = r.calls[0]!;
  assert.deepEqual([c.init.method, c.url, c.headers.get('idempotency-key')], ['POST', `${API}/v1/scanner/walkup-sales/sale%2F1/ticket-reissues`, 'key-1']);
  assert.deepEqual([JSON.parse(String(c.init.body)), tickets], [{ reason: 'LOST' }, [item]]);
});

// ---- 초대권(ADR-0712) ----
test('RS-T11 ⑮ 초대권의 목록·표·인쇄 확인·다시 뽑기를 계약의 경로와 본문으로 부른다', async () => {
  const r = recording(200, { items: [] });
  const api = apiWithout(r.fetch);
  await api.invitations();
  await api.invitationTickets('inv/1');
  await api.confirmInvitationPrint('inv/1');
  await api.reissueInvitation('inv/1', 'DAMAGED');
  const base = `${API}/v1/scanner/invitations`;
  assert.deepEqual(r.calls.map((c) => [c.init.method, c.url]), [['GET', base], ['GET', `${base}/inv%2F1/tickets`], ['PUT', `${base}/inv%2F1/print-confirmation`], ['POST', `${base}/inv%2F1/ticket-reissues`]]);
  assert.deepEqual(JSON.parse(String(r.calls[3]!.init.body)), { reason: 'DAMAGED' });
});
