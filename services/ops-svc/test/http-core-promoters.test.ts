// F-09-6-t2 S1(IR096-09): ops-svc 파트너사 조회 어댑터 HttpCorePromoterDirectory의 시험(계획 docs/review/plans/F-09-6-t2.md §3.1·§6 S1).
// 정본: core-svc 내부 계약 조회 GET /internal/v1/promoters/{promoterId}/contract(services/core-svc/test/ops-promoter.http.test.ts J-T33이 받는 쪽),
// 내부 토큰 머리 x-peaket-internal-token(docs/api/guidelines.md 내부 호출 표), openapi unknown-promoter(422)·promoter-directory-unavailable(503).
// 2xx는 있음, 404는 없음, 그 밖(401·403·500·503·시간 초과)은 던져 초대를 503으로 닫는다. 인증 오류를 '없음'으로 바꾸면 422가 새어
// 파트너사 유무를 잘못 말한다. 시간 상한은 3초 이하다(계획 §3.1).
// 경계: 제품 HTTP 클라이언트(createExternalHttpClient)를 그대로 쓰고, 그 클라이언트가 받는 '시험용 바꿔 끼우기' fetch만 대역으로 둔다(mock-policy 외부 경계).
import { randomUUID } from 'node:crypto';
import { createExternalHttpClient, type ExternalHttpClient, type ExternalRequest } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { HttpCorePromoterDirectory } from '../src/adapters/http-core-promoters.js';

const BASE = 'http://core-svc.internal:8080';
/** 정본 상한(3초). 클라이언트 기본 상한은 일부러 더 크게 둬서 어댑터가 자기 상한을 주는지 본다 */
const CAP_MS = 3_000;
const CLIENT_DEFAULT_CAP_MS = 60_000;

interface Seen {
  url: URL;
  method: string;
  headers: Headers;
}

/** 실제 클라이언트 + 바꿔 끼운 fetch. 요청마다 클라이언트가 받은 ExternalRequest(시간 상한 포함)와 fetch가 받은 URL·머리를 남긴다 */
function harness(answer: (seen: Seen) => Response | Promise<Response>) {
  const fetched: Seen[] = [];
  const requested: ExternalRequest[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const seen = { url: new URL(String(input)), method: String(init?.method ?? 'GET'), headers: new Headers(init?.headers) };
    fetched.push(seen);
    return answer(seen);
  };
  const real = createExternalHttpClient({ provider: 'core-svc', baseUrl: BASE, timeoutCapMs: CLIENT_DEFAULT_CAP_MS, fetch: fakeFetch });
  const client: Pick<ExternalHttpClient, 'request'> = {
    request: (r) => {
      requested.push(r);
      return real.request(r);
    },
  };
  return { client, fetched, requested };
}

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** 실행 중에 만든 내부 토큰(저장소에 비밀 꼴 글자를 두지 않는다) */
const runtimeToken = () => `itok-${randomUUID()}`;

describe('BOT-152 ⑱ 파트너사 조회 어댑터(IR096-09, F-09-6-t2 S1)', () => {
  test('BOT-152 ⑱-1 파트너사 조회는 내부 계약 경로를 promoterId와 내부 토큰 머리로 3초 안 상한으로 부르고 2xx면 있음이다', async () => {
    const token = runtimeToken();
    const promoterId = randomUUID();
    const h = harness(() => json(200, { commissionRateBp: 875, guaranteeRateBp: 700, guaranteeKind: 'PERFORMANCE_BOND' }));
    const dir = new HttpCorePromoterDirectory(h.client, token);
    await expect(dir.exists(promoterId)).resolves.toBe(true);
    expect(h.fetched).toHaveLength(1);
    const seen = h.fetched[0]!;
    expect(seen.method).toBe('GET');
    expect(seen.url.origin).toBe(BASE);
    expect(seen.url.pathname).toBe(`/internal/v1/promoters/${promoterId}/contract`);
    expect(seen.url.search).toBe('');
    expect(seen.headers.get('x-peaket-internal-token')).toBe(token);
    // 시간 상한: 어댑터가 정한 값이 있고 0보다 크며 3초를 넘지 않는다(클라이언트 기본 60초로 새지 않는다)
    expect(h.requested).toHaveLength(1);
    const cap = h.requested[0]!.timeoutCapMs;
    expect(typeof cap).toBe('number');
    expect(cap!).toBeGreaterThan(0);
    expect(cap!).toBeLessThanOrEqual(CAP_MS);
    // 다른 2xx(204 본문 없음)도 있음이다
    const h204 = harness(() => new Response(null, { status: 204 }));
    await expect(new HttpCorePromoterDirectory(h204.client, token).exists(promoterId)).resolves.toBe(true);
  });

  test('BOT-152 ⑱-2 404면 없음이다', async () => {
    const h = harness(() => json(404, { type: 'https://peaket.example/problems/not-found', status: 404 }));
    const dir = new HttpCorePromoterDirectory(h.client, runtimeToken());
    await expect(dir.exists(randomUUID())).resolves.toBe(false);
    expect(h.fetched).toHaveLength(1);
  });

  test('BOT-152 ⑱-3 3xx·401·403·500·503과 시간 초과는 없음이 아니라 던진다', async () => {
    // 3xx: 클라이언트가 리디렉트를 따르지 않아(redirect: 'manual') 그대로 온다. 2xx만 있음이다(RV-06 위쪽 경계). 304는 본문 없는 응답이다
    for (const status of [302, 304, 401, 403, 500, 503]) {
      const h = harness(() => (status === 304 ? new Response(null, { status }) : json(status, { status })));
      const dir = new HttpCorePromoterDirectory(h.client, runtimeToken());
      await expect(dir.exists(randomUUID()), `${status}`).rejects.toThrow();
      expect(h.fetched, `${status}`).toHaveLength(1);
    }
    // 시간 초과: 클라이언트의 AbortSignal.timeout이 내는 TimeoutError를 fetch 대역이 그대로 던진다
    const timeout = harness(() => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    await expect(new HttpCorePromoterDirectory(timeout.client, runtimeToken()).exists(randomUUID())).rejects.toThrow();
    // 연결 실패도 같다
    const refused = harness(() => {
      throw new TypeError('fetch failed');
    });
    await expect(new HttpCorePromoterDirectory(refused.client, runtimeToken()).exists(randomUUID())).rejects.toThrow();
  });

  test('BOT-152 ⑱-4 내부 토큰이 없으면 그 머리를 싣지 않는다', async () => {
    for (const token of [undefined, '']) {
      const h = harness(() => json(200));
      await expect(new HttpCorePromoterDirectory(h.client, token).exists(randomUUID())).resolves.toBe(true);
      expect(h.fetched).toHaveLength(1);
      expect(h.fetched[0]!.headers.has('x-peaket-internal-token'), `토큰 ${JSON.stringify(token)}`).toBe(false);
    }
  });
});
