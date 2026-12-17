// 일일 대사 온세일 일정 어댑터(P-T32, ADR-0476, docs/features/payment.md §8, POL-028, FR-047).
// 실제 공용 HTTP 클라이언트(createExternalHttpClient)에 fetch 대역과 fakeClock을 꽂아 요청 주소·쿼리·내부 토큰·응답 꼴·1분 캐시·실패 전파를 본다.
// 응답 꼴은 core-svc GET /internal/v1/events/onsale-opens({ items: [{ eventId, opensAt(ISO), scale }] })의 실제 모양이다.
// 창 판정은 공용 @peaket/onsale-window의 onsaleWindowAt을 그대로 쓰는지 경계에서 확인한다(전수 시험은 그 패키지에 있다).
// 기준 트리: http-core-onsale-calendar.ts가 없어 이 파일이 모듈 없음으로 실패한다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { HttpCoreOnsaleCalendar } from '../src/modules/payment/adapters/http-core-onsale-calendar.js';

/** 2026-12-05 11:00 UTC(KST와 무관한 절대 시각). 대사는 KST 기준이지만 어댑터의 창 판정은 절대 시각의 차이만 본다 */
const T = Date.parse('2026-12-05T11:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const BASE = 'http://core.internal:8080';
const A = '0194f120-0000-7000-8000-00000000000a';
const B = '0194f120-0000-7000-8000-00000000000b';
const C = '0194f120-0000-7000-8000-00000000000c';

const iso = (ms: number): string => new Date(ms).toISOString();
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface SeenRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

function capturingFetch(respond: () => Response): { fetchImpl: typeof fetch; seen: SeenRequest[] } {
  const seen: SeenRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    seen.push({ url: String(input), method: init?.method ?? 'GET', headers });
    return respond();
  };
  return { fetchImpl, seen };
}

function harness(respond: () => Response, o: { readonly internalToken?: string } = {}) {
  const { fetchImpl, seen } = capturingFetch(respond);
  const calendar = new HttpCoreOnsaleCalendar({
    baseUrl: BASE,
    ...(o.internalToken === undefined ? {} : { internalToken: o.internalToken }),
    clock: fakeClock({ now: T, monotonic: 0 }),
    fetchImpl,
  });
  return { calendar, seen };
}

function harnessFrom(answers: ReadonlyArray<() => Response>) {
  const queue = [...answers];
  return harness(() => {
    const next = queue.shift();
    if (next === undefined) throw new Error('fetch 대역 호출이 예상보다 많다');
    return next();
  });
}

const largeAt = (ms: number) => ({ eventId: A, opensAt: iso(ms), scale: 'LARGE' });

describe('P-T32 core-svc 온세일 일정 어댑터', () => {
  test('P-T32_어댑터는 core-svc GET /internal/v1/events/onsale-opens?from&to로 지금 앞뒤 2시간을 ISO로 묻고 내부 토큰을 싣는다', async () => {
    const withToken = harness(() => json({ items: [] }), { internalToken: 'tok-onsale' });
    await expect(withToken.calendar.active(T)).resolves.toBe(false);
    expect(withToken.seen).toHaveLength(1);
    const seen = withToken.seen[0]!;
    const url = new URL(seen.url);
    expect(`${url.origin}${url.pathname}`).toBe('http://core.internal:8080/internal/v1/events/onsale-opens');
    expect(url.searchParams.get('from')).toBe(new Date(T - 2 * HOUR).toISOString());
    expect(url.searchParams.get('to')).toBe(new Date(T + 2 * HOUR).toISOString());
    expect(seen.method).toBe('GET');
    expect(seen.headers['x-peaket-internal-token']).toBe('tok-onsale');

    const withoutToken = harness(() => json({ items: [] }));
    await expect(withoutToken.calendar.active(T)).resolves.toBe(false);
    expect(withoutToken.seen).toHaveLength(1);
    expect(withoutToken.seen[0]!.headers['x-peaket-internal-token']).toBeUndefined();

    const emptyToken = harness(() => json({ items: [] }), { internalToken: '' });
    await expect(emptyToken.calendar.active(T)).resolves.toBe(false);
    expect(emptyToken.seen).toHaveLength(1);
    expect(emptyToken.seen[0]!.headers['x-peaket-internal-token']).toBeUndefined();
  });

  test('P-T32_어댑터는 LARGE·MEDIUM 오픈의 [T−10분, T+60분) 안에서만 활성이고 경계 밖에서는 비활성이다', async () => {
    for (const scale of ['LARGE', 'MEDIUM'] as const) {
      const { calendar } = harness(() => json({ items: [{ eventId: A, opensAt: iso(T), scale }] }));
      expect(await calendar.active(T - 10 * MIN), `${scale} T-10분`).toBe(true);
      expect(await calendar.active(T), `${scale} T`).toBe(true);
      expect(await calendar.active(T + 60 * MIN - 1), `${scale} T+60분-1ms`).toBe(true);
      expect(await calendar.active(T - 10 * MIN - 1), `${scale} T-10분-1ms`).toBe(false);
      expect(await calendar.active(T + 60 * MIN), `${scale} T+60분`).toBe(false);
    }
  });

  test('P-T32_어댑터는 SMALL·scale null 오픈에서는 활성으로 보지 않는다', async () => {
    const onlySmall = harness(() =>
      json({
        items: [
          { eventId: A, opensAt: iso(T), scale: 'SMALL' },
          { eventId: B, opensAt: iso(T), scale: null },
        ],
      }),
    );
    await expect(onlySmall.calendar.active(T)).resolves.toBe(false);

    const mixed = harness(() =>
      json({
        items: [
          { eventId: A, opensAt: iso(T), scale: 'SMALL' },
          { eventId: B, opensAt: iso(T), scale: null },
          { eventId: C, opensAt: iso(T), scale: 'LARGE' },
        ],
      }),
    );
    await expect(mixed.calendar.active(T)).resolves.toBe(true);
  });

  test('P-T32_어댑터는 200이 아니거나 꼴이 틀린 응답이면 던진다', async () => {
    const rejects = async (respond: () => Response, message: string) => {
      const { calendar } = harness(respond);
      await expect(calendar.active(T)).rejects.toThrow(message);
    };
    await rejects(() => json({ type: 'dependency-unavailable' }, 503), 'onsale-opens-http-503');
    await rejects(() => json({ type: 'invalid-query' }, 400), 'onsale-opens-http-400');
    await rejects(() => new Response('not json', { status: 200, headers: { 'content-type': 'text/plain' } }), 'onsale-opens-response');

    const badBodies: unknown[] = [
      {},
      { items: {} },
      { items: [{ eventId: '', opensAt: iso(T), scale: 'LARGE' }] },
      { items: [{ eventId: A, opensAt: '내일 11시', scale: 'LARGE' }] },
      // 정규식은 맞지만 Date.parse가 유한하지 않다
      { items: [{ eventId: A, opensAt: '2026-13-40T99:99:99Z', scale: 'LARGE' }] },
      // Date.parse는 유한하지만 ISO 순간 정규식(Z)이 아니다
      { items: [{ eventId: A, opensAt: '2026-12-05T11:00:00+09:00', scale: 'LARGE' }] },
      { items: [{ eventId: A, scale: 'LARGE' }] },
      { items: [{ eventId: A, opensAt: iso(T), scale: 'HUGE' }] },
      { items: [{ eventId: A, opensAt: iso(T) }] },
      // 비객체 항목
      { items: [null] },
      { items: ['x'] },
      // 첫 항목은 유효하고 둘째 항목이 틀리다
      { items: [{ eventId: A, opensAt: iso(T), scale: 'LARGE' }, { eventId: B, opensAt: '2026-12-05T11:00:00+09:00', scale: 'LARGE' }] },
    ];
    for (const body of badBodies) await rejects(() => json(body), 'onsale-opens-response');
  });

  test('P-T32_어댑터는 성공한 일정을 1분 동안 다시 묻지 않고 1분이 지나거나 시계가 뒤로 가면 다시 묻는다', async () => {
    const { calendar, seen } = harness(() => json({ items: [largeAt(T)] }));

    await expect(calendar.active(T)).resolves.toBe(true);
    expect(seen).toHaveLength(1);

    await expect(calendar.active(T), '같은 시각은 캐시를 다시 쓴다').resolves.toBe(true);
    expect(seen).toHaveLength(1);

    await expect(calendar.active(T + MIN - 1)).resolves.toBe(true);
    expect(seen).toHaveLength(1);

    await expect(calendar.active(T + MIN)).resolves.toBe(true);
    expect(seen).toHaveLength(2);
    const refreshed = new URL(seen[1]!.url);
    expect(refreshed.searchParams.get('from')).toBe(new Date(T + MIN - 2 * HOUR).toISOString());
    expect(refreshed.searchParams.get('to')).toBe(new Date(T + MIN + 2 * HOUR).toISOString());

    await expect(calendar.active(T + MIN - 1)).resolves.toBe(true);
    expect(seen).toHaveLength(3);
    const backwards = new URL(seen[2]!.url);
    expect(backwards.searchParams.get('from')).toBe(new Date(T + MIN - 1 - 2 * HOUR).toISOString());
    expect(backwards.searchParams.get('to')).toBe(new Date(T + MIN - 1 + 2 * HOUR).toISOString());
  });

  test('P-T32_어댑터는 읽기 실패를 던지고 다음 부름에서 다시 읽으며 마지막 일정으로 대신하지 않는다', async () => {
    // ⑴ 첫 fetch가 503이면 던지고, 다음 부름이 다시 읽어 성공하면 판정한다
    const first = harnessFrom([() => json({ type: 'dependency-unavailable' }, 503), () => json({ items: [largeAt(T)] })]);
    await expect(first.calendar.active(T)).rejects.toThrow('onsale-opens-http-503');
    expect(first.seen).toHaveLength(1);
    await expect(first.calendar.active(T)).resolves.toBe(true);
    expect(first.seen).toHaveLength(2);

    // ⑵ 앞서 성공한 뒤 1분이 지나 다시 읽다 503이면 낡은 일정으로 참을 돌려주지 않고 던지며, 다음 부름이 다시 읽는다
    const second = harnessFrom([() => json({ items: [largeAt(T)] }), () => json({ type: 'dependency-unavailable' }, 503), () => json({ items: [largeAt(T + MIN)] })]);
    await expect(second.calendar.active(T)).resolves.toBe(true);
    expect(second.seen).toHaveLength(1);
    await expect(second.calendar.active(T + MIN)).rejects.toThrow('onsale-opens-http-503');
    expect(second.seen).toHaveLength(2);
    await expect(second.calendar.active(T + MIN)).resolves.toBe(true);
    expect(second.seen).toHaveLength(3);

    // 다시 읽기를 시작할 때 캐시를 비운다: 실패 뒤 이전 캐시 시각 기준 1분 안으로 돌아가도 다시 읽는다
    const third = harnessFrom([
      () => json({ items: [largeAt(T)] }),
      () => json({ type: 'dependency-unavailable' }, 503),
      () => json({ items: [{ eventId: B, opensAt: iso(T), scale: 'SMALL' }] }),
    ]);
    await expect(third.calendar.active(T)).resolves.toBe(true);
    await expect(third.calendar.active(T + MIN)).rejects.toThrow('onsale-opens-http-503');
    await expect(third.calendar.active(T + MIN - 1)).resolves.toBe(false);
    expect(third.seen).toHaveLength(3);

    // fetch가 던진 예외도 삼키지 않고 그대로 전파하며 다음 부름에서 다시 읽는다
    const networkFirst = harnessFrom([
      () => {
        throw new Error('connection-refused');
      },
      () => json({ items: [largeAt(T)] }),
    ]);
    await expect(networkFirst.calendar.active(T)).rejects.toThrow('connection-refused');
    expect(networkFirst.seen).toHaveLength(1);
    await expect(networkFirst.calendar.active(T)).resolves.toBe(true);
    expect(networkFirst.seen).toHaveLength(2);

    const networkAfterSuccess = harnessFrom([
      () => json({ items: [largeAt(T)] }),
      () => {
        throw new Error('connection-refused');
      },
      () => json({ items: [largeAt(T + MIN)] }),
    ]);
    await expect(networkAfterSuccess.calendar.active(T)).resolves.toBe(true);
    await expect(networkAfterSuccess.calendar.active(T + MIN)).rejects.toThrow('connection-refused');
    await expect(networkAfterSuccess.calendar.active(T + MIN)).resolves.toBe(true);
    expect(networkAfterSuccess.seen).toHaveLength(3);
  });
});
