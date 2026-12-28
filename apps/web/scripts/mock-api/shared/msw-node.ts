// MSW 처리기의 답을 Node HTTP 응답으로 내는 연결부(ADR-0634). 업무 내용은 모른다.
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { getResponse, type HttpHandler } from 'msw';
import { plainProblem } from './problem.ts';

type Exchange = {
  req: IncomingMessage;
  res: ServerResponse;
  handlers: HttpHandler[];
  /** 모든 답에 싣는 머리(CORS 등). 처리기가 같은 머리를 주면 처리기 것이 이긴다 */
  headers: OutgoingHttpHeaders;
};

/** 처리기가 준 답을 보낸다. 맡은 처리기가 없으면 404, 처리기가 던지면 500이다 */
export async function answerWithMsw({ req, res, handlers, headers }: Exchange) {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const request = await toRequest(req, url, disconnectSignal(res));
    // 경로의 퍼센트 인코딩이 깨졌으면 MSW가 경로를 견주다 던진다. 그런 주소를 맡은 처리기는 없다
    const response = isDecodable(url.pathname) ? await getResponse(candidatesFor(handlers, request.method, url.pathname), request, { baseUrl: url.origin }) : undefined;
    await send(res, response ?? plainProblem(404, 'Not Found'), headers);
  } catch (error) {
    // 손님이 끊어서 멈춘 처리기는 오류가 아니다
    if (res.destroyed) return;
    console.error(error);
    if (!res.headersSent) res.writeHead(500, headers);
    res.end();
  }
}

/**
 * 메서드와 경로의 고정된 앞부분이 맞는 처리기만 남긴다. MSW는 처리기를 하나씩 견주며 그때마다 경로 식을 새로 만들어, 처리기가 백 개를 넘으면
 * 결과 파일 수천 개를 받는 화면(셔플 검증)이 몇 배 느려진다
 */
const candidatesFor = (handlers: HttpHandler[], method: string, pathname: string) =>
  handlers.filter(({ info }) => {
    const path = String(info.path);
    return (info.method instanceof RegExp || info.method === method) && (path.startsWith('*') || pathname.startsWith(path.split(':')[0]!));
  });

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

/** 쿠키는 머리 여러 줄로 내고, 길이는 바꾼 본문으로 다시 센다 */
const SENT_SEPARATELY = new Set(['set-cookie', 'content-length']);

async function send(res: ServerResponse, response: Response, headers: OutgoingHttpHeaders) {
  for (const [name, value] of Object.entries(headers)) if (value !== undefined) res.setHeader(name, value);
  for (const [name, value] of response.headers) if (!SENT_SEPARATELY.has(name)) res.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
  res.statusCode = response.status;

  const type = response.headers.get('content-type') ?? '';
  // 끝나지 않는 흐름(SSE)은 나오는 대로 보낸다. 손님이 끊으면 처리기의 ReadableStream이 cancel을 받는다
  if (type.startsWith('text/event-stream') && response.body) await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), res);
  else res.end(/json/.test(type) ? escapeHtml(await response.text()) : Buffer.from(await response.arrayBuffer()));
}

/** JSON 본문의 < > &를 \u003c 꼴로 바꾼다. 요청에서 받은 값이 본문에 실려도 HTML로 읽히지 않고, 해석한 값은 같다 */
const escapeHtml = (json: string) => json.replace(/[<>&]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function isDecodable(path: string) {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
}
