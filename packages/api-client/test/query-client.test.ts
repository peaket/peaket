// 서버 값 캐시의 기본값(docs/frontend.md §3.1.1, ADR-0600). 가짜는 네트워크(fetch)와 시계뿐이고 api-client 실행부와 TanStack Query는 진짜다.
import { QueryObserver, focusManager, onlineManager, type QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { OPERATIONS, createApiClient } from '../src';
import { getGetEventReviewSummaryQueryKey, getListEventReviewsQueryKey } from '../src/gen/endpoints/reviews/reviews';
import { getGetPartnerSellerProfileQueryKey } from '../src/gen/endpoints/partner/partner';
import { FRESHNESS, apiKey, clearQueryCache, createQueryClient, isOutcomeUnknown, lateSource, pollEvery, writeIntent } from '../src/query';

const NOW = Date.parse('2026-12-25T09:00:00Z');
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', ...headers } });

/** 답을 차례로 주는 서버와, 그 서버를 부르는 질의. 마지막 답은 되풀이한다 */
function sellerProfile(...answers: (() => Response)[]) {
  let sent = 0;
  const api = createApiClient({
    baseUrls: { 'partner-api': 'https://partner-api.peaket.example' },
    random: () => 0.5,
    fetch: async (_, init) => {
      init.signal?.throwIfAborted();
      const answer = answers[Math.min(sent, answers.length - 1)]!;
      sent += 1;
      return answer();
    },
  });
  const options = {
    queryKey: apiKey('/v1/partner/seller-profile'),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.request<{ name: string }>(OPERATIONS.getPartnerSellerProfile, { signal }),
  };
  return { options, sent: () => sent };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  client = createQueryClient();
  client.mount();
});
afterEach(() => {
  client.unmount();
  client.clear();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

const watch = <T>(options: ConstructorParameters<typeof QueryObserver<T>>[1]) => {
  const observer = new QueryObserver<T>(client, options);
  return { observer, stop: observer.subscribe(() => {}) };
};
const comeBack = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settle();
};

describe('요청 수', () => {
  test('FE-T50 ① 같은 값을 두 화면이 읽어도 요청은 1번이고, 30초 안에 다시 연 화면은 묻지 않는다', async () => {
    const api = sellerProfile(() => json(200, { name: '해오름' }));
    const first = watch(api.options);
    const second = watch(api.options);
    await settle();
    expect(first.observer.getCurrentResult().data).toEqual({ name: '해오름' });
    expect(second.observer.getCurrentResult().data).toEqual({ name: '해오름' });
    expect(api.sent()).toBe(1);

    vi.setSystemTime(NOW + 29_000);
    watch(api.options);
    await settle();
    expect(api.sent()).toBe(1);
    vi.setSystemTime(NOW + 31_000);
    watch(api.options);
    await settle();
    expect(api.sent()).toBe(2);
  });

  test('FE-T50 ② 쓰기 뒤 무효화하면 보고 있는 값만 한 번 다시 받는다', async () => {
    const api = sellerProfile(() => json(200, { name: '앞' }), () => json(200, { name: '뒤' }));
    const { observer } = watch(api.options);
    await settle();
    await client.invalidateQueries({ queryKey: api.options.queryKey });
    expect(observer.getCurrentResult().data).toEqual({ name: '뒤' });
    expect(api.sent()).toBe(2);
  });
});

describe('다시 보내기는 api-client 한 곳만 한다', () => {
  test('FE-T50 ③ Retry-After가 붙은 503은 api-client가 정한 3번(처음 + 2번)만 나가고 캐시가 더 보내지 않는다', async () => {
    const api = sellerProfile(() => json(503, { type: 'https://peaket.example/problems/busy', status: 503 }, { 'retry-after': '1' }));
    const { observer } = watch(api.options);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.sent()).toBe(3);
    expect(observer.getCurrentResult().error).toMatchObject({ status: 503, type: 'busy' });
  });

  test.each([400, 403, 404, 409, 422])('FE-T50 ④ %i는 한 번만 보내고, 창을 오가거나 다시 연결돼도 저절로 묻지 않는다', async (status) => {
    const api = sellerProfile(() => json(status, { type: 'https://peaket.example/problems/no', status }));
    const { observer } = watch(api.options);
    await vi.advanceTimersByTimeAsync(60_000);
    await comeBack();
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await settle();
    expect(api.sent()).toBe(1);
    expect(observer.getCurrentResult().error).toMatchObject({ status, type: 'no' });
  });

  test('FE-T50 ⑤ 서버가 30초 뒤에 오라고 하면 그 안에는 창을 오가도, 화면을 다시 열어도 묻지 않고, 지나면 묻는다', async () => {
    const busy = () => json(503, { type: 'https://peaket.example/problems/busy', status: 503 }, { 'retry-after': '30' });
    const api = sellerProfile(busy, () => json(200, { name: '해오름' }));
    const { observer, stop } = watch(api.options);
    await settle();
    expect(observer.getCurrentResult().status).toBe('error');
    await vi.advanceTimersByTimeAsync(29_000);
    await comeBack();
    stop();
    const reopened = watch(api.options);
    await settle();
    expect(api.sent()).toBe(1);

    await vi.advanceTimersByTimeAsync(1_000);
    await comeBack();
    expect(api.sent()).toBe(2);
    expect(reopened.observer.getCurrentResult().data).toEqual({ name: '해오름' });
  });

  test('FE-T50 ⑥ 기다리라는 동안에도 사람이 누른 다시 시도는 나간다', async () => {
    const api = sellerProfile(() => json(503, { status: 503 }, { 'retry-after': '30' }), () => json(200, { name: '해오름' }));
    const { observer } = watch(api.options);
    await settle();
    await observer.refetch();
    expect(api.sent()).toBe(2);
  });
});

describe('창 초점', () => {
  test('FE-T50 ⑦ 내 자료는 30초가 지났을 때만 돌아오면 다시 받고, 공개 자료는 받지 않는다', async () => {
    const account = sellerProfile(() => json(200, { name: '회사' }));
    const publicRead = sellerProfile(() => json(200, { name: '공개' }));
    watch(account.options);
    watch({ ...publicRead.options, queryKey: ['공개'], ...FRESHNESS.publicContent });
    await settle();
    await comeBack();
    expect(account.sent()).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    await comeBack();
    expect(account.sent()).toBe(2);
    expect(publicRead.sent()).toBe(1);
  });
});

describe('주기 조회', () => {
  const queryWith = (over: Record<string, unknown>, hash = 'h') => ({
    queryHash: hash,
    state: { status: 'success', error: null, errorUpdatedAt: 0, dataUpdateCount: 1, errorUpdateCount: 0, ...over },
  });

  test('FE-T50 ⑧ 주기는 ±20% 안에 흩어지고, 같은 답을 들고 있는 동안에는 다시 그려도 바뀌지 않는다', () => {
    const waits = Array.from({ length: 200 }, (_, i) => pollEvery(60_000)(queryWith({ dataUpdateCount: i })));
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(48_000);
    expect(Math.max(...waits)).toBeLessThanOrEqual(72_000);
    // 200번이 고르게 퍼지면 양 끝 4분의 1이 비지 않는다
    expect(waits.filter((ms) => ms < 54_000).length).toBeGreaterThan(20);
    expect(waits.filter((ms) => ms > 66_000).length).toBeGreaterThan(20);
    expect(pollEvery(60_000)(queryWith({}))).toBe(pollEvery(60_000)(queryWith({})));
  });

  test('FE-T50 ⑨ 서버가 준 Retry-After가 주기보다 길면 그보다 이르게 묻지 않는다', () => {
    const wait = pollEvery(10_000)(queryWith({ status: 'error', error: { status: 503, retryAfter: '120', date: null }, errorUpdatedAt: NOW }));
    expect(wait).toBeGreaterThanOrEqual(120_000);
    expect(wait).toBeLessThanOrEqual(144_000);
  });
});

describe('캐시 비우기', () => {
  test('FE-T50 ⑩ 비우면 그리던 화면의 값도 사라지고, 가던 요청의 늦은 답이 되살아나지 않는다', async () => {
    let answer!: (r: Response) => void;
    const slow = new Promise<Response>((resolve) => (answer = resolve));
    const { observer } = watch({ queryKey: ['내 것'], queryFn: async () => (await slow).json() as Promise<unknown> });
    const done = watch({ queryKey: ['받은 것'], queryFn: async () => '앞 사람' });
    await settle();
    expect(done.observer.getCurrentResult().data).toBe('앞 사람');

    clearQueryCache(client);
    expect(done.observer.getCurrentResult().data).toBeUndefined();
    answer(json(200, '앞 사람'));
    await settle();
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(client.getQueryCache().getAll()).toEqual([]);
  });

  test('FE-T50 ⑪ 늦게 듣는 화면(lateSource)은 비운 뒤 새로 물어 이어 보인다', async () => {
    const answers = ['앞 사람', '뒷사람'];
    const source = lateSource(client, { queryKey: ['내 것'], queryFn: async () => answers.shift() });
    const seen: unknown[] = [];
    const stop = source((read) => seen.push(read));
    await settle();
    clearQueryCache(client);
    await settle();
    expect(seen.at(-1)).toEqual({ status: 'ready', data: '뒷사람' });
    // 받는 중을 여러 번 알리는 것은 상관없다. 앞 사람의 값에서 뒷사람의 값으로 바로 넘어가지 않고 사이에 비워야 한다
    const statuses = seen.map((read) => (read as { status: string }).status).filter((status, i, all) => status !== all[i - 1]);
    expect(statuses).toEqual(['loading', 'ready', 'loading', 'ready']);
    stop();
  });
});

describe('질의 키와 쓰기', () => {
  test('FE-T50 ⑫ apiKey는 생성된 키와 같은 모양이라 둘 중 무엇으로 읽고 무효화해도 같은 질의다', () => {
    expect(apiKey('/v1/partner/seller-profile')).toEqual(getGetPartnerSellerProfileQueryKey());
    expect(apiKey('/v1/events/{eventId}/review-summary', { params: { eventId: 'e1' } })).toEqual(getGetEventReviewSummaryQueryKey('e1'));
    expect(apiKey('/v1/events/{eventId}/reviews', { params: { eventId: 'e1' }, query: { sort: 'LATEST', limit: 10 } })).toEqual(getListEventReviewsQueryKey('e1', { sort: 'LATEST', limit: 10 }));
  });

  test('FE-T50 ⑬ 계정이나 언어가 다르면 다른 질의이고, 경로만으로 함께 무효화된다', async () => {
    const keyFor = (account: string) => apiKey('/v1/partner/seller-profile', { audience: { account } });
    client.setQueryData(keyFor('a'), 1);
    expect(client.getQueryData(keyFor('b'))).toBeUndefined();
    await client.invalidateQueries({ queryKey: apiKey('/v1/partner/seller-profile') });
    expect(client.getQueryState(keyFor('a'))?.isInvalidated).toBe(true);
  });

  test('FE-T50 ⑭ 답을 듣지 못한 쓰기를 같은 본문으로 다시 보내면 처음 멱등 키이고, 본문이 바뀌면 새 키다', () => {
    const first = writeIntent({ rating: 5 });
    expect(writeIntent({ rating: 5 }, first).idempotencyKey).toBe(first.idempotencyKey);
    expect(writeIntent({ rating: 4 }, first).idempotencyKey).not.toBe(first.idempotencyKey);
    expect([new TypeError('Failed to fetch'), { status: 500 }, { status: 409, type: 'idempotency-request-in-progress' }].map(isOutcomeUnknown)).toEqual([true, true, true]);
    expect([{ status: 409, type: 'review-already-written' }, { status: 422 }].map(isOutcomeUnknown)).toEqual([false, false]);
  });

  test('FE-T50 ⑮ 쓰기는 저절로 다시 보내지 않고, 끝나면 본문을 캐시에 남기지 않는다', async () => {
    let sent = 0;
    const observer = client.getMutationCache().build(client, {
      ...client.defaultMutationOptions(),
      mutationFn: async (_: { password: string }) => {
        sent += 1;
        throw new TypeError('Failed to fetch');
      },
    });
    onlineManager.setOnline(false);
    await expect(observer.execute({ password: 'test-only' })).rejects.toThrow('Failed to fetch');
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toBe(1);
    expect(client.getMutationCache().getAll()).toEqual([]);
  });
});
