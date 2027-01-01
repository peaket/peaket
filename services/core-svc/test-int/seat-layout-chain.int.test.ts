// 파트너 등록 → 좌석맵 저장 → 판매 승인 → 판매 열기 → 좌석 스냅샷 → 홀드·자동 배정을 한 번 잇는다(LCH-080, ADR-0610).
// core-svc와 purchase-svc를 실제 PostgreSQL·Valkey로 띄우고 서로 진짜 HTTP로 부른다. 좌석맵 판 파일은 어디에도 넣지 않는다.
// 가짜는 관리자 신원, 지급대행, 입장 토큰을 만드는 쪽(시험 열쇠로 서명)뿐이다. 홀드는 요청 서명 뒤의 쓰임새를 바로 부른다(서명은 purchase-svc 시험이 본다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createExternalHttpClient, createDatabase, createHotRedis, createService, type Database, ensureOutboxPartitions, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migratePurchase } from '../../purchase-svc/scripts/migrate.mjs';
import { AppModule as PurchaseAppModule } from '../../purchase-svc/src/app.module.js';
import {
  CoreSaleConfigs,
  decodeSnapshot,
  DrizzleEventSale,
  DrizzleSeatRebuildSource,
  HoldSeats,
  LayoutSeatMap,
  RecordingHoldAttempts,
  RedisPurchaseSessionStore,
  RedisSeatStore,
  RedisSessionStartedLog,
  seatMapSourceFromEnv,
  StoredPurchaseSessions,
} from '../../purchase-svc/src/modules/inventory/index.js';
import { claimsOf, ISS, newKey, signAdmission } from '../../purchase-svc/test/admission-fixtures.js';
import { clientKeyOf } from '../../purchase-svc/test/session-fixtures.js';
import { purchaseSections } from '../../realtime-gw/src/modules/stream/index.js';
import { startValkey, type ValkeyContainer } from '../../purchase-svc/test-int/valkey.js';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { HttpPurchaseSaleOpen, MemoryPublicFileStore } from '../src/modules/catalog/index.js';
import { place, productionImage, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { layoutVenueId } from '../src/modules/catalog/domain/seatmap-layout.js';
import { eventBody, FakeIdentity, productionBody, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const DAY = 86_400_000;
const TENANT = randomUUID();
const PLACE = randomUUID();
const TOKEN = 'chain-internal-token';
const identity = new FakeIdentity();
const admissionKey = newKey('k1');
const files = new MemoryPublicFileStore();

type Svc = Awaited<ReturnType<typeof createService>>;
let corePg: PostgresContainer;
let purchasePg: PostgresContainer;
let valkey: ValkeyContainer;
let redis: HotRedis;
let admin: Database;
let purchaseDb: Database;
const pools: Database[] = [];
let core: Svc;
let purchase: Svc;
let purchaseUrl: string;
/** 다른 파드 노릇: 처음 띄운 purchase-svc와 메모리를 나누지 않는 좌석맵 */
let otherPod: LayoutSeatMap;
let seatMap: LayoutSeatMap;

beforeAll(async () => {
  // 두 서비스의 내부 경로 가드는 프로세스 환경의 토큰을 본다
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  [corePg, purchasePg, valkey] = await Promise.all([startPostgres(), startPostgres(), startValkey()]);
  await Promise.all([migrateCore(corePg.url), migratePurchase(purchasePg.url)]);
  redis = await createHotRedis({ url: valkey.url });
  admin = createDatabase({ url: corePg.url, applicationName: 'chain-core', max: 4 });
  purchaseDb = createDatabase({ url: purchasePg.url, applicationName: 'chain-purchase', max: 4 });
  await Promise.all([ensureOutboxPartitions(admin, systemClock), ensureOutboxPartitions(purchaseDb, systemClock)]);
  const app = await loginFor(admin, corePg, 'core_app_login', 'core_app', 4);
  const partner = await loginFor(admin, corePg, 'core_partner_login', 'core_partner', 4);
  const ops = await loginFor(admin, corePg, 'core_ops_login', 'core_ops', 4);
  pools.push(app, partner, ops, purchaseDb);
  await admin.db.insert(promoter).values({ id: TENANT, legalName: '(주)피켓공연' });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });

  // purchase-svc 주소는 띄운 뒤에 알게 되므로 판매 열기는 그때의 주소로 부른다
  const saleOpen = { open: (i: Parameters<HttpPurchaseSaleOpen['open']>[0]) => new HttpPurchaseSaleOpen(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 15_000 }), TOKEN).open(i) };
  core = await createService({
    name: 'core-svc-chain',
    module: AppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, opsDatabase: ops, media: testMedia({ publicFiles: files }), saleOpen }),
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN, PORT: '0', PEAKET_MANAGEMENT_PORT: '0' },
    clock: systemClock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const coreUrl = `http://127.0.0.1:${(await core.listen()).port}`;

  const mapOf = () =>
    new LayoutSeatMap({
      source: seatMapSourceFromEnv({ PEAKET_ENV: 'prod', PEAKET_CORE_HTTP_URL: coreUrl, PEAKET_INTERNAL_TOKEN: TOKEN }, systemClock).source,
      clock: systemClock,
      overlay: new CoreSaleConfigs({ client: createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 2_000 }), clock: systemClock, internalToken: TOKEN, ttlMs: 1 }),
    });
  seatMap = mapOf();
  otherPod = mapOf();
  const store = new RedisPurchaseSessionStore(redis);
  const sessions = new StoredPurchaseSessions({ store, ecdh: { sharedSecrets: () => [Buffer.alloc(32)] }, clock: systemClock });
  purchase = await createService({
    name: 'purchase-svc-chain',
    module: PurchaseAppModule.register({
      memory: true,
      store: new RedisSeatStore(redis),
      seatMap,
      attempts: new RecordingHoldAttempts(),
      sessions,
      admission: { store, startedLog: new RedisSessionStartedLog(redis), keys: new Map([[admissionKey.kid, admissionKey.pub]]), issuer: ISS },
      saleOpen: { events: new DrizzleEventSale({ database: purchaseDb, clock: systemClock }), marks: new DrizzleSeatRebuildSource(purchaseDb) },
    }),
    purchaseSessions: sessions,
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN, PORT: '0', PEAKET_MANAGEMENT_PORT: '0' },
    clock: systemClock,
    logDestination: quiet(),
  });
  purchaseUrl = `http://127.0.0.1:${(await purchase.listen()).port}`;
}, 240_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.allSettled([purchase?.close(), core?.close()]);
  await Promise.allSettled([redis?.close(), ...pools.map((p) => p.close())]);
  await admin?.close();
  valkey?.stop();
  purchasePg?.stop();
  corePg?.stop();
});

// ---------- 화면이 보내는 요청 ----------

const partner = () => identity.partner(TENANT, 'partner_admin');
const send = async (method: 'POST' | 'PUT' | 'GET' | 'DELETE', url: string, headers: Record<string, string>, body?: unknown) => {
  const r = await core.http.inject({ method, url, headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
  return { status: r.statusCode, headers: r.headers, body: r.payload === '' ? undefined : (JSON.parse(r.payload) as Record<string, any>) };
};
const internal = (url: string) => send('GET', url, { 'x-peaket-internal-token': TOKEN });

/** 무대는 위쪽 가운데(x 1000)다. 앞줄(row 1)·뒷줄(row 2)에 좌석 rowSeats개씩, 가운데 정렬 */
const layoutBody = (rowSeats: number, over: Record<string, unknown> = {}) => ({
  canvas: { width: 2000, height: 1500 },
  stage: [{ kind: 'RECT', points: [[800, 0], [1200, 0], [1200, 100], [800, 100]] }],
  priceTiers: [{ tierId: 'R', name: 'R석', price: 150_000 }],
  sections: [
    {
      sectionId: 'A',
      name: 'A구역',
      shape: { kind: 'RECT', points: [[0, 200], [2000, 200], [2000, 900], [0, 900]] },
      tierId: 'R',
      gateZone: 'G1',
      seats: [1, 2].flatMap((row) => Array.from({ length: rowSeats }, (_, i) => ({ seatId: `A-${row}-${i + 1}`, row: String(row), number: i + 1, x: 1000 + (i - (rowSeats - 1) / 2) * 50, y: 200 + row * 100 }))),
    },
  ],
  ...over,
});

interface Show {
  productionId: string;
  eventId: string;
}

/** 공연마다 오픈 날을 하루씩 띄운다(다른 공연과 5분 안이면 등록되지 않는다). 11:00Z는 정비 시간이 아니다 */
let days = 10;
async function register(over: Record<string, unknown> = {}): Promise<Show> {
  const openAt = new Date(new Date(Date.now() + days++ * DAY).setUTCHours(11, 0, 0, 0));
  const startsAt = new Date(openAt.getTime() + 30 * DAY);
  const r = await send('POST', '/v1/partner/productions', { ...partner(), 'idempotency-key': randomUUID() }, productionBody(PLACE, { kopisFields: { producer: '피켓 기획' }, events: [eventBody({ openAt: openAt.toISOString(), startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 7_200_000).toISOString(), ...over })] }));
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const show = { productionId: r.body!.productionId as string, eventId: r.body!.eventIds[0] as string };
  const at = new Date();
  await admin.db.insert(productionImage).values((['POSTER', 'DETAIL'] as const).map((kind) => ({ id: randomUUID(), productionId: show.productionId, promoterId: TENANT, kind, alt: kind, displayOrder: 0, width: 1200, height: 1600, createdAt: at, updatedAt: at })));
  return show;
}

async function saveSeatmap(show: Show, body: Record<string, unknown>, ifMatch: number) {
  const r = await send('PUT', `/v1/partner/productions/${show.productionId}/seatmap`, { ...partner(), 'if-match': `"${ifMatch}"` }, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { layoutVersion: number; sections: { seats: { seatId: string; row: string; number: number }[] }[] };
}

const SELLER = { legalName: '(주)피켓공연', representative: '홍길동', address: '서울 어딘가 1', phone: '02-123-4567', email: 'partner@example.com', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' };
const requestReview = (show: Show) => send('POST', `/v1/partner/productions/${show.productionId}/sale-review`, { ...partner(), 'idempotency-key': randomUUID() }, { seller: SELLER, payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' }, accessibleSeating: { confirmed: true } });
const approve = (show: Show) => send('POST', `/v1/ops/sale-reviews/${show.productionId}/approvals`, identity.ops('operator'), { scales: [{ eventId: show.eventId, scale: 'SMALL' }], placeId: PLACE });

async function approved(rowSeats: number, over: Record<string, unknown> = {}): Promise<Show & { seats: { seatId: string; row: string; number: number }[] }> {
  const show = await register(over);
  const saved = await saveSeatmap(show, layoutBody(rowSeats), 0);
  expect((await requestReview(show)).status).toBe(202);
  const r = await approve(show);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { ...show, seats: saved.sections[0]!.seats };
}

const saleRow = async (eventId: string) => (await purchaseDb.pool.query('select status, version::int, sellable_seats, available from event_sale where event_id = $1', [eventId])).rows[0] as Record<string, unknown> | undefined;
const venueRow = async (productionId: string) =>
  (await admin.pool.query('select layout_version, published_version, pending_layout is not null as pending from venue where id = $1', [layoutVenueId(productionId)])).rows[0] as Record<string, unknown>;
const fileOf = async (eventId: string, version: number, where = '') => (await files.get(`${where}v1/events/${eventId}/seatmap-layouts/${version}.json`)) !== undefined;

/** 구매 세션을 열고 홀드한다. 입장 토큰으로 스냅샷을 받는 것이 세션을 연다 */
async function enter(eventId: string) {
  const accountId = randomUUID();
  const jti = randomUUID();
  const sessionId = randomUUID();
  const token = signAdmission(admissionKey, claimsOf({ nowMs: Date.now(), jti, accountId, loginSessionId: sessionId, eventId }));
  const snapshot = await fetch(`${purchaseUrl}/v1/events/${eventId}/seatmap-snapshot`, { headers: { 'x-user-id': accountId, 'x-session-id': sessionId, 'x-user-aud': 'fan', 'x-user-scope': 'ticket:buy', 'x-admission-token': token, 'x-client-ephemeral-key': clientKeyOf().text } });
  const hold = (body: { seatIds: string[] } | { auto: { firstTierId: string; count: number; wheelchair: boolean; allowSplit: boolean } }) =>
    purchase.app.get(HoldSeats).execute({ eventId, accountId, purchaseSessionId: jti, idempotencyKey: randomUUID(), body });
  return { snapshot, hold };
}

describe('승인된 좌석맵이 구매 서버까지 간다(실제 PostgreSQL·Valkey, core-svc ↔ purchase-svc HTTP)', () => {
  test('LCH-080 ① 등록·저장·승인만 하면 스냅샷이 열리고, 고른 좌석을 홀드하고, 자동 배정이 무대 앞 가운데부터 준다', async () => {
    const show = await register();
    const saved = await saveSeatmap(show, layoutBody(10), 0);
    const seats = saved.sections[0]!.seats;
    const at = (row: string, number: number) => seats.find((s) => s.row === row && s.number === number)!.seatId;

    // 승인 전에는 구매 서버가 판을 받지 못한다
    expect((await internal(`/internal/v1/events/${show.eventId}/seat-layout`)).status).toBe(404);
    expect((await internal(`/internal/v1/events/${show.eventId}/seat-layout/version`)).status).toBe(404);
    expect((await requestReview(show)).status).toBe(202);
    expect((await internal(`/internal/v1/events/${show.eventId}/seat-layout`)).status).toBe(404);

    const ok = await approve(show);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await saleRow(show.eventId)).toMatchObject({ status: 'UPCOMING', version: 1, sellable_seats: 20, available: 20 });
    expect((await internal(`/internal/v1/events/${show.eventId}/sale-config`)).body).toMatchObject({ layoutVersion: saved.layoutVersion });

    const fan = await enter(show.eventId);
    expect(fan.snapshot.status, await fan.snapshot.clone().text()).toBe(200);
    expect(decodeSnapshot(Buffer.from(await fan.snapshot.arrayBuffer())).layoutVersion).toBe(saved.layoutVersion);

    const picked = await fan.hold({ seatIds: [at('2', 1)] });
    expect(picked.seatIds).toEqual([at('2', 1)]);
    expect(picked.seats).toEqual([{ seatId: at('2', 1), label: 'A구역 2열 1번', tierId: 'R', tierName: 'R석', price: 150_000 }]);

    // 자동 배정 회차는 무대 앞줄 가운데 두 자리(5·6번)를 먼저 준다. 좌석 차례대로였다면 1·2번이다
    const autoShow = await approved(10, { seatAssignment: 'AUTO' });
    const wish = { auto: { firstTierId: 'R', count: 2, wheelchair: false, allowSplit: false } };
    const auto = await (await enter(autoShow.eventId)).hold(wish);
    expect([...auto.seatIds].sort()).toEqual(autoShow.seats.filter((s) => s.row === '1' && [5, 6].includes(s.number)).map((s) => s.seatId).sort());
    // 직접 고르는 회차는 희망 조건을 받지 않는다. 승인 전에 본 '설정 없음'은 1초까지 남으므로 승인된 사본을 읽을 때까지 기다린다
    await expect.poll(async () => (await seatMap.config(show.eventId))?.seatAssignment, { timeout: 5_000 }).toBe('PICK');
    await expect((await enter(show.eventId)).hold(wish)).rejects.toMatchObject({ code: 'AUTO_NOT_FOR_EVENT' });

    // 실시간 서버가 묻는 구역 수도 같은 판이다
    const sections = purchaseSections(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 2_000 }), TOKEN);
    expect(await sections(show.eventId)).toEqual({ layoutVersion: saved.layoutVersion, sectionCount: 1 });
    expect(await sections(randomUUID())).toBeUndefined();
  });

  test('LCH-080 ② 좌석맵이 없거나 좌석이 없는 구역이 있으면 승인 요청이 422 sale-review-seatmap-missing이다', async () => {
    const none = await register();
    const empty = await register();
    await saveSeatmap(empty, { ...layoutBody(4), sections: [...(layoutBody(4).sections as unknown[]), { sectionId: 'B', name: 'B구역', shape: { kind: 'RECT', points: [[0, 1000], [500, 1000], [500, 1400], [0, 1400]] }, tierId: 'R', gateZone: 'G1', seats: [] }] }, 0);
    for (const show of [none, empty]) {
      const r = await requestReview(show);
      expect([r.status, r.body?.type]).toEqual([422, 'https://peaket.example/problems/sale-review-seatmap-missing']);
      expect(await saleRow(show.eventId)).toBeUndefined();
    }
  });

  test('LCH-080 ③ 오픈 전 재승인은 대기 판을 공개 판으로 옮기고 좌석 수까지 맞춘다. 승인 전에는 옛 판이 팔린다', async () => {
    const show = await approved(4);
    await otherPod.warm([show.eventId]);
    const pending = await saveSeatmap(show, layoutBody(30), 1);
    expect(pending.layoutVersion).toBe(2);
    expect(await venueRow(show.productionId)).toEqual({ layout_version: 1, published_version: 1, pending: true });
    expect((await internal(`/internal/v1/events/${show.eventId}/seat-layout/version`)).body).toMatchObject({ layoutVersion: 1 });
    expect([await fileOf(show.eventId, 2), await fileOf(show.eventId, 2, 'staging/')]).toEqual([false, true]);

    const again = await approve(show);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await venueRow(show.productionId)).toEqual({ layout_version: 2, published_version: 2, pending: false });
    expect([await fileOf(show.eventId, 1), await fileOf(show.eventId, 2), await fileOf(show.eventId, 2, 'staging/')]).toEqual([true, true, false]);
    // 판매 열기를 받은 파드는 바로, 다른 파드는 다음 다시 읽기에 새 판이 된다
    expect(await seatMap.version(show.eventId)).toEqual({ layoutVersion: 2, sectionCount: 1 });
    expect(await otherPod.version(show.eventId)).toEqual({ layoutVersion: 1, sectionCount: 1 });
    await otherPod.refresh();
    expect(await otherPod.version(show.eventId)).toEqual({ layoutVersion: 2, sectionCount: 1 });
    expect(await saleRow(show.eventId)).toEqual({ status: 'UPCOMING', version: 2, sellable_seats: 60, available: 60 });
    expect((await internal(`/internal/v1/events/${show.eventId}/sale-config`)).body).toMatchObject({ layoutVersion: 2 });
    const last = pending.sections[0]!.seats.at(-1)!;
    expect((await (await enter(show.eventId)).hold({ seatIds: [last.seatId] })).seatIds).toEqual([last.seatId]);
  });

  test('LCH-080 ④ 오픈이 지난 뒤에는 좌석이 바뀐 대기 판을 승인하지 않고(409), 판매 제외와 시야 제한만 바꾼 판은 승인한다. 변경 취소는 대기 판과 준비 파일을 버린다', async () => {
    const show = await approved(4);
    await saveSeatmap(show, layoutBody(5), 1);
    await admin.pool.query('update event set open_at = $2 where id = $1', [show.eventId, new Date(Date.now() + 2 * 60_000)]);
    const locked = await approve(show);
    expect([locked.status, locked.body?.type]).toEqual([409, 'https://peaket.example/problems/seatmap-geometry-locked']);
    // 거절하면 미리 쓴 공개 파일을 지우고 팔던 판은 그대로다
    expect([await fileOf(show.eventId, 2), await fileOf(show.eventId, 2, 'staging/')]).toEqual([false, true]);
    expect(await venueRow(show.productionId)).toEqual({ layout_version: 1, published_version: 1, pending: true });

    expect((await send('DELETE', `/v1/partner/productions/${show.productionId}/sale-review`, partner())).status).toBe(204);
    expect(await venueRow(show.productionId)).toEqual({ layout_version: 1, published_version: 1, pending: false });
    expect(await fileOf(show.eventId, 2, 'staging/')).toBe(false);

    const body = layoutBody(4);
    const section = (body.sections as { seats: { seatId: string; unavailable?: boolean; restrictedView?: boolean }[] }[])[0]!;
    section.seats = show.seats.map((s, i) => ({ ...section.seats[i]!, seatId: s.seatId, ...(i === 0 ? { unavailable: true } : {}), ...(i === 1 ? { restrictedView: true } : {}) }));
    await admin.pool.query('update event set open_at = $2 where id = $1', [show.eventId, new Date(Date.now() - 60_000)]);
    await saveSeatmap(show, body, 1);
    const ok = await approve(show);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await venueRow(show.productionId)).toEqual({ layout_version: 3, published_version: 3, pending: false });
    await expect((await enter(show.eventId)).hold({ seatIds: [show.seats[0]!.seatId] })).rejects.toThrow();
    const held = await (await enter(show.eventId)).hold({ seatIds: [show.seats[1]!.seatId, show.seats[2]!.seatId] });
    // FE-T51: 파트너가 적은 시야 제한이 DB와 구매 서버를 지나 팬의 답에 그 좌석에만 실린다
    expect(new Map(held.seats?.map((s) => [s.seatId, s.restrictedView]))).toEqual(new Map([[show.seats[1]!.seatId, true], [show.seats[2]!.seatId, undefined]]));
  });

  test('LCH-080 ⑥ 두 운영자가 같은 재승인을 함께 눌러도 하나만 되고, 진 쪽이 공개된 팬 파일을 지우지 않는다', async () => {
    const show = await approved(2);
    await saveSeatmap(show, layoutBody(3), 1);
    const results = await Promise.all([approve(show), approve(show), approve(show)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await venueRow(show.productionId)).toEqual({ layout_version: 2, published_version: 2, pending: false });
    expect(await fileOf(show.eventId, 2)).toBe(true);
  });

  test('LCH-080 ⑤ 내부 토큰이 없거나 틀리면 401이고 좌석맵을 주지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    const show = await approved(2);
    for (const headers of [{}, { 'x-peaket-internal-token': 'wrong' }] as Record<string, string>[]) {
      for (const path of ['seat-layout', 'seat-layout/version']) expect((await send('GET', `/internal/v1/events/${show.eventId}/${path}`, headers)).status, path).toBe(401);
    }
    expect((await fetch(`${purchaseUrl}/internal/v1/events/${show.eventId}/seat-sections`)).status).toBe(403);
  });
});
