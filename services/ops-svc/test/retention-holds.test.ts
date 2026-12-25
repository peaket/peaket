// V-T32 주문·굿즈·소명의 보전 표시(FR-044, ADR-0586, openapi /v1/ops/retention-holds*).
// 표시를 가진 purchase-svc·core-svc는 정본 계약(retention_hold.proto)으로 띄운 실제 gRPC 서버 대역이고, ops-svc는 시작 조립과 같은 클라이언트로 부른다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Retentionhold, purchaseV1Retentionhold, ticketV1Retentionhold } from '@peaket/contracts/proto';
import { createService, fakeClock, ProblemError, startGrpcServer, type FakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RetentionHoldSyncJob } from '../src/jobs/retention-hold-sync.js';
import { MemoryOpsAlertStore, OPS_ALERT_STORE } from '../src/modules/alerts/index.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain } from '../src/modules/audit/index.js';
import { RetentionHolds, GrpcRetentionTargets, MemoryRetentionHoldStore } from '../src/modules/retention-holds/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { StubService } from './cs-appeal-support.js';
import { tokenFor } from './event-cancellation-fixtures.js';
import { FakeIdentity } from './support.js';

const TOKEN = 'retention-hold-internal-token-0000';
const NOW = Date.parse('2026-12-25T00:00:00.000Z');
const ORDER_ID = '0194f065-0000-7000-8000-0000000000d1';
const DAY = 86_400_000;
const LOAD: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type State = 'NOT_FOUND' | 'ERASED' | 'PRESENT' | 'SEPARATED';

/** identity 재인증 확인기 대역. 토큰이 없거나 작업 묶음이 다르면 403, 그 밖은 토큰에 적힌 계정·요소를 돌려준다 */
const reauth = {
  verify: async (token: string | undefined, o: { act: string }) => {
    const [act, accountId, factors] = (token ?? '').split(':');
    if (act !== o.act) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: accountId ?? '', factors: (factors ?? '').split('+') };
  },
};

/** 표시 하나를 가진 서비스 대역. 지웠거나 없는 기록에는 걸지 않는다 */
class Owner {
  state: State = 'PRESENT';
  hold = 'RETENTION_HOLD_REASON_UNSPECIFIED';
  readonly stub = new StubService({
    GetRetentionTarget: () => ({ value: { state: `RETENTION_TARGET_STATE_${this.state}`, target_id: this.state === 'NOT_FOUND' ? '' : ORDER_ID, hold: this.hold } }),
    SetRetentionHold: (req) => {
      if (this.state === 'PRESENT' || this.state === 'SEPARATED' || String(req.hold).endsWith('UNSPECIFIED')) this.hold = String(req.hold);
      return { value: { state: `RETENTION_TARGET_STATE_${this.state}`, hold: this.hold } };
    },
  });
  start(owner: 'purchase' | 'core' | 'ticket', proto: unknown) {
    const pkg = grpc.loadPackageDefinition(protoLoader.fromJSON(proto as Parameters<typeof protoLoader.fromJSON>[0], LOAD)) as unknown as { peaket: Record<string, { v1: { RetentionHoldService: grpc.ServiceClientConstructor } }> };
    return startGrpcServer({
      host: '127.0.0.1',
      port: 0,
      profile: 'service',
      drainMs: 0,
      internal: { token: TOKEN, services: [`peaket.${owner}.v1.RetentionHoldService`] },
      services: [{ definition: pkg.peaket[owner]!.v1.RetentionHoldService.service, handlers: this.stub.handlers(['GetRetentionTarget', 'SetRetentionHold']) }],
    });
  }
}

let purchase: Owner;
let core: Owner;
let ticket: Owner;
let identity: FakeIdentity;
let targets: GrpcRetentionTargets;
let svc: Awaited<ReturnType<typeof createService>>;
let clock: FakeClock;
let audit: MemoryAuditChain;
let alerts: MemoryOpsAlertStore;
let closers: (() => Promise<unknown>)[];
const people: Record<string, Record<string, string>> = {};

beforeEach(async () => {
  purchase = new Owner();
  core = new Owner();
  ticket = new Owner();
  const [p, c, t] = await Promise.all([purchase.start('purchase', purchaseV1Retentionhold), core.start('core', coreV1Retentionhold), ticket.start('ticket', ticketV1Retentionhold)]);
  targets = new GrpcRetentionTargets({ purchaseAddress: `127.0.0.1:${p.port}`, coreAddress: `127.0.0.1:${c.port}`, ticketAddress: `127.0.0.1:${t.port}`, token: TOKEN });
  identity = new FakeIdentity();
  clock = fakeClock({ now: NOW });
  audit = new MemoryAuditChain();
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, adminAccounts: { identity: new FakeAdminIdentity() }, retentionTargets: targets, auditChain: audit, approvals: { reauth } as never }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    adminAuthz: identity,
  });
  alerts = svc.app.get<MemoryOpsAlertStore>(OPS_ALERT_STORE, { strict: false });
  closers = [() => svc.close(), async () => targets.close(), () => p.close(), () => c.close(), () => t.close()];
  for (const role of ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const) people[role] = identity.ops(role);
});
afterEach(async () => {
  for (const close of closers) await close();
});

const call = async (who: Record<string, string>, method: 'GET' | 'POST', path = '', body?: unknown, key?: string, reauth?: string) => {
  const r = await svc.http.inject({
    method,
    url: `/v1/ops/retention-holds${path}`,
    headers: { ...who, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { 'idempotency-key': key } : {}), ...(reauth ? { 'x-reauth-token': reauth } : {}) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
  const json = JSON.parse(r.payload || '{}') as Record<string, unknown>;
  return { status: r.statusCode, body: json, type: String(json.type ?? '').split('/').pop() };
};
const draft = (over: Record<string, unknown> = {}) => ({ targetKind: 'ORDER', targetRef: 'M1234567890', reason: 'DISPUTE', documentRef: '2026가합1234', note: '환불 소송이 진행 중이다', ...over });
const set = (who = people.cs_agent!, over: Record<string, unknown> = {}, key: string = randomUUID()) => call(who, 'POST', '', draft(over), key);
const items = async () => (await call(people.operator!, 'GET')).body.items as Record<string, unknown>[];
const raised = () => alerts.list({ resolvedSinceMs: 0, limit: 50 });
const types = () => audit.entries.map((e) => e.recordType).filter((t) => t.startsWith('RETENTION_HOLD_'));

describe('FR-044 보전 표시(ADR-0586)', () => {
  test('V-T32 보전 관제 ① 예매번호로 걸면 purchase에, 굿즈·소명은 core에 걸리고 감사 기록에 누가 무슨 문서로 걸었는지 남는다', async () => {
    const r = await set();
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ status: 'ACTIVE', targetId: ORDER_ID, documentRef: '2026가합1234', overdue: false });
    expect(purchase.hold).toBe('RETENTION_HOLD_REASON_DISPUTE');
    expect(core.stub.calls).toHaveLength(0);
    const first = audit.entries.find((e) => e.recordType === 'RETENTION_HOLD_SET')!;
    expect(first.payload).toMatchObject({ documentRef: '2026가합1234', actorRole: 'cs_agent', actorAdminAccountId: people.cs_agent!['x-user-id'] });
    expect(JSON.stringify(first.payload)).not.toContain('환불 소송');
    for (const targetKind of ['MERCH_ORDER', 'APPEAL']) expect((await set(people.operator, { targetKind, reason: 'INVESTIGATION' })).status).toBe(201);
    expect(core.stub.of('SetRetentionHold').map((c) => c.kind)).toEqual(['RETENTION_TARGET_KIND_MERCH_ORDER', 'RETENTION_TARGET_KIND_APPEAL']);
    expect((await set(people.operator, { targetKind: 'ENTRY_RECORD', targetRef: ORDER_ID })).body.status).toBe('ACTIVE');
    expect(ticket.stub.of('SetRetentionHold')).toEqual([expect.objectContaining({ kind: 'RETENTION_TARGET_KIND_ENTRY_RECORD', target_id: ORDER_ID })]);
  });

  test('V-T32 보전 관제 ② 이미 지운 기록은 409, 없는 기록은 404이고 표시를 적지 않는다. 탈퇴해 옮겨 둔 기록에는 걸린다', async () => {
    purchase.state = 'ERASED';
    expect(await set()).toMatchObject({ status: 409, type: 'retention-hold-target-erased' });
    purchase.state = 'NOT_FOUND';
    expect((await set()).status).toBe(404);
    expect(await items()).toEqual([]);
    expect(types()).toEqual([]);
    purchase.state = 'SEPARATED';
    expect((await set()).body.status).toBe('ACTIVE');
  });

  test('V-T32 보전 관제 ③ 확인한 뒤 거는 사이에 지워졌으면 걸렸다고 하지 않는다', async () => {
    purchase.stub.next('SetRetentionHold', { value: { state: 'RETENTION_TARGET_STATE_ERASED', hold: 'RETENTION_HOLD_REASON_UNSPECIFIED' } });
    expect(await set()).toMatchObject({ status: 409, type: 'retention-hold-target-erased' });
    expect(types()).toEqual(['RETENTION_HOLD_SET', 'RETENTION_HOLD_REJECTED']);
    expect(await items()).toEqual([]);
  });

  test('V-T32 보전 관제 ④ 근거 문서와 까닭은 꼭 있어야 하고, 빈칸만 적어도 400이다', async () => {
    for (const over of [{ documentRef: undefined }, { note: undefined }, { documentRef: '  ' }, { note: ' \n ' }, { reason: 'OTHER' }, { targetKind: 'INQUIRY' }, { targetRef: '이름' }, { extra: 1 }]) expect((await set(people.cs_agent, over)).status, JSON.stringify(over)).toBe(400);
    expect((await call(people.cs_agent!, 'POST', '', draft())).status).toBe(400);
    expect(purchase.stub.calls).toHaveLength(0);
  });

  test('V-T32 보전 관제 ⑤ 풀기는 요청한 사람이 아닌 commander·cs_lead가 확인해야 되고, 그 전에는 표시가 그대로다', async () => {
    const holdId = String((await set(people.cs_lead)).body.holdId);
    const release = (who: string, token: string | undefined = tokenFor(people[who]!['x-user-id']!)) => call(people[who]!, 'POST', `/${holdId}/release-confirmations`, undefined, undefined, token);
    expect(await release('commander')).toMatchObject({ status: 409, type: 'retention-hold-state-conflict' });
    expect((await call(people.cs_lead!, 'POST', `/${holdId}/release-requests`, { note: '' })).status).toBe(400);
    expect((await call(people.cs_lead!, 'POST', `/${holdId}/release-requests`, { note: '판결이 확정됐다' })).body).toMatchObject({ status: 'RELEASE_REQUESTED', releaseNote: '판결이 확정됐다' });
    expect(await release('cs_lead')).toMatchObject({ status: 403, type: 'retention-hold-self-release' });
    for (const who of ['cs_agent', 'operator', 'viewer']) expect((await release(who)).status, who).toBe(403);
    // 다시 인증하지 않았거나, 남의 토큰·다른 작업의 토큰·패스키가 없는 토큰이면 풀리지 않는다 [ASVS v5.0.0-7.5.3]
    const me = people.commander!['x-user-id']!;
    for (const token of ['', tokenFor(people.cs_lead!['x-user-id']!), tokenFor(me, { act: 'OPS_COMMAND' }), tokenFor(me, { factors: ['password', 'totp'] })]) expect(await release('commander', token), token).toMatchObject({ status: 403, type: 'reauth-required' });
    expect((await items())[0]!.status).toBe('RELEASE_REQUESTED');
    expect(purchase.hold).toBe('RETENTION_HOLD_REASON_DISPUTE');
    expect((await release('commander')).body.status).toBe('RELEASED');
    expect(purchase.hold).toBe('RETENTION_HOLD_REASON_UNSPECIFIED');
    // 답이 끊겨 다시 눌러도 같은 답이다
    expect(await release('commander')).toMatchObject({ status: 200, body: { status: 'RELEASED' } });
    expect(types()).toEqual(['RETENTION_HOLD_SET', 'RETENTION_HOLD_ACTIVE', 'RETENTION_HOLD_RELEASE_REQUESTED', 'RETENTION_HOLD_RELEASE_CONFIRMED', 'RETENTION_HOLD_RELEASED']);
    expect((await set()).status).toBe(201);
  });

  test('V-T32 보전 관제 ⑥ 같은 기록에 끝나지 않은 표시는 하나다. 같은 키로 다시 보내면 같은 표시, 다른 내용이면 422다', async () => {
    const key = randomUUID();
    const first = await set(people.cs_agent, {}, key);
    expect((await set(people.cs_agent, {}, key)).body.holdId).toBe(first.body.holdId);
    expect((await set(people.cs_agent, { note: '다른 까닭' }, key)).status).toBe(422);
    expect(await set(people.operator)).toMatchObject({ status: 409, type: 'retention-hold-exists' });
    expect(await items()).toHaveLength(1);
  });

  test('V-T32 보전 관제 ⑦ 서비스가 멈추면 걸었다고 하지 않고 503이며, 남은 행을 정비 작업이 다시 보낸다', async () => {
    purchase.stub.fail(grpc.status.UNAVAILABLE, 'SetRetentionHold');
    expect(await set()).toMatchObject({ status: 503, type: 'retention-hold-unavailable' });
    expect((await items())[0]!.status).toBe('SETTING');
    const job = new RetentionHoldSyncJob(svc.app.get(RetentionHolds), svc.logger);
    await job.runOnce();
    expect(await raised()).toEqual([]);
    clock.advance(10 * 60_000);
    await job.runOnce();
    expect((await raised())).toMatchObject([{ kind: 'retention-hold-stuck', severity: 'SEV2' }]);
    purchase.stub.restore('SetRetentionHold');
    await job.runOnce();
    expect((await items())[0]!.status).toBe('ACTIVE');
    expect(purchase.hold).toBe('RETENTION_HOLD_REASON_DISPUTE');
    // 확인조차 못 하면 적지 않는다
    purchase.stub.fail(grpc.status.UNAVAILABLE);
    expect((await set(people.operator, { targetRef: 'M2' })).status).toBe(503);
    expect(await items()).toHaveLength(1);
  });

  test('V-T32 보전 관제 ⑧ 건 지 1년이 되는 날 한 번, 다음 해에 또 한 번 알리고 목록에 표시한다', async () => {
    await set();
    const holds = svc.app.get(RetentionHolds);
    clock.advance(365 * DAY - 1);
    expect(await holds.remindOverdue()).toBe(0);
    expect((await items())[0]!.overdue).toBe(false);
    clock.advance(1);
    expect(await holds.remindOverdue()).toBe(1);
    await holds.remindOverdue();
    expect((await items())[0]!.overdue).toBe(true);
    expect((await raised())).toMatchObject([{ kind: 'retention-hold-overdue', severity: 'SEV3' }]);
    clock.advance(366 * DAY);
    await holds.remindOverdue();
    expect((await raised()).filter((a) => a.kind === 'retention-hold-overdue')).toHaveLength(2);
  });

  test('V-T32 보전 관제 ⑨ viewer는 보지도 걸지도 못하고, 잘못된 커서는 400이다', async () => {
    expect((await call(people.viewer!, 'GET')).status).toBe(403);
    expect((await set(people.viewer)).status).toBe(403);
    expect((await call(people.operator!, 'GET', '?cursor=x')).status).toBe(400);
    expect((await call(people.operator!, 'GET', '?status=NEW')).status).toBe(400);
    expect((await call(people.operator!, 'GET', `?status=RELEASED,REJECTED&targetKind=ORDER&targetId=${ORDER_ID}`)).body).toEqual({ items: [], nextCursor: null });
  });
});

describe('FR-064 보전 표시의 접속기록(ADR-0586)', () => {
  const actor = { accountId: randomUUID(), role: 'cs_agent', sourceIp: '192.0.2.7' };
  const make = (access: Pick<MemoryAdminDataAccessStore, 'record'>) =>
    new RetentionHolds({ store: new MemoryRetentionHoldStore(audit), targets, access: access as MemoryAdminDataAccessStore, alerts: { handle: async () => undefined, resolve: async () => undefined }, reauth, clock });

  test('V-T32 보전 관제 ⑩ 보고 걸 때마다 누가 어디서 무엇을 다뤘는지 남기고, 까닭 글은 남기지 않는다. 남기지 못하면 걸지도 보여 주지도 않는다', async () => {
    const rows: Record<string, unknown>[] = [];
    const good = make({ record: async (r) => (rows.push(r as unknown as Record<string, unknown>), 'inserted') as never });
    await good.create(draft() as never, actor, randomUUID());
    await good.list({ limit: 50 }, actor);
    expect(rows.map((r) => [r.targetKind, r.action, r.sourceIp, (r.filter as { work: string }).work])).toEqual([
      ['RETENTION_HOLD', 'LIST', '192.0.2.7', 'HOLD_SET'],
      ['RETENTION_HOLD', 'LIST', '192.0.2.7', 'HOLD_LIST'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('환불 소송');
    purchase.stub.calls.length = 0;
    const bad = make({ record: async () => Promise.reject(new Error('down')) });
    await expect(bad.create(draft() as never, actor, randomUUID())).rejects.toMatchObject({ status: 503, type: expect.stringMatching(/retention-hold-access-log-unavailable$/) });
    await expect(bad.list({ limit: 50 }, actor)).rejects.toMatchObject({ status: 503 });
    await expect(good.list({ limit: 50 }, { ...actor, sourceIp: '' })).rejects.toMatchObject({ status: 503 });
    expect(purchase.stub.of('SetRetentionHold')).toHaveLength(0);
  });
});
