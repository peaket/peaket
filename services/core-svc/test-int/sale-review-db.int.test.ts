// 관제 판매 승인 목록·상세·반려와 파트너 요청·현황·변경 취소를 실제 PostgreSQL 0034 권한으로 한 번 돈다(S-T41 ①③④⑤, BAT-616 RV-03·RV-04).
// HTTP 시험은 메모리 저장소라 Drizzle 경로와 core_partner·core_ops 열 권한, 커서의 ::uuid 캐스트를 보지 못한다. 여기서 그 길을 지난다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { type Clock, createDatabase, createService, type Database } from '@peaket/platform';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { artist, event, place, production, productionArtist, productionImage, promoter, saleEligibilityList, seat, section, venue } from '../src/modules/catalog/adapters/db/schema.js';
import { DrizzleScaleChangeAuditStore } from '../src/modules/catalog/index.js';
import { LOCK_BEFORE_SALE_MS } from '../src/modules/catalog/domain/sale-eligibility.js';
import { layoutVenueId } from '../src/modules/catalog/domain/seatmap-layout.js';
import { RecordingPayoutRegistration, type RegisterInput } from '../test/payout-registration-double.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { layoutDoc, publishLayoutRow } from '../test/published-layout.js';
import { loginFor } from './roles.js';

const NOW = Date.parse('2026-11-21T00:00:00Z');
const clock: Clock = { now: () => NOW, monotonicMs: () => performance.now() };
const identity = new FakeIdentity();
const TENANT = randomUUID();
const PLACE = randomUUID();
/** 등록할 때 저장된 상호. 요청에 적은 상호가 이와 다르면 바로 덮지 않는다(ADR-0665 결정 4) */
const STORED_LEGAL_NAME = '(주)피켓공연';
const SELLER = {
  legalName: '(주)실제디비공연',
  representative: '김대표',
  address: '서울 실제로 1',
  phone: '02-9000-0001',
  email: 'db-seller@example.test',
  businessRegNo: '987-65-43210',
  mailOrderReportNo: '2026-서울-4321',
};

/** 등록이 도는 사이에 다른 연결의 쓰기가 끼어드는 순서를 만든다(답은 짝 대역 그대로). 읽기의 기본 답은 '둘 다 꺼짐'이라 앞의 시험이 쓰던 조립과 같다 */
class InterruptedPayout extends RecordingPayoutRegistration {
  during: (() => Promise<void>) | undefined;
  override async register(input: RegisterInput): Promise<{ holderChecked: boolean }> {
    const answer = await super.register(input);
    await this.during?.();
    return answer;
  }
}
const payout = new InterruptedPayout();

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let opsDb: Database;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-sale-review-db-it', max: 4 });
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 4);
  opsDb = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 4);
  await admin.db.insert(promoter).values({ id: TENANT, legalName: STORED_LEGAL_NAME });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  svc = await createService({
    name: 'core-svc-sale-review-db',
    module: AppModule.register({ database: appDb, notifyDatabase: appDb, partnerDatabase: partnerDb, opsDatabase: opsDb, media: testMedia(), payoutRegistration: payout }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 240_000);

afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await Promise.allSettled([appDb?.close(), partnerDb?.close(), opsDb?.close(), admin?.close()]);
  pg?.stop();
});

const partnerAdmin = () => identity.partner(TENANT, 'partner_admin');
const opsViewer = () => identity.ops('viewer');
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string; status: number; title: string };

const request = (headers: Record<string, string>, productionId: string) =>
  svc.http.inject({ method: 'POST', url: `/v1/partner/productions/${productionId}/sale-review`, headers: { ...headers, 'idempotency-key': randomUUID(), 'content-type': 'application/json' }, payload: JSON.stringify({ seller: SELLER, payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' }, accessibleSeating: { confirmed: true } }) });
const cancel = (headers: Record<string, string>, productionId: string) => svc.http.inject({ method: 'DELETE', url: `/v1/partner/productions/${productionId}/sale-review`, headers });
const partnerStatus = (headers: Record<string, string>, productionId: string) => svc.http.inject({ method: 'GET', url: `/v1/partner/productions/${productionId}/sale-review`, headers });
const list = (headers: Record<string, string>, q = '') => svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews${q}`, headers });
const detail = (headers: Record<string, string>, productionId: string) => svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${productionId}`, headers });
const rejection = (headers: Record<string, string>, productionId: string, body: unknown) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/sale-reviews/${productionId}/rejections`, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const approval = async (headers: Record<string, string>, productionId: string, body: unknown) => {
  await publishLayoutRow(admin, productionId);
  return svc.http.inject({ method: 'POST', url: `/v1/ops/sale-reviews/${productionId}/approvals`, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
};

/** 이미지 행을 넣는다(파일은 만들지 않는다: 승인 요청은 행만 센다) */
async function putImages(productionId: string, kinds: ('POSTER' | 'DETAIL')[]): Promise<void> {
  if (kinds.length === 0) return;
  const at = new Date(NOW - 86_400_000);
  await admin.db
    .insert(productionImage)
    .values(kinds.map((kind, i) => ({ id: randomUUID(), productionId, promoterId: TENANT, kind, alt: `${kind} ${i}`, displayOrder: kind === 'POSTER' ? 0 : i, width: 1200, height: 1600, createdAt: at, updatedAt: at })));
}

/** 실제 DB에 공연 하나와 비취소 회차 하나를 넣는다. 요청·목록·상세·반려가 모두 이 행을 쓴다 */
async function makeProduction(
  o: {
    saleReview?: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
    approvedAt?: Date | null;
    submittedAt?: Date | null;
    createdAt?: Date;
    cancelled?: boolean;
    placeId?: string | null;
    requestedPlace?: { name: string; address: string };
    requestedArtists?: { name: string; sortOrder: number }[];
    /** 넣을 이미지. 기본은 승인 요청에 필요한 최소다(WI-11) */
    images?: ('POSTER' | 'DETAIL')[];
    openAt?: Date;
  } = {},
) {
  const productionId = randomUUID();
  const title = `겨울 콘서트-${productionId.slice(0, 8)}`;
  await admin.db.insert(production).values({
    id: productionId,
    promoterId: TENANT,
    placeId: o.placeId === undefined ? PLACE : o.placeId,
    ...(o.requestedPlace !== undefined ? { requestedPlace: o.requestedPlace } : {}),
    ...(o.requestedArtists !== undefined ? { requestedArtists: o.requestedArtists } : {}),
    title,
    genre: '콘서트',
    kopisFields: { producer: '피켓 기획' },
    saleReview: o.saleReview ?? 'DRAFT',
    ...(o.approvedAt !== undefined ? { saleApprovedAt: o.approvedAt } : {}),
    ...(o.submittedAt !== undefined ? { saleSubmittedAt: o.submittedAt } : {}),
    ...(o.createdAt !== undefined ? { createdAt: o.createdAt } : {}),
  });
  await putImages(productionId, o.images ?? ['POSTER', 'DETAIL']);
  await publishLayoutRow(admin, productionId);
  const eventId = randomUUID();
  const startsAt = new Date('2026-12-20T10:00:00.000Z');
  await admin.db.insert(event).values({
    id: eventId,
    productionId,
    promoterId: TENANT,
    openAt: o.openAt ?? new Date(startsAt.getTime() - 3 * 86_400_000),
    startsAt,
    endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
    perPersonLimit: 4,
    version: 1,
  });
  if (o.cancelled) {
    await admin.db.insert(event).values({
      id: randomUUID(),
      productionId,
      promoterId: TENANT,
      openAt: new Date(startsAt.getTime() - 2 * 86_400_000),
      startsAt: new Date(startsAt.getTime() + 86_400_000),
      endsAt: new Date(startsAt.getTime() + 86_400_000 + 2 * 3_600_000),
      perPersonLimit: 4,
      version: 1,
      status: 'CANCELLED',
    });
  }
  return { productionId, eventId, title };
}

async function productionRow(productionId: string) {
  const r = await admin.pool.query('select sale_review, sale_submitted_at, rejection_reason from production where id = $1', [productionId]);
  return r.rows[0] as { sale_review: string; sale_submitted_at: Date | null; rejection_reason: string | null };
}

/** 판매자 행을 잠근 채 두 요청을 차례로 세우고 한꺼번에 푼다. 먼저 기다린 쪽이 먼저 잠근다 */
async function queued<T>(promoterId: string, requests: readonly (() => Promise<T>)[]): Promise<T[]> {
  const holder = await admin.pool.connect();
  try {
    await holder.query('begin');
    await holder.query('select 1 from promoter where id = $1 for update', [promoterId]);
    const running: Promise<T>[] = [];
    for (const [n, start] of requests.entries()) {
      running.push(start());
      await vi.waitFor(async () => expect((await admin.pool.query("select 1 from pg_stat_activity where usename in ('core_ops_login', 'core_partner_login') and wait_event_type = 'Lock'")).rowCount).toBe(n + 1), { timeout: 10_000, interval: 50 });
    }
    await holder.query('rollback');
    return await Promise.all(running);
  } finally {
    holder.release();
  }
}

describe('관제 판매 승인 실제 PostgreSQL 경로(S-T41 ①③④⑤)', () => {
  test('S-T41 ①⑤_ core_partner가 비어 있던 판매자 정보를 채우고 다른 상호는 변경 요청으로 남기며, core_ops가 목록·상세를 읽는다(목록은 연락처·사업자번호 0건, 상세는 판매자 정보)', async () => {
    const p = await makeProduction();
    const r = await request(partnerAdmin(), p.productionId);
    expect(r.statusCode).toBe(202);
    expect(JSON.parse(r.payload)).toEqual({ status: 'SUBMITTED' });

    const row = await productionRow(p.productionId);
    expect(row.sale_review).toBe('SUBMITTED');
    expect(row.sale_submitted_at).not.toBeNull();
    expect(row.rejection_reason).toBeNull();

    const seller = (await admin.pool.query('select legal_name, representative, address, phone, email, business_reg_no, mail_order_report_no, exemption_basis, verified_at from promoter where id = $1', [TENANT])).rows[0] as Record<string, unknown>;
    expect(seller).toMatchObject({
      legal_name: STORED_LEGAL_NAME,
      representative: SELLER.representative,
      address: SELLER.address,
      phone: SELLER.phone,
      email: SELLER.email,
      business_reg_no: SELLER.businessRegNo,
      mail_order_report_no: SELLER.mailOrderReportNo,
      exemption_basis: null,
      verified_at: null,
    });
    const pending = (await admin.pool.query('select changes, status from seller_profile_change where promoter_id = $1', [TENANT])).rows;
    expect(pending).toEqual([{ changes: expect.anything(), status: 'IN_REVIEW' }]);
    expect(JSON.stringify(pending[0])).toContain(SELLER.legalName);
    // 계좌 모양만 보고 저장하지 않는다(지급대행 연동 전, LCH-110)
    const stored = JSON.stringify((await admin.pool.query('select * from promoter where id = $1', [TENANT])).rows);
    expect(stored).not.toContain('1002-345-678901');
    expect(stored).not.toContain('홍길동');

    const s = await partnerStatus(partnerAdmin(), p.productionId);
    expect(s.statusCode).toBe(200);
    expect(s.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(s.payload)).toMatchObject({ saleReview: 'SUBMITTED', rejectionReason: null, seller: { legalName: STORED_LEGAL_NAME, phone: SELLER.phone } });

    const l = await list(opsViewer(), '?status=SUBMITTED&limit=100');
    expect(l.statusCode).toBe(200);
    expect(l.headers['cache-control']).toBe('no-store');
    const items = JSON.parse(l.payload).items as { productionId: string; promoterName: string }[];
    const item = items.find((x) => x.productionId === p.productionId);
    expect(item?.promoterName).toBe(STORED_LEGAL_NAME);
    expect(item).not.toHaveProperty('seller');
    expect(l.payload).not.toContain(SELLER.phone);
    expect(l.payload).not.toContain(SELLER.businessRegNo);

    const d = await detail(opsViewer(), p.productionId);
    expect(d.statusCode).toBe(200);
    expect(d.headers['cache-control']).toBe('no-store');
    const out = JSON.parse(d.payload) as { seller: Record<string, unknown>; events: { eventId: string }[]; rejectionReason: string | null };
    expect(out.seller).toMatchObject({ legalName: STORED_LEGAL_NAME, representative: SELLER.representative, phone: SELLER.phone, businessRegNo: SELLER.businessRegNo });
    expect(out.events.map((e) => e.eventId)).toEqual([p.eventId]);
    expect(out.rejectionReason).toBeNull();
  });

  test('S-T41 ⑤⑫ 상세는 등록 공연장·휠체어 확인·취소 회차를 주고, 새 공연장 요청은 요청 이름을 준다(RV-06)', async () => {
    const p = await makeProduction({ cancelled: true });
    const before = await request(partnerAdmin(), p.productionId);
    expect(before.statusCode).toBe(202);
    const d = await detail(opsViewer(), p.productionId);
    expect(d.statusCode).toBe(200);
    const out = JSON.parse(d.payload) as {
      title: string;
      placeId: string | null;
      placeName: string | null;
      requestedPlace: boolean;
      accessibleSeatingCheck: boolean | null;
      events: { eventId: string; status: string }[];
    };
    expect(out).toMatchObject({ title: p.title, placeId: PLACE, placeName: '피켓홀', requestedPlace: false, accessibleSeatingCheck: true });
    expect(out.events.map((e) => e.status).sort()).toEqual(['CANCELLED', 'SCHEDULED']);

    const partner = JSON.parse((await partnerStatus(partnerAdmin(), p.productionId)).payload) as { title: string };
    expect(partner.title).toBe(p.title);

    const requested = await makeProduction({ saleReview: 'SUBMITTED', submittedAt: new Date(NOW), placeId: null, requestedPlace: { name: '새 공연장', address: '서울 새로 2' } });
    const rd = JSON.parse((await detail(opsViewer(), requested.productionId)).payload) as { placeId: string | null; placeName: string | null; requestedPlace: boolean };
    expect(rd).toMatchObject({ placeId: null, placeName: '새 공연장', requestedPlace: true });
  });

  test('S-T41 ⑤ RV-06 제출·승인 시각이 없는 SUBMITTED 목록은 created_at 차례로 온다', async () => {
    const older = await makeProduction({ saleReview: 'SUBMITTED', submittedAt: null, createdAt: new Date('2026-01-01T00:00:00.000Z') });
    const newer = await makeProduction({ saleReview: 'SUBMITTED', submittedAt: null, createdAt: new Date('2026-01-02T00:00:00.000Z') });
    const r = await list(opsViewer(), '?status=SUBMITTED&limit=100');
    expect(r.statusCode).toBe(200);
    const ids = (JSON.parse(r.payload).items as { productionId: string }[]).map((x) => x.productionId);
    expect(ids.indexOf(older.productionId)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(newer.productionId)).toBeGreaterThan(ids.indexOf(older.productionId));
  });

  test('S-T41 ④_ core_ops 반려가 rejection_reason을 실제 DB에 남기고 상세·파트너 현황이 같은 사유를 읽는다', async () => {
    const p = await makeProduction();
    expect((await request(partnerAdmin(), p.productionId)).statusCode).toBe(202);
    const reason = '사업자등록증 사본과 통신판매업 신고번호를 확인해 주세요';
    const r = await rejection(identity.ops('operator'), p.productionId, { reason });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ applied: true });

    const row = await productionRow(p.productionId);
    expect(row.sale_review).toBe('REJECTED');
    expect(row.rejection_reason).toBe(reason);

    expect((JSON.parse((await detail(opsViewer(), p.productionId)).payload) as { rejectionReason: string | null }).rejectionReason).toBe(reason);
    expect((JSON.parse((await partnerStatus(partnerAdmin(), p.productionId)).payload) as { rejectionReason: string | null }).rejectionReason).toBe(reason);
  });

  test('S-T41 ③_ core_partner 변경 취소가 실제 DB에서 pending·제출 시각·사유를 비우고 APPROVED로 돌린다', async () => {
    const p = await makeProduction({ saleReview: 'SUBMITTED', approvedAt: new Date(NOW - 86_400_000), submittedAt: new Date(NOW) });
    await admin.pool.query(`update production set rejection_reason = null where id = $1`, [p.productionId]);
    const r = await cancel(partnerAdmin(), p.productionId);
    expect(r.statusCode).toBe(204);
    const row = await productionRow(p.productionId);
    expect(row.sale_review).toBe('APPROVED');
    expect(row.sale_submitted_at).toBeNull();
    expect(row.rejection_reason).toBeNull();
  });

  test('S-T41 ⑤_ Drizzle 목록도 잘못된 커서 UUID·반복 쿼리·limit 밖을 400으로 막고, 참 커서는 ::uuid 캐스트를 지난다', async () => {
    for (const q of ['?status=SUBMITTED&limit=1', '?status=SUBMITTED&limit=2']) await request(partnerAdmin(), (await makeProduction()).productionId);

    const nonUuid = Buffer.from(JSON.stringify(['2026-11-20T00:00:00.000Z', 'x'])).toString('base64url');
    const badTime = Buffer.from(JSON.stringify(['언젠가', randomUUID()])).toString('base64url');
    const cases = [
      `?cursor=${nonUuid}`,
      `?cursor=${badTime}`,
      '?cursor=not-a-cursor',
      '?status=SUBMITTED&status=REJECTED',
      '?limit=1&limit=2',
      '?limit=0',
      '?limit=101',
      '?unknown=1',
    ];
    for (const q of cases) {
      const r = await list(opsViewer(), q);
      expect({ q, status: r.statusCode }).toEqual({ q, status: 400 });
      expect(problem(r).status, q).toBe(400);
    }

    const page1 = await list(opsViewer(), '?status=SUBMITTED&limit=1');
    expect(page1.statusCode).toBe(200);
    const first = JSON.parse(page1.payload) as { items: { productionId: string }[]; nextCursor: string | null };
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();
    const page2 = await list(opsViewer(), `?status=SUBMITTED&limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`);
    expect(page2.statusCode).toBe(200);
    const second = JSON.parse(page2.payload) as { items: { productionId: string }[] };
    expect(second.items).toHaveLength(1);
    expect(second.items[0]!.productionId).not.toBe(first.items[0]!.productionId);
  });

  test('LCH-080 ㉣·㉤_ 실제 DB에서 새 이름 아티스트·새 공연장을 승인과 함께 잇고 요청 칸을 비운다', async () => {
    const NEW_PLACE = randomUUID();
    const FIRST_ARTIST = randomUUID();
    const SECOND_ARTIST = randomUUID();
    await admin.db.insert(artist).values([
      { id: FIRST_ARTIST, name: '실제DB 아티스트', createdBy: randomUUID() },
      { id: SECOND_ARTIST, name: '실제DB 새 이름', createdBy: randomUUID() },
    ]);
    await admin.db.insert(place).values({ id: NEW_PLACE, name: '실제DB 새 공연장', address: '서울 실제로 2', region: '서울', createdBy: randomUUID() });

    const p = await makeProduction({
      placeId: null,
      requestedPlace: { name: '파트너가 요청한 공연장', address: '서울 요청로 3' },
      requestedArtists: [
        { name: '실제DB 아티스트', sortOrder: 0 },
        { name: '실제DB 새 이름', sortOrder: 1 },
      ],
    });
    expect((await request(partnerAdmin(), p.productionId)).statusCode).toBe(202);

    // 연결이 빠지면 실제 DB 제약에 닿기 전에 422다
    const missingArtists = await approval(identity.ops('operator'), p.productionId, { scales: [{ eventId: p.eventId, scale: 'SMALL' }] });
    expect(missingArtists.statusCode).toBe(422);
    const missingPlace = await approval(identity.ops('operator'), p.productionId, {
      scales: [{ eventId: p.eventId, scale: 'SMALL' }],
      artists: [
        { name: '실제DB 아티스트', artistId: FIRST_ARTIST },
        { name: '실제DB 새 이름', artistId: SECOND_ARTIST },
      ],
    });
    expect(missingPlace.statusCode).toBe(422);
    const still = await admin.pool.query('select sale_review, place_id, requested_place, requested_artists from production where id = $1', [p.productionId]);
    expect(still.rows[0]).toMatchObject({ sale_review: 'SUBMITTED', place_id: null });
    expect(still.rows[0]!.requested_place).not.toBeNull();
    expect(still.rows[0]!.requested_artists).toHaveLength(2);

    const ok = await approval(identity.ops('operator'), p.productionId, {
      scales: [{ eventId: p.eventId, scale: 'SMALL' }],
      placeId: NEW_PLACE,
      artists: [
        { name: '실제DB 아티스트', artistId: FIRST_ARTIST },
        { name: '실제DB 새 이름', artistId: SECOND_ARTIST },
      ],
    });
    expect(ok.statusCode).toBe(200);
    const row = await admin.pool.query('select sale_review, place_id, requested_place, requested_artists from production where id = $1', [p.productionId]);
    expect(row.rows[0]).toMatchObject({ sale_review: 'APPROVED', place_id: NEW_PLACE, requested_place: null, requested_artists: null });

    const links = await admin.pool.query('select artist_id, sort_order from production_artist where production_id = $1 order by sort_order', [p.productionId]);
    expect(links.rows).toEqual([
      { artist_id: FIRST_ARTIST, sort_order: 0 },
      { artist_id: SECOND_ARTIST, sort_order: 1 },
    ]);
    const d = JSON.parse((await detail(opsViewer(), p.productionId)).payload) as { artists: { artistId: string | null; name: string }[]; placeId: string | null; requestedPlace: boolean };
    expect(d.placeId).toBe(NEW_PLACE);
    expect(d.requestedPlace).toBe(false);
    expect(d.artists).toEqual([
      { artistId: FIRST_ARTIST, name: '실제DB 아티스트' },
      { artistId: SECOND_ARTIST, name: '실제DB 새 이름' },
    ]);
  });
});

describe('판매 승인 요청·승인의 이미지와 오픈 시각(실제 PostgreSQL, WI-11·WI-17)', () => {
  const P = 'https://peaket.example/problems/';
  const imagesBlocked = async (productionId: string, missing: ('POSTER' | 'DETAIL')[]) => {
    const r = await request(partnerAdmin(), productionId);
    expect(r.statusCode, r.payload).toBe(422);
    expect(problem(r)).toMatchObject({ type: `${P}sale-review-images-missing`, missing });
  };
  const openBlocked = (r: { statusCode: number; payload: string }, eventIds: string[]) => {
    expect(r.statusCode, r.payload).toBe(422);
    expect(problem(r)).toMatchObject({ type: `${P}sale-review-open-passed`, eventIds });
  };

  test('WI-11 ⑦ 그 공연의 이미지 행만 종류별로 세고 다른 공연의 이미지는 세지 않는다', async () => {
    // 같은 판매자의 다른 공연은 이미지를 다 갖췄다
    await makeProduction({ images: ['POSTER', 'DETAIL', 'DETAIL'] });
    payout.reset();
    const none = await makeProduction({ images: [] });
    await imagesBlocked(none.productionId, ['POSTER', 'DETAIL']);
    await imagesBlocked((await makeProduction({ images: ['POSTER'] })).productionId, ['DETAIL']);
    await imagesBlocked((await makeProduction({ images: ['DETAIL', 'DETAIL'] })).productionId, ['POSTER']);
    expect(payout.registers).toHaveLength(0);
    expect((await productionRow(none.productionId)).sale_review).toBe('DRAFT');
    // 빠진 이미지를 넣으면 같은 공연이 받아들여진다
    await putImages(none.productionId, ['POSTER', 'DETAIL']);
    expect((await request(partnerAdmin(), none.productionId)).statusCode).toBe(202);
    expect((await productionRow(none.productionId)).sale_review).toBe('SUBMITTED');
  });

  test('WI-11 ⑧ 지급대행 등록이 도는 사이 다른 연결이 상세 이미지를 지우면 잠금 안에서 다시 세어 422이고 상태가 그대로다', async () => {
    payout.reset();
    const p = await makeProduction();
    payout.during = async () => void (await admin.pool.query("delete from production_image where production_id = $1 and kind = 'DETAIL'", [p.productionId]));
    try {
      await imagesBlocked(p.productionId, ['DETAIL']);
    } finally {
      payout.during = undefined;
    }
    expect(payout.registers).toHaveLength(1);
    expect(await productionRow(p.productionId)).toMatchObject({ sale_review: 'DRAFT', sale_submitted_at: null });
  });

  test('WI-17 ⑪ 저장된 변경분의 더한 회차·바꾼 오픈이 지났으면 요청과 승인을 막고, 이미 오픈한 회차만 있으면 둘 다 받는다', async () => {
    const opened = new Date(NOW - 86_400_000);
    const approvedAt = new Date(NOW - 10 * 86_400_000);
    const PAST = '2026-11-20T23:59:00.000Z';
    const revise = (productionId: string, pendingRevision: Record<string, unknown>) => admin.db.update(production).set({ pendingRevision }).where(eq(production.id, productionId));
    const approveAll = (productionId: string, ...ids: string[]) => approval(identity.ops('operator'), productionId, { scales: ids.map((eventId) => ({ eventId, scale: 'SMALL' })) });

    const stale = await makeProduction({ saleReview: 'REJECTED', approvedAt });
    const addedId = randomUUID();
    const added = {
      eventId: addedId,
      openAt: PAST,
      startsAt: '2026-12-25T10:00:00.000Z',
      endsAt: '2026-12-25T12:30:00.000Z',
      entryOpensAt: null,
      lobbyMinutes: 10,
      lobbyShuffle: true,
      openBatch: true,
      seatAssignment: 'PICK',
      perPersonLimit: 4,
      reentryAllowed: false,
      addedAt: '2026-11-15T00:00:00.000Z',
      venueId: null,
    };
    await revise(stale.productionId, { eventChanges: { [stale.eventId]: { openAt: PAST } }, addedEvents: [added] });
    // 바꾼 회차는 12-20, 더한 회차는 12-25에 시작한다
    openBlocked(await request(partnerAdmin(), stale.productionId), [stale.eventId, addedId]);
    openBlocked(await approveAll(stale.productionId, stale.eventId, addedId), [stale.eventId, addedId]);
    expect((await productionRow(stale.productionId)).sale_review).toBe('REJECTED');

    const live = await makeProduction({ saleReview: 'REJECTED', approvedAt, openAt: opened });
    await revise(live.productionId, { eventChanges: { [live.eventId]: { perPersonLimit: 2 } } });
    const again = await request(partnerAdmin(), live.productionId);
    expect(again.statusCode, again.payload).toBe(202);
    const ok = await approveAll(live.productionId, live.eventId);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect((await productionRow(live.productionId)).sale_review).toBe('APPROVED');
  });
});

describe('재승인 대기 공연의 목록과 상세 실제 PostgreSQL 경로(SCR-048)', () => {
  test('SCR-048 관제 역할이 더한 회차 수와, 규칙이 가리키는 등급·명단의 이름을 읽는다. 등급은 승인하면 쓰일 좌석맵의 것이다', async () => {
    const p = await makeProduction({ saleReview: 'SUBMITTED', approvedAt: new Date(NOW - 86_400_000), submittedAt: new Date(NOW), cancelled: true });
    const venueId = layoutVenueId(p.productionId);
    const read = async () => {
      const { items } = JSON.parse((await list(opsViewer(), '?limit=100')).payload) as { items: { productionId: string }[] };
      return { item: items.find((x) => x.productionId === p.productionId), names: JSON.parse((await detail(opsViewer(), p.productionId)).payload).salePolicyNames };
    };
    expect(await read()).toMatchObject({ item: { eventCount: 1, addedEventCount: 0 }, names: { grades: [], lists: [] } });

    await admin.pool.query("insert into price_tier (venue_id, tier_id, promoter_id, name, price, display_order) values ($1, 'g2', $2, 'S석', 90000, 1), ($1, 'g1', $2, 'R석', 150000, 0)", [venueId, TENANT]);
    await admin.db.insert(saleEligibilityList).values({ id: randomUUID(), productionId: p.productionId, promoterId: TENANT, key: 'fan-key', name: '루멘 팬클럽', memberCount: 1, fileSha256: Buffer.alloc(32, 1), version: 1, uploadedAt: new Date(NOW), uploadedBy: randomUUID(), lockedAt: null, destroyDueAt: new Date(NOW + 1) });
    const added = { eventId: randomUUID(), openAt: '2026-12-22T10:00:00.000Z', startsAt: '2026-12-25T10:00:00.000Z', endsAt: '2026-12-25T12:30:00.000Z', entryOpensAt: null, lobbyMinutes: 10, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 4, reentryAllowed: false, addedAt: '2026-11-15T00:00:00.000Z', venueId: null };
    await admin.db.update(production).set({ pendingRevision: { addedEvents: [added] } }).where(eq(production.id, p.productionId));
    const lists = [{ key: 'fan-key', name: '루멘 팬클럽' }];
    expect(await read()).toMatchObject({ item: { eventCount: 1, addedEventCount: 1 }, names: { grades: [{ tierId: 'g1', name: 'R석' }, { tierId: 'g2', name: 'S석' }], lists } });

    await admin.db.update(venue).set({ pendingLayout: { version: 2, doc: layoutDoc({ priceTiers: [{ tierId: 'g3', name: 'VIP석', price: 200_000 }] }) } }).where(eq(venue.id, venueId));
    expect((await read()).names).toEqual({ grades: [{ tierId: 'g3', name: 'VIP석' }], lists });
  });
});

describe('판매 승인의 입장 게이트 구역 조건 실제 PostgreSQL 경로(ADR-0554)', () => {
  /** 구역 둘(가구역은 구역 값 동문, 나구역은 값 없음)의 배치본. 나구역은 A-1만 좌석 값이 있고 A-4는 판매 제외다 */
  async function putVenue(p: { productionId: string; eventId: string }): Promise<string> {
    const venueId = layoutVenueId(p.productionId);
    // makeProduction이 넣은 배치본을 바꾼다
    await admin.db.delete(venue).where(eq(venue.id, venueId));
    await admin.db.insert(venue).values({ id: venueId, kind: 'LAYOUT', name: '배치본', promoterId: TENANT, layoutVersion: 1, versionSeq: 1, publishedVersion: 1, canvasWidth: 800, canvasHeight: 600 });
    const box = [[0, 0], [800, 0], [800, 600], [0, 600]];
    await admin.db.insert(section).values([
      { venueId, sectionKey: 'a', promoterId: TENANT, sortOrder: 0, seatIndexFrom: 0, seatIndexTo: 1, name: '가구역', shape: box, gateZone: '동문' },
      { venueId, sectionKey: 'b', promoterId: TENANT, sortOrder: 1, seatIndexFrom: 2, seatIndexTo: 5, name: '나구역', shape: box, gateZone: ' ' },
    ]);
    const row = (sectionKey: string, seatIndex: number, number: number, o: Partial<typeof seat.$inferInsert> = {}) => ({ venueId, seatKey: randomUUID(), sectionKey, promoterId: TENANT, seatIndex, rowLabel: 'A', number, x: number * 50, y: 100, ...o });
    await admin.db.insert(seat).values([row('a', 0, 1), row('a', 1, 2), row('b', 2, 1, { gateZone: '서문' }), row('b', 3, 2), row('b', 4, 3), row('b', 5, 4, { unavailable: true })]);
    await admin.db.update(event).set({ venueId }).where(eq(event.id, p.eventId));
    return venueId;
  }
  const gap = { sectionId: 'b', name: '나구역', missingSeats: 2, totalSeats: 3, seats: ['A-2', 'A-3'] };

  test('O-T55 ⑥ 구역·좌석 행을 DB에서 세어 요청과 승인을 422로 막고, 관제 역할이 목록 표시와 상세의 구역을 읽으며, 구역 값 하나로 채우면 통과한다', async () => {
    const p = await makeProduction({ openAt: new Date(NOW + 86_400_000) });
    const venueId = await putVenue(p);
    const blocked = await request(partnerAdmin(), p.productionId);
    expect(blocked.statusCode, blocked.payload).toBe(422);
    expect(JSON.parse(blocked.payload)).toMatchObject({ missingSeats: 2, missingSections: 1, sections: [gap] });
    expect(JSON.parse((await partnerStatus(partnerAdmin(), p.productionId)).payload).gateZoneGaps).toEqual([gap]);

    // 이 검사가 생기기 전에 제출된 공연
    await admin.db.update(production).set({ saleReview: 'SUBMITTED', saleSubmittedAt: new Date(NOW) }).where(eq(production.id, p.productionId));
    const refused = await approval(identity.ops('operator'), p.productionId, { scales: [{ eventId: p.eventId, scale: 'SMALL' }] });
    expect(refused.statusCode, refused.payload).toBe(422);
    expect(problem(refused).type).toMatch(/sale-review-gate-zone-missing$/);
    expect((await productionRow(p.productionId)).sale_review).toBe('SUBMITTED');

    const item = async () => (JSON.parse((await list(opsViewer(), '?limit=100')).payload) as { items: { productionId: string; gateZoneMissing: boolean }[] }).items.find((x) => x.productionId === p.productionId);
    expect(await item()).toMatchObject({ gateZoneMissing: true });
    expect(JSON.parse((await detail(opsViewer(), p.productionId)).payload).gateZoneGaps).toEqual([gap]);

    await admin.db.update(section).set({ gateZone: '서문' }).where(eq(section.venueId, venueId));
    expect(await item()).toMatchObject({ gateZoneMissing: false });
    const ok = await approval(identity.ops('operator'), p.productionId, { scales: [{ eventId: p.eventId, scale: 'SMALL' }] });
    expect(ok.statusCode, ok.payload).toBe(200);
  });

  test('O-T55 ⑦ 관제 역할은 배치본의 구역·좌석을 통째로 바꿔 넣을 수만 있고 한 칸씩 고치지 못하며, 공용 템플릿은 넣거나 지우지 못한다(ADR-0610 결정 4)', async () => {
    for (const q of ["update seat set gate_zone = '동문'", "update section set gate_zone = '동문'", 'update price_tier set price = 1', 'delete from venue', 'update venue set promoter_id = null']) {
      await expect(opsDb.pool.query(q), q).rejects.toMatchObject({ code: '42501' });
    }
    const template = randomUUID();
    await admin.db.insert(venue).values({ id: template, kind: 'TEMPLATE', name: '틀', layoutVersion: 1, versionSeq: 1, canvasWidth: 800, canvasHeight: 600 });
    const row = `insert into section (venue_id, section_key, sort_order, name, shape) values ('${template}', $1, $2, '구역', '[]')`;
    await admin.pool.query(row, ['A', 0]);
    await expect(opsDb.pool.query(row, ['B', 1])).rejects.toMatchObject({ code: '42501' });
    expect((await opsDb.pool.query('delete from section where venue_id = $1', [template])).rowCount).toBe(0);
    expect((await opsDb.pool.query('update venue set layout_version = 2 where id = $1', [template])).rowCount).toBe(0);
  });
});

describe('판매 승인 뒤의 관제 쓰기 실제 PostgreSQL 경로(ADR-0583, POL-030)', () => {
  test('S-T41 ⑬ 재승인으로 규칙이 바뀌면 같은 승인에서 명단의 잠금 시각과 사본 판을 다시 적고, 관제 역할은 명단의 다른 칸을 고치지 못한다', async () => {
    const openAt = new Date(NOW + 10 * 86_400_000);
    const p = await makeProduction({ saleReview: 'SUBMITTED', approvedAt: new Date(NOW - 86_400_000), submittedAt: new Date(NOW), openAt });
    const listId = randomUUID();
    await admin.db.insert(saleEligibilityList).values({ id: listId, productionId: p.productionId, promoterId: TENANT, key: 'fanclub-2026', name: '팬클럽', memberCount: 1, fileSha256: Buffer.alloc(32, 1), version: 1, uploadedAt: new Date(NOW), uploadedBy: randomUUID(), lockedAt: null, destroyDueAt: new Date(NOW + 1) });
    const from = '2026-12-05T11:00:00.000Z';
    const salePolicy = [{ version: 1, name: '선예매', rounds: 'ALL', during: { from }, rule: { if: { fact: 'buyer.lists', has: 'fanclub-2026' }, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } } }];
    await admin.db.update(production).set({ pendingRevision: { salePolicy } }).where(eq(production.id, p.productionId));
    const before = (await admin.pool.query('select copy_seq from sale_eligibility_list where id = $1', [listId])).rows[0].copy_seq as string;
    const ok = await approval(identity.ops('operator'), p.productionId, { scales: [{ eventId: p.eventId, scale: 'SMALL' }] });
    expect(ok.statusCode, ok.payload).toBe(200);
    const after = (await admin.pool.query('select locked_at, destroy_due_at, copy_seq from sale_eligibility_list where id = $1', [listId])).rows[0] as { locked_at: Date; destroy_due_at: Date; copy_seq: string };
    expect(after.locked_at.getTime()).toBe(Date.parse(from) - LOCK_BEFORE_SALE_MS);
    expect(after.destroy_due_at.getTime()).toBeGreaterThan(NOW + 86_400_000);
    expect(Number(after.copy_seq)).toBeGreaterThan(Number(before));
    for (const set of ["name = '바꿈'", 'member_count = 0', "key = 'other'", 'copied_seq = 0']) await expect(opsDb.pool.query(`update sale_eligibility_list set ${set}`), set).rejects.toMatchObject({ code: '42501' });
  });

  test('C-T43 ⑭ 회차 규모를 올리면 사유와 한 사람이 같은 트랜잭션에 남고, 관제 역할은 보낸 표시만 고친다', async () => {
    const p = await makeProduction({ saleReview: 'APPROVED', approvedAt: new Date(NOW - 86_400_000), openAt: new Date(NOW + 20 * 86_400_000) });
    await admin.db.update(event).set({ scale: 'SMALL' }).where(eq(event.id, p.eventId));
    const r = await svc.http.inject({ method: 'POST', url: `/v1/ops/events/${p.eventId}/scale-changes`, headers: { ...identity.ops('operator'), 'content-type': 'application/json' }, payload: JSON.stringify({ scale: 'MEDIUM', reason: '구독자가 예상보다 많음' }) });
    expect(r.statusCode, r.payload).toBe(200);
    const store = new DrizzleScaleChangeAuditStore(opsDb);
    const row = (await store.unsent(100)).find((x) => x.eventId === p.eventId)!;
    expect(row).toMatchObject({ promoterId: TENANT, fromScale: 'SMALL', toScale: 'MEDIUM', reason: '구독자가 예상보다 많음', intervalException: false, changedByRole: 'operator' });
    await expect(opsDb.pool.query("update event_scale_change set reason = '바꿈'")).rejects.toMatchObject({ code: '42501' });
    expect(await store.refuse(row.id, new Date(NOW))).toEqual({ refusedCount: 1, failed: false });
    await store.markSent(row.id, new Date(NOW + 1));
    await store.markSent(row.id, new Date(NOW + 2));
    expect((await admin.pool.query('select audit_sent_at, audit_refused_count from event_scale_change where id = $1', [row.id])).rows[0]).toEqual({ audit_sent_at: new Date(NOW + 1), audit_refused_count: 1 });
    expect((await store.unsent(100)).some((x) => x.id === row.id)).toBe(false);
  });
});

describe('J-T54 판매 승인 요청과 변경 승인의 겹침(ADR-0665)', () => {
  test('J-T54 ⑤ 어느 쪽이 먼저 끝나도 검토를 마친 상호가 남고, 요청의 옛 상호는 덮지 않으며 확인은 풀려 있다', async () => {
    const reviewed = '(주)검토마친상호';
    const inReview = async () => {
      await admin.pool.query('delete from seller_profile_change where promoter_id = $1', [TENANT]);
      await admin.pool.query('update promoter set legal_name = $2, representative = $3, address = $4, phone = $5, email = $6, business_reg_no = $7, mail_order_report_no = $8, verified_at = $9, verified_by = $10 where id = $1', [
        TENANT, SELLER.legalName, SELLER.representative, SELLER.address, SELLER.phone, SELLER.email, SELLER.businessRegNo, SELLER.mailOrderReportNo, new Date(NOW - 86_400_000), randomUUID(),
      ]);
      const asked = await svc.http.inject({
        method: 'POST',
        url: '/v1/partner/seller-profile/change-requests',
        headers: { ...partnerAdmin(), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ changes: [{ field: 'legalName', newValue: reviewed }], evidenceRef: '사업자등록증' }),
      });
      expect(asked.statusCode, asked.payload).toBe(202);
      const { requestId } = JSON.parse(asked.payload) as { requestId: string };
      return () => svc.http.inject({ method: 'POST', url: `/v1/ops/promoters/${TENANT}/seller-profile-change-decisions/${requestId}`, headers: { ...identity.ops('operator'), 'content-type': 'application/json' }, payload: JSON.stringify({ decision: 'APPLIED', reason: '등록증과 대조했습니다' }) });
    };
    const stored = async () => (await admin.pool.query('select legal_name, verified_at, verified_by from promoter where id = $1', [TENANT])).rows;
    const open = async () => (await admin.pool.query<{ changes: unknown }>("select changes from seller_profile_change where promoter_id = $1 and status = 'IN_REVIEW'", [TENANT])).rows.map((r) => JSON.stringify(r.changes));
    const submit = (productionId: string) => () => request(partnerAdmin(), productionId);

    // 변경 승인이 먼저: 요청에 적힌 옛 상호는 새 변경 요청으로만 남는다
    const approveFirst = await inReview();
    const late = await makeProduction();
    const afterApproval = await queued(TENANT, [approveFirst, submit(late.productionId)]);
    expect(afterApproval.map((r) => r.statusCode), afterApproval.map((r) => r.payload).join()).toEqual([200, 202]);
    expect(await stored()).toEqual([{ legal_name: reviewed, verified_at: null, verified_by: null }]);
    expect(await open()).toEqual([expect.stringContaining(SELLER.legalName)]);

    // 판매 승인 요청이 먼저: 저장된 값과 같아 아무것도 쓰지 않는다
    const approveLater = await inReview();
    const early = await makeProduction();
    const beforeApproval = await queued(TENANT, [submit(early.productionId), approveLater]);
    expect(beforeApproval.map((r) => r.statusCode), beforeApproval.map((r) => r.payload).join()).toEqual([202, 200]);
    expect(await stored()).toEqual([{ legal_name: reviewed, verified_at: null, verified_by: null }]);
    expect(await open()).toEqual([]);
  });
});
