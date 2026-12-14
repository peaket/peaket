// 외부 HTTP 클라이언트의 경로 값(params)과 조회 조건(query) 구분(docs/api/guidelines.md §5, INF-010,
// 계획 docs/review/plans/FIX-http-unused-params-2026-12-14.md). 경로에 자리가 없는 params를 조용히 버려 관제 목록의 조건이 나가지 않던 결함을 막는다.
// 글자로 적은 경로는 타입이 먼저 막으므로(FHUP ③), 실행할 때의 규칙은 넓은 string 경로로 부른다.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createExternalHttpClient, type ExternalHttpClient, type ExternalRequest } from '../src/index.js';

const wire = () => {
  const sent: string[] = [];
  const client = createExternalHttpClient({
    provider: 'core-svc',
    baseUrl: 'http://core-svc.internal:8080/base',
    timeoutCapMs: 1_000,
    fetch: async (target) => {
      const url = new URL(target instanceof Request ? target.url : target);
      sent.push(`${url.pathname}${url.search}`);
      return new Response('{}', { status: 200 });
    },
  });
  return { sent, client };
};
/** 거절된 까닭. 거절되지 않으면 실패한다 */
const rejectionOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => Promise.reject(new Error('거절되지 않았다')), (e: unknown) => e);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('FHUP 경로 값과 조회 조건', () => {
  test.each(['local', 'ci', 'prod'])('FHUP ① 경로에 자리가 없는 params는 요청을 보내지 않고 이름만 적어 던진다(%s)', async (env) => {
    vi.stubEnv('PEAKET_ENV', env);
    vi.stubEnv('NODE_ENV', env === 'prod' ? 'production' : 'test');
    const cases: { path: string; params: Record<string, string | number>; names: string[]; secrets: string[] }[] = [
      { path: '/deliveries', params: { status: 'DEAD-value', limit: 4821 }, names: ['status', 'limit'], secrets: ['DEAD-value', '4821'] },
      { path: '/orders/{orderId}', params: { orderId: 'ord-7788', cursor: 'cursor-value' }, names: ['cursor'], secrets: ['ord-7788', 'cursor-value'] },
      // 값이 undefined여도 이름이 있으면 잘못 부른 것이다
      { path: '/deliveries', params: Object.assign<Record<string, string>, object>({}, { cursor: undefined }), names: ['cursor'], secrets: ['undefined'] },
    ];
    for (const { path, params, names, secrets } of cases) {
      const w = wire();
      const reason = await rejectionOf(w.client.request({ method: 'GET', path, params }));
      expect(reason, path).toBeInstanceOf(TypeError);
      const { message } = reason as TypeError;
      for (const name of names) expect(message).toContain(name);
      for (const secret of secrets) expect(message).not.toContain(secret);
      expect(w.sent, '보내지 않는다').toEqual([]);
    }
  });

  test('FHUP ② 자리에 값이 없으면 지금처럼 던지고, 맞는 호출과 빈 params는 그대로 보낸다', async () => {
    const wrong: ExternalRequest[] = [
      { method: 'GET', path: '/orders/{orderId}' },
      { method: 'GET', path: '/orders/{orderId}', params: {} },
      { method: 'GET', path: '/orders/{orderId}', params: { orderId: '' } },
      // 둘 다 틀리면 자리에 값이 없다는 오류가 먼저다
      { method: 'GET', path: '/orders/{orderId}', params: { cursor: 'abc' } },
    ];
    for (const r of wrong) {
      const w = wire();
      await expect(w.client.request(r), JSON.stringify(r)).rejects.toThrow('경로 값이 없다: orderId');
      expect(w.sent).toEqual([]);
    }

    const right: [ExternalRequest, string][] = [
      [{ method: 'GET', path: '/a/{x}/{y}', params: { x: 'one/1', y: 2 } }, '/base/a/one%2F1/2'],
      [{ method: 'GET', path: '/a/{x}/b/{x}', params: { x: 'one' } }, '/base/a/one/b/one'],
      // 결제 승인(toss-shaped)과 대사(portone-gateway·toss-shaped)가 자리 없는 경로에 빈 params를 넘긴다. 막으면 결제가 멈춘다
      [{ method: 'POST', path: '/v1/payments/confirm', params: {}, body: '{}' }, '/base/v1/payments/confirm'],
      [{ method: 'GET', path: '/payments-by-cursor', params: {}, query: { cursor: 'abc' } }, '/base/payments-by-cursor?cursor=abc'],
      [{ method: 'GET', path: '/deliveries', query: { status: 'DEAD', cursor: undefined } }, '/base/deliveries?status=DEAD'],
      [{ method: 'GET', path: '/deliveries', params: undefined }, '/base/deliveries'],
    ];
    for (const [r, url] of right) {
      const w = wire();
      expect((await w.client.request(r)).status).toBe(200);
      expect(w.sent).toEqual([url]);
    }
  });

  test('FHUP ③ 글자 경로의 params 이름은 타입이 막는다', () => {
    // 판정은 타입 검사(pnpm typecheck)가 한다. 아래 함수는 부르지 않으며, 막지 못하면 @ts-expect-error가 '쓰이지 않는다'(TS2578)로 실패한다
    expect(typeRules).toBeTypeOf('function');
  });
});

const LITERAL_PATH = '/orders/{orderId}';

export async function typeRules(client: ExternalHttpClient, conditions: Record<string, string>, widePath: string, orderId: string): Promise<void> {
  // @ts-expect-error 자리가 없는 경로에 아무 이름이나 든 객체
  await client.request({ method: 'GET', path: '/deliveries', params: conditions });
  // @ts-expect-error 자리가 없는 경로에 펼친 조건과 limit(알림 미도달 목록의 결함 꼴)
  await client.request({ method: 'GET', path: '/deliveries', params: { ...(orderId === '' ? {} : { status: orderId }), limit: '10' } });
  // @ts-expect-error 자리가 있는데 params가 없다
  await client.request({ method: 'GET', path: '/orders/{orderId}' });
  // @ts-expect-error 이름이 틀렸다
  await client.request({ method: 'GET', path: '/orders/{orderId}', params: { id: orderId } });
  // @ts-expect-error 남는 이름이 있다
  await client.request({ method: 'GET', path: '/orders/{orderId}', params: { orderId, cursor: 'abc' } });

  // 맞는 꼴은 그대로 통과한다
  await client.request({ method: 'GET', path: LITERAL_PATH, params: { orderId } });
  await client.request({ method: 'GET', path: '/a/{x}/{y}', params: { x: orderId, y: 2 } });
  await client.request({ method: 'POST', path: '/v1/payments/confirm', params: {} });
  await client.request({ method: 'GET', path: '/deliveries', query: { cursor: undefined } });
  await client.request({ method: 'GET', path: `/orders/${encodeURIComponent(orderId)}` });
  await client.request({ method: 'GET', path: widePath, params: conditions });
  const helper = (path: string, params: Readonly<Record<string, string>> = {}) => client.request({ method: 'GET', path, params });
  await helper('/orders/{orderId}', { orderId });
  const fake: Pick<ExternalHttpClient, 'request'> = { request: async (r: ExternalRequest) => new Response(r.path) };
  await fake.request({ method: 'GET', path: '/orders/{orderId}', params: { orderId } });
}
