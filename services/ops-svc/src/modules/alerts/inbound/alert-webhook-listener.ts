// ops-svc 전용 경보 웹훅 리스너(계획 §3.4, ADR-0447 결정 1·2). 앱 REST 포트와 따로 8081에 이 경로 하나만 연다.
// 인증은 Bearer 토큰 상수 시간 비교이고, 없거나 틀리면 401·저장 없음·보안 사건 로그 한 줄(토큰 값은 남기지 않는다).
// 다른 경로 404, 같은 경로의 다른 메서드 405, 본문 상한 1 MiB [가정](넘으면 413). Linux CI의 컨테이너가 닿게 0.0.0.0에 묶는다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constantTimeEqual, type PlatformLogger } from '@peaket/platform';
import type { ReceiveAlertmanagerWebhook } from '../application/receive-alertmanager-webhook.js';
import { ALERT_WEBHOOK_PATH } from '../domain/alert-record.js';

export const ALERT_WEBHOOK_BODY_LIMIT = 1024 * 1024;

export interface AlertWebhookOptions {
  readonly port: number;
  readonly token: string | undefined;
  readonly tokenRequired: boolean;
}

export interface AlertWebhookListener {
  readonly port: number;
  close(): Promise<void>;
}

/**
 * 전용 포트에 이 경로 하나만 연다. 토큰이 꼭 있어야 하는데(tokenRequired) 없으면 시작하지 않는다(InternalTokenGuard와 같은 규칙).
 */
export async function startAlertWebhookListener(
  o: AlertWebhookOptions & { receive: ReceiveAlertmanagerWebhook; logger: PlatformLogger },
): Promise<AlertWebhookListener> {
  if (o.tokenRequired && (o.token === undefined || o.token === '')) {
    throw new Error('PEAKET_ALERT_WEBHOOK_TOKEN이 없어 경보 웹훅 리스너를 열지 않는다(local·ci 밖)');
  }
  const expected = o.token !== undefined && o.token !== '' ? o.token : undefined;
  const server: Server = createServer((req, res) => {
    void handle(req, res, expected, o).catch(() => {
      if (!res.headersSent) send(res, 500, { error: 'internal' });
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        // 남은 연결(keep-alive)이 닫힘을 막지 않게 한다
        server.closeAllConnections();
      }),
  };
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  expected: string | undefined,
  o: AlertWebhookOptions & { receive: ReceiveAlertmanagerWebhook; logger: PlatformLogger },
): Promise<void> {
  const path = (() => {
    try {
      return new URL(req.url ?? '/', 'http://alert-webhook.invalid').pathname;
    } catch {
      return '/';
    }
  })();
  if (path !== ALERT_WEBHOOK_PATH) {
    req.resume();
    send(res, 404, { error: 'not-found' });
    return;
  }
  if (req.method !== 'POST') {
    req.resume();
    res.setHeader('allow', 'POST');
    send(res, 405, { error: 'method-not-allowed' });
    return;
  }
  if (expected !== undefined) {
    const header = req.headers.authorization;
    const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
    if (given === undefined || given === '') {
      o.logger.warn({ event: 'alert_webhook_rejected', reason: 'missing' }, '경보 웹훅을 거절했다(토큰 없음)');
      req.resume();
      send(res, 401, { error: 'unauthorized' });
      return;
    }
    if (!constantTimeEqual(given, expected)) {
      o.logger.warn({ event: 'alert_webhook_rejected', reason: 'mismatch' }, '경보 웹훅을 거절했다(토큰 불일치)');
      req.resume();
      send(res, 401, { error: 'unauthorized' });
      return;
    }
  }

  let size = 0;
  let tooLarge = false;
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > ALERT_WEBHOOK_BODY_LIMIT) {
        // 상한을 넘으면 더 읽지 않고 버린다. 소켓을 바로 끊지 않아 보내는 쪽이 EPIPE를 보지 않는다
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', resolve);
    req.on('error', reject);
  });
  if (tooLarge) {
    send(res, 413, { error: 'payload-too-large' });
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    send(res, 400, { error: 'invalid-json' });
    return;
  }
  const r = await o.receive.handle(body);
  if (r.status === 503) {
    send(res, 503, { error: 'store-failed' });
    return;
  }
  send(res, r.status, { status: r.status });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  });
  res.end(text);
}
