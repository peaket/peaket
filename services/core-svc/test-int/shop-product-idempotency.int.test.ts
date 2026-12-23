// 상품 만들기가 동시에 두 번 올 때의 실제 PostgreSQL 시험(계획 FEAT-partner-merch-money-2026-12-23 MV-11, ADR-0525 결정 5, FR-024).
// 파트너 역할(core_partner)의 실제 로그인으로 지난다. 멱등 기록 표의 작업 CHECK와 행 보안이 새 작업을 받는지가 여기서 드러난다.
// 정본: docs/api/guidelines.md §4(처리 중이면 1초 [가정] 기다린 뒤 409와 Retry-After). 순서대로 온 경우는 test/shop-product.http.test.ts가 본다.
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, requestFingerprint, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { MemoryHeldTickets, MemoryMerchPayments, MemoryMerchStock } from '../src/modules/shop/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-11-05T00:00:00.000Z');
const URL_PATH = '/v1/partner/products';
/** 멱등 기록의 작업 이름(계획 §6.2) */
const OPERATION = 'CREATE_PARTNER_PRODUCT';
const BODY = JSON.stringify({
  type: 'MERCH',
  name: '한 번만 만든 상품',
  price: 45_000,
  shippingFee: 3_000,
  returnShippingFee: 3_000,
  returnAddress: '서울특별시 마포구',
  ticketLinked: false,
  linkedEventId: null,
  limitedQty: 10,
  fulfillments: ['DELIVERY'],
  transferable: false,
  status: 'DRAFT',
  attributes: {},
});

const identity = new FakeIdentity();
let pg: PostgresContainer;
let admin: Database;
const databases: Database[] = [];
const pods: Awaited<ReturnType<typeof createService>>[] = [];

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-product-idem-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  const app = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  const partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 8);
  databases.push(app, partner);
  for (let i = 0; i < 2; i += 1)
    pods.push(
      await createService({
        name: 'core-svc',
        module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, media: testMedia(), shop: { stock: new MemoryMerchStock(), payments: new MemoryMerchPayments(), held: new MemoryHeldTickets() } }),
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

async function attempt() {
  const seller = randomUUID();
  await admin.db.insert(promoter).values({ id: seller, legalName: '(주)멱등굿즈' });
  const headers: Record<string, string> = { ...identity.partner(seller), 'content-type': 'application/json', 'idempotency-key': randomUUID() };
  const send = (pod: number) => pods[pod]!.http.inject({ method: 'POST', url: URL_PATH, headers, payload: BODY });
  const made = async () => (await admin.pool.query<{ products: number; stocks: number }>('select count(p.id)::int as products, count(s.product_id)::int as stocks from product p left join product_stock s on s.product_id = p.id where p.promoter_id = $1', [seller])).rows[0];
  return { headers, send, made };
}
const typeOf = (res: { payload: string }) => String((JSON.parse(res.payload) as { type?: string }).type).split('/').pop();

test('[ASVS v5.0.0-2.3.4] MV-11 ⑥ 두 파드에 같은 요청이 한꺼번에 와도 상품과 재고 행은 하나이고, 성공한 답은 모두 같은 상품이다', async () => {
  for (let round = 0; round < 5; round += 1) {
    const a = await attempt();
    const answers = await Promise.all([a.send(0), a.send(1), a.send(0), a.send(1)]);
    const created = answers.filter((r) => r.statusCode === 201);
    expect(created.length).toBeGreaterThan(0);
    expect(new Set(created.map((r) => `${(JSON.parse(r.payload) as { productId: string }).productId} ${String(r.headers.etag)}`)).size).toBe(1);
    for (const r of answers) if (r.statusCode !== 201) expect([r.statusCode, typeOf(r)]).toEqual([409, 'idempotency-request-in-progress']);
    expect(await a.made()).toEqual({ products: 1, stocks: 1 });
    // 멱등 기록과 상품은 한 트랜잭션의 쓰기다(guidelines §4). 따로 쓰면 그사이 멈췄을 때 상품이 둘이 된다
    const together = await admin.pool.query('select p.xmin = r.xmin as same from product p, idempotency_record r where p.id = $1 and r.idempotency_key = $2', [(JSON.parse(created[0]!.payload) as { productId: string }).productId, a.headers['idempotency-key']]);
    expect(together.rows).toEqual([{ same: true }]);
    const later = await a.send(1);
    expect([later.statusCode, JSON.parse(later.payload)]).toEqual([201, JSON.parse(created[0]!.payload)]);
  }
});

test('MV-11 ⑦ 같은 키의 첫 요청이 아직 끝나지 않았으면 409 idempotency-request-in-progress이고, 그것이 되돌려지면 같은 키로 만들어진다', async () => {
  const a = await attempt();
  // 첫 요청이 기록을 넣고 아직 커밋하지 않은 때를 다른 연결로 만든다
  const first = await admin.pool.connect();
  try {
    await first.query('begin');
    await first.query('insert into idempotency_record (account_ref, operation, idempotency_key, request_hash, result_ref, created_at) values ($1, $2, $3, $4, null, $5)', [
      a.headers['x-user-id'],
      OPERATION,
      a.headers['idempotency-key'],
      Buffer.from(requestFingerprint('POST', URL_PATH, Buffer.from(BODY, 'utf8'))),
      new Date(NOW),
    ]);
    const waiting = await a.send(0);
    expect([waiting.statusCode, typeOf(waiting), waiting.headers['retry-after']]).toEqual([409, 'idempotency-request-in-progress', '1']);
    expect(await a.made()).toEqual({ products: 0, stocks: 0 });
  } finally {
    await first.query('rollback');
    first.release();
  }
  expect((await a.send(0)).statusCode).toBe(201);
  expect(await a.made()).toEqual({ products: 1, stocks: 1 });
});
