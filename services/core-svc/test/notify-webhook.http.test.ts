// notify 웹훅 도메인·HTTP 시험(BUILD_ORDER BAT-610 서버 잔여, FR-025, docs/features/notify.md §9).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryWebhookStore, WebhookDispatcher, checkWebhookUrl, newWebhookSecret } from '../src/modules/notify/index.js';
import type { WebhookEndpointRecord } from '../src/modules/notify/domain/webhook.js';
import { FakeIdentity, NOW_MS, quiet, onceOf } from './support.js';

const TENANT = randomUUID();
const OTHER = randomUUID();
const store = new MemoryWebhookStore();
const identity = new FakeIdentity();
/** 이름 풀기 대역. 적지 않은 이름은 공인 주소로 풀린다 */
const dns = new Map<string, string[]>();
const lookup = async (host: string) => (dns.get(host) ?? ['93.184.216.34']).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, notify: { store, fanNotify: { lookup } } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

const headers = (tenant = TENANT) => ({ ...identity.partner(tenant), 'content-type': 'application/json' });
const noBody = (tenant = TENANT) => identity.partner(tenant);
const create = (tenant = TENANT, body: Record<string, unknown> = { url: 'https://partner.example.com/hook', eventTypes: ['order.confirmed'] }) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/webhooks', headers: { ...headers(tenant), 'idempotency-key': randomUUID() }, payload: JSON.stringify(body) });
const list = (tenant = TENANT) => svc.http.inject({ method: 'GET', url: '/v1/partner/webhooks', headers: headers(tenant) });
const update = (id: string, body: Record<string, unknown>, ifMatch?: string, tenant = TENANT) =>
  svc.http.inject({ method: 'PATCH', url: `/v1/partner/webhooks/${id}`, headers: { ...headers(tenant), ...(ifMatch ? { 'if-match': ifMatch } : {}) }, payload: JSON.stringify(body) });
const rotate = (id: string, tenant = TENANT) => svc.http.inject({ method: 'POST', url: `/v1/partner/webhooks/${id}/secret-rotations`, headers: { ...noBody(tenant), 'idempotency-key': randomUUID() } });

describe('파트너 웹훅 관리', () => {
  test('N-T15 등록은 비밀을 한 번 주고 목록은 비밀 원문을 싣지 않는다 [ASVS v5.0.0-8.1.2] [ASVS v5.0.0-15.3.1]', async () => {
    const r = await create();
    expect(r.statusCode).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    const body = JSON.parse(r.payload);
    expect(body.secret).toMatch(/^whsec_/);
    expect(body).toMatchObject({ url: 'https://partner.example.com/hook', status: 'ACTIVE', version: 1 });
    const page = JSON.parse((await list()).payload);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).not.toHaveProperty('secret');
  });

  test('[ASVS v5.0.0-1.2.2] N-T15 https·443·사용자 정보·IP·사설 호스트를 거절한다', async () => {
    for (const url of ['http://partner.example.com/hook', 'https://partner.example.com:8443/hook', 'https://u:p@partner.example.com/hook', 'https://203.0.113.10/hook', 'https://[::1]/hook', 'https://2130706433/hook', 'https://localhost/hook']) {
      const r = await create(TENANT, { url });
      expect(r.statusCode, url).toBe(400);
    }
    expect(() => checkWebhookUrl('https://partner.example.com/hook')).not.toThrow();
  });

  test('V-T34 ① V-T38 ①② http·8443·사용자 정보·IP·localhost·사설로 풀리는 이름은 400 webhook-url-not-allowed이고 행이 생기지 않는다', async () => {
    for (const [host, addresses] of [
      ['private.example.com', ['10.0.0.5']],
      ['mixed.example.com', ['93.184.216.34', '169.254.169.254']],
      ['mapped.example.com', ['::ffff:10.0.0.5']],
      ['nat64.example.com', ['64:ff9b::a9fe:a9fe']],
      ['sixtofour.example.com', ['2002:a00:5::1']],
      ['nowhere.example.com', []],
    ] as const) {
      dns.set(host, [...addresses]);
    }
    const tenant = randomUUID();
    const cases: [string, string][] = [
      ['http://partner.example.com/hook', 'https 주소만'],
      ['https://partner.example.com:8443/hook', '443 포트만'],
      ['https://user:pw@partner.example.com/hook', '사용자 정보'],
      ['https://10.0.0.5/', 'IP 주소를 그대로'],
      ['https://localhost/', '사설·루프백 주소로는'],
      ['https://private.example.com/hook', '사설·루프백 주소로 풀리는'],
      ['https://mixed.example.com/hook', '사설·루프백 주소로 풀리는'],
      ['https://mapped.example.com/hook', '사설·루프백 주소로 풀리는'],
      ['https://nat64.example.com/hook', '사설·루프백 주소로 풀리는'],
      ['https://sixtofour.example.com/hook', '사설·루프백 주소로 풀리는'],
      ['https://nowhere.example.com/hook', '이름을 찾지 못했습니다'],
    ];
    for (const [url, reason] of cases) {
      const r = await create(tenant, { url });
      expect(r.statusCode, url).toBe(400);
      const problem = JSON.parse(r.payload);
      expect(problem.type, url).toMatch(/webhook-url-not-allowed$/);
      expect(problem.title, url).toContain(reason);
    }
    expect(JSON.parse((await list(tenant)).payload).items).toEqual([]);

    // 주소를 고칠 때도 같은 검사를 한다
    const ok = JSON.parse((await create(tenant)).payload);
    expect((await update(ok.endpointId, { url: 'https://private.example.com/hook' }, '"1"', tenant)).statusCode).toBe(400);
    expect(JSON.parse((await list(tenant)).payload).items[0].url).toBe('https://partner.example.com/hook');
  });

  test('V-T38 ③④ 정상 주소는 끝점마다 다른 whsec_ 비밀을 받고, 비밀을 바꾸면 24시간 동안 두 서명이 함께 붙는다 [ASVS v5.0.0-11.2.2] [ASVS v5.0.0-4.1.5]', async () => {
    const tenant = randomUUID();
    const a = JSON.parse((await create(tenant)).payload);
    const b = JSON.parse((await create(tenant, { url: 'https://other.example.com/hook', eventTypes: ['order.cancelled'] })).payload);
    for (const e of [a, b]) expect(e.secret).toMatch(/^whsec_/);
    expect(a.secret).not.toBe(b.secret);

    store.endpoints.get(a.endpointId)!.secretIssuedAt = new Date(NOW_MS - 120_000);
    const rotated = JSON.parse((await rotate(a.endpointId, tenant)).payload);
    const calls: Record<string, string>[] = [];
    const at = async (ms: number) => {
      const d = new WebhookDispatcher({ store, transport: { send: async (i) => (calls.push(i.headers), { status: 200 }) }, clock: fakeClock({ now: ms }) });
      await d.enqueue({ promoterId: tenant, eventType: 'order.confirmed', data: { ms } });
      await d.processDue(new Date(ms));
      const h = calls.at(-1)!;
      const body = JSON.stringify({ type: 'order.confirmed', timestamp: new Date(ms).toISOString(), data: { ms } });
      const sign = (secret: string) => `v1,${createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${h['webhook-id']}.${h['webhook-timestamp']}.${body}`).digest('base64')}`;
      return { got: h['webhook-signature'], now: sign(rotated.secret), old: sign(a.secret) };
    };
    const during = await at(NOW_MS + 24 * 60 * 60 * 1000 - 1);
    expect(during.got).toBe(`${during.now} ${during.old}`);
    const after = await at(NOW_MS + 24 * 60 * 60 * 1000);
    expect(after.got).toBe(after.now);
  });

  test('N-T15 AZ-T3 고치기는 If-Match가 필요하고 다른 테넌트는 404다', async () => {
    const created = JSON.parse((await create()).payload);
    expect((await update(created.endpointId, { status: 'DISABLED' })).statusCode).toBe(428);
    expect((await update(created.endpointId, { status: 'DISABLED' }, '"9"')).statusCode).toBe(412);
    const ok = await update(created.endpointId, { status: 'DISABLED', eventTypes: ['event.sold_out'] }, '"1"');
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.payload)).toMatchObject({ status: 'DISABLED', eventTypes: ['event.sold_out'], version: 2 });
    expect((await update(created.endpointId, { status: 'ACTIVE' }, '"2"', OTHER)).statusCode).toBe(404);
  });

  test('N-T15 비밀 재발급은 24시간 옛 비밀을 남기고 1분 안 재발급은 409다', async () => {
    const created = JSON.parse((await create()).payload);
    const seeded = store.endpoints.get(created.endpointId)!;
    seeded.secretIssuedAt = new Date(NOW_MS - 120_000);
    const first = await rotate(created.endpointId);
    expect(first.statusCode).toBe(201);
    expect(first.headers['cache-control']).toBe('no-store');
    const rotated = JSON.parse(first.payload);
    expect(rotated.secret).toMatch(/^whsec_/);
    expect(new Date(rotated.previousSecretValidUntil).getTime()).toBeGreaterThan(NOW_MS + 23 * 60 * 60 * 1000);
    expect((await rotate(created.endpointId)).statusCode).toBe(409);
  });

  test('N-T15 발송 기록을 읽고 DEAD·SUCCEEDED만 다시 보낸다 [ASVS v5.0.0-2.3.1]', async () => {
    const created = JSON.parse((await create()).payload);
    const deliveryId = randomUUID();
    store.deliveries.set(deliveryId, {
      deliveryId,
      endpointId: created.endpointId,
      webhookId: 'msg_1',
      eventType: 'order.confirmed',
      status: 'DEAD',
      attemptCount: 7,
      lastHttpStatus: null,
      lastError: 'TIMEOUT',
      nextAttemptAt: null,
      createdAt: new Date(NOW_MS),
      finishedAt: new Date(NOW_MS),
      payload: { type: 'order.confirmed', timestamp: new Date(NOW_MS).toISOString(), data: {} },
    });
    const page = JSON.parse((await svc.http.inject({ method: 'GET', url: `/v1/partner/webhooks/${created.endpointId}/deliveries`, headers: headers() })).payload);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ deliveryId, status: 'DEAD', lastError: 'TIMEOUT' });
    const re = await svc.http.inject({ method: 'POST', url: `/v1/partner/webhook-deliveries/${deliveryId}/redeliveries`, headers: noBody() });
    expect(re.statusCode).toBe(202);
    expect(JSON.parse(re.payload)).toMatchObject({ status: 'PENDING', attemptCount: 8 });
    expect((await svc.http.inject({ method: 'POST', url: `/v1/partner/webhook-deliveries/${deliveryId}/redeliveries`, headers: noBody() })).statusCode).toBe(409);
  });

  test('N-T15 시험 웹훅은 관리자만, 켜진 자기 주소로만, 1분에 한 번 보낸다 [ASVS v5.0.0-8.2.2]', async () => {
    const created = JSON.parse((await create()).payload);
    const send = (tenant = TENANT, role: 'partner_admin' | 'partner_member' = 'partner_admin') =>
      svc.http.inject({ method: 'POST', url: `/v1/partner/webhooks/${created.endpointId}/test-deliveries`, headers: identity.partner(tenant, role) });
    expect((await send(TENANT, 'partner_member')).statusCode).toBe(403);
    const first = await send();
    expect(first.statusCode).toBe(202);
    expect(JSON.parse(first.payload)).toMatchObject({ eventType: 'webhook.test', status: 'PENDING', attemptCount: 0 });
    const again = await send();
    expect([again.statusCode, JSON.parse(again.payload).type]).toEqual([409, expect.stringMatching(/webhook-test-too-soon$/)]);
    expect((await send(OTHER)).statusCode).toBe(404);
    expect((await update(created.endpointId, { status: 'DISABLED' }, '"1"')).statusCode).toBe(200);
    const off = await send();
    expect([off.statusCode, JSON.parse(off.payload).type]).toEqual([409, expect.stringMatching(/webhook-endpoint-disabled$/)]);
    expect([...store.deliveries.values()].filter((d) => d.endpointId === created.endpointId)).toHaveLength(1);
  });

  test('N-T15 저장소도 판이 다르면 conflict다', async () => {
    const s = new MemoryWebhookStore();
    const endpoint: WebhookEndpointRecord = {
      endpointId: randomUUID(),
      promoterId: TENANT,
      url: 'https://partner.example.com/hook',
      eventTypes: ['order.confirmed'],
      status: 'ACTIVE',
      disabledReason: null,
      secret: 'whsec_test',
      previousSecret: null,
      secretIssuedAt: new Date(NOW_MS),
      previousSecretValidUntil: null,
      version: 1,
    };
    await s.insertEndpoint(endpoint, onceOf('CREATE_PARTNER_WEBHOOK'));
    expect(await s.saveEndpoint(TENANT, { ...endpoint, status: 'DISABLED' }, 9)).toBe('conflict');
    expect(await s.saveEndpoint(TENANT, { ...endpoint, status: 'DISABLED' }, 1)).toMatchObject({ status: 'DISABLED', version: 2 });
  });

  test('N-T15 비밀은 whsec_로 시작하는 32바이트 난수다', () => {
    const s = newWebhookSecret();
    expect(s).toMatch(/^whsec_[A-Za-z0-9+/=]{40,}$/);
    expect(newWebhookSecret()).not.toBe(s);
  });
});
