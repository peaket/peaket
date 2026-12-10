// F-09-6-t2 S4(RV-11b): 지정 응답의 designatedAt은 ops-svc가 그 지정의 SUCCEEDED 감사 기록을 남긴 시각이다(계획 docs/review/plans/F-09-6-t2.md §3.4·§6 S4).
// 정본: docs/features/identity.md §6 '상세의 세션 기기 칸·지정 시각·멱등 키 범위' ②(권한 변경 내역의 그 지정 줄 changedAt과 같고, 같은 키 재전송은 처음 시각),
// C-T69(docs/features/control-tower.md, 지정은 권한 부여 내역 3년에 남는다), openapi AdminDesignation·AdminPermissionChange.
// 시계: 주입 시계를 2031년에 두고 now()를 읽을 때마다 1ms 나아가게 한다. 벽시계(2026년)를 쓰거나, 응답과 감사 기록에 시계를 따로 두 번 읽으면 잡힌다
// (자주 놓친 결함: 시간 상수·시계). identity 짝 가짜(FakeAdminIdentity)는 지정 결과에 자기 시각(2026-11-20)을 싣는데 ops는 그 값을 쓰지 않아야 한다.
// ㉒-3은 실제 gRPC 어댑터를 계약 설명자(@peaket/contracts/proto)로 만든 시험 gRPC 서버에 붙여 본다(admin-grpc-problems.test.ts와 같은 꼴).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { type Clock, createService } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GrpcIdentityAdminAccounts } from '../src/modules/admin-accounts/index.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { FakeAdminIdentity, reauthKit } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

/** 2031년에서 시작해 now()·monotonicMs()를 읽을 때마다 1ms 나아가는 주입 시계 */
class TickingClock implements Clock {
  #wall: number;
  #mono = 0;
  constructor(start: number) {
    this.#wall = start;
  }
  now(): number {
    this.#wall += 1;
    return this.#wall;
  }
  monotonicMs(): number {
    this.#mono += 1;
    return this.#mono;
  }
  /** 읽어도 나아가지 않는 지금 값(시험의 범위 확인용) */
  peek(): number {
    return this.#wall;
  }
  advance(ms: number): void {
    this.#wall += ms;
    this.#mono += ms;
  }
}

const START = Date.parse('2031-03-01T00:00:00.000Z');
const clock = new TickingClock(START);
const identity = new FakeIdentity();
const admin = new FakeAdminIdentity();
const kit = reauthKit(() => clock.now());
const audit = new MemoryAuditChain();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-admin-designation-time',
    module: AppModule.register({ memory: true, auditChain: audit, adminAccounts: { identity: admin, reauth: kit.verifier } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

type Who = Record<string, string>;
const token = (who: Who) => kit.token({ accountId: who['x-user-id']!, sessionId: who['x-session-id']!, act: 'PERMISSION_CHANGE' });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const designate = (who: Who, target: string, key: string, body: { kind: string; basis: string }) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/admin-accounts/${target}/designations`,
    headers: { ...who, 'content-type': 'application/json', 'idempotency-key': key, 'x-reauth-token': token(who) },
    payload: JSON.stringify(body),
  });
const changesOf = async (who: Who, target: string) => {
  const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/admin-accounts/${target}/permission-changes`, headers: who });
  expect(r.statusCode, r.payload).toBe(200);
  return json(r).items as Record<string, unknown>[];
};

describe('BOT-152 ㉒ 지정 시각은 ops 감사 시각(RV-11b, F-09-6-t2 S4)', () => {
  test('BOT-152 ㉒-1 지정 응답 designatedAt은 주입 시계 시각이고 권한 변경 내역의 그 줄 changedAt과 같다', async () => {
    const commander = identity.ops('commander');
    const target = randomUUID();
    admin.seed({ adminAccountId: target, role: 'commander', status: 'ACTIVE' });
    const before = clock.peek();
    const r = await designate(commander, target, randomUUID(), { kind: 'ACCESS_REVIEWER', basis: '접속기록 점검자 지정서 2031-03' });
    const after = clock.peek();
    expect(r.statusCode, r.payload).toBe(201);
    const body = json(r);
    expect(body).toMatchObject({ kind: 'ACCESS_REVIEWER', basis: '접속기록 점검자 지정서 2031-03', designatedBy: commander['x-user-id'] });
    const at = Date.parse(String(body.designatedAt));
    // 주입 시계가 이 요청 안에서 낸 값이다(벽시계 2026년·identity 가짜의 2026-11-20이 아니다)
    expect(new Date(at).toISOString()).toBe(body.designatedAt);
    expect(at).toBeGreaterThan(before);
    expect(at).toBeLessThanOrEqual(after);

    const items = await changesOf(commander, target);
    const designated = items.filter((i) => i.action === 'DESIGNATED');
    expect(designated).toHaveLength(1);
    expect(designated[0]).toMatchObject({ action: 'DESIGNATED', designationKind: 'ACCESS_REVIEWER', actorAdminAccountId: commander['x-user-id'], changedAt: body.designatedAt });
  });

  test('BOT-152 ㉒-2 시계를 옮긴 뒤 같은 키 재전송은 처음 designatedAt이다', async () => {
    const commander = identity.ops('commander');
    const target = randomUUID();
    admin.seed({ adminAccountId: target, role: 'commander', status: 'ACTIVE' });
    const key = randomUUID();
    const body = { kind: 'PSEUDONYM_HANDLER', basis: '가명정보 취급자 지정서 2031-03' };
    const before = clock.peek();
    const first = await designate(commander, target, key, body);
    const after = clock.peek();
    expect(first.statusCode, first.payload).toBe(201);
    const firstAt = String(json(first).designatedAt);
    expect(Date.parse(firstAt)).toBeGreaterThan(before);
    expect(Date.parse(firstAt)).toBeLessThanOrEqual(after);
    const calls = admin.callsOf('designate');

    clock.advance(3 * 60 * 60_000);
    const replay = await designate(commander, target, key, body);
    expect(replay.statusCode, replay.payload).toBe(201);
    expect(json(replay)).toEqual(json(first));
    expect(json(replay).designatedAt).toBe(firstAt);
    expect(admin.callsOf('designate')).toBe(calls);
    // 권한 변경 내역도 처음 한 줄이고 그 시각이다
    const designated = (await changesOf(commander, target)).filter((i) => i.action === 'DESIGNATED');
    expect(designated.map((i) => i.changedAt)).toEqual([firstAt]);
  });

  describe('gRPC 어댑터', () => {
    let server: grpc.Server;
    let adapter: GrpcIdentityAdminAccounts;
    const seen: Record<string, unknown>[] = [];

    beforeAll(async () => {
      const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
      const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, grpc.ServiceClientConstructor> } } }).peaket.identity.v1;
      server = new grpc.Server();
      const unimplemented = (_call: unknown, cb: (e: grpc.ServiceError | null, v?: unknown) => void) => cb(Object.assign(new Error('이 시험은 부르지 않는다'), { code: grpc.status.UNIMPLEMENTED, details: '', metadata: new grpc.Metadata() }));
      server.addService(pkg.AdminAccountService!.service, {
        GetAdminAccount: unimplemented,
        ListAdminAccounts: unimplemented,
        InviteAdminAccount: unimplemented,
        ChangeAdminRole: unimplemented,
        ReinviteAdminAccount: unimplemented,
        RemoveAdminAccount: unimplemented,
        RevokeAdminDesignation: unimplemented,
        SetAdminDesignation: (call: { request: Record<string, unknown> }, cb: (e: grpc.ServiceError | null, v?: unknown) => void) => {
          seen.push(call.request);
          cb(null, { result: 'ADMIN_ACCOUNT_RESULT_OK', already_done: false });
        },
      });
      // real-time: gRPC 어댑터는 host:port만 받아 실제 포트가 필요하다(admin-grpc-problems.test.ts와 같은 꼴) F-09-6-t2
      const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
      adapter = new GrpcIdentityAdminAccounts(`127.0.0.1:${port}`);
    });
    afterAll(async () => {
      adapter?.close();
      await new Promise<void>((resolve) => (server ? server.tryShutdown(() => resolve()) : resolve()));
    });

    test('BOT-152 ㉒-3 gRPC 어댑터의 지정 결과에는 시각이 없다', async () => {
      const actedBy = randomUUID();
      const adminAccountId = randomUUID();
      const requestId = randomUUID();
      const out = await adapter.designate({ requestId, actedBy, adminAccountId, kind: 'FRAUD_INVESTIGATOR', basis: '부정 거래 조사관 지정서' });
      // 시각은 ops 감사 기록이 정한다. 어댑터가 벽시계로 만든 값을 싣지 않는다
      expect(out).toStrictEqual({ kind: 'FRAUD_INVESTIGATOR', basis: '부정 거래 조사관 지정서', designatedBy: actedBy });
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ request_id: requestId, acted_by: actedBy, admin_account_id: adminAccountId, kind: 'DESIGNATION_KIND_FRAUD_INVESTIGATOR', basis: '부정 거래 조사관 지정서' });
    });
  });
});
