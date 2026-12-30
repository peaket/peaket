// 취소 남용 표시의 사람 확인 예매 제한·소명 풀기 통합 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ②⑤, ADR-0422 결정 1·4·6).
// 가짜로 끝내지 않는다. 띄우는 것:
// - ops-svc: 실제 PostgreSQL 18(migrateOps, 0060까지)의 실제 AppModule DB 조립을 띄우고, 내부 HTTP(/internal/v1/cs-cases, …/by-restriction/{id}/appeals)와
//   관제 승인 HTTP(/v1/ops/approval-requests/{id}/approvals)를 실제 Fastify 경로로 부른다. 작업 워커는 main.ts와 같은 RestrictionDispatchJob이다.
// - queue-svc·purchase-svc: 원본 SetBookingRestriction 처리기(실제 gRPC 서버). queue-svc 원본 ConfirmAdmission이 그 사본으로 입장 확정을 막는다(403 booking-restricted).
//   purchase 장애는 서버를 닫고 같은 포트로 다시 띄워 낸다.
// - identity-svc: RestrictedCiHoldService 처리기(부른 횟수를 센다. 사유 ABUSE는 부르지 않아야 한다).
// 정본: docs/features/transfer-refund.md §3.2 '예매 제한(남용)'·§7.1 '남용 표시'·'소명이 들어오는 길'·§7.2 T14·§11 R-T13, docs/features/queue-admission.md §6 '예매 제한 확인',
// ADR-0422 결정 1(기다림)·4(사유 ABUSE·confirmed_by·끝 + 30일·소명 기한 + 3일)·6(0060), docs/data.md booking_restriction·appeal_account.
// 판 번호: 계정의 옛 제한(판 9, 풀림)이 queue·purchase 사본에도 있는 계정이라, 새 남용 제한이 판 10이어야 받는 쪽이 반영한다(판은 계정마다 늘어나기만 한다).
// 세부 24(시험 리뷰 TR-06): BOOKING_RESTRICTION도 처리 기한(실행 + 1영업일) 뒤 FAILED이고, 그 실행 실패 건은 CS 건이라 cs_lead에게 보인다(ADR-0422 결정 1).
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, ProblemError, startGrpcServer, type Database, type FakeClock, type StartedGrpcServer } from '@peaket/platform';
import { identityV1Identity } from '@peaket/contracts/proto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { RestrictionDispatchJob } from '../src/jobs/restriction-dispatch.js';
import { parseHolidayCalendar } from '../src/modules/cases/index.js';
import { DrizzleFraudRestrictions, DrizzleInvestigationStore, FraudActions, GrpcFraudRestrictions, type InvestigationsModuleDeps } from '../src/modules/investigations/index.js';
import type { ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { FakeAdminIdentity } from '../test/admin-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// queue-svc·purchase-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { bookingRestrictionHandlers, MemoryBookingRestrictions as QueueRestrictions } from '../../queue-svc/src/modules/admission/index.js';
import { queuePackage } from '../../queue-svc/src/grpc-package.js';
import { ConfirmAdmission } from '../../queue-svc/src/modules/admission/application/confirm-admission.js';
import { MemoryAdmissionStore } from '../../queue-svc/src/modules/admission/adapters/memory-admission-store.js';
import { MemoryEventSchedules } from '../../queue-svc/src/modules/entry/adapters/memory-entry-store.js';
import { recordingSignals, signer } from '../../queue-svc/test/admission-cases.js';
import { DEVICE, JNY, openSchedule, tokens } from '../../queue-svc/test/support.js';
import { bookingRestrictionHandlers as purchaseRestrictionHandlers, bookingRestrictionPackage, MemoryBookingRestrictions as PurchaseRestrictions } from '../../purchase-svc/src/modules/booking/index.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const TOKEN = 'f064-abuse-internal-token';
const MS = 1;
const SEC = 1_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FLAGGED = kst('2026-12-04T10:00:00');
const CONFIRMED = kst('2026-12-04T11:00:00');
const ENDS = CONFIRMED + 30 * DAY;
const APPEAL_DUE = CONFIRMED + 3 * DAY;
const HOLIDAYS = ['2026-12-07'];
/** queue-svc 입장 확정 쪽 시계(제한 끝 전) */
const QUEUE_NOW = CONFIRMED + HOUR;
const EVENT = '0194b244-0000-7000-8000-000000000002';
const iso = (ms: number) => new Date(ms).toISOString();
const json = (r: { payload: string }) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));

let container: PostgresContainer | undefined;
let admin: pg.Client;
let opsDb: Database;
let queueStore: QueueRestrictions;
let purchaseStore: PurchaseRestrictions;
let queueServer: StartedGrpcServer | undefined;
let purchaseServer: StartedGrpcServer | undefined;
let identityServer: StartedGrpcServer | undefined;
let purchasePort = 0;
let ciHoldCalls = 0;
let confirmAdmission: ConfirmAdmission;
const fc: FakeClock = fakeClock({ now: FLAGGED });
const setClock = (t: number) => fc.advance(t - fc.now());

const startPurchase = async () => {
  purchaseServer = await startGrpcServer({
    host: '127.0.0.1',
    port: purchasePort,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: bookingRestrictionPackage().BookingRestrictionService.service, handlers: purchaseRestrictionHandlers({ apply: (i) => purchaseStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  purchasePort = purchaseServer.port;
};
const stopPurchase = async () => {
  await purchaseServer?.close();
  purchaseServer = undefined;
};

/** queue-svc 원본 입장 확정(예매 제한 사본을 확인 Lua 앞에서 읽는다) */
const confirm = (accountId: string) =>
  confirmAdmission.run({ accountId, pid: `pid-${accountId.slice(-12)}`, sessionId: 'sess-1', eventId: EVENT, body: { queueTicket: tokens.ticket({ e: EVENT, a: accountId, d: DEVICE, s: 3, g: 1, seg: 0, rq: randomUUID(), jny: JNY }) } });

/** ops-svc 한 벌(AppModule DB 조립) */
const boot = async () => {
  const identity = new FakeIdentity();
  const tokenAccount = new Map<string, string>();
  const reauth: ApprovalReauthVerifier = {
    verify: async (token, o) => {
      if (token !== 'approval-token' || o.act !== 'APPROVAL') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
      return { accountId: tokenAccount.get(o.sessionId) ?? '', factors: ['password', 'totp'] };
    },
  };
  const grpcCopies = new GrpcFraudRestrictions({
    identityAddress: `127.0.0.1:${identityServer!.port}`,
    queueAddress: `127.0.0.1:${queueServer!.port}`,
    purchaseAddress: `127.0.0.1:${purchasePort}`,
    token: TOKEN,
    rows: new DrizzleFraudRestrictions(opsDb),
  });
  const calendar = parseHolidayCalendar(JSON.stringify(HOLIDAYS));
  const investigations = {
    store: new DrizzleInvestigationStore(opsDb),
    schedule: { get: async () => undefined },
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    notifier: { holderNotice: async () => undefined },
    labels: { apply: async () => undefined },
    alerts: { raise: async () => undefined },
    access: { record: async () => undefined },
    events: { emit: () => undefined },
    verifier: { verify: async () => ({ ok: true, mismatchedTables: [] }) },
    now: () => fc.now(),
    fraudRestrictions: grpcCopies,
    calendar,
  };
  const deps: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = investigations;
  const svc = await createService({
    name: 'ops-svc-f064-abuse-it',
    module: AppModule.register({ database: opsDb, nowMs: FLAGGED, background: false, calendar, adminAccounts: { identity: new FakeAdminIdentity() }, approvals: { reauth }, investigations: deps }),
    env: { PEAKET_ENV: 'ci' },
    clock: fc,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const job = new RestrictionDispatchJob(svc.app.get(FraudActions), svc.logger, () => fc.now());
  const lead = (): Record<string, string> => {
    const h = identity.ops('cs_lead');
    tokenAccount.set(h['x-session-id']!, h['x-user-id']!);
    return { ...h, 'x-reauth-token': 'approval-token' };
  };
  const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await svc.http.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });
    return { status: r.statusCode, body: json(r) };
  };
  const flag = (accountId: string) => post('/internal/v1/cs-cases', { eventKey: randomUUID(), kind: 'ABUSE_FLAG', sourceId: accountId, category: 'CANCEL_COUNT', createdAt: iso(fc.now()) });
  const appealCase = (appealId: string) => post('/internal/v1/cs-cases', { eventKey: randomUUID(), kind: 'APPEAL', sourceId: appealId, category: 'RESTRICTION', createdAt: iso(fc.now()) });
  const appeal = (restrictionId: string, b: { appealId: string; accountId: string; submittedAt: number }) =>
    post(`/internal/v1/fraud-cases/by-restriction/${restrictionId}/appeals`, { appealId: b.appealId, accountId: b.accountId, submittedAt: iso(b.submittedAt) });
  const approvals = async (targetRef: string) => {
    const r = await svc.http.inject({ method: 'GET', url: '/v1/ops/approval-requests?limit=100', headers: identity.ops('cs_lead') });
    expect(r.statusCode, r.payload).toBe(200);
    return (json(r).items as Array<Record<string, any>>).filter((i) => i.kind === 'BOOKING_RESTRICTION' && i.targetRef === targetRef);
  };
  const approve = async (approvalId: string, h: Record<string, string>) => {
    const g = await svc.http.inject({ method: 'GET', url: `/v1/ops/approval-requests/${approvalId}`, headers: identity.ops('cs_lead') });
    const etag = typeof g.headers.etag === 'string' ? g.headers.etag : json(g).version !== undefined ? `"${json(g).version}"` : undefined;
    return post(`/v1/ops/approval-requests/${approvalId}/approvals`, { reason: '남용 기준 확인' }, etag ? { ...h, 'if-match': etag } : h);
  };
  const approvalStatus = async (approvalId: string) => (await admin.query<{ status: string }>('select status from approval_request where id = $1', [approvalId])).rows[0]?.status;
  /** 관제 CS 처리함 목록(그 역할로 보이는 건) */
  const caseIds = async (role: 'cs_lead' | 'cs_agent', kind: string) => {
    const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/cases?kind=${kind}&limit=100`, headers: identity.ops(role) });
    expect(r.statusCode, r.payload).toBe(200);
    return (json(r).items as Array<{ caseId: string }>).map((i) => i.caseId);
  };
  /** 지금 막힌 계정 목록(SCR-045 ⑦) */
  const restricted = async (accountId: string) => {
    const r = await svc.http.inject({ method: 'GET', url: '/v1/ops/booking-restrictions?limit=100', headers: identity.ops('cs_agent') });
    expect(r.statusCode, r.payload).toBe(200);
    return (json(r).items as Array<{ accountId: string }>).filter((i) => i.accountId === accountId);
  };
  const lift = (restrictionId: string, h: Record<string, string>) => post(`/v1/ops/booking-restrictions/${restrictionId}/lifts`, { reason: '정상 취소로 확인' }, h);
  return {
    job,
    restricted,
    lift,
    caseIds,
    lead,
    flag,
    appealCase,
    appeal,
    approvals,
    approve,
    approvalStatus,
    close: async () => {
      grpcCopies.close();
      await svc.close();
    },
  };
};

const restrictionRows = async (accountId: string) =>
  (
    await admin.query<{ id: string; reason_code: string; fraud_case_id: string | null; confirmed_by: string | null; approval_id: string | null; starts_at: Date; ends_at: Date; appeal_due_at: Date; status: string; version: string }>(
      "select id, reason_code, fraud_case_id, confirmed_by, approval_id, starts_at, ends_at, appeal_due_at, status, version::text as version from booking_restriction where account_id = $1 and reason_code = 'ABUSE' order by version",
      [accountId],
    )
  ).rows;
const caseStatus = async (kind: 'ABUSE_FLAG' | 'APPEAL', targetRef: string) =>
  (await admin.query<{ status: string }>('select status from cs_case where kind = $1 and target_ref = $2', [kind, targetRef])).rows.map((r) => r.status);

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-abuse-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  opsDb = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-abuse-it', max: 8 });
  queueStore = new QueueRestrictions();
  purchaseStore = new PurchaseRestrictions();
  queueServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: queuePackage().BookingRestrictionService.service, handlers: bookingRestrictionHandlers({ apply: (i) => queueStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  await startPurchase();
  // type-escape: proto-loader가 계약 descriptor로 만든 패키지에는 서비스 생성자 타입이 없어 필요한 칸만 좁혀 쓴다(기존 booking-restriction-e2e와 같은 꼴) F-06-4
  const identityPkg = (grpc.loadPackageDefinition(protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true })) as unknown as {
    peaket: { identity: { v1: { RestrictedCiHoldService: grpc.ServiceClientConstructor } } };
  }).peaket.identity.v1;
  identityServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [
      {
        definition: identityPkg.RestrictedCiHoldService.service,
        handlers: {
          SetRestrictedCiHold: (_call: grpc.ServerUnaryCall<unknown, unknown>, cb: grpc.sendUnaryData<unknown>) => {
            ciHoldCalls += 1;
            cb(null, { result: 'RESTRICTED_CI_HOLD_RESULT_OK' });
          },
        },
      },
    ],
  });
  const qClock = fakeClock({ now: QUEUE_NOW });
  const admission = new MemoryAdmissionStore(qClock);
  const schedules = new MemoryEventSchedules();
  await schedules.set(EVENT, openSchedule(QUEUE_NOW));
  admission.db.ev(EVENT).set('serving', 50);
  admission.db.servingLog(EVENT).set(String(Math.floor((QUEUE_NOW - 60_000) / 1000)), 50);
  confirmAdmission = new ConfirmAdmission(admission, schedules, tokens, signer, recordingSignals(), qClock, undefined, undefined, queueStore);
}, 180_000);

afterAll(async () => {
  await Promise.all([queueServer?.close(), purchaseServer?.close(), identityServer?.close()]);
  await admin?.end().catch(() => undefined);
  await opsDb?.close();
  container?.stop();
});

describe('R-T13 남용 표시 → cs_lead 확인 → 두 곳 반영 → 소명 → 풀기(실제 DB·실제 승인 HTTP·실제 입장 확정)', () => {
  test('R-T13 ② purchase를 끈 채 cs_lead가 확인하면 승인은 EXECUTING이고 제한 행은 사유 ABUSE·confirmed_by·approval_id·끝 + 30일·소명 기한 + 3일(판 10)이다. queue 사본으로 입장 확정이 403이고, purchase가 돌아온 뒤 작업 워커가 DONE으로 끝내 남용 표시 건을 닫는다', async () => {
    const acc = randomUUID();
    // 옛 제한(판 9, 풀림)이 ops 행과 두 받는 쪽 사본에 있다
    await admin.query(
      "insert into booking_restriction (id, account_id, reason_code, fraud_case_id, starts_at, ends_at, appeal_due_at, status, version) values ($1, $2, 'FRAUD', $3, $4, $5, $6, 'LIFTED', 9)",
      [randomUUID(), acc, randomUUID(), new Date(FLAGGED - 60 * DAY), new Date(FLAGGED - 40 * DAY), new Date(FLAGGED - 57 * DAY)],
    );
    const old = randomUUID();
    await queueStore.apply({ accountId: acc, restrictionId: old, state: 'LIFTED', version: 9 });
    await purchaseStore.apply({ accountId: acc, restrictionId: old, state: 'LIFTED', version: 9 });

    const ops = await boot();
    let opsClosed = false;
    let recovered: Awaited<ReturnType<typeof boot>> | undefined;
    try {
      setClock(FLAGGED);
      const flagged = await ops.flag(acc);
      expect([flagged.status, flagged.body.accepted]).toEqual([202, true]);
      const caseId = String(flagged.body.caseId);
      const [pending] = await ops.approvals(caseId);
      expect(pending).toMatchObject({ reasonCode: 'ABUSE_FLAG', status: 'PENDING_APPROVAL' });
      // 확인 전에는 예매할 수 있다
      expect((await confirm(acc)).status).toBe('ADMITTED');

      setClock(CONFIRMED);
      await stopPurchase();
      const lead = ops.lead();
      const r = await ops.approve(String(pending!.approvalId), lead);
      expect([r.status, r.body.status], JSON.stringify(r.body)).toEqual([200, 'EXECUTING']);
      const [row] = await restrictionRows(acc);
      expect(row).toEqual({
        id: row!.id,
        reason_code: 'ABUSE',
        fraud_case_id: null,
        confirmed_by: lead['x-user-id'],
        approval_id: String(pending!.approvalId),
        starts_at: new Date(CONFIRMED),
        ends_at: new Date(ENDS),
        appeal_due_at: new Date(APPEAL_DUE),
        status: 'ACTIVE',
        version: '10',
      });
      expect(await queueStore.read(acc)).toMatchObject({ st: 'ACTIVE', rid: row!.id, ver: 10, untilMs: ENDS });
      await expect(confirm(acc)).rejects.toMatchObject({ code: 'BOOKING_RESTRICTED' });
      expect(await caseStatus('ABUSE_FLAG', acc)).toEqual(['OPEN']);
      expect(ciHoldCalls).toBe(0);

      // 구현 시험 이의 12: 연결에 실패한 gRPC 채널은 실제 시간 약 1초 다시 붙기를 기다려 그동안 UNAVAILABLE이다. 정본은 작업 워커가 다시 보내 잇는 것만 정하므로
      // (ADR-0415, ADR-0422 결정 1) restriction-execution.int 세부 15처럼 purchase를 다시 띄운 뒤의 바퀴는 새 프로세스(새 채널)가 DB에 남은 행으로 돈다
      await startPurchase();
      await ops.close();
      opsClosed = true;
      recovered = await boot();
      setClock(CONFIRMED + 10 * SEC);
      await recovered.job.runOnce();
      expect(purchaseStore.rows.get(acc)).toMatchObject({ st: 'ACTIVE', rid: row!.id, ver: 10 });
      expect(await recovered.approvalStatus(String(pending!.approvalId))).toBe('DONE');
      expect(await caseStatus('ABUSE_FLAG', acc)).toEqual(['RESOLVED']);
      expect(ciHoldCalls).toBe(0);
    } finally {
      if (!opsClosed) await ops.close();
      await recovered?.close();
      if (!purchaseServer) await startPurchase();
    }
  });

  test('R-T13 ⑤ 소명 기한 − 1ms의 소명은 계정 링크(appeal_account)를 남기고 SUBMITTED이며, 풀기 승인을 cs_lead가 받아들이면 LIFTED(판 + 1)로 두 곳에서 풀려 입장 확정이 ADMITTED이고 소명 건이 닫힌다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      setClock(FLAGGED);
      const flagged = await ops.flag(acc);
      expect([flagged.status, flagged.body.accepted]).toEqual([202, true]);
      const [pending] = await ops.approvals(String(flagged.body.caseId));
      expect(pending).toMatchObject({ reasonCode: 'ABUSE_FLAG', status: 'PENDING_APPROVAL' });
      setClock(CONFIRMED);
      expect((await ops.approve(String(pending!.approvalId), ops.lead())).body.status).toBe('DONE');
      const [row] = await restrictionRows(acc);
      await expect(confirm(acc)).rejects.toMatchObject({ code: 'BOOKING_RESTRICTED' });

      const appealId = randomUUID();
      setClock(APPEAL_DUE - MS);
      const r = await ops.appeal(row!.id, { appealId, accountId: acc, submittedAt: APPEAL_DUE - MS });
      expect([r.status, r.body]).toEqual([200, { result: 'SUBMITTED' }]);
      expect((await admin.query('select account_id from appeal_account where appeal_id = $1', [appealId])).rows).toEqual([{ account_id: acc }]);
      const opened = await ops.appealCase(appealId);
      expect([opened.status, opened.body.accepted]).toEqual([202, true]);

      const [lift] = await ops.approvals(appealId);
      expect(lift).toMatchObject({ reasonCode: 'APPEAL', status: 'PENDING_APPROVAL' });
      setClock(APPEAL_DUE + HOUR);
      expect((await ops.approve(String(lift!.approvalId), ops.lead())).body.status).toBe('DONE');
      expect((await restrictionRows(acc)).map((x) => [x.id, x.status, x.version])).toEqual([[row!.id, 'LIFTED', '2']]);
      expect(await queueStore.read(acc)).toMatchObject({ st: 'LIFTED', ver: 2 });
      expect(purchaseStore.rows.get(acc)).toMatchObject({ st: 'LIFTED', ver: 2 });
      expect((await confirm(acc)).status).toBe('ADMITTED');
      expect(await caseStatus('APPEAL', appealId)).toEqual(['RESOLVED']);
      expect(ciHoldCalls).toBe(0);
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ⑦-5 CS 책임자가 소명 없이 풀면 LIFTED(판 + 1)로 두 곳에서 풀려 입장 확정이 되고, 목록에서 사라진다(ADR-0679)', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      setClock(FLAGGED);
      const flagged = await ops.flag(acc);
      const [pending] = await ops.approvals(String(flagged.body.caseId));
      setClock(CONFIRMED);
      expect((await ops.approve(String(pending!.approvalId), ops.lead())).body.status).toBe('DONE');
      const [row] = await restrictionRows(acc);
      expect(await ops.restricted(acc)).toEqual([expect.objectContaining({ restrictionId: row!.id, reason: 'ABUSE' })]);
      await expect(confirm(acc)).rejects.toMatchObject({ code: 'BOOKING_RESTRICTED' });
      setClock(CONFIRMED + HOUR);
      expect(await ops.lift(row!.id, ops.lead())).toEqual({ status: 200, body: { restrictionId: row!.id, state: 'LIFTED' } });
      expect((await restrictionRows(acc)).map((x) => [x.id, x.status, x.version])).toEqual([[row!.id, 'LIFTED', '2']]);
      expect((await confirm(acc)).status).toBe('ADMITTED');
      expect(await ops.restricted(acc)).toEqual([]);
    } finally {
      await ops.close();
    }
  });

  test('R-T34 ⑤ 세부 24 남용 확인(BOOKING_RESTRICTION)도 purchase가 처리 기한까지 반영하지 못하면 기한 − 1ms는 EXECUTING, 정각에 FAILED(EXECUTION_DEADLINE)이고 실행 실패 건(category BOOKING_RESTRICTION, 결과 기한 = 연 때 + 1영업일)은 CS 건이라 cs_lead 목록에 보인다', async () => {
    const acc = randomUUID();
    // 금 11:00 KST 실행 + 1영업일(토·일·월 공휴일) = 화 11:00, 실패 건 결과 기한 = 수 11:00
    const due = kst('2026-12-08T11:00:00');
    const ops = await boot();
    try {
      setClock(FLAGGED);
      const flagged = await ops.flag(acc);
      expect([flagged.status, flagged.body.accepted]).toEqual([202, true]);
      const [pending] = await ops.approvals(String(flagged.body.caseId));
      expect(pending).toMatchObject({ reasonCode: 'ABUSE_FLAG', status: 'PENDING_APPROVAL' });
      const approvalId = String(pending!.approvalId);
      setClock(CONFIRMED);
      await stopPurchase();
      expect((await ops.approve(approvalId, ops.lead())).body.status).toBe('EXECUTING');
      expect((await admin.query('select execution_due_at from approval_request where id = $1', [approvalId])).rows).toEqual([{ execution_due_at: new Date(due) }]);

      setClock(due - 1);
      await ops.job.runOnce();
      expect(await ops.approvalStatus(approvalId)).toBe('EXECUTING');
      setClock(due);
      await ops.job.runOnce();
      expect((await admin.query('select status, close_reason from approval_request where id = $1', [approvalId])).rows).toEqual([{ status: 'FAILED', close_reason: 'EXECUTION_DEADLINE' }]);
      const failed = (
        await admin.query<{ id: string; category: string; status: string; result_due_at: Date }>("select id, category, status, result_due_at from cs_case where kind = 'APPROVAL_EXECUTION_FAILED' and target_ref = $1", [approvalId])
      ).rows;
      expect(failed.map((c) => [c.category, c.status, c.result_due_at])).toEqual([['BOOKING_RESTRICTION', 'OPEN', new Date(kst('2026-12-09T11:00:00'))]]);
      expect(await ops.caseIds('cs_lead', 'APPROVAL_EXECUTION_FAILED')).toContain(failed[0]!.id);
      // Done이 아니라 남용 표시 건은 열린 채다
      expect(await caseStatus('ABUSE_FLAG', acc)).toEqual(['OPEN']);
    } finally {
      if (!purchaseServer) await startPurchase();
      await ops.close();
    }
  });
});
