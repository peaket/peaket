// 로컬 웹훅 수신 길(ADR-0728): 정한 이름만 이 PC의 수신 서버로 가고, 나머지는 운영과 같은 규칙을 지난다.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpsWebhookTransport, localWebhookReceiverFromEnv } from '../src/modules/notify/index.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))));
});

async function receiver() {
  const got: { path: string; id: string | undefined; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ path: req.url ?? '', id: req.headers['webhook-id'] as string | undefined, body });
      res.writeHead(204).end();
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { got, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
const transportOf = (url: string) => new HttpsWebhookTransport(localWebhookReceiverFromEnv({ PEAKET_ENV: 'local', PEAKET_LOCAL_WEBHOOK_RECEIVER: url }));
const message = (url: string) => ({ url, headers: { 'webhook-id': 'msg_1', 'content-type': 'application/json' }, body: '{"a":1}' });

describe('로컬 웹훅 수신 서버', () => {
  it('ADR-0728 ① 정한 이름으로 보낸 웹훅은 경로와 머리 그대로 이 PC의 수신 서버가 받는다', async () => {
    const r = await receiver();
    await expect(transportOf(r.url).send(message('https://webhook.receiver.example/orders?v=1'))).resolves.toEqual({ status: 204 });
    expect(r.got).toEqual([{ path: '/orders?v=1', id: 'msg_1', body: '{"a":1}' }]);
  });

  it('ADR-0728 ② 다른 이름이 이 PC로 풀리면 로컬에서도 막는다', async () => {
    const r = await receiver();
    await expect(transportOf(r.url).send(message('https://localhost/orders'))).rejects.toMatchObject({ code: 'DNS_BLOCKED' });
    expect(r.got).toEqual([]);
  });

  it.each([
    ['운영', { PEAKET_ENV: 'prod', PEAKET_LOCAL_WEBHOOK_RECEIVER: 'http://127.0.0.1:1' }],
    ['데모', { PEAKET_ENV: 'demo', PEAKET_LOCAL_WEBHOOK_RECEIVER: 'http://127.0.0.1:1' }],
    ['환경 이름 없음', { PEAKET_LOCAL_WEBHOOK_RECEIVER: 'http://127.0.0.1:1' }],
    ['이 PC가 아닌 주소', { PEAKET_ENV: 'local', PEAKET_LOCAL_WEBHOOK_RECEIVER: 'http://10.0.0.5:80' }],
  ])('ADR-0728 ③ %s이면 시작하지 않는다', (_name, env) => {
    expect(() => localWebhookReceiverFromEnv(env)).toThrow(/PEAKET_LOCAL_WEBHOOK_RECEIVER/);
  });

  it('ADR-0728 ④ 값이 없으면 운영과 같은 길이다', () => {
    expect(localWebhookReceiverFromEnv({ PEAKET_ENV: 'prod' })).toBeUndefined();
  });
});
