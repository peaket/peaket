// 관제 규모 올리기·수요 예측 입력 통합 시험(BUILD_ORDER BAT-620, LCH-090, ADR-0078 결정 1, ADR-0416).
// 실제 PostgreSQL 18 컨테이너에서 event.scale 저장, pg_advisory_xact_lock 직렬화, LARGE 30분 간격,
// 수요 예측 입력(내부 demand-inputs의 구독 수·지금 규모)을 운영과 같은 DB 역할(core_app·core_partner·core_ops)로 본다.
// 예측 식(표본 경계·10만·50만)은 계산 자리인 ops-svc 시험이 본다.
import 'reflect-metadata';
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Clock, createDatabase, createService, type Database, ensureOutboxPartitions, MemoryReauthJtiStore, systemClock } from '@peaket/platform';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleSaleStore, type DemandSubscriberSource } from '../src/modules/catalog/index.js';
import { event, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

type Svc = Awaited<ReturnType<typeof createService>>;

class TestSubscriberSource implements DemandSubscriberSource {
  readonly data = new Map<string, number>();

  async subscribers(eventId: string): Promise<number> {
    return this.data.get(eventId) ?? 0;
  }
}

let pg: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let opsDb: Database;
let svc: Svc;
/** identity 관리 공개키 묶음을 주는 로컬 서버. 운영 조립(exportJwks·reauthJti)이 간격 예외 확인기를 잇는지 실제 HTTP로 본다 */
let jwksServer: Server;
const ISS = 'https://identity.scale-int';
const adminKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const b64 = (v: string | Buffer): string => Buffer.from(v).toString('base64url');
/** 관제 재인증 토큰. 확인기가 벽시계를 쓰든 서비스 시계를 쓰든 살아 있게 끝 시각을 벽시계로 둔다(서비스 시계는 그보다 앞이다) */
function reauthToken(who: Record<string, string>, act = 'OPS_COMMAND'): string {
  const header = b64(JSON.stringify({ alg: 'ES256', typ: 'reauth+jwt', kid: 'admin-int' }));
  const exp = Math.floor(Math.max(Date.now(), now) / 1000) + 180;
  const payload = b64(JSON.stringify({ iss: ISS, sub: who['x-user-id'], aud: 'ops', iat: Math.floor(now / 1000), exp, sid: who['x-session-id'], jti: randomUUID(), act, factors: ['password', 'totp', 'passkey'] }));
  const signature = createSign('SHA256').update(`${header}.${payload}`).sign({ key: adminKey.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64(signature)}`;
}
const identity = new FakeIdentity();
const source = new TestSubscriberSource();
const now = Date.parse('2026-11-13T00:00:00Z');
const clock: Clock = { now: () => now, monotonicMs: () => performance.now() };
const A = randomUUID();
const PLACE = randomUUID();

beforeAll(async () => {
  jwksServer = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [{ ...adminKey.publicKey.export({ format: 'jwk' }), kid: 'admin-int', alg: 'ES256', use: 'sig' }] }));
  });
  await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
  const jwksUrl = `http://127.0.0.1:${(jwksServer.address() as AddressInfo).port}/internal/jwks/admin.json`;
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-test', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  appDb = await loginFor(admin, pg, 'core_app_login', 'core_app', 4);
  partnerDb = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 4);
  opsDb = await loginFor(admin, pg, 'core_ops_login', 'core_ops', 8);
  await admin.db.insert(promoter).values({ id: A, legalName: '(주)에이' });
  await admin.db.insert(place).values({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: appDb, notifyDatabase: appDb, partnerDatabase: partnerDb, opsDatabase: opsDb, media: testMedia({ demandSource: source }), exportJwks: { url: jwksUrl, issuer: ISS }, reauthJti: new MemoryReauthJtiStore() }),
    env: { PEAKET_ENV: 'ci', PEAKET_LOG_LEVEL: 'info' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await new Promise<void>((resolve) => (jwksServer ? jwksServer.close(() => resolve()) : resolve()));
  await appDb?.close();
  await partnerDb?.close();
  await opsDb?.close();
  await admin?.close();
  pg?.stop();
});

interface Made {
  productionId: string;
  eventId: string;
}

/** 판매 승인된 공연 하나와 회차 하나. openAt은 startsAt보다 앞이어야 한다 */
async function makeApproved(o: { openAt: Date; scale: 'LARGE' | 'MEDIUM' | 'SMALL'; startsAt?: Date; status?: 'SCHEDULED' | 'CANCELLED'; saleReview?: 'APPROVED' | 'SUBMITTED' }): Promise<Made> {
  const productionId = randomUUID();
  const eventId = randomUUID();
  const startsAt = o.startsAt ?? new Date(o.openAt.getTime() + 24 * 3_600_000);
  const saleReview = o.saleReview ?? 'APPROVED';
  await admin.db.insert(production).values({
    id: productionId,
    promoterId: A,
    placeId: PLACE,
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview,
    saleApprovedAt: saleReview === 'APPROVED' ? new Date(now) : null,
    salePolicy: [],
    salePolicyVersion: 1,
  });
  await admin.db.insert(event).values({
    id: eventId,
    productionId,
    promoterId: A,
    openAt: o.openAt,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 2.5 * 3_600_000),
    perPersonLimit: 4,
    scale: o.scale,
    status: o.status ?? 'SCHEDULED',
    version: 1,
  });
  return { productionId, eventId };
}

const scaleChange = (eventId: string, role: 'operator' | 'commander', body: Record<string, unknown>) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/events/${eventId}/scale-changes`, headers: { ...identity.ops(role), 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const inputs = (eventId: string) => svc.http.inject({ method: 'GET', url: `/internal/v1/events/${eventId}/demand-inputs` });
const eventRow = async (id: string) => (await admin.db.select().from(event).where(eq(event.id, id)))[0]!;

describe('규모 올리기(실제 DB, core_ops)', () => {
  test('C-T43 event.scale을 저장하고 30분 안의 다른 LARGE와 충돌하며 재인증한 commander 예외로만 통과한다', async () => {
    const a = await makeApproved({ openAt: new Date('2026-11-20T11:00:00.000Z'), scale: 'MEDIUM' });
    const raised = await scaleChange(a.eventId, 'operator', { scale: 'LARGE', reason: '수요 상단 상승' });
    expect(raised.statusCode).toBe(200);
    expect(await eventRow(a.eventId)).toMatchObject({ scale: 'LARGE', version: 2 });

    const b = await makeApproved({ openAt: new Date('2026-11-20T11:29:00.000Z'), scale: 'MEDIUM' });
    const conflict = await scaleChange(b.eventId, 'operator', { scale: 'LARGE', reason: '30분 안' });
    expect(conflict.statusCode).toBe(409);
    expect(JSON.parse(conflict.payload).type).toContain('open-interval-conflict');
    expect((await eventRow(b.eventId)).scale).toBe('MEDIUM');

    const commander = identity.ops('commander');
    const exception = (token?: string) =>
      svc.http.inject({
        method: 'POST',
        url: `/v1/ops/events/${b.eventId}/scale-changes`,
        headers: { ...commander, 'content-type': 'application/json', ...(token === undefined ? {} : { 'x-reauth-token': token }) },
        payload: JSON.stringify({ scale: 'LARGE', reason: '간격 예외', intervalException: true }),
      });
    for (const token of [undefined, reauthToken(commander, 'APPROVAL')]) {
      const refused = await exception(token);
      expect(refused.statusCode, refused.payload).toBe(403);
      expect(JSON.parse(refused.payload).type).toContain('reauth-required');
    }
    expect(await eventRow(b.eventId)).toMatchObject({ scale: 'MEDIUM', version: 1 });

    const allowed = await exception(reauthToken(commander));
    expect(allowed.statusCode, allowed.payload).toBe(200);
    expect(await eventRow(b.eventId)).toMatchObject({ scale: 'LARGE', version: 2 });
  });

  test('C-T43 취소된 LARGE 회차는 30분 간격 충돌로 세지 않는다', async () => {
    const openAt = new Date('2027-01-09T11:00:00.000Z');
    const target = await makeApproved({ openAt, scale: 'MEDIUM' });
    await makeApproved({ openAt: new Date(openAt.getTime() - 10 * 60_000), scale: 'LARGE', status: 'CANCELLED' });
    const r = await scaleChange(target.eventId, 'operator', { scale: 'LARGE', reason: '취소 회차 제외' });
    expect(r.statusCode).toBe(200);
    expect((await eventRow(target.eventId)).scale).toBe('LARGE');
  });

  test('C-T43 withScaleChangeLock은 두 트랜잭션을 겹치지 않게 한다', async () => {
    const store = new DrizzleSaleStore(opsDb);
    let inside = 0;
    let maxInside = 0;
    const hold = () => new Promise((resolve) => setTimeout(resolve, 150));
    await Promise.all([
      store.withScaleChangeLock(A, async () => {
        inside++;
        maxInside = Math.max(maxInside, inside);
        await hold();
        inside--;
      }),
      store.withScaleChangeLock(A, async () => {
        inside++;
        maxInside = Math.max(maxInside, inside);
        await hold();
        inside--;
      }),
    ]);
    expect(maxInside).toBe(1);
  });

  test('C-T43 동시에 두 공연을 LARGE로 올리면 advisory lock이 한 건만 통과시킨다', async () => {
    const openAt = new Date('2027-01-10T11:00:00.000Z');
    const a = await makeApproved({ openAt, scale: 'MEDIUM' });
    const b = await makeApproved({ openAt, scale: 'MEDIUM' });
    const [ra, rb] = await Promise.all([
      scaleChange(a.eventId, 'operator', { scale: 'LARGE', reason: '동시 A' }),
      scaleChange(b.eventId, 'operator', { scale: 'LARGE', reason: '동시 B' }),
    ]);
    expect([ra.statusCode, rb.statusCode].sort()).toEqual([200, 409]);
    const scales = [(await eventRow(a.eventId)).scale, (await eventRow(b.eventId)).scale];
    expect(scales.filter((s) => s === 'LARGE')).toHaveLength(1);
  });
});

describe('수요 예측 입력(실제 DB, core_ops 읽기)', () => {
  test('C-T43 ⑨ 판매 승인 전 회차도 입력을 주고 지금 규모는 event.scale이다', async () => {
    const m = await makeApproved({ openAt: new Date('2027-02-09T11:00:00.000Z'), scale: 'SMALL', saleReview: 'SUBMITTED' });
    source.data.set(m.eventId, 34_000);
    const r = await inputs(m.eventId);
    expect(r.statusCode, r.payload).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ eventId: m.eventId, subscribers: 34_000, currentScale: 'SMALL' });
  });

  test('C-T43 ⑨ 규모를 올리면 입력의 지금 규모도 바뀌고, 없는 회차는 404다', async () => {
    const m = await makeApproved({ openAt: new Date('2027-02-10T11:00:00.000Z'), scale: 'SMALL' });
    expect((await scaleChange(m.eventId, 'operator', { scale: 'MEDIUM', reason: '수요 예측 상단 상승' })).statusCode).toBe(200);
    expect(JSON.parse((await inputs(m.eventId)).payload)).toEqual({ eventId: m.eventId, subscribers: 0, currentScale: 'MEDIUM' });
    expect((await inputs(randomUUID())).statusCode).toBe(404);
  });
});
