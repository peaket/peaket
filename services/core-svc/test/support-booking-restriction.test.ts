// GAT-310 FR-061 core-svc 예매 제한 상태 시험.
// 정본: docs/api/openapi.yaml `GET /v1/booking-restrictions/me`(BookingRestrictionStatus),
// docs/api/proto/peaket/core/v1/core.proto `BookingRestrictionViewService`, docs/data.md §3 `sup:rst:{account}`,
// docs/features/queue-admission.md §6 '화면용 사본'. 키가 없거나 LIFTED·EXPIRED면 NONE이고, 사본은 큰 판만 덮는다.
import 'reflect-metadata';
import { createService, fakeClock, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  bookingRestrictionViewHandlers,
  bookingRestrictionViewKeyOf,
  MemoryBookingRestrictionViews,
  MemoryFraudAppealViews,
  MemorySupportAppealStore,
  RedisBookingRestrictionViews,
  type BookingRestrictionViewRecord,
} from '../src/modules/support/index.js';
import { FakeIdentity, NOW_MS, fan, quiet } from './support.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const ME_PATH = '/v1/booking-restrictions/me';

const record = (over: Partial<BookingRestrictionViewRecord> = {}): BookingRestrictionViewRecord => ({
  accountId: 'a',
  restrictionId: 'restriction-1',
  state: 'ACTIVE',
  reasonCode: 'FRAUD',
  startsAtMs: NOW_MS - HOUR,
  endsAtMs: NOW_MS + 3 * DAY,
  appealDueAtMs: NOW_MS + DAY,
  version: 1,
  ...over,
});

let restrictions: MemoryBookingRestrictionViews;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  restrictions = new MemoryBookingRestrictionViews();
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      support: { appeals: new MemorySupportAppealStore(), views: new MemoryFraudAppealViews(), restrictions, now: () => NOW_MS },
    } as never),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});

const get = (accountId: string) => svc.http.inject({ method: 'GET', url: ME_PATH, headers: fan(accountId) });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;

describe('예매 제한 상태 GET', () => {
  test('GAT-310 FR-061 [ASVS v5.0.0-14.3.2] 사본 키가 없으면 200 NONE이고 Cache-Control은 private, no-store다', async () => {
    const r = await get(randomUUID());
    expect(r.statusCode).toBe(200);
    expect(String(r.headers['cache-control'])).toBe('private, no-store');
    expect(json(r)).toEqual({ status: 'NONE' });
  });

  test('GAT-310 FR-061 ACTIVE 사본은 제한 ID·사유 코드·시작·끝·소명 기한을 계약대로 채운다', async () => {
    const me = randomUUID();
    await restrictions.set(record({ accountId: me, version: 2 }));
    const r = await get(me);
    expect(r.statusCode).toBe(200);
    expect(json(r)).toEqual({
      status: 'ACTIVE',
      restrictionId: 'restriction-1',
      reasonCode: 'FRAUD',
      startsAt: iso(NOW_MS - HOUR),
      endsAt: iso(NOW_MS + 3 * DAY),
      appealDueAt: iso(NOW_MS + DAY),
    });
  });

  test('GAT-310 FR-061 LIFTED·끝이 지난 ACTIVE는 NONE이고 남의 사본은 싣지 않는다', async () => {
    const lifted = randomUUID();
    await restrictions.set(record({ accountId: lifted, state: 'LIFTED', endsAtMs: null }));
    expect(json(await get(lifted))).toEqual({ status: 'NONE' });

    const expired = randomUUID();
    await restrictions.set(record({ accountId: expired, endsAtMs: NOW_MS }));
    expect(json(await get(expired))).toEqual({ status: 'NONE' });

    const mine = randomUUID();
    const other = randomUUID();
    await restrictions.set(record({ accountId: other, restrictionId: 'other-restriction' }));
    const r = await get(mine);
    expect(json(r)).toEqual({ status: 'NONE' });
    expect(r.payload).not.toContain('other-restriction');
  });

  test('GAT-310 FR-061 팬 세션이 없으면 401이다', async () => {
    const r = await svc.http.inject({ method: 'GET', url: ME_PATH });
    expect(r.statusCode).toBe(401);
  });
});

describe('예매 제한 화면용 사본의 판 번호', () => {
  test('GAT-310 FR-061 메모리 사본은 큰 판만 덮고 같은 판·작은 판은 changed false다', async () => {
    const store = new MemoryBookingRestrictionViews();
    expect(await store.set(record({ accountId: 'a', version: 3 }))).toEqual({ changed: true });
    expect(await store.set(record({ accountId: 'a', version: 3, reasonCode: 'VELOCITY' }))).toEqual({ changed: false });
    expect(await store.set(record({ accountId: 'a', version: 2, reasonCode: 'VELOCITY' }))).toEqual({ changed: false });
    expect(await store.get('a')).toMatchObject({ version: 3, reasonCode: 'FRAUD' });
    expect(await store.set(record({ accountId: 'a', version: 4, reasonCode: 'VELOCITY' }))).toEqual({ changed: true });
    expect(await store.get('a')).toMatchObject({ version: 4, reasonCode: 'VELOCITY' });
  });

  test('GAT-310 FR-061 SetBookingRestrictionView gRPC는 판 번호가 클 때만 반영하고 changed를 돌려준다', async () => {
    const store = new MemoryBookingRestrictionViews();
    const call = grpcCall(store, { [INTERNAL_GRPC_TOKEN_HEADER]: 'token', [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' });
    const req = (version: number) => ({
      account_id: 'a',
      restriction_id: 'restriction-1',
      state: 'BOOKING_RESTRICTION_VIEW_STATE_ACTIVE',
      reason_code: 'FRAUD',
      starts_at: { seconds: Math.floor((NOW_MS - HOUR) / 1000), nanos: 0 },
      ends_at: { seconds: Math.floor((NOW_MS + 3 * DAY) / 1000), nanos: 0 },
      appeal_due_at: { seconds: Math.floor((NOW_MS + DAY) / 1000), nanos: 0 },
      version,
    });
    expect(await call(req(5))).toEqual({ e: null, v: { changed: true } });
    expect(await store.get('a')).toMatchObject({ version: 5, state: 'ACTIVE', restrictionId: 'restriction-1', reasonCode: 'FRAUD', startsAtMs: NOW_MS - HOUR, endsAtMs: NOW_MS + 3 * DAY, appealDueAtMs: NOW_MS + DAY });
    expect(await call(req(4))).toEqual({ e: null, v: { changed: false } });
    expect(await store.get('a')).toMatchObject({ version: 5 });
    expect(await call(req(6))).toEqual({ e: null, v: { changed: true } });
    expect(await store.get('a')).toMatchObject({ version: 6 });
  });

  test('GAT-310 FR-061 gRPC는 내부 토큰·부르는 쪽을 확인하고 요청 모양이 틀리면 INVALID_ARGUMENT다', async () => {
    const store = new MemoryBookingRestrictionViews();
    const request = { account_id: 'a', restriction_id: 'r1', state: 'BOOKING_RESTRICTION_VIEW_STATE_ACTIVE', version: 1 };
    expect((await grpcCall(store, { [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' })(request)).e).toMatchObject({ code: 16 });
    expect((await grpcCall(store, { [INTERNAL_GRPC_TOKEN_HEADER]: 'wrong', [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' })(request)).e).toMatchObject({ code: 16 });
    expect((await grpcCall(store, { [INTERNAL_GRPC_TOKEN_HEADER]: 'token', [INTERNAL_GRPC_CALLER_HEADER]: 'purchase-svc' })(request)).e).toMatchObject({ code: 7 });
    const bad = grpcCall(store, { [INTERNAL_GRPC_TOKEN_HEADER]: 'token', [INTERNAL_GRPC_CALLER_HEADER]: 'ops-svc' });
    expect((await bad({ ...request, state: 'BOOKING_RESTRICTION_VIEW_STATE_UNSPECIFIED' })).e).toMatchObject({ code: 3 });
    expect((await bad({ ...request, version: 0 })).e).toMatchObject({ code: 3 });
    expect(await store.get('a')).toBeNull();
  });
});

describe('예매 제한 화면용 사본 Redis', () => {
  test('GAT-310 FR-061 sup:rst:{account}에 짧은 칸으로 쓰고 큰 판만 덮으며 수명을 건다', async () => {
    const redis = new FakeRestrictionRedis();
    const views = new RedisBookingRestrictionViews(redis);
    const now = Date.now();
    const key = bookingRestrictionViewKeyOf('a');

    expect(await views.set(record({ accountId: 'a', version: 2, startsAtMs: 1_000, endsAtMs: now + DAY, appealDueAtMs: 2_000 }))).toEqual({ changed: true });
    expect(redis.hashes.get(key)).toMatchObject({ st: 'ACTIVE', rid: 'restriction-1', rc: 'FRAUD', start: '1000', until: String(now + DAY), due: '2000', ver: '2' });
    const ttl = redis.ttl.get(key) ?? 0;
    expect(ttl).toBeGreaterThan(DAY);
    expect(ttl).toBeLessThanOrEqual(2 * DAY);

    expect(await views.set(record({ accountId: 'a', version: 1, reasonCode: 'VELOCITY' }))).toEqual({ changed: false });
    expect(redis.hashes.get(key)?.ver).toBe('2');
    expect(redis.hashes.get(key)?.rc).toBe('FRAUD');

    expect(await views.get('a')).toMatchObject({ accountId: 'a', restrictionId: 'restriction-1', state: 'ACTIVE', reasonCode: 'FRAUD', startsAtMs: 1_000, endsAtMs: now + DAY, appealDueAtMs: 2_000, version: 2 });
    expect(await views.get('none')).toBeNull();

    expect(await views.set(record({ accountId: 'b', state: 'LIFTED', endsAtMs: null }))).toEqual({ changed: true });
    expect(redis.ttl.get(bookingRestrictionViewKeyOf('b'))).toBe(30 * DAY);
  });
});

/** gRPC 처리기를 서버 없이 부른다(fraud 시험과 같은 경계 확인, 토큰·부르는 쪽 머리 포함). */
function grpcCall(views: MemoryBookingRestrictionViews, headers: Record<string, string>) {
  const handlers = bookingRestrictionViewHandlers({ token: 'token', views }) as unknown as {
    SetBookingRestrictionView: (call: { request: Record<string, unknown>; metadata: { get: (k: string) => string[] } }, cb: (e: unknown, v?: unknown) => void) => void;
  };
  return (request: Record<string, unknown>) =>
    new Promise<{ e: any; v?: any }>((resolve) =>
      handlers.SetBookingRestrictionView({ request, metadata: { get: (k) => (headers[k] === undefined ? [] : [headers[k]]) } }, (e, v) => resolve({ e, v })),
    );
}

/** RedisBookingRestrictionViews가 쓰는 HMGET·Lua(EVALSHA/EVAL)만 흉내 낸다. 판 가드와 칸 이름을 시험한다. */
class FakeRestrictionRedis {
  readonly hashes = new Map<string, Record<string, string>>();
  readonly ttl = new Map<string, number>();

  async command(args: string[]): Promise<unknown> {
    const [op, key, ...fields] = args;
    if (op !== 'HMGET' || key === undefined) throw new Error(`모르는 명령 ${op}`);
    const h = this.hashes.get(key);
    return fields.map((f) => h?.[f] ?? null);
  }

  async evalScript(_script: unknown, keys: string[], args: string[]): Promise<unknown> {
    const key = keys[0]!;
    const h = this.hashes.get(key) ?? {};
    const current = h.ver === undefined ? undefined : Number(h.ver);
    const version = Number(args[6]);
    if (current !== undefined && Number.isFinite(current) && current >= version) return 0;
    const next = { st: args[0]!, rid: args[1]!, rc: args[2]!, start: args[3]!, until: args[4]!, due: args[5]!, ver: args[6]! };
    this.hashes.set(key, next);
    const ttl = Number(args[7]);
    if (Number.isFinite(ttl) && ttl > 0) this.ttl.set(key, ttl);
    return 1;
  }
}
