// 실제 PostgreSQL 통합 시험: 등록 뒤 공연 고치기와 지우기(0176·0177, ADR-0696, docs/planning/03 §2.14 T7·T13, POL-014).
// 열 권한·행 보안·승인 뒤 바로 고치기 방지 트리거·외래키 차례는 메모리 저장소가 흉내 내지 못한다. 실제 역할(core_partner·core_ops)로 부른다.
// 규칙과 응답은 test/production-edit.http.test.ts가 본다.
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { place, productionImage, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { layoutVenueId } from '../src/modules/catalog/domain/seatmap-layout.js';
import { FakeIdentity, eventBody, NOW_MS, productionBody, quiet, testMedia } from '../test/support.js';
import { RecordingPayoutRegistration } from '../test/payout-registration-double.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const DAY = 86_400_000;
const TENANT = randomUUID();
const OTHER = randomUUID();
const PLACE = randomUUID();
const identity = new FakeIdentity();
const media = testMedia();

let pg: PostgresContainer;
let admin: Database;
let partnerDb: Database;
const pools: Database[] = [];
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-production-edit-int', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  const app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 3);
  const ops = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 2);
  pools.push(app, partnerDb, ops, admin);
  await admin.db.insert(promoter).values([{ id: TENANT, legalName: '(주)피켓공연' }, { id: OTHER, legalName: '(주)다른공연' }]);
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  svc = await createService({
    name: 'core-svc-production-edit',
    module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partnerDb, opsDatabase: ops, media, payoutRegistration: new RecordingPayoutRegistration() }),
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: 'internal-token-for-production-edit-int' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 240_000);

afterAll(async () => {
  await svc?.close();
  await Promise.allSettled(pools.map((p) => p.close()));
  pg?.stop();
});

const partner = () => identity.partner(TENANT, 'partner_admin');
async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, body?: unknown) {
  const r = await svc.http.inject({ method, url, headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
  return { status: r.statusCode, body: (r.payload === '' ? {} : JSON.parse(r.payload)) as Record<string, any>, text: r.payload };
}

let days = 0;
function round(o: Record<string, unknown> = {}) {
  const shift = days++ * DAY;
  const at = (iso: string) => new Date(Date.parse(iso) + shift).toISOString();
  return eventBody({ openAt: at('2026-11-20T11:00:00Z'), startsAt: at('2027-06-24T10:00:00Z'), endsAt: at('2027-06-24T12:30:00Z'), ...o });
}

const SEATMAP = {
  canvas: { width: 1000, height: 800 },
  stage: [],
  priceTiers: [{ tierId: 'R', name: 'R석', price: 150_000 }],
  sections: [{ sectionId: 'A', name: 'A구역', shape: { kind: 'RECT', points: [[0, 0], [500, 0], [500, 500], [0, 500]] }, tierId: 'R', gateZone: 'G1', seats: [{ seatId: 'A-1', row: '1', number: 1, x: 100, y: 100 }] }],
};

interface Show {
  id: string;
  eventIds: string[];
}

/** 화면이 하는 대로 등록하고 좌석맵을 저장한다. 이미지 행만 바로 넣는다 */
async function register(events = [round()]): Promise<Show> {
  const r = await call('POST', '/v1/partner/productions', { ...partner(), 'idempotency-key': randomUUID() }, productionBody(PLACE, { kopisFields: { producer: '피켓 기획' }, events }));
  expect(r.status, r.text).toBe(201);
  const show = { id: r.body.productionId as string, eventIds: r.body.eventIds as string[] };
  const at = new Date(NOW_MS);
  await admin.db.insert(productionImage).values((['POSTER', 'DETAIL'] as const).map((kind) => ({ id: randomUUID(), productionId: show.id, promoterId: TENANT, kind, alt: kind, displayOrder: 0, width: 1200, height: 1600, createdAt: at, updatedAt: at })));
  const map = await call('PUT', `/v1/partner/productions/${show.id}/seatmap`, { ...partner(), 'if-match': '"0"' }, SEATMAP);
  expect(map.status, map.text).toBe(200);
  return show;
}

const approve = (show: Show, eventIds: string[], scale = 'SMALL') =>
  call('POST', `/v1/ops/sale-reviews/${show.id}/approvals`, identity.ops('operator'), { scales: eventIds.map((eventId) => ({ eventId, scale })), placeId: PLACE });

async function approvedShow(scale = 'SMALL'): Promise<Show> {
  const show = await register();
  const submitted = await call('POST', `/v1/partner/productions/${show.id}/sale-review`, { ...partner(), 'idempotency-key': randomUUID() }, {
    seller: { legalName: '(주)피켓공연', representative: '대표자', address: '서울 어딘가 1', phone: '02-0000-0000', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' },
    payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' },
    accessibleSeating: { confirmed: true },
  });
  expect(submitted.status, submitted.text).toBe(202);
  const r = await approve(show, show.eventIds, scale);
  expect(r.status, r.text).toBe(200);
  return show;
}

const eventRow = async (id: string) => (await admin.pool.query('select per_person_limit, virtual_account_allowed, reentry_allowed, version::int from event where id = $1', [id])).rows[0] as Record<string, unknown> | undefined;
const count = async (table: string, column: string, id: string) => Number((await admin.pool.query(`select count(*) from ${table} where ${column} = $1`, [id])).rows[0].count);
const layoutFor = async (eventId: string) => (await call('GET', `/internal/v1/events/${eventId}/seat-layout`, { 'x-peaket-internal-token': 'internal-token-for-production-edit-int' })).body;

describe('회차마다 가상계좌를 받을지 정한다(POL-014)', () => {
  test('P-T101 ① 승인 전 회차는 core_partner가 바로 고치고, 승인된 회차는 변경분에 두었다가 core_ops의 승인으로 옮긴다', async () => {
    const draft = await register();
    expect(await call('PATCH', `/v1/partner/events/${draft.eventIds[0]}`, { ...partner(), 'if-match': '"1"' }, { virtualAccountAllowed: false })).toMatchObject({ status: 200, body: { pending: false } });
    expect(await eventRow(draft.eventIds[0]!)).toMatchObject({ virtual_account_allowed: false });

    const show = await approvedShow();
    const [eventId] = show.eventIds as [string];
    expect(await layoutFor(eventId)).toMatchObject({ virtualAccountAllowed: true });
    const { version } = (await eventRow(eventId))!;
    const patched = await call('PATCH', `/v1/partner/events/${eventId}`, { ...partner(), 'if-match': `"${version}"` }, { virtualAccountAllowed: false, perPersonLimit: 2 });
    expect(patched, patched.text).toMatchObject({ status: 200, body: { pending: true } });
    expect(await eventRow(eventId)).toMatchObject({ virtual_account_allowed: true, per_person_limit: 4 });
    const waiting = await call('GET', `/v1/partner/productions/${show.id}`, partner());
    expect(waiting.body.events[0]).toMatchObject({ virtualAccountAllowed: true, pendingChange: { virtualAccountAllowed: false, perPersonLimit: 2 } });

    const added = await call('POST', `/v1/partner/productions/${show.id}/events`, { ...partner(), 'idempotency-key': randomUUID() }, round({ reentryAllowed: true, virtualAccountAllowed: false }));
    expect(added.status, added.text).toBe(201);
    const approved = await approve(show, [eventId, added.body.eventId]);
    expect(approved.status, approved.text).toBe(200);
    expect(await eventRow(eventId)).toMatchObject({ virtual_account_allowed: false, per_person_limit: 2 });
    expect(await eventRow(added.body.eventId)).toMatchObject({ virtual_account_allowed: false, reentry_allowed: true });
    expect(await layoutFor(eventId)).toMatchObject({ virtualAccountAllowed: false });
  });

  test('P-T101 ② 대형으로 승인된 회차는 파트너가 켜 두어도 구매 서버에 받지 않는다고 준다', async () => {
    const show = await approvedShow('LARGE');
    expect(await eventRow(show.eventIds[0]!)).toMatchObject({ virtual_account_allowed: true });
    expect(await layoutFor(show.eventIds[0]!)).toMatchObject({ virtualAccountAllowed: false });
  });

  test('P-T101 ③ 코드가 틀려도 core_partner는 승인된 회차의 가상계좌 칸을 바로 고치지 못한다(트리거 42501)', async () => {
    const show = await approvedShow();
    await expect(partnerDb.transaction((tx) => tx.execute(sql`update event set virtual_account_allowed = false where id = ${show.eventIds[0]}::uuid`), { tenantId: TENANT })).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('공연 설명·기획사 고치기(P-12)', () => {
  test('WI-22 ③ 승인된 공연의 설명과 전산망 칸을 core_partner가 바로 고친다', async () => {
    const show = await approvedShow();
    const { version } = (await call('GET', `/v1/partner/productions/${show.id}`, partner())).body;
    const description = { v: 1, blocks: [{ t: 'p', c: [{ t: 'text', v: '새 설명' }] }] };
    const r = await call('PATCH', `/v1/partner/productions/${show.id}`, { ...partner(), 'if-match': `"${version}"` }, { description, kopisFields: { notice: '늦으면 못 들어갑니다' } });
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ description, kopisFields: { producer: '피켓 기획', notice: '늦으면 못 들어갑니다' }, saleReview: 'APPROVED' });
    const row = (await admin.pool.query('select description, pending_revision from production where id = $1', [show.id])).rows[0];
    expect(row.description).toBe('새 설명');
  });
});

describe('승인된 적이 없는 공연·회차 지우기(P-35)', () => {
  test('WI-24 ⑤ 공연을 지우면 회차·배치본·좌석·이미지 행이 함께 사라지고 다른 이름은 검색에서 내린다. 다른 파트너는 404다', async () => {
    const show = await register([round(), round()]);
    const vid = layoutVenueId(show.id);
    expect([await count('event', 'production_id', show.id), await count('seat', 'venue_id', vid), await count('production_image', 'production_id', show.id)]).toEqual([2, 1, 2]);
    expect((await call('DELETE', `/v1/partner/productions/${show.id}`, identity.partner(OTHER, 'partner_admin'))).status).toBe(404);
    const r = await call('DELETE', `/v1/partner/productions/${show.id}`, partner());
    expect(r.status, r.text).toBe(204);
    for (const [table, column, id] of [['production', 'id', show.id], ['event', 'production_id', show.id], ['production_image', 'production_id', show.id], ['venue', 'id', vid], ['section', 'venue_id', vid], ['seat', 'venue_id', vid], ['price_tier', 'venue_id', vid]] as const) {
      expect(await count(table, column, id), table).toBe(0);
    }
    expect(Number((await admin.pool.query('select count(*) from search_alias where target_id = $1 and removed_at is null', [show.id])).rows[0].count)).toBe(0);
    expect((await call('GET', `/v1/partner/productions/${show.id}`, partner())).status).toBe(404);
  });

  test('WI-24 ⑥ 회차 하나를 지우고, 승인된 공연에서는 더해 놓은 회차만 변경분에서 뺀다', async () => {
    const draft = await register([round(), round()]);
    expect((await call('DELETE', `/v1/partner/events/${draft.eventIds[0]}`, partner())).status).toBe(204);
    expect(await count('event', 'production_id', draft.id)).toBe(1);

    const show = await approvedShow();
    const added = await call('POST', `/v1/partner/productions/${show.id}/events`, { ...partner(), 'idempotency-key': randomUUID() }, round());
    expect((await call('DELETE', `/v1/partner/events/${added.body.eventId}`, identity.partner(OTHER, 'partner_admin'))).status).toBe(404);
    const r = await call('DELETE', `/v1/partner/events/${added.body.eventId}`, partner());
    expect(r.status, r.text).toBe(204);
    expect((await call('GET', `/v1/partner/productions/${show.id}`, partner())).body).toMatchObject({ hasPendingRevision: false, pendingRevisionFields: [] });
    expect((await call('DELETE', `/v1/partner/events/${show.eventIds[0]}`, partner())).status).toBe(409);
  });

  test('WI-24 ⑦ 코드가 틀려도 core_partner는 승인된 적이 있는 공연과 회차를 지우지 못한다(행 보안으로 0줄)', async () => {
    const show = await approvedShow();
    const deleted = await partnerDb.transaction(async (tx) => {
      const events = await tx.execute(sql`delete from event where production_id = ${show.id}::uuid`);
      const productions = await tx.execute(sql`delete from production where id = ${show.id}::uuid`);
      return [events.rowCount, productions.rowCount];
    }, { tenantId: TENANT });
    expect(deleted).toEqual([0, 0]);
    expect([await count('event', 'production_id', show.id), await count('production', 'id', show.id)]).toEqual([1, 1]);
  });
});
