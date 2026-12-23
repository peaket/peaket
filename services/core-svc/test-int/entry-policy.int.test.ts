// 회차 입장 정책 바꾸기(openapi putPartnerEventEntryPolicy, FR-022, POL-018, ADR-0536) — 실제 PostgreSQL과 운영 역할(core_app·core_partner·core_ops).
// 정본: docs/planning/03-policies-glossary.md POL-018, docs/features/offline-gate.md §6.2.
// 스캐너가 이 값을 아는 길은 판매 설정 읽기 경로(GET /internal/v1/events/{eventId}/sale-config)다. 사본이 옛 값이어도 회차 행의 값이 나가는지 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { type Clock, createDatabase, createService, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { event, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import type { EventSaleConfig } from '../src/modules/catalog/domain/event-sale-config.js';
import { DrizzleSaleConfigStore } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const TOKEN = 'entry-policy-internal-token';
const TENANT = randomUUID();
const OPEN_AT = Date.parse('2026-11-20T11:00:00.000Z');
const ENTRY_OPENS_AT = Date.parse('2026-12-24T09:00:00.000Z');
const STARTS_AT = Date.parse('2026-12-24T10:00:00.000Z');

let pg: PostgresContainer;
let admin: Database;
const logins: Database[] = [];
let opsDb: Database;
let svc: Awaited<ReturnType<typeof createService>>;
let nowMs = 0;
const clock: Clock = { now: () => nowMs, monotonicMs: () => performance.now() };
const identity = new FakeIdentity();

interface Seed {
  reentryAllowed?: boolean;
  approved?: boolean;
  saleReview?: string;
  entryOpensAt?: Date | null;
}

/** 공연 하나와 회차 하나(판 3), 재입장 불허로 적힌 판매 설정 사본 */
async function seedEvent(o: Seed = {}): Promise<string> {
  const [eventId, productionId, placeId] = [randomUUID(), randomUUID(), randomUUID()];
  await admin.db.insert(place).values({ id: placeId, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  await admin.db.insert(production).values({
    id: productionId,
    promoterId: TENANT,
    placeId,
    title: '겨울 콘서트',
    genre: '콘서트',
    ...(o.approved === false ? {} : { saleReview: o.saleReview ?? 'APPROVED', saleApprovedAt: new Date(OPEN_AT - 86_400_000) }),
  });
  await admin.db.insert(event).values({
    id: eventId,
    productionId,
    promoterId: TENANT,
    openAt: new Date(OPEN_AT),
    entryOpensAt: o.entryOpensAt === undefined ? new Date(ENTRY_OPENS_AT) : o.entryOpensAt,
    startsAt: new Date(STARTS_AT),
    endsAt: new Date(STARTS_AT + 7_200_000),
    reentryAllowed: o.reentryAllowed ?? false,
    perPersonLimit: 4,
    version: 3,
  });
  const config: EventSaleConfig = {
    eventId, productionId, promoterId: TENANT, rev: 7, opensAtMs: OPEN_AT, startsAtMs: STARTS_AT, lobbyMinutes: 10, lobbyShuffle: true, openBatch: true, perPersonLimit: 4,
    saleEndsAtMs: STARTS_AT - 86_400_000, reentryAllowed: false, salePolicy: [], eligGates: [], eligLists: [],
  };
  await new DrizzleSaleConfigStore(opsDb).put([config], []);
  return eventId;
}

async function put(eventId: string, reentryAllowed: boolean, o: { ifMatch?: string | null; tenant?: string; role?: 'partner_admin' | 'partner_member' } = {}) {
  const ifMatch = o.ifMatch === undefined ? '"3"' : o.ifMatch;
  const res = await svc.http.inject({
    method: 'PUT',
    url: `/v1/partner/events/${eventId}/entry-policy`,
    headers: { ...identity.partner(o.tenant ?? TENANT, o.role), 'content-type': 'application/json', ...(ifMatch === null ? {} : { 'if-match': ifMatch }) },
    payload: JSON.stringify({ reentryAllowed }),
  });
  const problem = res.payload === '' ? {} : (JSON.parse(res.payload) as { type?: string; reason?: string });
  return { code: res.statusCode, etag: res.headers.etag, type: problem.type?.split('/').pop(), reason: problem.reason };
}

const rowOf = async (eventId: string) => (await admin.pool.query<{ allowed: boolean; version: number }>('select reentry_allowed as allowed, version from event where id = $1', [eventId])).rows[0];
/** ticket-svc가 읽는 값 */
const scannerSees = async (eventId: string): Promise<unknown> =>
  (JSON.parse((await svc.http.inject({ method: 'GET', url: `/internal/v1/events/${eventId}/sale-config`, headers: { 'x-peaket-internal-token': TOKEN } })).payload) as { reentryAllowed?: unknown }).reentryAllowed;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-entry-policy', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  const appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  const partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 4);
  opsDb = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 4);
  logins.push(appDb, partnerDb, opsDb);
  await admin.db.insert(promoter).values({ id: TENANT, legalName: '(주)입장' });
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: appDb, notifyDatabase: appDb, partnerDatabase: partnerDb, opsDatabase: opsDb, media: testMedia() }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  for (const db of logins) await db.close();
  await admin?.close();
  vi.unstubAllEnvs();
  pg?.stop();
});

describe('회차 입장 정책 바꾸기(POL-018, ADR-0536)', () => {
  test('POL-018 ① 오픈 뒤 불허 → 허용은 실무자도 되고, 판이 오르며, 스캐너가 읽는 경로에 바로 나온다', async () => {
    nowMs = OPEN_AT + 1;
    const eventId = await seedEvent();
    expect(await scannerSees(eventId)).toBe(false);
    expect(await put(eventId, true, { role: 'partner_member' })).toMatchObject({ code: 200, etag: '"4"' });
    expect(await rowOf(eventId)).toEqual({ allowed: true, version: 4 });
    expect(await scannerSees(eventId)).toBe(true);
    // 같은 값을 새 판으로 다시 보내면 바꾸지 않고 그 판을 준다
    expect(await put(eventId, true, { ifMatch: '"4"' })).toMatchObject({ code: 200, etag: '"4"' });
  });

  test.each([
    { name: '② 오픈 1ms 전에는 허용 → 불허도 된다', now: OPEN_AT - 1, from: true, to: false, want: { code: 200 } },
    { name: '③ 오픈 시각부터 허용 → 불허는 막는다', now: OPEN_AT, from: true, to: false, want: { code: 409, type: 'sale-setting-locked', reason: 'UNFAVORABLE' } },
    { name: '④ 입장 시작 1ms 전에는 불허 → 허용이 된다', now: ENTRY_OPENS_AT - 1, from: false, to: true, want: { code: 200 } },
    { name: '⑤ 입장 시작 시각부터 불허 → 허용도 막는다', now: ENTRY_OPENS_AT, from: false, to: true, want: { code: 409, type: 'sale-setting-locked', reason: 'ENTRY_STARTED' } },
    { name: '⑥ 입장 시작을 적지 않은 회차는 공연 시작부터 막는다', now: STARTS_AT, from: false, to: true, seed: { entryOpensAt: null }, want: { code: 409, type: 'sale-setting-locked', reason: 'ENTRY_STARTED' } },
    { name: '⑦ 한 번도 승인되지 않은 공연은 시각으로 막지 않는다', now: STARTS_AT, from: true, to: false, seed: { approved: false }, want: { code: 200 } },
    { name: '⑧ 판매 중지 중인 공연은 막는다', now: OPEN_AT - 1, from: false, to: true, seed: { saleReview: 'SUSPENDED' }, want: { code: 409, type: 'production-suspended' } },
  ])('POL-018 $name', async ({ now, from, to, seed, want }) => {
    nowMs = now;
    const eventId = await seedEvent({ reentryAllowed: from, ...seed });
    expect(await put(eventId, to)).toMatchObject(want);
    expect(await rowOf(eventId)).toEqual(want.code === 200 ? { allowed: to, version: 4 } : { allowed: from, version: 3 });
  });

  test('POL-018 ⑨ 판이 없으면 428, 다르면 412, 남의 회차와 없는 회차는 같은 404이고 아무것도 바꾸지 않는다', async () => {
    nowMs = OPEN_AT - 1;
    const eventId = await seedEvent();
    expect(await put(eventId, true, { ifMatch: null })).toMatchObject({ code: 428, type: 'precondition-required' });
    expect(await put(eventId, true, { ifMatch: '"2"' })).toMatchObject({ code: 412, type: 'precondition-failed' });
    expect(await put(eventId, true, { tenant: randomUUID() })).toMatchObject({ code: 404, type: 'not-found' });
    expect(await put(randomUUID(), true)).toMatchObject({ code: 404, type: 'not-found' });
    expect(await rowOf(eventId)).toEqual({ allowed: false, version: 3 });
  });
});
