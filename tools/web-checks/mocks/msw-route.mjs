// 브라우저가 보낸 요청을 MSW 처리기로 답한다(ADR-0634). 업무 내용은 모른다.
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
 * 요청 하나의 답. 사전 요청에는 스스로 답하고 나머지는 처리기의 답에 CORS 머리를 더한다
 * @param {Request} request
 * @param {import('msw').HttpHandler[]} handlers
 * @param {object} [o]
 * @param {(headers: Record<string, string>) => Record<string, string>} [o.cors]
 * @param {(request: Request) => Response | undefined} [o.unhandled] 맡은 처리기가 없을 때의 답
 * @returns {Promise<Response | undefined>} type이 'error'면 연결이 끊긴 것이다(HttpResponse.error())
 */
export async function answerRequest(request, handlers, { cors = defaultCors, unhandled = unavailable } = {}) {
  const corsHeaders = cors(Object.fromEntries(request.headers));
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });

  const response = (await getResponse(handlers, request.clone())) ?? unhandled(request);
  if (response === undefined || response.type === 'error') return response;
  // 실패 답에는 no-store를 싣지 않는다: 화면이 본문을 읽지 않고 버린 요청을 Chromium이 끝나지 않은 것으로 남겨, 네트워크가 조용해지기를 기다리는 검사가 멈춘다
  const cacheHeaders = response.ok ? { 'cache-control': 'no-store' } : {};
  return new Response(response.body, { status: response.status, headers: { ...corsHeaders, ...cacheHeaders, ...Object.fromEntries(response.headers) } });
}

/**
 * Playwright가 가로챈 요청을 처리기로 답한다
 * @param {import('@playwright/test').Page | import('@playwright/test').BrowserContext} page
 * @param {string | RegExp} url 가로챌 주소(page.route의 글롭이나 정규식)
 * @param {import('msw').HttpHandler[]} handlers
 * @param {object} [o] cors·unhandled는 answerRequest와 같다. unhandled가 undefined를 주면 먼저 건 대역으로 넘긴다(passOn)
 * @param {() => boolean} [o.isOffline] 참이면 모든 요청을 끊는다
 * @returns {Promise<() => Promise<void>>} 대역을 거두는 함수
 */
export async function routeToMsw(page, url, handlers, { isOffline = () => false, ...answering } = {}) {
  const answer = async (route) => {
    if (isOffline()) return route.abort('internetdisconnected');
    const response = await answerRequest(toRequest(route.request()), handlers, answering);
    if (response === undefined) return route.fallback();
    // 답을 늦추는 사이 연결이 끊겼으면 답도 닿지 않는다
    if (isOffline()) return route.abort('internetdisconnected');
    if (response.type === 'error') return route.abort('connectionreset');
    return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
  };
  await page.route(url, answer);
  return () => page.unroute(url, answer);
}

function toRequest(incoming) {
  const method = incoming.method();
  return new Request(incoming.url(), { method, headers: incoming.headers(), body: method === 'GET' || method === 'HEAD' ? undefined : incoming.postDataBuffer() });
}
