// 고객 문의의 보안 규칙 시험(CLEANUP-ops, 2026-12-24). 기능 시험(support-inquiry.http.test.ts)이 보지 않는 것만 본다:
// 응답 형식과 캐시 금지, 본문 형식·오염 키, 로그에 내용이 남지 않음, 거절의 기록, 알림에 사용자 글이 들어가지 않음.
// 정본: docs/security/asvs/support.md V1·V3·V14·V15·V16, docs/api/guidelines.md §2·§9.
// 실제 MemoryInquiryStore·SupportInquiries·Fastify 경로를 쓰고, 가짜는 관련 주문 확인 포트와 시계뿐이다. 로그는 서비스 로거의 실제 출력이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryBookingRestrictionViews, MemoryFraudAppealViews, MemoryInquiryStore, MemorySupportAppealStore } from '../src/modules/support/index.js';
import { FakeIdentity, fan } from './support.js';

const NOW = Date.parse('2026-12-24T00:00:00.000Z');
const SECRET = '계좌 110-123-456789로 환불해 주세요';
const logs: string[] = [];
const store = new MemoryInquiryStore();
let ordersFail = false;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      support: {
        appeals: new MemorySupportAppealStore(),
        views: new MemoryFraudAppealViews(),
        restrictions: new MemoryBookingRestrictionViews(),
        inquiries: store,
        orders: {
          resolve: async () => {
            if (ordersFail) throw new Error(`주문 저장소가 멈췄다 ${SECRET}`);
            return null;
          },
          resolveMany: async () => new Map(),
        },
        now: () => NOW,
      },
    }),
    // 정상 줄은 평시에 열에 하나만 남는다(docs/observability.md §7). 줄의 내용을 보려고 표본을 끈다
    env: { PEAKET_ENV: 'ci', PEAKET_LOG_SAMPLE_ONE_IN: '1' },
    clock: fakeClock({ now: NOW }),
    logDestination: new Writable({
      write(chunk: Buffer, _enc, cb) {
        logs.push(chunk.toString('utf8'));
        cb();
      },
    }),
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  logs.length = 0;
  ordersFail = false;
});

const body = (over: Record<string, unknown> = {}) => ({ category: 'MERCH', title: '환불 계좌를 바꾸고 싶습니다', body: SECRET, ...over });
const post = (accountId: string, url: string, payload: string, type = 'application/json') =>
  svc.http.inject({ method: 'POST', url, headers: { ...fan(accountId), 'content-type': type, 'idempotency-key': randomUUID() }, payload });
const get = (accountId: string, url: string) => svc.http.inject({ method: 'GET', url, headers: fan(accountId) });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;
const made = async (accountId: string) => json(await post(accountId, '/v1/inquiries', JSON.stringify(body()))).inquiryId as string;
const lines = () => logs.flatMap((l) => l.split('\n')).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, any>);
const requestLine = async (status: number) => {
  await expect.poll(() => lines().some((l) => l.status === status)).toBe(true);
  return lines().find((l) => l.status === status)!;
};

describe('고객 문의 보안', () => {
  test('SUP-SEC ① [ASVS v5.0.0-4.1.1] [ASVS v5.0.0-14.2.2] [ASVS v5.0.0-14.3.2] 문의 응답은 성공이든 오류든 형식이 맞고 private, no-store다 [ASVS v5.0.0-3.2.1]', async () => {
    const me = randomUUID();
    const id = await made(me);
    for (const r of [await get(me, '/v1/inquiries'), await get(me, `/v1/inquiries/${id}`)]) {
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(r.headers['cache-control']).toBe('private, no-store');
    }
    const missing = await get(me, `/v1/inquiries/${randomUUID()}`);
    expect(missing.statusCode).toBe(404);
    expect(String(missing.headers['content-type'])).toMatch(/^application\/problem\+json/);
    expect(String(missing.headers['cache-control'])).toContain('no-store');
  });

  test('SUP-SEC ② [ASVS v5.0.0-3.5.2] [ASVS v5.0.0-3.5.3] 접수·추가 문의는 JSON만 받고(폼·글은 415), GET으로는 바꾸지 못한다', async () => {
    const me = randomUUID();
    const id = await made(me);
    const before = store.messageRows.size;
    for (const type of ['text/plain', 'application/x-www-form-urlencoded']) {
      expect((await post(me, '/v1/inquiries', 'title=a', type)).statusCode, type).toBe(415);
      expect((await post(me, `/v1/inquiries/${id}/messages`, 'body=a', type)).statusCode, type).toBe(415);
    }
    expect((await get(me, `/v1/inquiries/${id}/messages`)).statusCode).toBe(404);
    expect(store.messageRows.size).toBe(before);
  });

  test('SUP-SEC ③ [ASVS v5.0.0-1.5.2] [ASVS v5.0.0-8.2.3] [ASVS v5.0.0-15.3.3] 오염 키와 서버가 정하는 칸(상태·담당자·계정)은 400이고 전역 원형이 바뀌지 않는다', async () => {
    const me = randomUUID();
    const rows = store.rows.size;
    const withKey = (extra: string) => `${JSON.stringify(body()).slice(0, -1)},${extra}}`;
    for (const extra of ['"__proto__":{"polluted":true}', '"constructor":{"prototype":{"polluted":true}}', '"status":"ANSWERED"', '"accountId":"other"', '"assignee":"cs"', '"authorKind":"AGENT"']) {
      expect((await post(me, '/v1/inquiries', withKey(extra))).statusCode, extra).toBe(400);
    }
    expect(store.rows.size).toBe(rows);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('SUP-SEC ④ [ASVS v5.0.0-16.2.5] [ASVS v5.0.0-16.2.1] [ASVS v5.0.0-16.2.4] 접수·조회·추가 문의의 로그에 제목·내용·계정 ID 원문이 없고, 줄마다 시각·경로·상태·추적 번호·가명이 있다', async () => {
    const me = randomUUID();
    const id = await made(me);
    await get(me, `/v1/inquiries/${id}`);
    await post(me, `/v1/inquiries/${id}/messages`, JSON.stringify({ body: `추가로 ${SECRET}` }));
    await expect.poll(() => lines().filter((l) => typeof l.status === 'number').length).toBeGreaterThanOrEqual(3);
    const text = logs.join('');
    for (const secret of ['110-123-456789', '환불 계좌를', me]) expect(text, secret).not.toContain(secret);
    for (const l of lines().filter((x) => typeof x.status === 'number')) {
      expect(l).toMatchObject({ route: expect.stringContaining('/v1/inquiries'), traceId: expect.stringMatching(/^[0-9a-f]{32}$/) });
      expect(l.accountRef).toMatch(/^[\w-]{22}$/);
      expect(l.time ?? l.ts ?? l.timestamp).toBeDefined();
    }
  });

  test('SUP-SEC ⑤ [ASVS v5.0.0-16.3.2] [ASVS v5.0.0-16.3.3] 남의 문의 조회(404)·하루 한도 초과(429)·남의 주문(422)·닫힌 문의 추가(409)가 저마다 까닭과 부른 사람의 가명으로 기록된다', async () => {
    const me = randomUUID();
    const other = randomUUID();
    const id = await made(me);
    logs.length = 0;
    await get(other, `/v1/inquiries/${id}`);
    const foreign = await requestLine(404);
    expect(foreign.route).toContain('/v1/inquiries/');
    expect(foreign.accountRef).toMatch(/^[\w-]{22}$/);
    await post(me, '/v1/inquiries', JSON.stringify(body({ orderRef: 'R-OTHER-1' })));
    expect(JSON.stringify(await requestLine(422))).toContain('order-ref-invalid');
    const row = store.rows.get(id)!;
    store.rows.set(id, { ...row, status: 'CLOSED', closedAtMs: NOW, purgeAtMs: NOW + 1 });
    await post(me, `/v1/inquiries/${id}/messages`, JSON.stringify({ body: '닫힌 문의에 다시 적습니다' }));
    expect(JSON.stringify(await requestLine(409))).toContain('inquiry-closed');
    for (let n = 0; n < 10; n += 1) await post(me, '/v1/inquiries', JSON.stringify(body()));
    expect(JSON.stringify(await requestLine(429))).toContain('inquiry-daily-limit');
    expect(logs.join('')).not.toContain(other);
  });

  test('SUP-SEC ⑥ [ASVS v5.0.0-16.3.4] [ASVS v5.0.0-16.5.1] [ASVS v5.0.0-16.5.2] 관련 주문 확인이 실패하면 접수하지 않고 503의 일반 문구만 주며, 안쪽 오류 글은 응답에 없고 실패가 기록된다', async () => {
    const me = randomUUID();
    const rows = store.rows.size;
    ordersFail = true;
    const r = await post(me, '/v1/inquiries', JSON.stringify(body({ orderRef: 'R-1' })));
    expect(r.statusCode).toBe(503);
    expect(r.payload).not.toContain('주문 저장소가 멈췄다');
    expect(store.rows.size).toBe(rows);
    expect(JSON.stringify(await requestLine(503))).toContain('order-lookup-unavailable');
    expect(logs.join('')).not.toContain('110-123-456789');
  });

  test('SUP-SEC ⑦ [ASVS v5.0.0-16.4.1] 입력에 줄바꿈과 가짜 로그 줄을 넣어도 로그 줄이 늘거나 깨지지 않는다', async () => {
    const me = randomUUID();
    const forged = '\n{"level":"fatal","msg":"forged"}\r\n';
    await post(me, '/v1/inquiries', JSON.stringify(body({ orderRef: `R-1${forged}` })));
    await get(me, `/v1/inquiries?status=${encodeURIComponent('RECEIVED\n{"msg":"forged"}')}`);
    await expect.poll(() => lines().filter((l) => typeof l.status === 'number').length).toBeGreaterThanOrEqual(2);
    for (const l of logs.flatMap((x) => x.split('\n')).filter(Boolean)) expect(() => JSON.parse(l) as unknown).not.toThrow();
    expect(lines().some((l) => l.msg === 'forged' || l.level === 'fatal')).toBe(false);
  });

  test('SUP-SEC ⑧ [ASVS v5.0.0-1.1.1] [ASVS v5.0.0-1.1.2] [ASVS v5.0.0-1.2.3] [ASVS v5.0.0-1.2.4] 글은 NFC로 한 번만 정규화해 원문대로 두고(HTML로 바꾸지 않음), 응답 JSON의 구조가 깨지지 않으며, 목록 밖 상태 필터는 400이다', async () => {
    const me = randomUUID();
    const raw = '<b>굵게</b> &amp; %2520 "따옴표" \\ 역슬래시';
    const r = await post(me, '/v1/inquiries', JSON.stringify(body({ title: '환불이 궁금합니다'.normalize('NFD'), body: raw })));
    expect(r.statusCode).toBe(201);
    const id = json(r).inquiryId as string;
    expect(store.rows.get(id)!.title).toBe('환불이 궁금합니다'.normalize('NFC'));
    const detail = json(await get(me, `/v1/inquiries/${id}`));
    expect(detail.messages[0].body).toBe(raw);
    expect((await get(me, `/v1/inquiries?status=${encodeURIComponent("RECEIVED' OR 1=1 --")}`)).statusCode).toBe(400);
  });
});
