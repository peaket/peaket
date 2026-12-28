// 진짜 WebSocket 연결을 MSW ws 처리기에 잇는 연결부(ADR-0632 결정 7). 업무 내용은 모른다.
// MSW의 WebSocketHandler.run에 넘기는 모양에 기댄다. MSW 판을 올리면 FE-T11로 확인한다
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { WebSocketHandler } from 'msw';
import { type WebSocket, WebSocketServer } from 'ws';

export type Handshake = { path: string; origin: string | undefined; protocols: string[] };
type Options = {
  handler: WebSocketHandler;
  /** 서버가 고르는 하위 프로토콜 */
  protocol: string;
  /** 연결을 거절할 HTTP 상태 코드. 받으면 undefined */
  refuse: (handshake: Handshake) => number | undefined;
};

/** HTTP 서버의 'upgrade' 이벤트에 거는 함수를 만든다 */
export function webSocketUpgrade({ handler, protocol, refuse }: Options) {
  const sockets = new WebSocketServer({ noServer: true, handleProtocols: () => protocol });
  return (req: IncomingMessage, socket: Duplex, head: Buffer = Buffer.alloc(0)) => {
    const url = new URL(req.url ?? '/', `ws://${req.headers.host}`);
    const protocols = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((name) => name.trim()).filter(Boolean);
    const status = refuse({ path: url.pathname, origin: req.headers.origin, protocols });
    if (status !== undefined) {
      socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    sockets.handleUpgrade(req, socket, head, (webSocket) => {
      const connection = { client: clientOf(webSocket, url), server: new EventTarget(), info: { protocols } };
      void handler.run(connection as unknown as Parameters<WebSocketHandler['run']>[0]);
    });
  };
}

/** ws의 연결을 MSW 처리기가 쓰는 client 모양으로 */
function clientOf(webSocket: WebSocket, url: URL) {
  const events = new EventTarget();
  webSocket.binaryType = 'arraybuffer';
  webSocket.on('message', (data, isBinary) => events.dispatchEvent(new MessageEvent('message', { data: isBinary ? data : data.toString() })));
  webSocket.on('close', () => events.dispatchEvent(new Event('close')));
  webSocket.on('error', () => webSocket.terminate());
  return {
    id: randomUUID(),
    url,
    send: (data: Uint8Array | string) => webSocket.send(data),
    close: (code?: number, reason?: string) => webSocket.close(code, reason),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
}
