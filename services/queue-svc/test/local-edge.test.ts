// 로컬 엣지 대역(tools/local/local-edge.mjs)과 게이트웨이 대역을 이어, 진입 Degraded가 queue-svc가 받는 쿠키까지 닿는지 본다(ADR-0659, Q-T65).
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { HmacArrivalCookies } from '../src/modules/entry/adapters/arrival-cookie.js';
import { MemoryEntryStore, MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { EnterQueue } from '../src/modules/entry/application/enter-queue.js';
import { PENDING_TTL_MS } from '../src/modules/entry/domain/queue.js';
import { ACCOUNT, DEVICE, newRequest, openSchedule, preverifyToken, tokens } from './support.js';

interface Running {
  url: string;
  close(): Promise<void>;
}
type Start = (o: Record<string, unknown>) => Promise<Running>;
const load = async (path: string): Promise<Record<string, Start>> => (await import(/* @vite-ignore */ new URL(`../../../${path}`, import.meta.url).href)) as Record<string, Start>;

const WEB = 'http://localhost:3000';
const EVENT = 'evt-1';
const ACCESS = `__Secure-peaket_at=h.${Buffer.from(JSON.stringify({ sid: 'sess-1' })).toString('base64url')}.s`;
const ARRIVAL_KEY = `dev:${randomBytes(32).toString('base64url')}`;
const env = { PEAKET_ENV: 'ci' };

let queue: Server;
let received: IncomingHttpHeaders[];
let edge: Running;
let gateway: Running;

beforeEach(async () => {
  received = [];
  queue = createServer((req, res) => {
    received.push(req.headers);
    req.resume().on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end('{}'));
  });
  await new Promise<void>((done) => queue.listen(0, '127.0.0.1', done));
  const queueUrl = `http://127.0.0.1:${(queue.address() as AddressInfo).port}`;
  edge = await (await load('tools/local/local-edge.mjs')).startLocalEdge!({ arrivalKey: ARRIVAL_KEY, webOrigin: WEB, env });
  gateway = await (await load('apps/web/scripts/local-fan-gateway.mjs')).startLocalFanGateway!({ identityUrl: queueUrl, queueUrl, edgeUrl: edge.url, webOrigin: WEB, jwks: { keys: [] }, issuer: 'https://identity.test', env });
});
afterEach(async () => {
  await gateway.close();
  await edge.close();
  queue.closeAllConnections();
  await new Promise<void>((done) => queue.close(() => done()));
});

const setMode = async (on: boolean, expireAtMs: number) => {
  const r = await fetch(`${edge.url}/2015-03-31/functions/mode/invocations`, { method: 'POST', body: JSON.stringify({ schema: 1, key: 'mode:entry', value: JSON.stringify({ on, expireAtMs }) }) });
  return (await r.json()) as unknown;
};
const enter = (cookie = ACCESS) => fetch(`${gateway.url}/v1/queues/${EVENT}/entries`, { method: 'POST', headers: { origin: WEB, cookie, 'content-type': 'application/json' }, body: '{}' });

describe('로컬 엣지 대역', () => {
  test('[Q-T65] 로컬 엣지: 꺼져 있으면 진입이 바로 queue-svc에 닿고 쿠키를 주지 않는다', async () => {
    const r = await enter();
    expect(r.status).toBe(200);
    expect(r.headers.getSetCookie()).toEqual([]);
    expect(received).toHaveLength(1);
  });

  test('[Q-T65] 로컬 엣지: 켜면 처음은 503과 0~15초 기다림·도착 시각 쿠키이고, 다시 요청하면 queue-svc가 처음 온 시각을 읽는다', async () => {
    expect(await setMode(true, Date.now() + 60_000)).toEqual({ schema: 1, result: 'WRITTEN' });
    const before = Date.now();
    const first = await enter();
    const after = Date.now();
    expect(first.status).toBe(503);
    expect(first.headers.get('access-control-allow-origin')).toBe(WEB);
    expect(Number(first.headers.get('retry-after'))).toBeGreaterThanOrEqual(0);
    expect(Number(first.headers.get('retry-after'))).toBeLessThanOrEqual(15);
    expect(received).toHaveLength(0);

    const arrival = first.headers.getSetCookie()[0]!.split(';')[0]!;
    expect((await enter(`${ACCESS}; ${arrival}`)).status).toBe(200);
    expect(received).toHaveLength(1);
    // 팬 토큰 쿠키는 넘기지 않는다
    expect(received[0]!.cookie).toBe(arrival);
    const claims = HmacArrivalCookies.fromEnv({ PEAKET_ARRIVAL_COOKIE_KEY: ARRIVAL_KEY })!.read(arrival.slice(arrival.indexOf('=') + 1))!;
    expect(claims).toMatchObject({ e: EVENT, sid: 'sess-1' });
    expect(claims.t).toBeGreaterThanOrEqual(before);
    expect(claims.t).toBeLessThanOrEqual(after);
  });

  test('[Q-T65] 로컬 엣지: 끄면 다시 바로 닿고, 상한 24시간을 넘는 켜기는 거절한다', async () => {
    await setMode(true, Date.now() + 60_000);
    expect((await enter()).status).toBe(503);
    await setMode(false, Date.now());
    expect((await enter()).status).toBe(200);
    expect(await setMode(true, Date.now() + 25 * 60 * 60_000)).toEqual({ schema: 1, result: 'REJECTED', reason: 'expiry' });
    expect((await enter()).status).toBe(200);
  });

  test('[Q-T65] 로컬 엣지: 엣지 대역이 답하지 않으면 진입을 막지 않고 그냥 넘긴다', async () => {
    await setMode(true, Date.now() + 60_000);
    await edge.close();
    expect((await enter()).status).toBe(200);
  });

  test('[Q-T65] 로컬 엣지: 첫 칸이 열린 뒤에는 먼저 온 사람이 나중에 다시 요청해도 진입 코드가 앞 번호를 준다', async () => {
    const clock = fakeClock({ now: Date.now() });
    const schedules = new MemoryEventSchedules();
    await schedules.set(EVENT, { ...openSchedule(clock.now() - 60_000), openBatch: false, lobbyShuffle: false });
    const enterQueue = new EnterQueue(new MemoryEntryStore(clock), schedules, tokens, clock, { pendingTtlMs: PENDING_TTL_MS, batchWindowMs: 0 }, undefined, HmacArrivalCookies.fromEnv({ PEAKET_ARRIVAL_COOKIE_KEY: ARRIVAL_KEY })!);
    const numberFor = async (pid: string, arrival: string) => {
      expect((await enter(`${ACCESS}; ${arrival}`)).status).toBe(200);
      const passed = received.at(-1)!.cookie!;
      const out = await enterQueue.run({ accountId: ACCOUNT, pid, sessionId: 'sess-1', eventId: EVENT, body: { preverifyToken: preverifyToken(clock, EVENT), deviceId: DEVICE, entryRequestId: newRequest() }, arrivalCookie: passed.slice(passed.indexOf('=') + 1) });
      return (out as { seq: number }).seq;
    };
    await setMode(true, Date.now() + 60_000);
    const arrive = async () => (await enter()).headers.getSetCookie()[0]!.split(';')[0]!;
    // 처음 다시 요청한 사람의 칸이 첫 칸이 된다. 그보다 앞 칸은 순서를 잃는다(ADR-0659 '남은 문제')
    await numberFor('pid-first', await arrive());
    await new Promise((done) => setTimeout(done, 150));
    const early = await arrive();
    // 도착 칸(0.1초)이 갈리게 한다
    await new Promise((done) => setTimeout(done, 150));
    const late = await arrive();

    const lateNumber = await numberFor('pid-late', late);
    const earlyNumber = await numberFor('pid-early', early);
    expect(earlyNumber).toBeLessThan(lateNumber);
  });
});
