// Playwright가 가로챈 요청을 MSW 처리기로 답한다(ADR-0632). 업무 내용은 모른다.
import { getResponse, HttpResponse } from 'msw';

/** 사전 요청이 묻는 머리와 메서드를 그대로 허용한다. 좁은 목록이 필요한 대역은 cors로 덮는다 */
const defaultCors = (headers) => ({
  'access-control-allow-origin': headers.origin ?? '*',
  'access-control-allow-credentials': 'true',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
  'access-control-allow-headers': headers['access-control-request-headers'] ?? '',
  vary: 'Origin',
});

/** 맡은 처리기가 없는 요청의 답: 화면이 '받지 못함'을 그리는 일시 장애. Retry-After는 싣지 않는다(실으면 화면이 뒤에 다시 보내 잰 뒤에도 요청이 남는다) */
export const unavailable = () => HttpResponse.json({ type: 'about:blank', title: 'Service Unavailable', status: 503 }, { status: 503, headers: { 'content-type': 'application/problem+json' } });

/** 맡은 처리기가 없으면 먼저 건 대역으로 넘긴다 */
export const passOn = () => undefined;

/**
 * @param {import('@playwright/test').Page | import('@playwright/test').BrowserContext} page
 * @param {string} url 가로챌 주소(page.route의 글롭)
 * @param {import('msw').HttpHandler[]} handlers
 * @param {object} [o]
 * @param {(headers: Record<string, string>) => Record<string, string>} [o.cors]
 * @param {() => boolean} [o.isOffline] 참이면 모든 요청을 끊는다
 * @param {(request: Request) => Response | undefined} [o.unhandled] 맡은 처리기가 없을 때의 답. undefined를 주면 먼저 건 대역으로 넘긴다(passOn)
 * @returns {Promise<() => Promise<void>>} 대역을 거두는 함수
 */
export async function routeToMsw(page, url, handlers, { cors = defaultCors, isOffline = () => false, unhandled = unavailable } = {}) {
  const answer = async (route) => {
    const incoming = route.request();
    if (isOffline()) return route.abort('internetdisconnected');
    const corsHeaders = cors(incoming.headers());
    if (incoming.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders });

    const request = toRequest(incoming);
    const response = (await getResponse(handlers, request.clone())) ?? unhandled(request);
    if (response === undefined) return route.fallback();
    // 답을 늦추는 사이 연결이 끊겼으면 답도 닿지 않는다
    if (isOffline()) return route.abort('internetdisconnected');
    // 처리기가 HttpResponse.error()를 주면 연결이 끊긴 것이다
    if (response.type === 'error') return route.abort('connectionreset');
    // 실패 답에는 no-store를 싣지 않는다: 화면이 본문을 읽지 않고 버린 요청을 Chromium이 끝나지 않은 것으로 남겨, 네트워크가 조용해지기를 기다리는 검사가 멈춘다
    const cacheHeaders = response.ok ? { 'cache-control': 'no-store' } : {};
    return route.fulfill({ status: response.status, headers: { ...corsHeaders, ...cacheHeaders, ...Object.fromEntries(response.headers) }, body: Buffer.from(await response.arrayBuffer()) });
  };
  await page.route(url, answer);
  return () => page.unroute(url, answer);
}

function toRequest(incoming) {
  const method = incoming.method();
  return new Request(incoming.url(), { method, headers: incoming.headers(), body: method === 'GET' || method === 'HEAD' ? undefined : incoming.postDataBuffer() });
}
