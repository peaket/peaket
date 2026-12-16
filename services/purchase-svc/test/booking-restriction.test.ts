// Q-T59 예매 제한 쓰기 경로 시험(purchase-svc, GAT-310).
// 판 번호가 클 때만 반영되고(옛 판은 changed false), 모양이 틀린 gRPC 요청은 INVALID_ARGUMENT,
// 내부 토큰을 둔 조립은 호출자가 ops-svc가 아니면 PERMISSION_DENIED임을 본다.
// 저장소는 메모리 대역이다(실제 Valkey 키 s:rst는 test-int가 본다).
import * as grpc from '@grpc/grpc-js';
import { describe, expect, test } from 'vitest';
import { MemoryBookingRestrictions, bookingRestrictionHandlers } from '../src/modules/booking/index.js';

const A = '01900000-0000-7000-8000-000000000001';

describe('Q-T59 purchase-svc SetBookingRestriction', () => {
  test('판 번호가 클 때만 반영하고 옛 판은 changed false다', async () => {
    const store = new MemoryBookingRestrictions();
    expect(await store.apply({ accountId: A, restrictionId: 'r1', state: 'ACTIVE', untilMs: 1_000, version: 1 })).toEqual({ changed: true });
    expect(await store.read(A)).toEqual({ st: 'ACTIVE', untilMs: 1_000 });
    expect(store.rows.get(A)).toMatchObject({ st: 'ACTIVE', untilMs: 1_000, rid: 'r1', ver: 1 });
    expect(await store.apply({ accountId: A, restrictionId: 'r1', state: 'ACTIVE', version: 1 })).toEqual({ changed: false });
    expect(await store.apply({ accountId: A, restrictionId: 'r1', state: 'LIFTED', version: 2 })).toEqual({ changed: true });
    expect(await store.read(A)).toEqual({ st: 'LIFTED' });
    expect(store.rows.get(A)).toMatchObject({ st: 'LIFTED', rid: 'r1', ver: 2 });
  });

  test('gRPC 요청을 읽고 모양이 틀리면 INVALID_ARGUMENT다', async () => {
    const store = new MemoryBookingRestrictions();
    const handlers = bookingRestrictionHandlers({ apply: (i) => store.apply(i) }, () => undefined) as unknown as {
      SetBookingRestriction: (call: { request: Record<string, unknown> }, cb: (e: unknown, v?: unknown) => void) => void;
    };
    const call = (request: Record<string, unknown>) =>
      new Promise<{ e: unknown; v?: unknown }>((resolve) => handlers.SetBookingRestriction({ request }, (e, v) => resolve({ e, v })));
    expect((await call({ account_id: A, restriction_id: 'r1', state: 'BOOKING_RESTRICTION_STATE_ACTIVE', version: 3, ends_at: { seconds: 10, nanos: 0 } })).v).toEqual({ changed: true });
    expect((await call({ account_id: A, restriction_id: '', state: 'BOOKING_RESTRICTION_STATE_ACTIVE', version: 4 })).e).toMatchObject({ code: 3 });
  });

  test('Q-T59 ⑥ 내부 토큰을 둔 조립은 호출자가 ops-svc가 아니면 PERMISSION_DENIED이고 s:rst를 쓰지 않는다', async () => {
    const store = new MemoryBookingRestrictions();
    const handlers = bookingRestrictionHandlers({ apply: (i) => store.apply(i) }, () => undefined, { internalToken: 'token-1' }) as unknown as {
      SetBookingRestriction: (call: { request: Record<string, unknown>; metadata: grpc.Metadata }, cb: (e: unknown, v?: unknown) => void) => void;
    };
    const request = { account_id: A, restriction_id: 'r1', state: 'BOOKING_RESTRICTION_STATE_ACTIVE', version: 5, ends_at: { seconds: 10, nanos: 0 } };
    const call = (metadata: grpc.Metadata) => new Promise<{ e: unknown; v?: unknown }>((resolve) => handlers.SetBookingRestriction({ request, metadata }, (e, v) => resolve({ e, v })));
    const meta = (token: string | undefined, caller: string | undefined) => {
      const md = new grpc.Metadata();
      if (token) md.set('x-peaket-internal-grpc-token', token);
      if (caller) md.set('x-peaket-internal-grpc-caller', caller);
      return md;
    };
    for (const md of [new grpc.Metadata(), meta('token-1', 'queue-svc'), meta('wrong', 'ops-svc')]) {
      expect(await call(md)).toMatchObject({ e: { code: grpc.status.PERMISSION_DENIED } });
    }
    expect(store.rows.get(A)).toBeUndefined();
    expect(await call(meta('token-1', 'ops-svc'))).toEqual({ e: null, v: { changed: true } });
    expect(store.rows.get(A)).toMatchObject({ st: 'ACTIVE', ver: 5 });
  });
});
