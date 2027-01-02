// api-client 공통 정책 시험(docs/frontend.md §4.1·§1.5·§5.9, BUILD_ORDER BAS-210).
// FE-T3(T=0 두 호출의 사전 요청 0: api-client가 다른 경로의 text/plain을 거절), FE-T4(서버를 지키는 규칙), FE-T15(AbortSignal.any 대체).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import {
  anySignal,
  ApiError,
  createApiClient,
  credentialsFor,
  fullJitterMs,
  parseRetryAfter,
  retryDelayMs,
  RetryBudget,
  T0_TEXT_PLAIN_OPERATIONS,
  type Operation,
} from '../src/index';

const root = resolve(import.meta.dirname, '../../..');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('anySignal', () => {
  it('FE-T15 AbortSignal.any가 없어도 먼저 끊긴 신호의 reason을 그대로 넘기고 듣기를 지운다', () => {
    const original = AbortSignal.any;
    // @ts-expect-error 지원하지 않는 브라우저 흉내(iOS 16.4~17.3)
    AbortSignal.any = undefined;
    try {
      const a = new AbortController();
      const b = new AbortController();
      const removeA = vi.spyOn(a.signal, 'removeEventListener');
      const s = anySignal([a.signal, b.signal]);
      expect(s.aborted).toBe(false);
      const reason = new DOMException('시간 초과', 'TimeoutError');
      b.abort(reason);
      expect(s.aborted).toBe(true);
      expect(s.reason).toBe(reason);
      // 끝나면 오래 사는 신호(a)에 듣기를 남기지 않는다
      expect(removeA).toHaveBeenCalled();
    } finally {
      AbortSignal.any = original;
    }
  });

  it('FE-T15 이미 끊긴 신호가 있으면 바로 끊고, AbortSignal.any가 있으면 그것을 쓴다', () => {
    const original = AbortSignal.any;
    // @ts-expect-error 지원하지 않는 브라우저 흉내
    AbortSignal.any = undefined;
    try {
      const done = AbortSignal.abort(new DOMException('떠남', 'AbortError'));
      const s = anySignal([new AbortController().signal, done]);
      expect(s.aborted).toBe(true);
      expect((s.reason as DOMException).name).toBe('AbortError');
    } finally {
      AbortSignal.any = original;
    }
    const spy = vi.spyOn(AbortSignal, 'any');
    anySignal([new AbortController().signal]);
    expect(spy).toHaveBeenCalledOnce();
  });
});

describe('다시 시도 기다림', () => {
  it('FE-T4 Retry-After(초·HTTP 날짜)를 하한으로 읽는다', () => {
    const now = Date.parse('2026-11-04T10:00:00Z');
    expect(parseRetryAfter('3', now)).toBe(3000);
    expect(parseRetryAfter('Wed, 04 Nov 2026 10:00:05 GMT', now)).toBe(5000);
    expect(parseRetryAfter('Wed, 04 Nov 2026 09:59:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('엉터리', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });

  it('FE-T4 서버가 준 하한은 지키고 위쪽으로만 0~20% 퍼뜨린다(헤더·retryAfterSeconds·pollHintMs)', () => {
    for (const random of [0, 0.5, 0.999999]) {
      const d = retryDelayMs({ retryAfterHeader: '2', attempt: 0, random: () => random, nowMs: 0 });
      expect(d).toBeGreaterThanOrEqual(2000);
      expect(d).toBeLessThanOrEqual(2400);
    }
    expect(retryDelayMs({ body: { retryAfterSeconds: 1 }, attempt: 0, random: () => 0.5, nowMs: 0 })).toBe(1100);
    expect(retryDelayMs({ body: { pollHintMs: 500 }, attempt: 0, random: () => 1, nowMs: 0 })).toBeCloseTo(600);
    // 헤더와 본문이 함께 오면 더 늦은 하한을 지킨다
    expect(retryDelayMs({ retryAfterHeader: '1', body: { retryAfterSeconds: 3 }, attempt: 0, random: () => 0, nowMs: 0 })).toBe(3000);
  });

  it('FE-T4 NOT_YET의 retryAfterMs는 사람마다 계산한 시각이라 지터 없이 그대로 쓴다', () => {
    expect(retryDelayMs({ body: { retryAfterMs: 1234 }, attempt: 3, random: () => 0.9, nowMs: 0 })).toBe(1234);
  });

  it('FE-T4 하한이 없으면 전체 지터(0부터 지금 상한 사이)이고 상한은 0.5초에서 두 배씩 8초까지다', () => {
    expect(fullJitterMs(0, () => 1)).toBe(500);
    expect(fullJitterMs(1, () => 1)).toBe(1000);
    expect(fullJitterMs(4, () => 1)).toBe(8000);
    expect(fullJitterMs(10, () => 1)).toBe(8000);
    expect(fullJitterMs(3, () => 0)).toBe(0);
    expect(retryDelayMs({ attempt: 2, random: () => 0.5, nowMs: 0 })).toBe(1000);
  });

  it('FE-T4 한 페이지의 자동 재시도는 분당 60회를 넘지 않는다', () => {
    let now = 0;
    const budget = new RetryBudget(() => now);
    for (let i = 0; i < 60; i++) expect(budget.take()).toBe(true);
    expect(budget.take()).toBe(false);
    now = 60_001;
    expect(budget.take()).toBe(true);
  });
});

describe('요청 정책', () => {
  it('정본 openapi에서 text/plain 본문을 받는 작업이 T=0 두 호출과 같다', () => {
    const doc = parse(readFileSync(resolve(root, 'docs/api/openapi.yaml'), 'utf8'));
    const found: string[] = [];
    for (const [path, item] of Object.entries<Record<string, { requestBody?: { content?: Record<string, unknown> } }>>(doc.paths)) {
      for (const [method, op] of Object.entries(item)) {
        if (op?.requestBody?.content?.['text/plain']) found.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(found.sort()).toEqual([...T0_TEXT_PLAIN_OPERATIONS].sort());
    // openapi 파일이 커져 몰리는 러너에서 YAML 해석이 기본 5초를 넘긴다(CI 42515928543)
  }, 30_000);

  it('쿠키를 쓰는 API는 include, 대기열 파일·정적 JSON·스캐너는 omit이다', () => {
    expect(credentialsFor('api')).toBe('include');
    expect(credentialsFor('queue')).toBe('include');
    expect(credentialsFor('partner-api')).toBe('include');
    expect(credentialsFor('ops-api')).toBe('include');
    expect(credentialsFor('queue-files')).toBe('omit');
    expect(credentialsFor('www')).toBe('omit');
    expect(credentialsFor('scanner-api')).toBe('omit');
  });

  it('problem+json을 ApiError로 읽고 type은 주소의 끝 경로다', async () => {
    const res = new Response(JSON.stringify({ type: 'https://peaket.example/problems/seat-held', title: '이미 홀드됨', status: 409, traceId: 't-1', seats: ['A-1'] }), {
      status: 409,
      headers: { 'content-type': 'application/problem+json' },
    });
    const e = await ApiError.from(res);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(409);
    expect(e.type).toBe('seat-held');
    expect(e.traceId).toBe('t-1');
    expect(e.extensions).toEqual({ seats: ['A-1'] });
  });
});

/** 가짜 fetch: 부를 때마다 받은 요청을 적고 정한 응답을 차례로 준다 */
function fakeFetch(responses: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit & { headers: Headers } }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init: { ...init, headers: new Headers(init.headers) } });
    const r = responses.shift();
    if (!r) throw new Error('응답이 더 없다');
    if (r instanceof Error) throw r;
    return r;
  });
  return { fn, calls };
}

const enter: Operation = { method: 'POST', path: '/v1/queues/{eventId}/entries', host: 'queue', kind: 'write' };
const hold: Operation = { method: 'POST', path: '/v1/events/{eventId}/holds', host: 'api', kind: 'write', idempotent: true };
const read: Operation = { method: 'GET', path: '/v1/events/{eventId}', host: 'api', kind: 'read' };
const appeal: Operation = { method: 'POST', path: '/v1/fraud-appeals', host: 'api', kind: 'write' };
const baseUrls = { api: 'https://api.peaket.example', queue: 'https://queue.peaket.example' };
const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('createApiClient', () => {
  it('FE-T3 T=0 두 호출은 text/plain JSON 문자열로 보내고 safelisted가 아닌 헤더를 붙이지 않는다', async () => {
    const { fn, calls } = fakeFetch([ok()]);
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0 });
    await client.request(enter, { params: { eventId: 'evt-1' }, body: { preverifyToken: 'p' } });
    const { url, init } = calls[0]!;
    expect(url).toBe('https://queue.peaket.example/v1/queues/evt-1/entries');
    expect(init.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    expect(init.body).toBe('{"preverifyToken":"p"}');
    expect([...init.headers.keys()]).toEqual(['content-type']);
    expect(init.credentials).toBe('include');
    expect(init.redirect).toBe('error');
  });

  it('FE-T3 다른 경로에 text/plain을 쓰려 하면 보내지 않고 거절한다', async () => {
    const { fn } = fakeFetch([ok()]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await expect(client.request(hold, { params: { eventId: 'e' }, body: { seats: [] }, contentType: 'text/plain' })).rejects.toThrow(/text\/plain/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('FE-T4 멱등키가 있는 쓰기는 503 Retry-After 뒤 같은 키·같은 본문 문자열로 다시 보낸다', async () => {
    vi.useFakeTimers();
    const { fn, calls } = fakeFetch([new Response(null, { status: 503, headers: { 'retry-after': '1' } }), ok({ holdId: 'h' })]);
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0 });
    const p = client.request(hold, { params: { eventId: 'e' }, body: { seats: ['A-1'] } });
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toEqual({ holdId: 'h' });
    expect(calls).toHaveLength(2);
    const k1 = calls[0]!.init.headers.get('idempotency-key');
    expect(k1).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[1]!.init.headers.get('idempotency-key')).toBe(k1);
    expect(calls[1]!.init.body).toBe(calls[0]!.init.body);
    expect(calls[0]!.init.headers.get('content-type')).toBe('application/json');
  });

  it('FE-T4 재인증 토큰을 쓴 쓰기가 503 뒤 다시 보낼 때 쓴 토큰이라 403이면, 재인증 안내가 아니라 처음 503을 낸다', async () => {
    vi.useFakeTimers();
    const { fn, calls } = fakeFetch([busy({ 'retry-after': '1' }), busy({}, {}, 403, 'reauth-required')]);
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0 });
    const p = client.request(hold, { params: { eventId: 'e' }, body: {}, headers: { 'X-Reauth-Token': 'once' } });
    const settled = expect(p).rejects.toMatchObject({ status: 503, type: 'dependency-unavailable' });
    await vi.advanceTimersByTimeAsync(1000);
    await settled;
    expect(calls).toHaveLength(2);
  });

  it('FE-T4 재인증 토큰이 처음부터 거절되면 403 reauth-required를 그대로 낸다', async () => {
    const { fn } = fakeFetch([busy({}, {}, 403, 'reauth-required')]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await expect(client.request(hold, { params: { eventId: 'e' }, body: {}, headers: { 'X-Reauth-Token': 'old' } })).rejects.toMatchObject({ status: 403, type: 'reauth-required' });
    expect(fn).toHaveBeenCalledOnce();
  });

  it('FE-T4 멱등키가 없는 생성형 쓰기는 자동으로 다시 보내지 않는다', async () => {
    const { fn } = fakeFetch([new Response(null, { status: 503, headers: { 'retry-after': '1' } })]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await expect(client.request(appeal, { body: { text: 'x' } })).rejects.toMatchObject({ status: 503 });
    expect(fn).toHaveBeenCalledOnce();
  });

  it('FE-T4 읽기는 네트워크 오류에 최대 2번 다시 보내고(전체 지터) 그 뒤에는 실패를 낸다', async () => {
    vi.useFakeTimers();
    const { fn } = fakeFetch([new TypeError('끊김'), new TypeError('끊김'), new TypeError('끊김')]);
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 1 });
    const p = client.request(read, { params: { eventId: 'e' } });
    const settled = expect(p).rejects.toThrow('끊김');
    await vi.advanceTimersByTimeAsync(500 + 1000);
    await settled;
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('FE-T4 4xx(503 밖)는 다시 보내지 않고 ApiError로 낸다', async () => {
    const { fn } = fakeFetch([new Response(JSON.stringify({ type: 'about:blank/not-found', status: 404 }), { status: 404, headers: { 'content-type': 'application/problem+json' } })]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await expect(client.request(read, { params: { eventId: 'e' } })).rejects.toMatchObject({ status: 404, type: 'not-found' });
    expect(fn).toHaveBeenCalledOnce();
  });

  it('FE-T4 409 idempotency-request-in-progress는 Retry-After 뒤 같은 키로 다시 보내고, 422 idempotency-key-reused는 버그로 보고 다시 보내지 않는다', async () => {
    vi.useFakeTimers();
    const prob = (status: number, type: string, ra?: string) =>
      new Response(JSON.stringify({ type: `https://peaket.example/problems/${type}`, status }), {
        status,
        headers: { 'content-type': 'application/problem+json', ...(ra ? { 'retry-after': ra } : {}) },
      });
    const a = fakeFetch([prob(409, 'idempotency-request-in-progress', '1'), ok({ ok: 1 })]);
    const reported: unknown[] = [];
    const c1 = createApiClient({ fetch: a.fn, baseUrls, random: () => 0, onBug: (e) => reported.push(e) });
    const p = c1.request(hold, { params: { eventId: 'e' }, body: { seats: [] } });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(a.calls[1]!.init.headers.get('idempotency-key')).toBe(a.calls[0]!.init.headers.get('idempotency-key'));

    const b = fakeFetch([prob(422, 'idempotency-key-reused')]);
    const c2 = createApiClient({ fetch: b.fn, baseUrls, onBug: (e) => reported.push(e) });
    await expect(c2.request(hold, { params: { eventId: 'e' }, body: { seats: [] } })).rejects.toMatchObject({ status: 422 });
    expect(b.fn).toHaveBeenCalledOnce();
    expect(reported).toHaveLength(1);
  });

  it('FE-T46 ⑦ 호출마다 넘긴 시간 한도(timeoutMs)가 작업 종류의 한도를 바꾼다(좌석맵 저장 65초: 64,999ms에는 기다리고 65,000ms에 끊는다)', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))));
    const client = createApiClient({ fetch, baseUrls, maxRetries: 0 });
    let settled = false;
    const p = client.request(appeal, { body: {}, timeoutMs: 65_000 });
    p.catch(() => undefined).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(64_999);
    expect(settled).toBe(false);
    const done = expect(p).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(1);
    await done;
    // 넘기지 않으면 쓰기 15초 그대로
    const q = client.request(appeal, { body: {} });
    const done2 = expect(q).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(15_000);
    await done2;
  });

  it('FE-T4 시간 초과는 작업 종류별(읽기 10초)로 걸고 화면을 떠날 때의 신호와 묶는다', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))));
    const client = createApiClient({ fetch, baseUrls, maxRetries: 0 });
    const p = client.request(read, { params: { eventId: 'e' } });
    const settled = expect(p).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10_000);
    await settled;
    const leave = new AbortController();
    const q = client.request(read, { params: { eventId: 'e' }, signal: leave.signal });
    leave.abort(new DOMException('떠남', 'AbortError'));
    await expect(q).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('경로 변수는 주소 조각으로 감싸고, 빠지면 보내지 않는다', async () => {
    const { fn, calls } = fakeFetch([ok()]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await client.request(read, { params: { eventId: 'a/b c' } });
    expect(calls[0]!.url).toBe('https://api.peaket.example/v1/events/a%2Fb%20c');
    await expect(client.request(read, {})).rejects.toThrow(/eventId/);
  });
});

/** 신호에 붙은 듣기 함수를 센다(붙인 것 − 지운 것) */
function countListeners(signal: AbortSignal) {
  const live = new Set<unknown>();
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  vi.spyOn(signal, 'addEventListener').mockImplementation((type, l, o) => {
    if (type === 'abort') live.add(l);
    add(type, l, o);
  });
  vi.spyOn(signal, 'removeEventListener').mockImplementation((type, l, o) => {
    if (type === 'abort') live.delete(l);
    remove(type, l, o);
  });
  return () => live.size;
}

describe('새 맥락 리뷰 재현(BAS-210)', () => {
  it('FE-T15 AbortSignal.any가 없을 때 끊기지 않고 끝난 요청도, 다시 시도 사이 기다림도 화면 신호에 듣기를 남기지 않는다', async () => {
    const original = AbortSignal.any;
    // @ts-expect-error 지원하지 않는 브라우저 흉내(iOS 16.4~17.3)
    AbortSignal.any = undefined;
    vi.useFakeTimers();
    try {
      const leave = new AbortController();
      const live = countListeners(leave.signal);
      const { fn } = fakeFetch([ok({ a: 1 }), new Response(null, { status: 503, headers: { 'retry-after': '1' } }), ok({ b: 2 })]);
      const client = createApiClient({ fetch: fn, baseUrls, random: () => 0 });
      await expect(client.request(read, { params: { eventId: 'e' }, signal: leave.signal })).resolves.toEqual({ a: 1 });
      expect(live()).toBe(0);
      const p = client.request(hold, { params: { eventId: 'e' }, body: {}, signal: leave.signal });
      await vi.advanceTimersByTimeAsync(1000);
      await expect(p).resolves.toEqual({ b: 2 });
      expect(live()).toBe(0);
    } finally {
      AbortSignal.any = original;
    }
  });

  it('www 호스트에서도 openapi가 쿠키 보안(linkCookie)을 단 작업은 쿠키를 싣고, 정적 JSON은 싣지 않는다', async () => {
    const linkProposal: Operation = { method: 'GET', path: '/v1/identity/link-proposals/{proposalId}', host: 'www', kind: 'read', cookie: true };
    const ranking: Operation = { method: 'GET', path: '/rankings/today.json', host: 'www', kind: 'read' };
    const { fn, calls } = fakeFetch([ok(), ok()]);
    const client = createApiClient({ fetch: fn, baseUrls: { www: 'https://www.peaket.example' } });
    await client.request(linkProposal, { params: { proposalId: 'p1' } });
    await client.request(ranking);
    expect(calls[0]!.init.credentials).toBe('include');
    expect(calls[1]!.init.credentials).toBe('omit');
    expect(credentialsFor('www', { cookie: true })).toBe('include');
  });

  it('[ASVS v5.0.0-1.2.2] 경로 변수가 . 이나 .. 이면 다른 API 경로로 새지 않게 보내지 않는다', async () => {
    const { fn } = fakeFetch([ok(), ok()]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await expect(client.request(hold, { params: { eventId: '..' }, body: {} })).rejects.toThrow(/경로 변수/);
    await expect(client.request(hold, { params: { eventId: '.' }, body: {} })).rejects.toThrow(/경로 변수/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('FE-T4 사람이 같은 동작을 다시 시도하면 화면이 넘긴 같은 멱등키를 쓰고, 키가 UUID가 아니면 보내지 않는다', async () => {
    const { fn, calls } = fakeFetch([ok(), ok()]);
    const client = createApiClient({ fetch: fn, baseUrls });
    const key = '0b6f0c5e-1d2a-4c3b-8e4f-5a6b7c8d9e0f';
    await client.request(hold, { params: { eventId: 'e' }, body: {}, idempotencyKey: key });
    await client.request(hold, { params: { eventId: 'e' }, body: {}, idempotencyKey: key });
    expect(calls.map((c) => c.init.headers.get('idempotency-key'))).toEqual([key, key]);
    await expect(client.request(hold, { params: { eventId: 'e' }, body: {}, idempotencyKey: 'not-a-uuid' })).rejects.toThrow(/멱등/);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T3 T=0 두 호출에 application/json을 주면 사전 요청이 생기므로 보내지 않고 거절한다', async () => {
    const { fn } = fakeFetch([ok()]);
    const client = createApiClient({ fetch: fn, baseUrls });
    await expect(client.request(enter, { params: { eventId: 'e' }, body: {}, contentType: 'application/json' })).rejects.toThrow(/text\/plain/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('FE-T4 하한이 있으면 1만 번 뽑은 기다림이 모두 하한 이상·1.2배 이하이고 열 칸에 고르게(칸마다 9~11%) 퍼진다(하한이 기본 간격보다 큰 값과 작은 값)', () => {
    for (const hint of [{ retryAfterHeader: '3' }, { body: { pollHintMs: 200 } }] as const) {
      const floor = 'retryAfterHeader' in hint ? 3000 : 200;
      const bins = new Array<number>(10).fill(0);
      // 씨앗을 고정한 균등 난수(mulberry32). Math.random이면 칸마다 ±3.3표준편차를 우연히 벗어나 가끔 실패한다(CI 42528011764, 895 < 900)
      let state = 20261109;
      const random = () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      for (let i = 0; i < 10_000; i++) {
        const d = retryDelayMs({ ...hint, attempt: 0, random, nowMs: 0 });
        expect(d).toBeGreaterThanOrEqual(floor);
        expect(d).toBeLessThanOrEqual(floor * 1.2);
        bins[Math.min(9, Math.floor(((d - floor) / (floor * 0.2)) * 10))]!++;
      }
      for (const n of bins) {
        expect(n).toBeGreaterThanOrEqual(900);
        expect(n).toBeLessThanOrEqual(1100);
      }
    }
  });
});

describe('응답 읽기(새 맥락 리뷰 재현, BAS-210)', () => {
  it('[ASVS v5.0.0-15.3.6] 응답과 오류 본문은 공용 안전 파서로 읽어 __proto__·constructor 키가 든 JSON을 받지 않는다', async () => {
    const evil = (status: number, ct: string) => new Response('{"a":1,"__proto__":{"admin":true}}', { status, headers: { 'content-type': ct } });
    const { fn } = fakeFetch([evil(200, 'application/json'), evil(409, 'application/problem+json')]);
    const client = createApiClient({ fetch: fn, baseUrls, maxRetries: 0 });
    await expect(client.request(read, { params: { eventId: 'e' } })).rejects.toThrow(/쓸 수 없는 키/);
    const e = await client.request(read, { params: { eventId: 'e' } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).extensions).toEqual({});
  });

  it('구매 세션 프레즌스 숨김 요청의 keepalive를 fetch에 그대로 넘기고, 일반 요청에는 붙이지 않는다', async () => {
    const { fn, calls } = fakeFetch([ok(), ok()]);
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0 });
    await client.send(read, { params: { eventId: 'e' }, keepalive: true });
    await client.send(read, { params: { eventId: 'e' } });
    expect(calls[0]!.init.keepalive).toBe(true);
    expect(calls[1]!.init.keepalive).toBeUndefined();
    await expect(client.send(read, { params: { eventId: 'e' }, keepalive: 'yes' as unknown as boolean })).rejects.toThrow(TypeError);
  });
});

/** 503·409 problem+json. 머리와 본문 칸을 더할 수 있다 */
const busy = (headers: Record<string, string>, body: Record<string, unknown> = {}, status = 503, type = 'dependency-unavailable') =>
  new Response(JSON.stringify({ type: `https://peaket.example/problems/${type}`, title: '잠시 쓸 수 없습니다', status, ...body }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  });
/** 하한이 정확히 ms인 503(머리는 초 단위라 본문의 pollHintMs로 적는다). random이 0이면 기다림도 ms다 */
const busyMs = (ms: number, body: Record<string, unknown> = {}) => busy({ 'retry-after': '0' }, { pollHintMs: ms, ...body });
const inProgress = (headers: Record<string, string>) => busy(headers, {}, 409, 'idempotency-request-in-progress');

/** 요청의 끝을 기다리지 않고 지켜본다(기다리는 구현에서도 시험이 멈추지 않게) */
function watch(p: Promise<unknown>) {
  const seen: { state: 'pending' | 'ok' | 'failed'; value?: unknown; error?: unknown } = { state: 'pending' };
  p.then(
    (value) => Object.assign(seen, { state: 'ok', value }),
    (error: unknown) => Object.assign(seen, { state: 'failed', error }),
  );
  return seen;
}
/** 시계를 멈춘 채 이미 온 답만 끝까지 처리한다 */
const flush = async () => {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0);
};
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};
/** 정한 난수를 차례로 준다. 모자라면 시험이 틀린 것이라 던진다 */
const randoms = (...values: number[]) => () => {
  const v = values.shift();
  if (v === undefined) throw new Error('난수를 더 뽑았다');
  return v;
};
const at = { params: { eventId: 'e' } };

describe('자동 재시도 기다림의 합 10초(ADR-0515)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it.each([
    ['①', '초', { 'retry-after': '60' }, {}],
    // 기기 시계는 1970년이다. 같은 응답의 Date 머리와 견줘야 60초다
    ['②', 'HTTP 날짜', { 'retry-after': 'Tue, 22 Dec 2026 08:01:00 GMT', date: 'Tue, 22 Dec 2026 08:00:00 GMT' }, {}],
    ['③', '본문 retryAfterSeconds', { 'retry-after': '1' }, { retryAfterSeconds: 60 }],
  ])('FE-T4 LR-01 %s 503의 기다림이 10초를 넘으면(%s) 바로 그 오류를 던지고 다시 보내지 않는다', async (_n, _how, headers: Record<string, string>, body) => {
    const { fn } = fakeFetch([busy(headers, { traceId: 't-1', ...body }), ok()]);
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0, now: () => 0 });
    const seen = watch(client.request(read, at));
    await flush();
    expect(seen.state).toBe('failed');
    expect(seen.error).toBeInstanceOf(ApiError);
    expect(seen.error).toMatchObject({ status: 503, type: 'dependency-unavailable', traceId: 't-1', retryAfter: headers['retry-after'], date: headers.date ?? null, extensions: body });
    expect(vi.getTimerCount()).toBe(0);
    await pass(600_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('FE-T4 LR-01 ④ 10,001ms도 바로 던진다', async () => {
    const { fn } = fakeFetch([busyMs(10_001), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(read, at));
    await flush();
    expect(seen).toMatchObject({ state: 'failed', error: { status: 503 } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['⑤', '취소 신호를 넘긴 읽기', read],
    ['⑥', '취소 신호를 넘긴 롱 폴링', { ...read, kind: 'longpoll' }],
    ['⑦', '취소 신호를 넘긴 올리기', { ...hold, kind: 'upload' }],
  ] satisfies [string, string, Operation][])('FE-T4 LR-01 %s %s에도 상한을 쓴다', async (_n, _what, op) => {
    const { fn } = fakeFetch([busy({ 'retry-after': '60' }), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(op, { ...at, signal: new AbortController().signal }));
    await flush();
    expect(seen).toMatchObject({ state: 'failed', error: { status: 503, retryAfter: '60' } });
    await pass(600_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('FE-T4 LR-02 ① 정확히 10,000ms는 기다렸다가 하한에 맞춰 다시 보낸다', async () => {
    const { fn } = fakeFetch([busy({ 'retry-after': '10' }), ok({ a: 1 })]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(read, at));
    await pass(9_999);
    expect(seen.state).toBe('pending');
    expect(fn).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(seen).toEqual({ state: 'ok', value: { a: 1 } });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-02 ② 지터를 더한 실제 기다림으로 센다: 하한이 9초여도 9.9초면 기다리고 10.8초면 던진다', async () => {
    const short = fakeFetch([busy({ 'retry-after': '9' }), ok({ a: 1 })]);
    const waits = watch(createApiClient({ fetch: short.fn, baseUrls, random: () => 0.5 }).request(read, at));
    await pass(9_899);
    expect(short.fn).toHaveBeenCalledTimes(1);
    await pass(2);
    expect(waits).toEqual({ state: 'ok', value: { a: 1 } });

    const long = fakeFetch([busy({ 'retry-after': '9' }), ok()]);
    const throws = watch(createApiClient({ fetch: long.fn, baseUrls, random: () => 0.999 }).request(read, at));
    await flush();
    expect(throws).toMatchObject({ state: 'failed', error: { status: 503, retryAfter: '9' } });
    await pass(60_000);
    expect(long.fn).toHaveBeenCalledTimes(1);
  });

  it('FE-T4 LR-02 ③ 합이 10초 이하면 두 번까지 다시 보내고, 세 번째 실패는 던진다', async () => {
    const { fn } = fakeFetch([busy({ 'retry-after': '1' }), busy({ 'retry-after': '2' }), busy({ 'retry-after': '1' }, { traceId: 't-3' }), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(read, at));
    await pass(1_000);
    expect(fn).toHaveBeenCalledTimes(2);
    await pass(1_999);
    expect(fn).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(seen).toMatchObject({ state: 'failed', error: { status: 503, traceId: 't-3' } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('FE-T4 LR-03 ① 6초를 기다린 뒤 다음이 6초면 더 기다리지 않고 두 번째 오류를 던진다', async () => {
    const { fn } = fakeFetch([busy({ 'retry-after': '6' }, { traceId: 't-1' }), busy({ 'retry-after': '6' }, { traceId: 't-2' }), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(read, at));
    await pass(5_999);
    expect(fn).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(seen).toMatchObject({ state: 'failed', error: { status: 503, traceId: 't-2', retryAfter: '6' } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-03 ② 합이 정확히 10,000ms면 기다리고 10,001ms면 던진다', async () => {
    const exact = fakeFetch([busy({ 'retry-after': '6' }), busyMs(4_000), ok({ a: 1 })]);
    const waits = watch(createApiClient({ fetch: exact.fn, baseUrls, random: () => 0 }).request(read, at));
    await pass(6_000);
    await pass(3_999);
    expect(exact.fn).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(waits).toEqual({ state: 'ok', value: { a: 1 } });

    const over = fakeFetch([busy({ 'retry-after': '6' }), busyMs(4_001), ok()]);
    const throws = watch(createApiClient({ fetch: over.fn, baseUrls, random: () => 0 }).request(read, at));
    await pass(6_000);
    expect(throws).toMatchObject({ state: 'failed', error: { status: 503 } });
    await pass(60_000);
    expect(over.fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-03 ③ 앞에서 기다린 시간도 지터를 더해 센다: 5초 두 번이 5.5초와 5초면 던진다', async () => {
    const { fn } = fakeFetch([busy({ 'retry-after': '5' }), busy({ 'retry-after': '5' }), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: randoms(0.5, 0) }).request(read, at));
    await pass(5_501);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(seen).toMatchObject({ state: 'failed', error: { status: 503 } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-03 ④ 보내고 답을 받는 시간은 세지 않는다', async () => {
    const answers = [busy({ 'retry-after': '6' }), busy({ 'retry-after': '4' }), ok({ a: 1 })];
    const fn = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>((resolve) => setTimeout(() => resolve(answers.shift()!), 9_000)));
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(read, at));
    await pass(9_000 + 6_000);
    expect(fn).toHaveBeenCalledTimes(2);
    await pass(9_000 + 4_000);
    expect(fn).toHaveBeenCalledTimes(3);
    await pass(9_000);
    expect(seen).toEqual({ state: 'ok', value: { a: 1 } });
  });

  it('FE-T4 LR-04 ① 409 idempotency-request-in-progress도 10초를 넘으면 바로 던진다', async () => {
    const { fn } = fakeFetch([inProgress({ 'retry-after': '60' }), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(hold, { ...at, body: { seats: ['A-1'] } }));
    await flush();
    expect(seen).toMatchObject({ state: 'failed', error: { status: 409, type: 'idempotency-request-in-progress', retryAfter: '60' } });
    await pass(600_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('FE-T4 LR-04 ② 409와 503의 기다림을 한 합으로 센다', async () => {
    const { fn } = fakeFetch([inProgress({ 'retry-after': '6' }), busy({ 'retry-after': '6' }), ok()]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(hold, { ...at, body: { seats: ['A-1'] } }));
    await pass(6_000);
    expect(seen).toMatchObject({ state: 'failed', error: { status: 503 } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-04 ③ 합이 10초인 멱등 쓰기는 세 번 모두 같은 키와 같은 본문으로 보낸다', async () => {
    const { fn, calls } = fakeFetch([inProgress({ 'retry-after': '5' }), busy({ 'retry-after': '5' }), ok({ holdId: 'h' })]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(hold, { ...at, body: { seats: ['A-1'] } }));
    await pass(5_000);
    await pass(5_000);
    expect(seen).toEqual({ state: 'ok', value: { holdId: 'h' } });
    const keys = calls.map((c) => c.init.headers.get('idempotency-key'));
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys).size).toBe(1);
    expect(calls.map((c) => c.init.body)).toEqual(Array(3).fill('{"seats":["A-1"]}'));
  });

  it('FE-T4 LR-04 ④ 멱등 쓰기는 연결이 끊긴 뒤에도 같은 키와 같은 본문으로 다시 보낸다(서버가 이미 처리했을 수 있다)', async () => {
    const { fn, calls } = fakeFetch([new TypeError('끊김'), busy({ 'retry-after': '1' }), ok({ holdId: 'h' })]);
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: randoms(1, 0) }).request(hold, { ...at, body: { seats: ['A-1'] } }));
    await pass(500);
    expect(fn).toHaveBeenCalledTimes(2);
    await pass(1_000);
    expect(seen).toEqual({ state: 'ok', value: { holdId: 'h' } });
    const keys = calls.map((c) => c.init.headers.get('idempotency-key'));
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys).size).toBe(1);
    expect(calls.map((c) => c.init.body)).toEqual(Array(3).fill('{"seats":["A-1"]}'));
  });

  it('FE-T4 LR-05 ① 네트워크 오류로 기다린 시간도 합에 든다(500ms 뒤 9,500ms는 기다리고 9,501ms는 던진다)', async () => {
    const exact = fakeFetch([new TypeError('끊김'), busyMs(9_500), ok({ a: 1 })]);
    const waits = watch(createApiClient({ fetch: exact.fn, baseUrls, random: randoms(1, 0) }).request(read, at));
    await pass(500);
    expect(exact.fn).toHaveBeenCalledTimes(2);
    await pass(9_500);
    expect(waits).toEqual({ state: 'ok', value: { a: 1 } });

    const over = fakeFetch([new TypeError('끊김'), busyMs(9_501), ok()]);
    const throws = watch(createApiClient({ fetch: over.fn, baseUrls, random: randoms(1, 0) }).request(read, at));
    await pass(500);
    expect(throws).toMatchObject({ state: 'failed', error: { status: 503 } });
    await pass(60_000);
    expect(over.fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-05 ② 시간 초과는 두 번 다시 보내고, 답을 기다린 10초는 합에 들지 않는다', async () => {
    const fn = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))));
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 1 }).request(read, at));
    await pass(10_000 + 500);
    expect(fn).toHaveBeenCalledTimes(2);
    await pass(10_000 + 1_000);
    expect(fn).toHaveBeenCalledTimes(3);
    await pass(10_000);
    expect(seen).toMatchObject({ state: 'failed', error: { name: 'TimeoutError' } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('FE-T4 LR-05 ④ 503으로 기다린 뒤의 네트워크 오류도 합이 10,000ms면 다시 보내고, 넘으면 그 네트워크 오류를 바로 던진다', async () => {
    // 두 번째 다시 보내기의 짧은 기다림은 난수 1에서 1,000ms다
    const exact = fakeFetch([busyMs(9_000), new TypeError('끊김'), ok({ a: 1 })]);
    const waits = watch(createApiClient({ fetch: exact.fn, baseUrls, random: randoms(0, 1) }).request(read, at));
    await pass(9_000);
    await pass(999);
    expect(exact.fn).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(waits).toEqual({ state: 'ok', value: { a: 1 } });

    const cut = new TypeError('끊김');
    const over = fakeFetch([busyMs(9_001), cut, ok()]);
    const throws = watch(createApiClient({ fetch: over.fn, baseUrls, random: randoms(0, 1) }).request(read, at));
    await pass(9_001);
    expect(throws.state).toBe('failed');
    expect(throws.error).toBe(cut);
    expect(vi.getTimerCount()).toBe(0);
    await pass(60_000);
    expect(over.fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-05 ⑤ 503으로 9.5초를 기다린 뒤의 시간 초과는 1초를 더 기다리지 않고 바로 던진다', async () => {
    const fn = vi.fn((_url: string, init: RequestInit) =>
      fn.mock.calls.length === 1 ? Promise.resolve(busyMs(9_500)) : new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: randoms(0, 1) }).request(read, at));
    await pass(9_500 + 9_999);
    expect(seen.state).toBe('pending');
    await pass(1);
    expect(seen).toMatchObject({ state: 'failed', error: { name: 'TimeoutError' } });
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('FE-T4 LR-06 ① 같은 클라이언트의 요청끼리는 따로 센다(함께 도는 요청과 뒤이은 요청)', async () => {
    const first = new Set<string>();
    const fn = vi.fn(async (url: string, _init: RequestInit) => {
      if (first.has(url)) return ok({ url });
      first.add(url);
      return busy({ 'retry-after': '6' });
    });
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0 });
    const url = (id: string) => `https://api.peaket.example/v1/events/${id}`;
    const a = watch(client.request(read, { params: { eventId: 'a' } }));
    await pass(3_000);
    const b = watch(client.request(read, { params: { eventId: 'b' } }));
    await pass(3_000);
    expect(a).toEqual({ state: 'ok', value: { url: url('a') } });
    await pass(3_000);
    expect(b).toEqual({ state: 'ok', value: { url: url('b') } });
    const c = watch(client.request(read, { params: { eventId: 'c' } }));
    await pass(6_000);
    expect(c).toEqual({ state: 'ok', value: { url: url('c') } });
  });

  it('FE-T4 LR-06 ② 던질 때는 재시도 예산(분당 60회)을 쓰지 않고, 다시 보낼 때만 쓴다', async () => {
    let answer = () => busy({ 'retry-after': '60' });
    const fn = vi.fn(async (_url: string, _init: RequestInit) => answer());
    // 예산의 시계를 멈춰 1분이 지나 예산이 다시 차는 일을 막는다
    const client = createApiClient({ fetch: fn, baseUrls, random: () => 0, now: () => 0 });
    const thrown = Array.from({ length: 60 }, () => watch(client.request(read, at)));
    await flush();
    expect(thrown.map((x) => x.state)).toEqual(Array(60).fill('failed'));
    expect(fn).toHaveBeenCalledTimes(60);

    answer = () => busy({ 'retry-after': '0' });
    fn.mockClear();
    const retried = Array.from({ length: 30 }, () => watch(client.request(read, at)));
    await pass(1);
    expect(retried.map((x) => x.state)).toEqual(Array(30).fill('failed'));
    expect(fn).toHaveBeenCalledTimes(30 * 3);

    fn.mockClear();
    const spent = watch(client.request(read, at));
    await pass(1);
    expect(spent.state).toBe('failed');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('FE-T4 LR-06 ③ 네트워크 오류를 바로 던질 때도 재시도 예산을 쓰지 않는다', async () => {
    let answer: (n: number) => Response = (n) => {
      if (n === 1) return busyMs(9_500);
      throw new TypeError('끊김');
    };
    const sent = new Map<string, number>();
    const fn = vi.fn(async (url: string, _init: RequestInit) => {
      sent.set(url, (sent.get(url) ?? 0) + 1);
      return answer(sent.get(url)!);
    });
    // 503 하나에 난수 하나씩 먼저 뽑으므로 앞 서른은 0, 뒤 서른(네트워크 오류)은 1이다
    let drawn = 0;
    const client = createApiClient({ fetch: fn, baseUrls, random: () => (drawn++ < 30 ? 0 : drawn <= 60 ? 1 : 0), now: () => 0 });
    const send = (id: string) => watch(client.request(read, { params: { eventId: id } }));
    const first = Array.from({ length: 30 }, (_, i) => send(`a${i}`));
    await pass(9_500);
    expect(first.map((x) => x.state)).toEqual(Array(30).fill('failed'));
    expect(fn).toHaveBeenCalledTimes(60);

    // 예산 60회 가운데 503 뒤의 다시 보내기 서른 번만 썼다. 남은 서른 번을 다 쓰고 나면 더 보내지 않는다
    answer = () => busy({ 'retry-after': '0' });
    fn.mockClear();
    const rest = Array.from({ length: 15 }, (_, i) => send(`b${i}`));
    await pass(1);
    expect(rest.map((x) => x.state)).toEqual(Array(15).fill('failed'));
    expect(fn).toHaveBeenCalledTimes(15 * 3);
    fn.mockClear();
    send('c');
    await pass(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('FE-T4 LR-07 ① 첫 번째와 두 번째 기다림 모두, 화면을 떠나면 바로 끝나고 다시 보내지 않는다', async () => {
    for (const waited of [0, 4_000]) {
      const { fn } = fakeFetch([...(waited ? [busy({ 'retry-after': '4' })] : []), busy({ 'retry-after': '5' }), ok()]);
      const leave = new AbortController();
      const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 0 }).request(read, { ...at, signal: leave.signal }));
      await pass(waited + 2_000);
      expect(seen.state).toBe('pending');
      const sent = fn.mock.calls.length;
      const reason = new DOMException('떠남', 'AbortError');
      leave.abort(reason);
      await flush();
      expect(seen.state).toBe('failed');
      expect(seen.error).toBe(reason);
      expect(vi.getTimerCount()).toBe(0);
      await pass(60_000);
      expect(fn).toHaveBeenCalledTimes(sent);
    }
  });

  it('FE-T4 LR-07 ② 연결이 끊겨 기다리는 중에 화면을 떠나도 바로 끝나고 다시 보내지 않는다', async () => {
    const { fn } = fakeFetch([new TypeError('끊김'), ok()]);
    const leave = new AbortController();
    const seen = watch(createApiClient({ fetch: fn, baseUrls, random: () => 1 }).request(read, { ...at, signal: leave.signal }));
    await pass(200);
    expect(seen.state).toBe('pending');
    const reason = new DOMException('떠남', 'AbortError');
    leave.abort(reason);
    await flush();
    expect(seen.state).toBe('failed');
    expect(seen.error).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
    await pass(60_000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('내려받기 진행률', () => {
  const file = (headers: Record<string, string>) =>
    new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3)); c.enqueue(new Uint8Array(2)); c.close(); } }), { headers: { 'content-type': 'application/pdf', ...headers } });
  const download = async (headers: Record<string, string>) => {
    const seen: { received: number; total: number | null }[] = [];
    const client = createApiClient({ fetch: async () => file(headers), baseUrls: { api: 'https://api.test' } });
    const { data } = await client.send<Blob>({ method: 'GET', path: '/v1/file', host: 'api', kind: 'read' }, { onProgress: (p) => seen.push(p) });
    return { seen, size: data.size, type: data.type };
  };

  it('J-T26-progress ① 받은 만큼과 전체 크기를 알리고, 내용과 형식은 그대로 넘긴다', async () => {
    expect(await download({ 'content-length': '5' })).toEqual({ seen: [{ received: 3, total: 5 }, { received: 5, total: 5 }], size: 5, type: 'application/pdf' });
  });

  it('J-T26-progress ② 크기를 모르거나 받은 것이 알려 준 크기를 넘으면 전체를 모른다고 한다', async () => {
    expect((await download({})).seen.map((p) => p.total)).toEqual([null, null]);
    expect((await download({ 'content-length': '4' })).seen.map((p) => p.total)).toEqual([4, null]);
  });
});
