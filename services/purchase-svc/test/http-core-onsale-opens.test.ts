// R-T53 ⑨ core-svc 온세일 오픈 일정 어댑터(ADR-0404, core-svc GET /internal/v1/events/onsale-opens, F-02-5 계획 §14 10).
// 실제 공용 HTTP 클라이언트(createExternalHttpClient)에 fetch만 바꿔 끼워 주소·쿼리·내부 토큰·응답 꼴을 본다.
// 응답 꼴은 core-svc internal-sale-config.controller.ts onsaleOpens({ items: [{ eventId, opensAt(ISO), scale }] })의 실제 모양이다.
// 기준 트리: http-core-onsale-opens.ts가 없어 실패한다.
import { createExternalHttpClient, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { HttpCoreOnsaleOpens } from '../src/modules/refund/adapters/http-core-onsale-opens.js';

const FROM = Date.parse('2026-12-05T09:00:00.000Z');
const UNTIL = Date.parse('2026-12-05T13:00:00.000Z');
const A = '0194f120-0000-7000-8000-00000000000a';
const B = '0194f120-0000-7000-8000-00000000000b';

function harness(respond: () => Response) {
  const seen: { url: string; headers: Record<string, string>; method: string }[] = [];
  const fetchFake: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    seen.push({ url: String(input instanceof Request ? input.url : input), headers, method: init?.method ?? 'GET' });
    return respond();
  };
  const client = createExternalHttpClient({ provider: 'core-svc', baseUrl: 'http://core.internal:8080', timeoutCapMs: 2_000, clock: fakeClock({ now: FROM, monotonic: 0 }), fetch: fetchFake });
  return { seen, source: new HttpCoreOnsaleOpens({ client, internalToken: 'tok-onsale' }) };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('R-T53 ⑨ core-svc 온세일 오픈 일정 읽기', () => {
  test('R-T53 ⑨ GET /internal/v1/events/onsale-opens?from&to(ISO)에 내부 토큰을 싣고, 응답의 오픈 시각을 ms로·규모(null 포함)를 그대로 준다', async () => {
    const h = harness(() =>
      json({
        items: [
          { eventId: A, opensAt: '2026-12-05T11:00:00.000Z', scale: 'LARGE' },
          { eventId: B, opensAt: '2026-12-05T12:30:00.000Z', scale: null },
        ],
      }),
    );
    const opens = await h.source.opensBetween(FROM, UNTIL);
    expect(opens).toEqual([
      { eventId: A, opensAtMs: Date.parse('2026-12-05T11:00:00.000Z'), scale: 'LARGE' },
      { eventId: B, opensAtMs: Date.parse('2026-12-05T12:30:00.000Z'), scale: null },
    ]);
    expect(h.seen).toHaveLength(1);
    const url = new URL(h.seen[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe('http://core.internal:8080/internal/v1/events/onsale-opens');
    expect(url.searchParams.get('from')).toBe('2026-12-05T09:00:00.000Z');
    expect(url.searchParams.get('to')).toBe('2026-12-05T13:00:00.000Z');
    expect(h.seen[0]!.method).toBe('GET');
    expect(h.seen[0]!.headers['x-peaket-internal-token']).toBe('tok-onsale');
  });

  test('R-T53 ⑨ 200이 아니면(503·400) 던진다(부르는 쪽이 마지막 일정을 쓴다)', async () => {
    await expect(harness(() => json({ type: 'dependency-unavailable' }, 503)).source.opensBetween(FROM, UNTIL)).rejects.toThrow('onsale-opens-http-503');
    await expect(harness(() => json({ type: 'invalid-query' }, 400)).source.opensBetween(FROM, UNTIL)).rejects.toThrow('onsale-opens-http-400');
  });

  test('R-T53 ⑨ 꼴이 틀리면 던진다: items 없음, 모르는 규모, ISO가 아닌 오픈 시각, 빈 eventId', async () => {
    const bad = [
      {},
      { items: [{ eventId: A, opensAt: '2026-12-05T11:00:00.000Z', scale: 'HUGE' }] },
      { items: [{ eventId: A, opensAt: '내일 11시', scale: 'LARGE' }] },
      { items: [{ eventId: '', opensAt: '2026-12-05T11:00:00.000Z', scale: 'LARGE' }] },
    ];
    for (const body of bad) await expect(harness(() => json(body)).source.opensBetween(FROM, UNTIL), JSON.stringify(body)).rejects.toThrow('onsale-opens-response');
  });
});
