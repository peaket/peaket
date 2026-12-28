// MSW 처리기를 진짜 HTTP로 내는 연결부(ADR-0634 결정 3)
import { once } from 'node:events';
import { Agent, createServer, request } from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { http, HttpResponse } from 'msw';
import { answerWithMsw } from './msw-node.ts';

// real-time: 연결 끊김·머리 두 줄·연결 재사용은 진짜 소켓에서만 드러난다 ADR-0634
async function serve(t, handlers) {
  const server = createServer((req, res) => answerWithMsw({ req, res, handlers, headers: { 'cache-control': 'no-store' } }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('ADR-0634 맡은 처리기가 없으면 404 문제로 답한다', async (t) => {
  const base = await serve(t, [http.get('/mine', () => HttpResponse.json({}))]);
  const r = await fetch(`${base}/other`);
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('content-type'), 'application/problem+json');
  assert.deepEqual(await r.json(), { type: 'about:blank', title: 'Not Found', status: 404 });
});

test('ADR-0634 쿠키 둘을 머리 두 줄로 내고, 공통 머리보다 처리기의 머리가 이긴다', async (t) => {
  const cookies = ['a=1; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT', 'b=2; Path=/x'];
  const base = await serve(t, [http.get('/cookies', () => new HttpResponse(null, { status: 204, headers: [['cache-control', 'public'], ...cookies.map((c) => ['set-cookie', c])] }))]);
  const r = await fetch(`${base}/cookies`);
  assert.equal(r.status, 204);
  assert.deepEqual(r.headers.getSetCookie(), cookies);
  assert.equal(r.headers.get('cache-control'), 'public');
});

test('ADR-0634 손님이 끊으면 처리기의 request.signal이 울린다', { timeout: 5_000 }, async (t) => {
  const started = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const base = await serve(t, [
    http.post('/hang', async ({ request: r }) => {
      started.resolve();
      await once(r.signal, 'abort');
      stopped.resolve('끊김');
      throw r.signal.reason;
    }),
  ]);
  const leave = new AbortController();
  const answer = assert.rejects(fetch(`${base}/hang`, { method: 'POST', body: '{}', signal: leave.signal }), { name: 'AbortError' });
  await started.promise;
  leave.abort();
  await answer;
  assert.equal(await stopped.promise, '끊김');
});

test('ADR-0634 큰 본문을 읽지 않고 답해도 같은 연결의 다음 요청이 막히지 않는다', { timeout: 5_000 }, async (t) => {
  const base = await serve(t, [http.post('/unread', () => HttpResponse.json({}, { status: 503 }))]);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const post = (bytes) =>
    new Promise((resolve, reject) => {
      const req = request(`${base}/unread`, { method: 'POST', agent }, (res) => res.resume().on('end', () => resolve({ status: res.statusCode, reused: req.reusedSocket })));
      req.on('error', reject).end(Buffer.alloc(bytes));
    });
  assert.deepEqual(await post(11 * 1024 * 1024), { status: 503, reused: false });
  assert.deepEqual(await post(10), { status: 503, reused: true });
});

test('ADR-0634 처리기가 던지면 500으로 답하고 까닭을 남긴다', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const base = await serve(t, [http.get('/boom', () => { throw new Error('boom'); })]);
  assert.equal((await fetch(`${base}/boom`)).status, 500);
  assert.equal(logged.mock.calls[0].arguments[0].message, 'boom');
});

test('ADR-0634 JSON 본문의 < > &를 유니코드 꼴로 바꾸고, 해석한 값은 그대로다', async (t) => {
  const base = await serve(t, [http.get('/echo', ({ request: r }) => HttpResponse.json({ q: new URL(r.url).searchParams.get('q') }))]);
  const raw = await (await fetch(`${base}/echo?q=${encodeURIComponent('<b>&')}`)).text();
  assert.equal(raw, '{"q":"\\u003cb\\u003e\\u0026"}');
  assert.deepEqual(JSON.parse(raw), { q: '<b>&' });
});

test('ADR-0634 이벤트 흐름은 끝나기 전에도 나오는 대로 보내고, 손님이 끊으면 흐름을 거둔다', { timeout: 5_000 }, async (t) => {
  const cancelled = Promise.withResolvers();
  const flow = () => new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('data: 1\n\n')), cancel: () => cancelled.resolve('거둠') });
  const base = await serve(t, [http.get('/flow', () => new HttpResponse(flow(), { headers: { 'content-type': 'text/event-stream' } }))]);
  const leave = new AbortController();
  const r = await fetch(`${base}/flow`, { signal: leave.signal });
  const { value } = await r.body.getReader().read();
  assert.equal(new TextDecoder().decode(value), 'data: 1\n\n');
  leave.abort();
  assert.equal(await cancelled.promise, '거둠');
});
