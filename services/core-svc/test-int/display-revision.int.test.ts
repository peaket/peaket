// 팬에게 보인 공연·상품 표시의 판본(ADR-0581, U-01, 전자상거래법 시행령 제6조 제1항 제1호, docs/data.md production_revision·product_revision).
// 표시를 바꾸는 길이 여럿이라 DB 트리거가 적는다. 실제 PostgreSQL에서 역할마다 고친 뒤 판본을 본다.
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { CORE_MAINTENANCE_TASK_NAMES, coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { purgeDisplayRevisions } from '../src/display-revision-retention.js';
import { artist, event, place, priceTier, production, productionArtist, productionImage, promoter, venue } from '../src/modules/catalog/adapters/db/schema.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

let pg: PostgresContainer;
let admin: Database;
let partner: Database;
let ops: Database;
let maintenance: Database;
const TENANT = randomUUID();
const PLACE = randomUUID();
const ARTIST = randomUUID();

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-display-revision-it', max: 4 });
  partner = await loginFor(admin, pg, 'core_partner_display', 'core_partner', 2);
  ops = await loginFor(admin, pg, 'core_ops_display', 'core_ops', 2);
  maintenance = await loginFor(admin, pg, 'core_maintenance_display', 'core_maintenance', 2);
  await admin.db.insert(promoter).values({ id: TENANT, legalName: '(주)피켓공연', representative: '김대표', phone: '02-0000-0000' });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  await admin.db.insert(artist).values({ id: ARTIST, name: 'LUMEN', createdBy: randomUUID() });
}, 240_000);
afterAll(async () => {
  await Promise.allSettled([partner?.close(), ops?.close(), maintenance?.close(), admin?.close()]);
  pg?.stop();
});

interface Revision {
  revision_no: number;
  content: Record<string, unknown> & { prices: { name: string; price: number }[]; events: { startsAt: string }[]; seller: Record<string, unknown>; place: { name: string }; artists: string[]; images: { alt: string }[] };
  shown_from: Date;
  shown_to: Date | null;
}
const revisions = async (id: string, kind: 'production' | 'product' = 'production'): Promise<Revision[]> =>
  (await admin.pool.query(`select revision_no, content, shown_from, shown_to from ${kind}_revision where ${kind}_id = $1 order by revision_no`, [id])).rows as Revision[];

async function draft(): Promise<{ productionId: string; eventId: string; venueId: string }> {
  const [productionId, eventId, venueId] = [randomUUID(), randomUUID(), randomUUID()];
  await admin.db.transaction(async (tx) => {
    await tx.insert(production).values({ id: productionId, promoterId: TENANT, placeId: PLACE, title: '겨울 콘서트', genre: '콘서트', description: '첫 설명' });
    await tx.insert(venue).values({ id: venueId, kind: 'LAYOUT', promoterId: TENANT });
    await tx.insert(priceTier).values({ venueId, tierId: 'R', promoterId: TENANT, name: 'R석', price: 100_000, displayOrder: 0 });
    await tx.insert(event).values({ id: eventId, productionId, promoterId: TENANT, venueId, openAt: new Date('2027-01-01T11:00:00Z'), startsAt: new Date('2027-02-01T10:00:00Z'), endsAt: new Date('2027-02-01T12:00:00Z') });
    await tx.insert(productionArtist).values({ productionId, artistId: ARTIST, sortOrder: 0 });
    await tx.insert(productionImage).values({ id: randomUUID(), productionId, promoterId: TENANT, kind: 'POSTER', alt: '포스터', displayOrder: 0, width: 1200, height: 1600, createdAt: new Date(), updatedAt: new Date() });
  });
  return { productionId, eventId, venueId };
}
const approve = (productionId: string) => ops.pool.query("update production set sale_review = 'APPROVED', sale_approved_at = now() where id = $1", [productionId]);

describe('공연 표시의 판본(U-01)', () => {
  test('U-01 ① 승인 전에는 남기지 않고, 승인하면 가격·판매자·회차·취소 규정·이미지가 든 첫 판본이 생긴다', async () => {
    const p = await draft();
    expect(await revisions(p.productionId)).toEqual([]);
    await approve(p.productionId);
    const [first, ...rest] = await revisions(p.productionId);
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ revision_no: 1, shown_to: null });
    expect(first!.content).toMatchObject({
      title: '겨울 콘서트', description: '첫 설명', salePolicy: null, artists: ['LUMEN'], place: { name: '피켓홀', address: '서울 어딘가 1' },
      prices: [{ tierId: 'R', name: 'R석', price: 100_000 }], seller: { legalName: '(주)피켓공연', representative: '김대표', phone: '02-0000-0000' },
      images: [{ kind: 'POSTER', alt: '포스터' }],
    });
    expect(Date.parse(first!.content.events[0]!.startsAt)).toBe(Date.parse('2027-02-01T10:00:00Z'));
  });

  test('U-01 ② 어느 길로 고쳐도 앞 판본을 닫고 새 판본을 남기며, 보이지 않는 칸만 바뀌면 남기지 않는다', async () => {
    const p = await draft();
    await approve(p.productionId);
    // 한 트랜잭션에서 두 표를 고쳐도 판본은 하나다
    await admin.db.transaction(async (tx) => {
      await tx.update(priceTier).set({ price: 120_000 }).where(eq(priceTier.venueId, p.venueId));
      await tx.update(event).set({ startsAt: new Date('2027-02-01T10:30:00Z'), version: 2 }).where(eq(event.id, p.eventId));
    });
    let rows = await revisions(p.productionId);
    expect(rows.map((r) => [r.revision_no, r.content.prices[0]!.price])).toEqual([[1, 100_000], [2, 120_000]]);
    expect(rows[0]!.shown_to).toEqual(rows[1]!.shown_from);

    // 파트너가 승인 없이 바로 바꾸는 이미지 설명, 관제가 바꾸는 판매자 정보와 공연장 이름, 취소 규정
    await partner.transaction(async (tx) => tx.execute(sql`update production_image set alt = '새 포스터' where production_id = ${p.productionId}::uuid`), { tenantId: TENANT });
    await ops.pool.query("update promoter set phone = '02-1111-2222' where id = $1", [TENANT]);
    await admin.pool.query("update place set name = '피켓 아레나' where id = $1", [PLACE]);
    await ops.pool.query(`update production set sale_policy = '[{"kind":"refund"}]'::jsonb where id = $1`, [p.productionId]);
    rows = await revisions(p.productionId);
    expect(rows).toHaveLength(6);
    expect(rows.slice(2).map((r) => [r.content.images[0]!.alt, r.content.seller.phone, r.content.place.name, r.content.salePolicy !== null])).toEqual([
      ['새 포스터', '02-0000-0000', '피켓홀', false],
      ['새 포스터', '02-1111-2222', '피켓홀', false],
      ['새 포스터', '02-1111-2222', '피켓 아레나', false],
      ['새 포스터', '02-1111-2222', '피켓 아레나', true],
    ]);
    expect(rows.filter((r) => r.shown_to === null)).toHaveLength(1);

    // 규모·판 번호·재승인 대기 변경분은 팬에게 보이지 않는다
    await ops.pool.query("update event set scale = 'SMALL', version = 9 where id = $1", [p.eventId]);
    await ops.pool.query(`update production set pending_revision = '{"title":"바꿀 이름"}'::jsonb, sale_review = 'SUBMITTED' where id = $1`, [p.productionId]);
    expect(await revisions(p.productionId)).toHaveLength(6);
  });

  test('U-01 ③ 판매를 중지하면 보인 기간이 끝나고, 다시 열면 새 판본이 생긴다', async () => {
    const p = await draft();
    await approve(p.productionId);
    await admin.pool.query("update production set sale_review = 'SUSPENDED' where id = $1", [p.productionId]);
    expect((await revisions(p.productionId)).map((r) => r.shown_to !== null)).toEqual([true]);
    await admin.pool.query("update production set sale_review = 'APPROVED' where id = $1", [p.productionId]);
    expect((await revisions(p.productionId)).map((r) => [r.revision_no, r.shown_to === null])).toEqual([[1, false], [2, true]]);
  });

  test('U-01 ④ 같은 표시를 동시에 고쳐도 열린 판본은 하나이고 마지막 내용이 남는다', async () => {
    const p = await draft();
    await approve(p.productionId);
    await Promise.all(Array.from({ length: 8 }, (_, i) => admin.pool.query('update production set description = $1 where id = $2', [`설명 ${i}`, p.productionId])));
    const rows = await revisions(p.productionId);
    const now = (await admin.pool.query('select description from production where id = $1', [p.productionId])).rows[0].description as string;
    expect(rows.filter((r) => r.shown_to === null).map((r) => r.content.description)).toEqual([now]);
    expect(rows.map((r) => r.revision_no)).toEqual(rows.map((_, i) => i + 1));
  });
});

describe('상품 표시의 판본(U-01)', () => {
  test('U-01 ⑤ 게시한 상품의 가격·고시 항목·판매자가 바뀔 때마다 남기고, 숨기면 닫는다', async () => {
    const id = randomUUID();
    const tenant = randomUUID();
    await admin.db.insert(promoter).values({ id: tenant, legalName: '(주)굿즈' });
    await admin.pool.query(`insert into product (id, promoter_id, type, name, price, fulfillments, attributes, updated_at) values ($1, $2, 'MERCH', '응원봉', 30000, '{DELIVERY}', '{"material":"ABS"}', now())`, [id, tenant]);
    expect(await revisions(id, 'product')).toEqual([]);
    await admin.pool.query("update product set status = 'PUBLISHED', published_at = now() where id = $1", [id]);
    await admin.pool.query('update product set price = 35000 where id = $1', [id]);
    await admin.pool.query("update promoter set address = '서울 새 주소' where id = $1", [tenant]);
    await admin.pool.query("update product set status = 'HIDDEN' where id = $1", [id]);
    const rows = await revisions(id, 'product');
    expect(rows.map((r) => [r.content.price, (r.content.seller as { address: string | null }).address, r.shown_to !== null])).toEqual([
      [30000, null, true],
      [35000, null, true],
      [35000, '서울 새 주소', true],
    ]);
    expect(rows[0]!.content).toMatchObject({ name: '응원봉', attributes: { material: 'ABS' }, seller: { legalName: '(주)굿즈' } });
  });
});

describe('보존 6개월(U-01)', () => {
  test('U-01 ⑥ 보이는 중이거나 끝난 지 6개월이 안 된 기록은 표 주인도 지우거나 고치지 못하고, 정비 일은 지난 것만 지운다', async () => {
    const p = await draft();
    await approve(p.productionId);
    await admin.pool.query("update production set description = '두 번째' where id = $1", [p.productionId]);
    const old = randomUUID();
    const add = (no: number, ago: string) => admin.pool.query(`insert into production_revision (production_id, revision_no, content, shown_from, shown_to) values ($1, $2, '{}', now() - interval '2 years', now() - $3::interval)`, [old, no, ago]);
    await add(1, '6 months 1 hour');
    await add(2, '5 months 29 days');
    for (const db of [admin, maintenance]) {
      await expect(db.pool.query('delete from production_revision where production_id = $1', [p.productionId])).rejects.toMatchObject({ code: '42501' });
      await expect(db.pool.query('delete from production_revision where production_id = $1 and revision_no = 2', [old])).rejects.toMatchObject({ code: '42501' });
    }
    await expect(admin.pool.query("update production_revision set content = '{}' where production_id = $1", [p.productionId])).rejects.toMatchObject({ code: '42501' });
    await expect(admin.pool.query('truncate production_revision')).rejects.toMatchObject({ code: '42501' });
    // 앱 역할은 기록을 만들거나 고칠 권한이 없다
    for (const db of [partner, ops]) await expect(db.pool.query("insert into production_revision (production_id, revision_no, content, shown_from) values (gen_random_uuid(), 1, '{}', now())")).rejects.toMatchObject({ code: '42501' });

    expect(CORE_MAINTENANCE_TASK_NAMES).toContain('display-revision-purge');
    expect(coreMaintenanceTasks(maintenance, systemClock, {}).tasks.map((t) => t.name)).toContain('display-revision-purge');
    expect(await purgeDisplayRevisions(maintenance, systemClock, 100)).toEqual({ production: 1, product: 0 });
    expect((await revisions(old)).map((r) => r.revision_no)).toEqual([2]);
    expect(await revisions(p.productionId)).toHaveLength(2);
    expect(await purgeDisplayRevisions(maintenance, systemClock, 100)).toEqual({ production: 0, product: 0 });
  });
});
