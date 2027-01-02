// 공연일 목록을 만드는 정기 작업(ADR-0729, RC-02). core-svc와 쿠버네티스 API는 작은 HTTP 서버로 대신하고, 작업은 실제 시작점을 그대로 돌린다.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { collectEventDates, eventDatesMain, loadEventDatesConfig } from '../src/event-dates-job.js';
import { parseEventDates } from '../src/events.js';

const DAY = 86_400_000;
const SOON = '0192f3a4-1111-7abc-8def-0123456789ab';
const LATER = '0192f3a4-2222-7abc-8def-0123456789ab';

interface Call {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let dir: string;
let servers: Server[];

/** answer가 준 상태와 본문으로 답하고, 받은 요청을 적는다 */
async function serve(answer: (path: string, query: URLSearchParams) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url!, 'http://local');
    calls.push({ method: req.method!, path: url.pathname, headers: req.headers, body });
    const a = answer(url.pathname, url.searchParams);
    res.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify(a.body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { calls, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

beforeEach(() => {
  servers = [];
  dir = mkdtempSync(join(tmpdir(), 'inv-event-dates-'));
  writeFileSync(join(dir, 'token'), 'sa-token\n');
});
afterEach(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

const env = (coreUrl: string, kubernetesUrl: string) => ({
  PEAKET_ENV: 'ci',
  PEAKET_CORE_HTTP_URL: coreUrl,
  PEAKET_INTERNAL_TOKEN: 'internal',
  PEAKET_KUBERNETES_URL: kubernetesUrl,
  PEAKET_KUBERNETES_TOKEN_FILE: join(dir, 'token'),
  POD_NAMESPACE: 'trust',
});

test('RC-02 ④ 회차 일정과 공연 시작 시각을 읽어, 적재기가 읽는 꼴로 ConfigMap의 그 칸만 바꾼다', async () => {
  const startsAtMs = Date.now() + 5 * DAY;
  const core = await serve((path) => (path.endsWith('/onsale-opens') ? { status: 200, body: { items: [{ eventId: SOON }, { eventId: SOON }] } } : { status: 200, body: { startsAtMs } }));
  const kubernetes = await serve(() => ({ status: 200, body: {} }));

  expect(await eventDatesMain(env(core.url, kubernetes.url))).toBe(0);

  const [patch] = kubernetes.calls;
  expect(patch).toMatchObject({ method: 'PATCH', path: '/api/v1/namespaces/trust/configmaps/inv-event-dates' });
  expect(patch!.headers).toMatchObject({ authorization: 'Bearer sa-token', 'content-type': 'application/merge-patch+json' });
  const { data } = JSON.parse(patch!.body);
  expect(Object.keys(data)).toEqual(['event-dates.json']);
  const koreanDate = new Date(startsAtMs + 9 * 3_600_000).toISOString().slice(0, 10);
  expect([...parseEventDates(JSON.parse(data['event-dates.json']))]).toEqual([[SOON, koreanDate]]);
  // 추가 오픈으로 두 번 나온 회차를 두 번 묻지 않는다
  expect(core.calls.filter((c) => c.path.endsWith('/sale-config'))).toHaveLength(1);
  expect(core.calls.every((c) => c.headers['x-peaket-internal-token'] === 'internal')).toBe(true);
});

test('RC-02 ⑤ 회차가 200개를 넘는 구간은 나눠 묻고 모두 담는다', async () => {
  const opensAt: Record<string, number> = { [SOON]: Date.now() + DAY, [LATER]: Date.now() + 80 * DAY };
  const core = await serve((path, query) => {
    if (!path.endsWith('/onsale-opens')) return { status: 200, body: { startsAtMs: Date.now() + 100 * DAY } };
    const [from, to] = [Date.parse(query.get('from')!), Date.parse(query.get('to')!)];
    const items = Object.entries(opensAt).filter(([, at]) => at >= from && at < to).map(([eventId]) => ({ eventId }));
    return items.length > 1 ? { status: 400, body: { type: 'invalid-query', detail: 'too-many-rows' } } : { status: 200, body: { items } };
  });
  const kubernetes = await serve(() => ({ status: 200, body: {} }));

  expect(await eventDatesMain(env(core.url, kubernetes.url))).toBe(0);

  const { data } = JSON.parse(kubernetes.calls[0]!.body);
  expect(Object.keys(JSON.parse(data['event-dates.json']).events)).toEqual([SOON, LATER]);
});

test('RC-02 ⑥ 회차 하나라도 공연일을 읽지 못하면 쓰지 않고 실패로 끝난다', async () => {
  const core = await serve((path) => {
    if (path.endsWith('/onsale-opens')) return { status: 200, body: { items: [{ eventId: SOON }, { eventId: LATER }] } };
    return path.includes(LATER) ? { status: 503, body: {} } : { status: 200, body: { startsAtMs: Date.now() + DAY } };
  });
  const kubernetes = await serve(() => ({ status: 200, body: {} }));

  expect(await eventDatesMain(env(core.url, kubernetes.url))).toBe(3);

  expect(kubernetes.calls).toEqual([]);
});

test('RC-02 ⑦ ConfigMap을 고칠 권한이 없으면 실패로 끝난다', async () => {
  const core = await serve(() => ({ status: 200, body: { items: [] } }));
  const kubernetes = await serve(() => ({ status: 403, body: { kind: 'Status' } }));

  expect(await eventDatesMain(env(core.url, kubernetes.url))).toBe(3);
});

test('RC-02 ⑧ 공연이 끝나고 30일이 지난 회차와 core-svc가 모르는 회차는 뺀다', async () => {
  const dates: Record<string, string | null> = { ended: '2027-01-01', kept: '2027-01-02', unknown: null };
  const found = await collectEventDates({ opening: async () => Object.keys(dates), dateOf: async (id) => dates[id]!, nowMs: Date.parse('2027-02-01T00:00:00Z') });

  expect([...found]).toEqual([['kept', '2027-01-02']]);
});

test('RC-02 ⑨ 필요한 값이 없으면 시작하지 않는다', () => {
  const full = env('http://core', 'http://k8s');
  for (const key of ['PEAKET_ENV', 'PEAKET_CORE_HTTP_URL', 'PEAKET_INTERNAL_TOKEN', 'POD_NAMESPACE']) expect(() => loadEventDatesConfig({ ...full, [key]: undefined }), key).toThrow(key);
});
