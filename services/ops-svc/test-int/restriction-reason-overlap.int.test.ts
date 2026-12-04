// 같은 계정에 사유 ABUSE·FRAUD 예매 제한이 겹칠 때 집행 사본이 약해지지 않는지 보는 통합 재현 시험(F-06-4 구현 리뷰 IR-02, 보안: 집행 약화. GAT-310, R-T13 ②⑤, Q-T59 ⑤).
// 가짜로 끝내지 않는다. 띄우는 것:
// - ops-svc: 실제 PostgreSQL 18(migrateOps, 0060까지)의 실제 AppModule DB 조립(예매 제한 행·보낼 사본·승인·CS 처리함)과 main.ts와 같은 작업 워커(RestrictionDispatchJob).
//   남용 표시·확인·소명은 내부·관제 HTTP를 실제 Fastify 경로로 부르고, 사유 FRAUD 조치는 같은 조립의 FraudActions로 요청·승인한다.
// - queue-svc·purchase-svc: 원본 SetBookingRestriction 처리기(판이 지금 값보다 클 때만 쓰는 메모리 사본)를 실제 gRPC 서버로 띄운다. purchase 장애는 서버를 닫았다 같은 포트로 다시 띄운다.
// - identity-svc: RestrictedCiHoldService 처리기.
// 정본: ADR-0422 결정 7(판은 계정 안에서 한 줄, 풀기도 계정 최대 판 + 1, 계정 트랜잭션 잠금, 사본은 끝나지 않은 ACTIVE 가운데 끝이 가장 늦은 하나를 방금 쓴 행의 판으로,
// 다시 세우기는 계정 최대 판 그대로, restrictAbuse는 같은 잠금 안에서 ACTIVE 행이 있으면 쓰지 않음, 같은 계정·같은 판의 행은 둘 생기지 않음),
// ADR-0422 결정 4, queue-admission §6 '상태를 두는 곳'(ops DB booking_restriction이 정본, 받는 쪽 사본은 계정 단위·판이 클 때만 씀), transfer-refund §11 R-T13 ②⑤,
// 계획 '### IR-02 계정 사본 규칙'. 같은 흐름의 메모리 판은 test/restriction-reason-overlap.test.ts다. 판: 새 계정이라 남용 1 → FRAUD 2 → 풀기 3이다.
// 시험마다 끝에 그 계정들에 같은 판의 행이 둘 없는지 SQL로 본다(결정 7 '마이그레이션').
// 세부 7은 확인 실행이 활성 검사를 끝낸 뒤 FRAUD가 커밋된 순간을 저장소 포트로 그대로 만든다(활성 검사와 쓰기가 한 잠금 안이어야 한다).
// 세부 8·12는 계정 여럿에서 FRAUD 승인과 남용 제한 쓰기를 동시에 돌리는 연기 시험(smoke)이다. 어떤 차례로 끝나도 맞아야 하는 것만 단언하며, 계정 잠금을 보증하지 않는다
// (FRAUD 승인은 identity gRPC를 먼저 불러 restrictAbuse가 거의 늘 먼저 끝난다, 시험 리뷰 TR-14). 잠금 보증은 세부 14다: 다른 연결이 bookingRestrictionLockKey(acc) 열쇠로
// pg_advisory_xact_lock을 쥔 채 그 계정 쓰기 셋이 advisory 잠금을 기다리는 것을 pg_locks·pg_stat_activity 조건(vi.waitFor, 고정 대기 없음)으로 본다.
// 세부 18은 끝 정각 경계(시험 리뷰 TR-15, 끝 = 지금인 행은 끝난 것)를 실제 SQL로 한 번 본다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, ProblemError, startGrpcServer, type Database, type FakeClock, type StartedGrpcServer } from '@peaket/platform';
import { identityV1Identity } from '@peaket/contracts/proto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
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
  bookingRestrictionLockKey,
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
  /** 사유 FRAUD 사건을 DB에 넣고 RESTRICT(끝 endsAt)를 요청한다 */
  const requestFraudRestrict = async (accountId: string, at = FRAUD_REQ, endsAt = FRAUD_ENDS) => {
    const caseId = randomUUID();
    await new DrizzleInvestigationStore(opsDb).putCase(fraudCaseOf(caseId, accountId, at));
    setClock(at);
    const out = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'CREATE_FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array(32) }, {
      fraudAction: 'RESTRICT',
      accountIds: [accountId],
      reason: '봇',
      restrictionEndsAt: iso(endsAt),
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
  /** 사유 FRAUD 제한을 이의 인정으로 푼다(liftAt − 1시간에 요청, liftAt에 승인, 기본 LIFT_EXEC) */
  const fraudLift = async (accountId: string, caseId: string, liftAt = LIFT_EXEC) => {
    const liftReq = liftAt - HOUR;
    setClock(liftReq);
    const store = new DrizzleInvestigationStore(opsDb);
    const c = (await store.getCase(caseId))!;
    await store.updateCase(
      { ...c, status: 'OBJECTED', version: c.version + 1, members: c.members.map((m) => ({ ...m, actionNotifiedAtMs: liftReq - 10 * DAY, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: liftReq - HOUR })) },
      c.version,
      [],
      {},
    );
    const out = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'CREATE_FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array(32) }, {
      fraudAction: 'LIFT_RESTRICTION',
      accountIds: [accountId],
      reason: '이의 인정',
    });
    setClock(liftAt);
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
/** 제한 행 하나의 상태·판(ops DB 정본) */
const rowOf = async (restrictionId: string) =>
  (await admin.query<{ status: string; version: string }>('select status, version::text as version from booking_restriction where id = $1', [restrictionId])).rows[0];
/** 같은 계정·같은 판의 행이 둘 이상인 (계정, 판). 결정 7 뒤로는 늘 비어야 한다 */
const sameVersionRows = async (accountIds: readonly string[]) =>
  (
    await admin.query<{ account_id: string; version: string }>(
      'select account_id, version::text as version from booking_restriction where account_id = any($1::uuid[]) group by account_id, version having count(*) > 1',
      [accountIds],
    )
  ).rows;
/** 두 받는 곳 사본(queue q:rst·purchase s:rst 원본 메모리 판)의 상태·제한 ID·끝 시각·판 */
const copiesOf = async (accountId: string) => {
  const q = await queueStore.read(accountId);
  const p = purchaseStore.rows.get(accountId);
  return { queue: q && { st: q.st, rid: q.rid, untilMs: q.untilMs, ver: q.ver }, purchase: p && { st: p.st, rid: p.rid, untilMs: p.untilMs, ver: p.ver } };
};
/**
 * 그 열쇠 글(ADR-0422 결정 7: hashtextextended(<열쇠 글>, 0)의 bigint 열쇠 하나)의 advisory 잠금을 기다리는 연결 수.
 * bigint 열쇠는 pg_locks에서 classid = 위 32비트, objid = 아래 32비트로 나뉜다
 */
const advisoryWaiters = async (lockText: string) =>
  (
    await admin.query<{ n: number }>(
      `select count(*)::int as n
         from pg_locks l join pg_stat_activity a on a.pid = l.pid
        where l.locktype = 'advisory' and not l.granted
          and a.wait_event_type = 'Lock' and a.wait_event = 'advisory'
          and l.classid = ((hashtextextended($1, 0) >> 32) & 4294967295)::oid
          and l.objid = (hashtextextended($1, 0) & 4294967295)::oid`,
      [lockText],
    )
  ).rows[0]!.n;
/** 두 받는 곳이 같은 사본을 가진 기대값 */
const both = (st: 'ACTIVE' | 'LIFTED', rid: string, untilMs: number, ver: number) => ({ queue: { st, rid, untilMs, ver }, purchase: { st, rid, untilMs, ver } });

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

describe('IR-02 같은 계정에 사유 ABUSE·FRAUD 제한이 겹쳐도 실제 DB·실제 받는 쪽 사본이 약해지지 않는다(ADR-0422 결정 4·7, queue-admission §6)', () => {
  test('R-T13 ② 세부 5 Q-T59 ⑤ IR-02 ① 남용 제한(판 1) 위에 FRAUD 제한(판 2)을 걸었다 풀면(판 3 = 계정 최대 + 1) 작업 워커 뒤 queue·purchase 사본은 남은 남용 제한 ACTIVE(끝 = 확인 + 30일)·판 3이고 10분 다시 세우기 뒤에도 판 3 그대로다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      const abuseId = await ops.confirmAbuse(acc);
      const fraud = await ops.fraudRestrict(acc);
      expect(fraud.status).toBe('DONE');
      expect(await copiesOf(acc)).toEqual(both('ACTIVE', fraud.restrictionId, FRAUD_ENDS, 2));

      const liftId = await ops.fraudLift(acc, fraud.caseId);
      await ops.runJob(LIFT_EXEC + TICK);
      expect(await activeRows(acc)).toEqual([[abuseId, 'ABUSE', new Date(ABUSE_ENDS)]]);
      expect([await rowOf(fraud.restrictionId), await rowOf(abuseId)]).toEqual([
        { status: 'LIFTED', version: '3' },
        { status: 'ACTIVE', version: '1' },
      ]);
      expect((await admin.query<{ status: string }>('select status from approval_request where id = $1', [liftId])).rows).toEqual([{ status: 'DONE' }]);
      // 사본 판 = 방금 푼 행의 판(3, 계정 최대) > 남은 남용 행의 판(1)
      expect(await copiesOf(acc)).toEqual(both('ACTIVE', abuseId, ABUSE_ENDS, 3));

      await ops.rearm(LIFT_EXEC + REARM);
      expect(await copiesOf(acc)).toEqual(both('ACTIVE', abuseId, ABUSE_ENDS, 3));
      expect(await sameVersionRows([acc])).toEqual([]);
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ⑤ 세부 6 IR-02 ② purchase가 꺼져 FRAUD 승인(판 2)이 EXECUTING인 사이 남용 제한 소명을 받아들여도(풀기 판 3), purchase가 돌아온 뒤 작업 워커·10분 다시 세우기를 지나면 두 사본은 FRAUD ACTIVE(끝 그대로)·판 3이다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    let opsClosed = false;
    let recovered: Awaited<ReturnType<typeof boot>> | undefined;
    try {
      const abuseId = await ops.confirmAbuse(acc);
      await stopPurchase();
      const fraud = await ops.fraudRestrict(acc);
      expect(fraud.status).toBe('EXECUTING');
      expect(await copiesOf(acc)).toEqual({ queue: { st: 'ACTIVE', rid: fraud.restrictionId, untilMs: FRAUD_ENDS, ver: 2 }, purchase: { st: 'ACTIVE', rid: abuseId, untilMs: ABUSE_ENDS, ver: 1 } });
      // 구현 시험 이의 12: 연결에 실패한 gRPC 채널은 실제 시간 약 1초 다시 붙기를 기다려 그동안 UNAVAILABLE이다. purchase를 다시 띄운 뒤의 소명 인정·바퀴는
      // 새 프로세스(새 채널)가 한다(restriction-execution.int 세부 15와 같은 꼴). 그래야 남용 풀기의 바로 보내기가 실제로 purchase에 닿는 순간을 본다
      await startPurchase();
      await ops.close();
      opsClosed = true;
      recovered = await boot();

      await recovered.acceptAppeal(acc, abuseId);
      // 계정에는 FRAUD 제한이 ACTIVE로 남아 있으므로 purchase 사본이 풀리면(LIFTED) 안 된다
      expect((await copiesOf(acc)).purchase?.st).toBe('ACTIVE');
      await recovered.runJob(APPEAL_ACCEPTED + TICK);
      expect(await activeRows(acc)).toEqual([[fraud.restrictionId, 'FRAUD', new Date(FRAUD_ENDS)]]);
      expect(await rowOf(abuseId)).toEqual({ status: 'LIFTED', version: '3' });
      expect(await copiesOf(acc)).toEqual(both('ACTIVE', fraud.restrictionId, FRAUD_ENDS, 3));

      await recovered.rearm(APPEAL_ACCEPTED + REARM);
      expect(await copiesOf(acc)).toEqual(both('ACTIVE', fraud.restrictionId, FRAUD_ENDS, 3));
      expect(await sameVersionRows([acc])).toEqual([]);
    } finally {
      if (!purchaseServer) await startPurchase();
      if (!opsClosed) await ops.close();
      await recovered?.close();
    }
  });

  test('R-T13 ② 세부 7 IR-02 ③ FRAUD 제한(판 1)이 커밋된 뒤에 남용 제한 쓰기(restrictAbuse)가 오면 같은 잠금 안의 활성 검사로 쓰지 않는다: ACTIVE 행은 FRAUD 하나, 보낼 사본·두 받는 곳 사본은 FRAUD(끝 그대로)·판 1이다', async () => {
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
      expect((await admin.query<{ restriction_id: string; version: string }>('select restriction_id, version::text as version from booking_restriction_dispatch where account_id = $1 order by target', [acc])).rows).toEqual([
        { restriction_id: fraud.restrictionId, version: '1' },
        { restriction_id: fraud.restrictionId, version: '1' },
      ]);
      await ops.runJob(FRAUD_EXEC + TICK);
      expect(await copiesOf(acc)).toEqual(both('ACTIVE', fraud.restrictionId, FRAUD_ENDS, 1));
      expect(await sameVersionRows([acc])).toEqual([]);
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ② 세부 8 IR-02 ③ 계정 여덟에서 FRAUD 승인과 남용 제한 쓰기를 동시에 돌려도, 작업 워커·10분 다시 세우기 뒤 모든 계정의 두 받는 곳 사본은 FRAUD ACTIVE(끝 그대로)·그 계정의 가장 큰 판이고 같은 판의 행이 둘 없다', async () => {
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
      expect(await sameVersionRows(accounts)).toEqual([]);
      for (const r of requested) {
        const rows = await restrictionRows(r.acc);
        const [fraudRow] = rows.filter((x) => x.reason_code === 'FRAUD');
        const maxVersion = Math.max(...rows.map((x) => Number(x.version)));
        expect([r.acc, fraudRow?.status]).toEqual([r.acc, 'ACTIVE']);
        expect([r.acc, await copiesOf(r.acc)]).toEqual([r.acc, both('ACTIVE', fraudRow!.id, FRAUD_ENDS, maxVersion)]);
      }
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ② 세부 12 IR-02 ③ 행이 없는 계정 여덟에 끝이 이른 FRAUD 걸기와 restrictAbuse를 동시에 돌려도 같은 계정·같은 판의 행이 둘 없고, 남용 제한은 FRAUD 뒤에 쓰이지 않으며, 사본은 DB의 효력 제한(끝이 가장 늦은 ACTIVE, 같으면 FRAUD)·계정 최대 판이다', async () => {
    const ops = await boot();
    try {
      const shortEnds = FRAUD_REQ + 10 * DAY;
      const abuseEnds = FRAUD_EXEC + 30 * DAY;
      const accounts = Array.from({ length: 8 }, () => randomUUID());
      const requested: { acc: string; caseId: string; approvalId: string }[] = [];
      for (const acc of accounts) requested.push({ acc, ...(await ops.requestFraudRestrict(acc, FRAUD_REQ, shortEnds)) });
      setClock(FRAUD_EXEC);
      const abuseRows = new DrizzleFraudRestrictions(opsDb);
      await Promise.all(
        requested.map((r) =>
          Promise.all([
            ops.approveFraud(r.approvalId),
            // 돌려주는 값·오류 모양은 구현이 정한다(세부 7과 같다)
            abuseRows
              .restrictAbuse({ accountId: r.acc, restrictionId: randomUUID(), startsAtMs: FRAUD_EXEC, endsAtMs: abuseEnds, appealDueAtMs: FRAUD_EXEC + 3 * DAY, confirmedBy: randomUUID(), approvalId: randomUUID(), nowMs: FRAUD_EXEC })
              .catch(() => undefined),
          ]),
        ),
      );
      await ops.runJob(FRAUD_EXEC + TICK);
      await ops.rearm(FRAUD_EXEC + REARM);
      // 판은 계정 안에서 한 줄이다: 행이 아직 없던 계정의 첫 쓰기 둘이 겹쳐도 같은 판이 둘 생기지 않는다
      expect(await sameVersionRows(accounts)).toEqual([]);
      for (const r of requested) {
        const rows = await restrictionRows(r.acc);
        const fraudRow = rows.find((x) => x.reason_code === 'FRAUD')!;
        const abuseRow = rows.find((x) => x.reason_code === 'ABUSE');
        expect([r.acc, fraudRow.status, fraudRow.ends_at]).toEqual([r.acc, 'ACTIVE', new Date(shortEnds)]);
        // 남용 제한은 FRAUD가 있으면 쓰지 않는다: 쓰였다면 FRAUD보다 먼저(더 작은 판)다
        if (abuseRow) expect([r.acc, Number(abuseRow.version) < Number(fraudRow.version)]).toEqual([r.acc, true]);
        // 효력 제한(ADR-0422 결정 7): ACTIVE이고 끝나지 않은 행 가운데 끝이 가장 늦은 것, 같으면 FRAUD, 그다음 판이 큰 것
        const effective = rows
          .filter((x) => x.status === 'ACTIVE' && x.ends_at.getTime() > fc.now())
          .sort((a, b) => b.ends_at.getTime() - a.ends_at.getTime() || (a.reason_code === 'FRAUD' ? -1 : 0) - (b.reason_code === 'FRAUD' ? -1 : 0) || Number(b.version) - Number(a.version))[0]!;
        const maxVersion = Math.max(...rows.map((x) => Number(x.version)));
        expect([r.acc, await copiesOf(r.acc)]).toEqual([r.acc, both('ACTIVE', effective.id, effective.ends_at.getTime(), maxVersion)]);
      }
    } finally {
      await ops.close();
    }
  });

  test('R-T13 ② 세부 14 IR-02 TR-14 다른 연결이 bookingRestrictionLockKey(계정) 열쇠로 pg_advisory_xact_lock을 쥔 동안 그 계정의 FRAUD 걸기·남용 풀기·restrictAbuse는 advisory 잠금을 기다리고 다른 계정의 쓰기는 끝나며, 잠금 트랜잭션을 끝내면 셋 다 끝나고 같은 판의 행이 둘 없다', async () => {
    const acc = randomUUID();
    const other = randomUUID();
    const rows = new DrizzleFraudRestrictions(opsDb);
    setClock(CONFIRMED);
    // 풀 대상: 그 계정의 남용 제한 하나(판 1)
    const abuseId = randomUUID();
    await rows.restrictAbuse({ accountId: acc, restrictionId: abuseId, startsAtMs: CONFIRMED, endsAtMs: ABUSE_ENDS, appealDueAtMs: CONFIRMED + 3 * DAY, confirmedBy: randomUUID(), approvalId: randomUUID(), nowMs: CONFIRMED });
    expect(await rowOf(abuseId)).toEqual({ status: 'ACTIVE', version: '1' });
    setClock(FRAUD_EXEC);
    // ADR-0422 결정 7 '잠금 열쇠': 열쇠 글 ops.booking-restriction:{계정 ID 소문자}, 잠금은 pg_advisory_xact_lock(hashtextextended(<열쇠 글>, 0))
    const lockText = bookingRestrictionLockKey(acc);
    expect(lockText).toBe(`ops.booking-restriction:${acc.toLowerCase()}`);
    const holder = new pg.Client({ connectionString: container!.url });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [lockText]);
      const settled: string[] = [];
      const track = <T>(name: string, p: Promise<T>) =>
        p.then(
          (v) => (settled.push(name), v),
          (e: unknown) => (settled.push(name), Promise.reject(e)),
        );
      const writes = Promise.allSettled([
        track('restrict', rows.restrict({ accountId: acc, caseId: randomUUID(), restrictionId: randomUUID(), version: 1, untilMs: FRAUD_ENDS, actedBy: APPROVER, nowMs: FRAUD_EXEC })),
        track('liftRestriction', rows.liftRestriction({ restrictionId: abuseId, approvalId: randomUUID(), nowMs: FRAUD_EXEC })),
        track('restrictAbuse', rows.restrictAbuse({ accountId: acc, restrictionId: randomUUID(), startsAtMs: FRAUD_EXEC, endsAtMs: FRAUD_EXEC + 30 * DAY, appealDueAtMs: FRAUD_EXEC + 3 * DAY, confirmedBy: randomUUID(), approvalId: randomUUID(), nowMs: FRAUD_EXEC })),
      ]);
      // 고정 대기 없이 조건으로 기다린다: 세 쓰기가 모두 그 열쇠의 advisory 잠금을 기다리는 상태가 된다
      await vi.waitFor(async () => expect(await advisoryWaiters(lockText)).toBe(3), { timeout: 10_000, interval: 25 });
      // 다른 계정의 쓰기는 막히지 않는다
      await rows.restrictAbuse({ accountId: other, restrictionId: randomUUID(), startsAtMs: FRAUD_EXEC, endsAtMs: FRAUD_EXEC + 30 * DAY, appealDueAtMs: FRAUD_EXEC + 3 * DAY, confirmedBy: randomUUID(), approvalId: randomUUID(), nowMs: FRAUD_EXEC });
      expect((await activeRows(other)).map((r) => r[1])).toEqual(['ABUSE']);
      expect(settled).toEqual([]);
      expect(await rowOf(abuseId)).toEqual({ status: 'ACTIVE', version: '1' });

      await holder.query('commit');
      const results = await writes;
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', expect.stringMatching(/^(fulfilled|rejected)$/)]);
      expect([...settled].sort()).toEqual(['liftRestriction', 'restrict', 'restrictAbuse']);
      expect(await advisoryWaiters(lockText)).toBe(0);
      expect(await sameVersionRows([acc, other])).toEqual([]);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      await holder.end();
    }
  });

  test('R-T13 ② 세부 18 IR-02 TR-15 남용 제한 끝 정각에 FRAUD를 풀면 끝 = 지금인 남용 행은 끝난 것이라 두 사본은 방금 푼 FRAUD의 LIFTED·판 3(계정 최대 + 1)이다', async () => {
    const acc = randomUUID();
    const ops = await boot();
    try {
      await ops.confirmAbuse(acc);
      const fraud = await ops.fraudRestrict(acc);
      expect(fraud.status).toBe('DONE');
      await ops.fraudLift(acc, fraud.caseId, ABUSE_ENDS);
      expect(await rowOf(fraud.restrictionId)).toEqual({ status: 'LIFTED', version: '3' });
      const copies = await copiesOf(acc);
      expect(copies.queue).toMatchObject({ st: 'LIFTED', rid: fraud.restrictionId, ver: 3 });
      expect(copies.purchase).toMatchObject({ st: 'LIFTED', rid: fraud.restrictionId, ver: 3 });
      expect(await sameVersionRows([acc])).toEqual([]);
    } finally {
      await ops.close();
    }
  });
});