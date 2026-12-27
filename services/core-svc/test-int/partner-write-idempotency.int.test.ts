// 답을 잃은 파트너 쓰기 넷의 실제 PostgreSQL 시험(ADR-0616): 마이그레이션 0152·0153, 파트너 역할의 행 보안, 같은 요청이 한꺼번에 올 때.
// 순서대로 온 요청의 답은 test/partner-write-idempotency.http.test.ts가 본다. 이미지는 저장소의 멱등 기록만 본다(파일 처리는 production-image.int.test.ts).
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleProductionMedia } from '../src/modules/catalog/adapters/db/drizzle-production-media.js';
import { DrizzleSaleStore } from '../src/modules/catalog/adapters/db/drizzle-sale-store.js';
import { production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { FakeIdentity, onceOf, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-11-05T00:00:00.000Z');
const HOOK = JSON.stringify({ url: 'https://partner.example.com/hook', eventTypes: ['order.confirmed'] });
const identity = new FakeIdentity();
const databases: Database[] = [];
const pods: Awaited<ReturnType<typeof createService>>[] = [];
let pg: PostgresContainer;
let admin: Database;
let partner: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-partner-write-idem-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  const app = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 8);
  databases.push(app, partner);
  for (let i = 0; i < 2; i += 1)
    pods.push(
      await createService({
        name: 'core-svc',
        module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, media: testMedia(), notify: { fanNotify: { lookup: async () => [{ address: '93.184.216.34', family: 4 }] } } }),
        env: { PEAKET_ENV: 'ci' },
        clock: fakeClock({ now: NOW }),
        logDestination: quiet(),
        adminAuthz: identity,
      }),
    );
}, 180_000);
afterAll(async () => {
  for (const p of pods) await p.close();
  for (const d of databases) await d.close();
  await admin?.close();
  pg?.stop();
});

async function seller(): Promise<string> {
  const id = randomUUID();
  await admin.db.insert(promoter).values({ id, legalName: '(주)멱등공연' });
  return id;
}
const count = async (sql: string, ...values: unknown[]) => Number((await admin.pool.query<{ n: string }>(sql, values)).rows[0]!.n);
const typeOf = (r: { payload: string }) => String((JSON.parse(r.payload) as { type?: string }).type).split('/').pop();
const four = (send: (pod: number) => Promise<{ statusCode: number; payload: string }>) => Promise.all([0, 1, 0, 1].map(send));

describe('같은 요청이 두 파드에 한꺼번에 올 때', () => {
  test('ADR-0616 INT ① 웹훅은 하나만 등록되고 성공한 답은 모두 같은 주소와 비밀이다. 비밀은 멱등 기록에 없다', async () => {
    const tenant = await seller();
    const headers = { ...identity.partner(tenant), 'content-type': 'application/json', 'idempotency-key': randomUUID() };
    const send = (pod: number) => pods[pod]!.http.inject({ method: 'POST', url: '/v1/partner/webhooks', headers, payload: HOOK });
    const answers = [...(await four(send)), await send(0)];
    const made = answers.filter((r) => r.statusCode === 201);
    expect(made.length).toBeGreaterThan(0);
    expect(new Set(made.map((r) => r.payload)).size).toBe(1);
    for (const r of answers) if (r.statusCode !== 201) expect([r.statusCode, typeOf(r)]).toEqual([409, 'idempotency-request-in-progress']);
    expect(await count('select count(*) n from webhook_endpoint where promoter_id = $1', tenant)).toBe(1);
    const { secret } = JSON.parse(made[0]!.payload) as { secret: string };
    expect(await count("select count(*) n from idempotency_record where idempotency_key = $1 and position($2 in coalesce(result_ref, '')) = 0", headers['idempotency-key'], secret)).toBe(1);
  });

  test('ADR-0616 INT ② 비밀은 한 번만 바뀌고 옛 비밀이 그대로 함께 유효하다', async () => {
    const tenant = await seller();
    const me = identity.partner(tenant);
    const made = JSON.parse((await pods[0]!.http.inject({ method: 'POST', url: '/v1/partner/webhooks', headers: { ...me, 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: HOOK })).payload) as { endpointId: string; secret: string };
    await admin.pool.query('update webhook_endpoint set secret_issued_at = $2 where id = $1', [made.endpointId, new Date(NOW - 120_000)]);
    const headers = { ...me, 'idempotency-key': randomUUID() };
    const send = (pod: number) => pods[pod]!.http.inject({ method: 'POST', url: `/v1/partner/webhooks/${made.endpointId}/secret-rotations`, headers });
    await four(send);
    const last = await send(1);
    expect(last.statusCode).toBe(201);
    const row = (await admin.pool.query<{ secret: string; previous_secret: string; version: number }>('select secret, previous_secret, version from webhook_endpoint where id = $1', [made.endpointId])).rows[0]!;
    expect(row).toEqual({ secret: (JSON.parse(last.payload) as { secret: string }).secret, previous_secret: made.secret, version: 2 });
  });
});

describe('저장소의 멱등 기록(core_partner)', () => {
  async function show(): Promise<{ id: string; tenant: string }> {
    const [id, tenant] = [randomUUID(), await seller()];
    await admin.db.insert(production).values({ id, promoterId: tenant, requestedPlace: { name: '새 공연장', address: '서울' }, title: '멱등 공연', genre: '콘서트' });
    return { id, tenant };
  }

  test('ADR-0616 INT ③ 이미지와 판매 승인의 기록은 업무 쓰기가 되돌려지면 남지 않고, 커밋되면 그 판매자에게만 보인다', async () => {
    const { id, tenant } = await show();
    const other = await seller();
    const media = new DrizzleProductionMedia(partner, undefined, fakeClock({ now: NOW }));
    const sales = new DrizzleSaleStore(partner, undefined, undefined, fakeClock({ now: NOW }));
    const [image, review] = [onceOf('UPLOAD_PRODUCTION_IMAGE'), onceOf('REQUEST_SALE_REVIEW')];
    const failing = { execute: () => Promise.reject(new Error('되돌린다')), replay: async () => 'replay' };
    await expect(media.withLockedProduction(id, tenant, (tx) => tx.once(image, failing))).rejects.toThrow('되돌린다');
    await expect(sales.withLockedProduction(id, tenant, (tx) => tx.once(review, failing))).rejects.toThrow('되돌린다');
    expect([await media.findOnce(image, tenant), await sales.wasSent(review, tenant)]).toEqual([undefined, false]);

    const writing = { execute: async () => ({ resultRef: id, value: 'first' }), replay: async (ref: string) => `again ${ref}` };
    for (const answer of ['first', `again ${id}`]) {
      expect(await media.withLockedProduction(id, tenant, (tx) => tx.once(image, writing))).toBe(answer);
      expect(await sales.withLockedProduction(id, tenant, (tx) => tx.once(review, writing))).toBe(answer);
    }
    expect([await media.findOnce(image, tenant), await sales.wasSent(review, tenant)]).toEqual([id, true]);
    expect([await media.findOnce(image, other), await sales.wasSent(review, other)]).toEqual([undefined, false]);
  });
});
