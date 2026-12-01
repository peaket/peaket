// F-04-13 구현 재리뷰 IR-32: 이용 제한 gRPC 어댑터가 identity·queue·purchase 응답을 fail-closed로 읽는지 본다.
// F-04-15: 화면용 사본(core-svc `sup:rst`)은 coreAddress가 있을 때만 만들고, proto(snake_case)에 값을 실어 보낸다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core, identityV1Identity, purchaseV1Account, queueV1Queue } from '@peaket/contracts/proto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GrpcFraudRestrictions } from '../src/modules/investigations/index.js';

const LOAD: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Def = Parameters<typeof protoLoader.fromJSON>[0];
const pkgOf = (def: Def, group: 'identity' | 'queue' | 'purchase' | 'core') => (grpc.loadPackageDefinition(protoLoader.fromJSON(def, LOAD)) as any).peaket[group].v1;

const identityPkg = pkgOf(identityV1Identity, 'identity');
const queuePkg = pkgOf(queueV1Queue, 'queue');
const purchasePkg = pkgOf(purchaseV1Account, 'purchase');
const corePkg = pkgOf(coreV1Core, 'core');

let identity: grpc.Server;
let queue: grpc.Server;
let purchase: grpc.Server;
let core: grpc.Server;
let identityAddr = '';
let queueAddr = '';
let purchaseAddr = '';
let coreAddr = '';
const calls = { identity: [] as any[], queue: [] as any[], purchase: [] as any[], core: [] as any[] };
let identityResult = 'RESTRICTED_CI_HOLD_RESULT_OK';
let queueChanged = true;
let purchaseChanged = true;
let viewError: string | null = null;

beforeAll(async () => {
  identity = new grpc.Server();
  identity.addService(identityPkg.RestrictedCiHoldService.service, {
    SetRestrictedCiHold: (call: any, cb: any) => {
      calls.identity.push(call.request);
      cb(null, { result: identityResult });
    },
  });
  queue = new grpc.Server();
  queue.addService(queuePkg.BookingRestrictionService.service, {
    SetBookingRestriction: (call: any, cb: any) => {
      calls.queue.push(call.request);
      cb(null, { changed: queueChanged });
    },
  });
  purchase = new grpc.Server();
  purchase.addService(purchasePkg.BookingRestrictionService.service, {
    SetBookingRestriction: (call: any, cb: any) => {
      calls.purchase.push(call.request);
      cb(null, { changed: purchaseChanged });
    },
  });
  core = new grpc.Server();
  core.addService(corePkg.BookingRestrictionViewService.service, {
    SetBookingRestrictionView: (call: any, cb: any) => {
      calls.core.push(call.request);
      if (viewError) {
        const message = viewError;
        viewError = null;
        cb({ name: 'Unavailable', message, code: grpc.status.UNAVAILABLE });
        return;
      }
      cb(null, { changed: true });
    },
  });
  identityAddr = `127.0.0.1:${await bind(identity)}`;
  queueAddr = `127.0.0.1:${await bind(queue)}`;
  purchaseAddr = `127.0.0.1:${await bind(purchase)}`;
  coreAddr = `127.0.0.1:${await bind(core)}`;
});

afterAll(async () => {
  await Promise.all([stop(identity), stop(queue), stop(purchase), stop(core)]);
});

const bind = (server: grpc.Server): Promise<number> =>
  new Promise((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, port) => (e ? reject(e) : (server.start(), resolve(port)))));
const stop = (server: grpc.Server): Promise<void> => new Promise((resolve) => server.tryShutdown(() => resolve()));

/** proto-loader가 만든 Timestamp → ms. 빈 값(1970-01-01)은 null로 본다. */
const msOf = (v: any): number | null =>
  v === undefined || v === null ? null : Number(v.seconds) === 0 && Number(v.nanos ?? 0) === 0 ? null : Number(v.seconds) * 1_000 + Math.floor(Number(v.nanos ?? 0) / 1_000_000);

const adapter = () => new GrpcFraudRestrictions({ identityAddress: identityAddr, queueAddress: queueAddr, purchaseAddress: purchaseAddr });
const withCore = () => new GrpcFraudRestrictions({ identityAddress: identityAddr, queueAddress: queueAddr, purchaseAddress: purchaseAddr, coreAddress: coreAddr });

describe('IR-32 GrpcFraudRestrictions 응답 처리', () => {
  test('identity NO_VERIFICATION·STALE은 실패로 닫고 queue·purchase를 부르지 않는다', async () => {
    for (const result of ['RESTRICTED_CI_HOLD_RESULT_NO_VERIFICATION', 'RESTRICTED_CI_HOLD_RESULT_STALE']) {
      identityResult = result;
      calls.identity.length = 0;
      calls.queue.length = 0;
      calls.purchase.length = 0;
      const c = adapter();
      await expect(c.identity.restrict({ accountId: '0194b240-0000-7000-8000-000000000011', caseId: '0194b240-0000-7000-8000-000000000012', version: 1, untilMs: 1_800_000_000_000 })).rejects.toThrow();
      expect(calls.identity).toHaveLength(1);
      expect(calls.queue).toHaveLength(0);
      expect(calls.purchase).toHaveLength(0);
      c.close();
    }
  });

  test('IR-40 queue·purchase의 changed=false는 같은 판 재시도의 멱등 성공이다', async () => {
    identityResult = 'RESTRICTED_CI_HOLD_RESULT_OK';
    const c = adapter();
    queueChanged = false;
    await expect(c.queue.set({ accountId: '0194b240-0000-7000-8000-000000000013', caseId: '0194b240-0000-7000-8000-000000000014', restrictionId: '0194b240-0000-7000-8000-000000000015', state: 'ACTIVE', version: 1, untilMs: 1_800_000_000_000 })).resolves.toBeUndefined();
    queueChanged = true;
    purchaseChanged = false;
    await expect(c.purchase.set({ accountId: '0194b240-0000-7000-8000-000000000013', caseId: '0194b240-0000-7000-8000-000000000014', restrictionId: '0194b240-0000-7000-8000-000000000015', state: 'ACTIVE', version: 1, untilMs: 1_800_000_000_000 })).resolves.toBeUndefined();
    purchaseChanged = true;
    await expect(c.queue.set({ accountId: '0194b240-0000-7000-8000-000000000013', caseId: '0194b240-0000-7000-8000-000000000014', restrictionId: '0194b240-0000-7000-8000-000000000015', state: 'ACTIVE', version: 1, untilMs: 1_800_000_000_000 })).resolves.toBeUndefined();
    c.close();
  });
});

describe('F-04-15 GrpcFraudRestrictions 화면용 사본', () => {
  test('ACTIVE는 계정·제한 ID·사유·시작·끝·소명 기한·판을 proto 이름으로 싣는다', async () => {
    calls.core.length = 0;
    const c = withCore();
    const accountId = '0194b240-0000-7000-8000-000000000021';
    const restrictionId = '0194b240-0000-7000-8000-000000000022';
    await c.view!.set({ accountId, restrictionId, reasonCode: 'FRAUD', state: 'ACTIVE', startsAtMs: 1_790_000_000_000, endsAtMs: 1_800_000_000_000, appealDueAtMs: 1_790_086_400_000, version: 7 });
    expect(calls.core).toHaveLength(1);
    const req = calls.core[0];
    expect(req.account_id).toBe(accountId);
    expect(req.restriction_id).toBe(restrictionId);
    expect(req.state).toBe('BOOKING_RESTRICTION_VIEW_STATE_ACTIVE');
    expect(req.reason_code).toBe('FRAUD');
    expect(msOf(req.starts_at)).toBe(1_790_000_000_000);
    expect(msOf(req.ends_at)).toBe(1_800_000_000_000);
    expect(msOf(req.appeal_due_at)).toBe(1_790_086_400_000);
    expect(req.version).toBe(7);
    c.close();
  });

  test('LIFTED는 풀린 상태를 보내고 끝 시각이 없으면 ends_at을 비운다', async () => {
    calls.core.length = 0;
    const c = withCore();
    await c.view!.set({ accountId: '0194b240-0000-7000-8000-000000000023', restrictionId: '0194b240-0000-7000-8000-000000000024', reasonCode: 'FRAUD', state: 'LIFTED', startsAtMs: 1_790_000_000_000, endsAtMs: null, appealDueAtMs: 1_790_086_400_000, version: 8 });
    expect(calls.core).toHaveLength(1);
    expect(calls.core[0].state).toBe('BOOKING_RESTRICTION_VIEW_STATE_LIFTED');
    expect(msOf(calls.core[0].ends_at)).toBeNull();
    expect(calls.core[0].version).toBe(8);
    c.close();
  });

  test('보내기 실패는 호출자에게 오류로 알린다(조치 쪽이 best-effort로 감싼다)', async () => {
    viewError = 'core down';
    const c = withCore();
    await expect(c.view!.set({ accountId: '0194b240-0000-7000-8000-000000000025', restrictionId: '0194b240-0000-7000-8000-000000000026', reasonCode: 'FRAUD', state: 'ACTIVE', startsAtMs: 1_790_000_000_000, endsAtMs: 1_800_000_000_000, appealDueAtMs: 1_790_086_400_000, version: 1 })).rejects.toThrow();
    c.close();
  });

  test('coreAddress가 없으면 화면용 사본 클라이언트를 만들지 않는다', () => {
    calls.core.length = 0;
    const c = adapter();
    expect(c.view).toBeUndefined();
    expect(calls.core).toHaveLength(0);
    c.close();
  });
});
