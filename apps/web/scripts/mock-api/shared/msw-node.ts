// MSW 처리기의 답을 Node HTTP 응답으로 내는 연결부(ADR-0632). 업무 내용은 모른다.
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { getResponse, type RequestHandler } from 'msw';

type Exchange = {
  req: IncomingMessage;
  res: ServerResponse;
  handlers: RequestHandler[];
  /** 모든 답에 싣는 머리(CORS 등). 처리기가 같은 머리를 주면 처리기 것이 이긴다 */
  headers: OutgoingHttpHeaders;
};

/** 맡은 경로면 답하고 true. 아니면 요청 본문을 건드리지 않고 false */
export async function answerWithMsw({ req, res, handlers, headers }: Exchange): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const resolutionContext = { baseUrl: url.origin };
  if (!(await matches(handlers, new Request(url, { method: req.method }), resolutionContext))) return false;

  const request = await toRequest(req, url, disconnectSignal(res));
  try {
    const response = await getResponse(handlers, request, resolutionContext);
    if (!response) throw new Error(`가짜 API 처리기가 답을 주지 않았다: ${req.method} ${url.pathname}`);
    await send(res, response, headers);
  } catch (error) {
    // 손님이 끊어서 멈춘 처리기는 오류가 아니다
    if (res.destroyed) return true;
    console.error(error);
    res.writeHead(500, headers).end();
  }
  return true;
}

async function matches(handlers: RequestHandler[], request: Request, resolutionContext: { baseUrl: string }) {
  for (const handler of handlers) if (await handler.test({ request, resolutionContext })) return true;
  return false;
}

/** 답을 다 보내기 전에 손님이 끊으면 울리는 신호. 처리기는 request.signal로 받는다 */
function disconnectSignal(res: ServerResponse) {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}

/** 본문을 먼저 다 읽는다. 처리기가 본문을 읽지 않고 답해도 같은 연결의 다음 요청이 막히지 않는다 */
async function toRequest(req: IncomingMessage, url: URL, signal: AbortSignal) {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(url, { method: req.method, headers, signal, body: hasBody ? new Uint8Array(await buffer(req)) : undefined });
}

async function send(res: ServerResponse, response: Response, headers: OutgoingHttpHeaders) {
  const body = Buffer.from(await response.arrayBuffer());
  for (const [name, value] of Object.entries(headers)) if (value !== undefined) res.setHeader(name, value);
  for (const [name, value] of response.headers) if (name !== 'set-cookie') res.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
  res.setHeader('x-content-type-options', 'nosniff');
  res.writeHead(response.status).end(body);
}
