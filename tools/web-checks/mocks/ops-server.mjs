// 관제 API 대역을 진짜 HTTP 서버로 띄운다. 콘솔 측정(FE-T27·FE-T29)이 미리보기 서버 뒤에 둔다
import { createServer } from 'node:http';
import { http, HttpResponse } from 'msw';
import { answerWithMsw } from '../../../apps/web/scripts/mock-api/shared/msw-node.ts';
import { answers, EMPTY_PAGE, opsProblem, signedInAs } from './ops-api.mjs';

const encoder = new TextEncoder();
const RETRY = 'retry: 10000\n\n';

/** 두 대역이 똑같이 답하는 경로. 401을 주지 않고 토큰 갱신도 늘 되므로 콘솔이 로그인 화면으로 가지 않는다 */
export const commonOpsHandlers = [
  answers('/v1/ops/commands', EMPTY_PAGE),
  signedInAs({ adminAccountId: '0192f0a0-0000-7000-8000-000000000001', role: 'operator', displayName: '측정 운영자' }),
  http.all('*/v1/ops/auth/access-tokens', () => HttpResponse.json({ accessToken: 'stub-access', expiresAt: '2099-01-01T00:00:00.000Z' })),
];

export const frame = (event, data, id) => `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * SSE 흐름 하나. heartbeatMs마다 주석 줄을 보낸다
 * @param {{ heartbeatMs: number, onOpen: (send: (text: string) => void) => (() => void) | void }} o onOpen은 흐름이 닫힐 때 부를 함수를 줄 수 있다
 */
export function eventStream({ heartbeatMs, onOpen }) {
  let onClose;
  let heartbeat;
  const body = new ReadableStream({
    start(controller) {
      const send = (text) => controller.enqueue(encoder.encode(text));
      send(RETRY);
      heartbeat = setInterval(() => send(': hb\n\n'), heartbeatMs);
      onClose = onOpen(send);
    },
    cancel() {
      clearInterval(heartbeat);
      onClose?.();
    },
  });
  return new HttpResponse(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive', 'x-accel-buffering': 'no' } });
}

/** @param {{ handlers: import('msw').HttpHandler[], stats: { requests: number, byPath: Record<string, number> } }} o 받은 요청 수를 stats에 센다 */
export async function startOpsServer({ handlers, stats }) {
  const all = [...handlers, http.all('*', () => opsProblem(404, 'not-found'))];
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://stub.local').pathname;
    stats.requests += 1;
    stats.byPath[path] = (stats.byPath[path] ?? 0) + 1;
    void answerWithMsw({ req, res, handlers: all, headers: { 'cache-control': 'no-store' } });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}
