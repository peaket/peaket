// ops-svc 전용 경보 웹훅 리스너(계획 §3.4, ADR-0447 결정 1·2). 앱 REST 포트와 따로 8081에 이 경로 하나만 연다.
// 인증은 Bearer 토큰 상수 시간 비교이고, 없거나 틀리면 401·저장 없음·보안 사건 로그 한 줄(토큰 값은 남기지 않는다).
// 다른 경로 404, 같은 경로의 다른 메서드 405, 본문 상한 1 MiB [가정](넘으면 413). Linux CI의 컨테이너가 닿게 0.0.0.0에 묶는다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constantTimeEqual, namelessProblem, type PlatformLogger, PROBLEM_CONTENT_TYPE } from '@peaket/platform';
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
      if (!res.headersSent) refuse(res, 500);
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
    refuse(res, 404);
    return;
  }
  if (req.method !== 'POST') {
    req.resume();
    res.setHeader('allow', 'POST');
    refuse(res, 405);
    return;
  }
  if (expected !== undefined) {
    const header = req.headers.authorization;
    const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
    if (given === undefined || given === '') {
      o.logger.warn({ event: 'alert_webhook_rejected', reason: 'missing' }, '경보 웹훅을 거절했다(토큰 없음)');
      req.resume();
      refuse(res, 401);
      return;
    }
    if (!constantTimeEqual(given, expected)) {
      o.logger.warn({ event: 'alert_webhook_rejected', reason: 'mismatch' }, '경보 웹훅을 거절했다(토큰 불일치)');
      req.resume();
      refuse(res, 401);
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
    refuse(res, 413);
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    refuse(res, 400);
    return;
  }
  const r = await o.receive.handle(body);
  if (r.status >= 400) {
    refuse(res, r.status);
    return;
  }
  send(res, r.status, { status: r.status });
}

/** 받지 않은 웹훅의 답. Alertmanager는 상태 코드만 보고, 까닭은 서버 로그에 있다 */
const refuse = (res: ServerResponse, status: number): void => send(res, status, namelessProblem(status), PROBLEM_CONTENT_TYPE);

function send(res: ServerResponse, status: number, body: unknown, contentType = 'application/json; charset=utf-8'): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  });
  res.end(text);
}
