// 같은 계정에 사유 ABUSE·FRAUD 예매 제한이 겹칠 때 집행 사본이 약해지지 않는지 보는 통합 재현 시험(F-06-4 구현 리뷰 IR-02, 보안: 집행 약화. GAT-310, R-T13 ②⑤, Q-T59 ⑤).
// 가짜로 끝내지 않는다. 띄우는 것:
// - ops-svc: 실제 PostgreSQL 18(migrateOps, 0060까지)의 실제 AppModule DB 조립(예매 제한 행·보낼 사본·승인·CS 처리함)과 main.ts와 같은 작업 워커(RestrictionDispatchJob).
//   남용 표시·확인·소명은 내부·관제 HTTP를 실제 Fastify 경로로 부르고, 사유 FRAUD 조치는 같은 조립의 FraudActions로 요청·승인한다.
// - queue-svc·purchase-svc: 원본 SetBookingRestriction 처리기(판이 지금 값보다 클 때만 쓰는 메모리 사본)를 실제 gRPC 서버로 띄운다. purchase 장애는 서버를 닫았다 같은 포트로 다시 띄운다.
// - identity-svc: RestrictedCiHoldService 처리기.
// 정본: docs/features/queue-admission.md §6 '상태를 두는 곳'(ops DB booking_restriction이 정본, 받는 쪽 사본은 계정 단위·판이 클 때만 씀),
// ADR-0415 결정 1(보낼 사본·10분 다시 세우기)·'남는 한계', ADR-0422 결정 4(짧은 ABUSE가 긴 FRAUD를 덮어 줄이지 않게, 실행 때도 다시 검사), transfer-refund §11 R-T13 ②⑤.
// 정본에 문장이 없는 기대(남은 ACTIVE 제한이 사본에 다시 서는 것)는 계획 '시험 이의' 10에 적었다. 같은 흐름의 메모리 판은 test/restriction-reason-overlap.test.ts다.
// 세부 7은 확인 실행이 활성 검사를 끝낸 뒤 FRAUD가 커밋된 순간을 저장소 포트로 그대로 만든다(활성 검사와 쓰기가 한 트랜잭션이어야 한다).
// 세부 8은 계정 여럿에서 FRAUD 승인과 남용 제한 쓰기를 동시에 돌린다. 어떤 차례로 끝나도 사본은 FRAUD여야 한다(올바른 구현에서는 늘 통과한다).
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
import {
  DrizzleFraudApprovalStore,
  DrizzleFraudRestrictions,
  DrizzleInvestigationStore,
  FraudActions,
  GrpcFraudRestrictions,
  type FraudCaseRecord,
  type InvestigationsModuleDeps,
} from '../src/modules/investigations/index.js';
import type { ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { FakeAdminIdentity } from '../test/admin-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// queue-svc·purchase-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { bookingRestrictionHandlers, MemoryBookingRestrictions as QueueRestrictions } from '../../queue-svc/src/modules/admission/index.js';
import { queuePackage } from '../../queue-svc/src/grpc-package.js';
import { bookingRestrictionHandlers as purchaseRestrictionHandlers, bookingRestrictionPackage, MemoryBookingRestrictions as PurchaseRestrictions } from '../../purchase-svc/src/modules/booking/index.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const TOKEN = 'f064-overlap-internal-token';
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const FLAGGED = kst('2026-12-04T10:00:00');
const CONFIRMED = kst('2026-12-04T11:00:00');
/** 남용 제한 끝: 확인 + 30일 [가정](ADR-0422 결정 4) */
const ABUSE_ENDS = CONFIRMED + 30 * DAY;
const FRAUD_REQ = CONFIRMED + HOUR;
const FRAUD_EXEC = CONFIRMED + 2 * HOUR;
/** 사유 FRAUD 제한 끝: 요청 + 60일(남용 제한보다 길다) */
const FRAUD_ENDS = FRAUD_REQ + 60 * DAY;
const LIFT_REQ = CONFIRMED + DAY;
const LIFT_EXEC = LIFT_REQ + HOUR;
const APPEAL_AT = CONFIRMED + 3 * HOUR;
const APPEAL_ACCEPTED = APPEAL_AT + HOUR;
const TICK = 10 * SEC;
const REARM = 10 * MIN;
const HOLIDAYS = ['2026-12-07'];
const REQUESTER = '0194b251-0000-7000-8000-000000000121';
const APPROVER = '0194b251-0000-7000-8000-000000000122';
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

/** ops-svc 한 벌(AppModule DB 조립) */
const boot = async () => {
  const identity = new FakeIdentity();
  const tokenAccount = new Map<string, string>([['commander-session', APPROVER]]);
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
    fraudApproverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
    calendar,
  };
  const deps: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = investigations;
  const svc = await createService({
    name: 'ops-svc-f064-overlap-it',
    module: AppModule.register({ database: opsDb, nowMs: FLAGGED, background: false, calendar, adminAccounts: { identity: new FakeAdminIdentity() }, approvals: { reauth }, investigations: deps }),
    env: { PEAKET_ENV: 'ci' },
    clock: fc,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const actions = svc.app.get(FraudActions);
  const job = new RestrictionDispatchJob(actions, svc.logger, () => fc.now());
  const lead = (): Record<string, string> => {
    const h = identity.ops('cs_lead');
    tokenAccount.set(h['x-session-id']!, h['x-user-id']!);
    return { ...h, 'x-reauth-token': 'approval-token' };
  };
  const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await svc.http.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });
    return { status: r.statusCode, body: json(r) };
  };
  const approvals = async (targetRef: string) => {
    const r = await svc.http.inject({ method: 'GET', url: '/v1/ops/approval-requests?limit=100', headers: identity.ops('cs_lead') });
    expect(r.statusCode, r.payload).toBe(200);
    return (json(r).items as Array<Record<string, any>>).filter((i) => i.kind === 'BOOKING_RESTRICTION' && i.targetRef === targetRef);
  };
  const approveAsLead = async (approvalId: string) => {
    const g = await svc.http.inject({ method: 'GET', url: `/v1/ops/approval-requests/${approvalId}`, headers: identity.ops('cs_lead') });
    const etag = typeof g.headers.etag === 'string' ? g.headers.etag : json(g).version !== undefined ? `"${json(g).version}"` : undefined;
    const h = lead();
    return post(`/v1/ops/approval-requests/${approvalId}/approvals`, { reason: '확인' }, etag ? { ...h, 'if-match': etag } : h);
  };
  /** 남용 표시(FLAGGED) → cs_lead 확인(CONFIRMED, DONE). 표시 건 승인 ID와 남용 제한 ID */
  const confirmAbuse = async (accountId: string) => {
    setClock(FLAGGED);
    const flagged = await post('/internal/v1/cs-cases', { eventKey: randomUUID(), kind: 'ABUSE_FLAG', sourceId: accountId, category: 'CANCEL_COUNT', createdAt: iso(FLAGGED) });
    expect([flagged.status, flagged.body.accepted]).toEqual([202, true]);
    const [pending] = await approvals(String(flagged.body.caseId));
    expect(pending).toMatchObject({ reasonCode: 'ABUSE_FLAG', status: 'PENDING_APPROVAL' });
    setClock(CONFIRMED);
    const r = await approveAsLead(String(pending!.approvalId));
    expect([r.status, r.body.status], JSON.stringify(r.body)).toEqual([200, 'DONE']);
    const [row] = (await restrictionRows(accountId)).filter((x) => x.reason_code === 'ABUSE');
    expect(row).toMatchObject({ status: 'ACTIVE', ends_at: new Date(ABUSE_ENDS) });
    return row!.id;
  };
  /** 사유 FRAUD 사건을 DB에 넣고 RESTRICT(끝 FRAUD_ENDS)를 요청한다 */
  const requestFraudRestrict = async (accountId: string, at = FRAUD_REQ) => {
    const caseId = randomUUID();
    await new DrizzleInvestigationStore(opsDb).putCase(fraudCaseOf(caseId, accountId, at));
    setClock(at);
    const out = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'CREATE_FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array(32) }, {
      fraudAction: 'RESTRICT',
      accountIds: [accountId],
      reason: '봇',
      restrictionEndsAt: iso(FRAUD_ENDS),
    });
    return { caseId, approvalId: String(out.approvalId) };
  };
  const approveFraud = async (approvalId: string) => {
    await new DrizzleFraudApprovalStore(opsDb).recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: fc.now() });
    return actions.approve(approvalId, { accountId: APPROVER, sessionId: 'commander-session', role: 'commander' }, 'approval-token', { reason: '근거' });
  };
  const fraudRestrict = async (accountId: string) => {
    const { caseId, approvalId } = await requestFraudRestrict(accountId);
    setClock(FRAUD_EXEC);
    const out = await approveFraud(approvalId);
    const [row] = (await restrictionRows(accountId)).filter((x) => x.reason_code === 'FRAUD');
    expect(row).toMatchObject({ status: 'ACTIVE', ends_at: new Date(FRAUD_ENDS) });
    return { caseId, approvalId, status: String(out.status), restrictionId: row!.id };
  };
  const fraudLift = async (accountId: string, caseId: string) => {
    setClock(LIFT_REQ);
    const store = new DrizzleInvestigationStore(opsDb);
    const c = (await store.getCase(caseId))!;
    await store.updateCase(
      { ...c, status: 'OBJECTED', version: c.version + 1, members: c.members.map((m) => ({ ...m, actionNotifiedAtMs: LIFT_REQ - 10 * DAY, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: LIFT_REQ - HOUR })) },
      c.version,
      [],
      {},
    );
    const out = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'CREATE_FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array(32) }, {
      fraudAction: 'LIFT_RESTRICTION',
      accountIds: [accountId],
      reason: '이의 인정',
    });
    setClock(LIFT_EXEC);
    await approveFraud(String(out.approvalId));
    return String(out.approvalId);
  };
  /** 남용 제한 소명(APPEAL_AT)과 cs_lead의 소명 인정(APPEAL_ACCEPTED) */
  const acceptAppeal = async (accountId: string, abuseRestrictionId: string) => {
    setClock(APPEAL_AT);
    const appealId = randomUUID();
    const r = await post(`/internal/v1/fraud-cases/by-restriction/${abuseRestrictionId}/appeals`, { appealId, accountId, submittedAt: iso(APPEAL_AT) });
    expect([r.status, r.body]).toEqual([200, { result: 'SUBMITTED' }]);
    const [lift] = await approvals(appealId);
    expect(lift).toMatchObject({ reasonCode: 'APPEAL', status: 'PENDING_APPROVAL' });
    setClock(APPEAL_ACCEPTED);
    await approveAsLead(String(lift!.approvalId));
    return String(lift!.approvalId);
  };
  const runJob = async (t: number) => {
    setClock(t);
    await job.runOnce();
  };
  const rearm = async (t: number) => {
    setClock(t);
    await actions.resendRestrictions(t);
  };
  return {
    actions,
    confirmAbuse,
    requestFraudRestrict,
    approveFraud,
    fraudRestrict,
    fraudLift,
    acceptAppeal,
    runJob,
    rearm,
    close: async () => {
      grpcCopies.close();
      await svc.close();
    },
  };
};

const fraudCaseOf = (caseId: string, accountId: string, at: number): FraudCaseRecord => ({
  caseId,
  eventId: randomUUID(),
  clusterId: randomUUID(),
  status: 'APPEAL_PENDING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: REQUESTER,
  cancelDeadlineAtMs: at + 20 * DAY,
  appealDueAtMs: at - HOUR,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: at - DAY,
  closedAtMs: null,
  members: [{ accountId, ticketCount: 1, signals: ['LINK_GRAPH'], addedBy: 'SYSTEM', removedAtMs: null, appealResult: 'REJECTED', appealDueAtMs: at - HOUR, lockExpiresAtMs: null, objectionResult: 'NONE' }],
  events: [{ seq: 1, kind: 'CREATED', actorId: REQUESTER, note: null, detail: null, occurredAtMs: at - DAY }],
});

const restrictionRows = async (accountId: string) =>
  (
    await admin.query<{ id: string; reason_code: string; status: string; ends_at: Date; version: string }>(
      'select id, reason_code, status, ends_at, version::text as version from booking_restriction where account_id = $1 order by version, reason_code',
      [accountId],
    )
  ).rows;
const activeRows = async (accountId: string) => (await restrictionRows(accountId)).filter((r) => r.status === 'ACTIVE').map((r) => [r.id, r.reason_code, r.ends_at]);
/** 두 받는 곳 사본(queue q:rst·purchase s:rst 원본 메모리 판)의 상태·제한 ID·끝 시각 */
const copiesOf = async (accountId: string) => {
  const q = await queueStore.read(accountId);
  const p = purchaseStore.rows.get(accountId);
  return { queue: q && { st: q.st, rid: q.rid, untilMs: q.untilMs }, purchase: p && { st: p.st, rid: p.rid, untilMs: p.untilMs } };
};

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-overlap-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  opsDb = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-overlap-it', max: 8 });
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
          SetRestrictedCiHold: (_call: grpc.ServerUnaryCall<unknown, unknown>, cb: grpc.sendUnaryData<unknown>) => cb(null, { result: 'RESTRICTED_CI_HOLD_RESULT_OK' }),
        },
      },
    ],
  });
}, 180_000);

afterAll(async () => {
  await Promise.all([queueServer?.close(), purchaseServer?.close(), identityServer?.close()]);
  await admin?.end().catch(() => undefined);
  await opsDb?.close();
  container?.stop();
});

describe('IR-02 같은 계정에 사유 ABUSE·FRAUD 제한이 겹쳐도 실제 DB·실제 받는 쪽 사본이 약해지지 않는다(ADR-0422 결정 4, queue-admission §6)', () => {
  test('R-T13 ② 세부 5 Q-T59 ⑤ IR-02 ① 남용 제한 위에 FRAUD 제한을 걸었다 풀면 작업 워커 뒤 queue·purchase 사본은 남은 남용 제한 ACTIVE(끝 = 확인 + 30일)이고 10분 다시 세우기 뒤에도 그대로다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      const abuseId = await ops.confirmAbuse(acc);
      const fraud = await ops.fraudRestrict(acc);
      expect(fraud.status).toBe('DONE');
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS }, purchase: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS } });

      const liftId = await ops.fraudLift(acc, fraud.caseId);
      await ops.runJob(LIFT_EXEC + TICK);
      expect(await activeRows(acc)).toEqual([[abuseId, 'ABUSE', new Date(ABUSE_ENDS)]]);
      expect((await admin.query<{ status: string }>('select status from approval_request where id = $1', [liftId])).rows).toEqual([{ status: 'DONE' }]);
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: abuseId, untilMs: ABUSE_ENDS }, purchase: { st: 'ACTIVE', rid: abuseId, untilMs: ABUSE_ENDS } });

      await ops.rearm(LIFT_EXEC + REARM);
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: abuseId, untilMs: ABUSE_ENDS }, purchase: { st: 'ACTIVE', rid: abuseId, untilMs: ABUSE_ENDS } });
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ⑤ 세부 6 IR-02 ② purchase가 꺼져 FRAUD 승인이 EXECUTING인 사이 남용 제한 소명을 받아들여도, purchase가 돌아온 뒤 작업 워커·10분 다시 세우기를 지나면 두 사본은 FRAUD ACTIVE(끝 그대로)다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      const abuseId = await ops.confirmAbuse(acc);
      await stopPurchase();
      const fraud = await ops.fraudRestrict(acc);
      expect(fraud.status).toBe('EXECUTING');
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS }, purchase: { st: 'ACTIVE', rid: abuseId, untilMs: ABUSE_ENDS } });
      await startPurchase();

      await ops.acceptAppeal(acc, abuseId);
      // 계정에는 FRAUD 제한이 ACTIVE로 남아 있으므로 purchase 사본이 풀리면(LIFTED) 안 된다
      expect((await copiesOf(acc)).purchase?.st).toBe('ACTIVE');
      await ops.runJob(APPEAL_ACCEPTED + TICK);
      expect(await activeRows(acc)).toEqual([[fraud.restrictionId, 'FRAUD', new Date(FRAUD_ENDS)]]);
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS }, purchase: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS } });

      await ops.rearm(APPEAL_ACCEPTED + REARM);
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS }, purchase: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS } });
    } finally {
      if (!purchaseServer) await startPurchase();
      await ops.close();
    }
  });

  test('R-T13 ② 세부 7 IR-02 ③ FRAUD 제한이 커밋된 뒤에 남용 제한 쓰기(restrictAbuse)가 오면 같은 트랜잭션의 활성 검사로 쓰지 않는다: ACTIVE 행은 FRAUD 하나, 보낼 사본·두 받는 곳 사본은 FRAUD(끝 그대로)다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      const fraud = await ops.fraudRestrict(acc);
      expect(fraud.status).toBe('DONE');
      // 확인 실행이 활성 검사(빈 목록)를 끝낸 바로 뒤에 FRAUD가 커밋된 상황: 저장소의 남용 제한 쓰기만 늦게 온다.
      // 돌려주는 값·오류 모양은 계획 '공개 인터페이스'에 없어 구현이 정한다. 이 시험은 DB와 사본 상태만 본다
      await new DrizzleFraudRestrictions(opsDb)
        .restrictAbuse({ accountId: acc, restrictionId: randomUUID(), startsAtMs: fc.now(), endsAtMs: fc.now() + 30 * DAY, appealDueAtMs: fc.now() + 3 * DAY, confirmedBy: randomUUID(), approvalId: randomUUID(), nowMs: fc.now() })
        .catch(() => undefined);
      expect(await activeRows(acc)).toEqual([[fraud.restrictionId, 'FRAUD', new Date(FRAUD_ENDS)]]);
      expect((await admin.query<{ restriction_id: string }>('select restriction_id from booking_restriction_dispatch where account_id = $1 order by target', [acc])).rows).toEqual([
        { restriction_id: fraud.restrictionId },
        { restriction_id: fraud.restrictionId },
      ]);
      await ops.runJob(FRAUD_EXEC + TICK);
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS }, purchase: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS } });
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ② 세부 8 IR-02 ③ 계정 여덟에서 FRAUD 승인과 남용 제한 쓰기를 동시에 돌려도, 작업 워커·10분 다시 세우기 뒤 모든 계정의 두 받는 곳 사본은 FRAUD ACTIVE(끝 그대로)다', async () => {
    const ops = await boot();
    try {
      const accounts = Array.from({ length: 8 }, () => randomUUID());
      const requested: { acc: string; caseId: string; approvalId: string }[] = [];
      for (const acc of accounts) requested.push({ acc, ...(await ops.requestFraudRestrict(acc)) });
      setClock(FRAUD_EXEC);
      const abuseRows = new DrizzleFraudRestrictions(opsDb);
      await Promise.all(
        requested.map((r) =>
          Promise.all([
            ops.approveFraud(r.approvalId),
            // 확인 실행이 활성 검사를 끝낸 뒤의 남용 제한 쓰기(세부 7과 같다). 돌려주는 값·오류 모양은 구현이 정한다
            abuseRows
              .restrictAbuse({ accountId: r.acc, restrictionId: randomUUID(), startsAtMs: FRAUD_EXEC, endsAtMs: FRAUD_EXEC + 30 * DAY, appealDueAtMs: FRAUD_EXEC + 3 * DAY, confirmedBy: randomUUID(), approvalId: randomUUID(), nowMs: FRAUD_EXEC })
              .catch(() => undefined),
          ]),
        ),
      );
      await ops.runJob(FRAUD_EXEC + TICK);
      await ops.rearm(FRAUD_EXEC + REARM);
      for (const r of requested) {
        const [fraudRow] = (await restrictionRows(r.acc)).filter((x) => x.reason_code === 'FRAUD');
        expect([r.acc, fraudRow?.status]).toEqual([r.acc, 'ACTIVE']);
        expect([r.acc, await copiesOf(r.acc)]).toEqual([r.acc, { queue: { st: 'ACTIVE', rid: fraudRow!.id, untilMs: FRAUD_ENDS }, purchase: { st: 'ACTIVE', rid: fraudRow!.id, untilMs: FRAUD_ENDS } }]);
      }
    } finally {
      await ops.close();
    }
  });
});
