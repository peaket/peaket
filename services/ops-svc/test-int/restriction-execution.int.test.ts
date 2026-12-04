// 예매 제한 승인이 두 곳 반영을 기다려 Done이 되고 처리 기한 뒤 실행 실패가 되는 통합 시험(F-06-4 남은 몫 2026-12-04, GAT-310, ADR-0422 결정 1·2·6, ops 0060).
// 가짜로 끝내지 않는다. 띄우는 것:
// - ops-svc: 실제 PostgreSQL 18(migrateOps, 0060까지)의 실제 AppModule DB 조립(승인·예매 제한·보낼 사본·CS 처리함·운영 경보 저장소)과,
//   main.ts와 같은 작업 워커(RestrictionDispatchJob: 보낼 사본 한 바퀴 뒤 기다리는 승인을 마무리). '프로세스 재시작'은 서비스를 닫고 같은 DB로 다시 띄운다.
// - queue-svc·purchase-svc: 원본 SetBookingRestriction 처리기(판이 클 때만 쓰는 메모리 사본)를 실제 gRPC 서버로 띄운다.
//   purchase 장애는 서버를 닫고(연결 실패 UNAVAILABLE) 같은 포트로 다시 띄워 낸다.
// - identity-svc: RestrictedCiHoldService 처리기(계약 descriptor로 띄운 gRPC 서버). 장애 주입은 다음 호출 하나를 UNAVAILABLE로 끊는다.
// 정본: docs/features/transfer-refund.md §7.2 T14~T16·§7.1 '승인 업무 실행 실패'·§7.4 '이용 제한'(identity 먼저)·§11 R-T34 ⑤, ADR-0422 결정 1·2·6,
// docs/data.md approval_request·booking_restriction·booking_restriction_dispatch·cs_case·ops_alert.
// 시각: 실행은 금 2026-12-04 15:00 KST, 시험 달력은 월 2026-12-07을 공휴일로 둔다 → 처리 기한 화 2026-12-08 15:00 KST.
// 이름 꼴(시험 리뷰 TR-02·10): ID + 정본 번호 하나 + 원 숫자가 아닌 '세부 N'. 세부 23(TR-04)은 같은 DB의 서비스 둘이 작업 워커를 함께 돌려 비교 뒤 바꾸기를 실제 SQL로 본다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, startGrpcServer, type Database, type FakeClock, type StartedGrpcServer } from '@peaket/platform';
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
const TOKEN = 'f064-exec-internal-token';
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const REQUESTED = kst('2026-12-04T14:00:00');
const EXEC = kst('2026-12-04T15:00:00');
const DUE = kst('2026-12-08T15:00:00');
const FAILURE_CASE_DUE = kst('2026-12-09T15:00:00');
const HOLIDAYS = ['2026-12-07'];
const APPROVER = '0194b243-0000-7000-8000-000000000122';
const REQUESTER = '0194b243-0000-7000-8000-000000000121';
const ALERT_KIND = 'BOOKING_RESTRICTION_DISPATCH_FAILED';
const iso = (ms: number) => new Date(ms).toISOString();

let container: PostgresContainer | undefined;
let admin: pg.Client;
let opsDb: Database;
let queueStore: QueueRestrictions;
let purchaseStore: PurchaseRestrictions;
let queueServer: StartedGrpcServer | undefined;
let purchaseServer: StartedGrpcServer | undefined;
let identityServer: StartedGrpcServer | undefined;
let purchasePort = 0;
let identityFailNext = false;
/** 조치 알림 기록(core notify 경계). 서비스 여럿이 같은 기록을 쓴다 */
const actionNotices: string[] = [];
const fc: FakeClock = fakeClock({ now: REQUESTED });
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

/** ops-svc 한 벌(AppModule DB 조립): 프로세스를 바꿀 때마다 새로 띄운다 */
const boot = async () => {
  const identity = new FakeIdentity();
  const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: APPROVER, factors: ['password', 'totp'] }) };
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
    fraudNotifier: {
      holderNotice: async () => undefined,
      actionNotice: async (i: { accountId: string; action: string }) => void actionNotices.push(`${i.action}:${i.accountId}`),
      holderResult: async () => undefined,
      objectionDecided: async () => undefined,
      restrictionLifted: async () => undefined,
      transferLockReleased: async () => undefined,
      deadlineNotice: async () => undefined,
    },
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
    name: 'ops-svc-f064-exec-it',
    module: AppModule.register({ database: opsDb, nowMs: REQUESTED, background: false, calendar, adminAccounts: { identity: new FakeAdminIdentity() }, approvals: { reauth }, investigations: deps }),
    env: { PEAKET_ENV: 'ci' },
    clock: fc,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const actions = svc.app.get(FraudActions);
  // main.ts와 같은 작업 워커(보낼 사본 한 바퀴 뒤 기다리는 제한 승인을 마무리한다)
  const job = new RestrictionDispatchJob(actions, svc.logger, () => fc.now());
  return {
    actions,
    job,
    close: async () => {
      grpcCopies.close();
      await svc.close();
    },
  };
};

const caseOf = (caseId: string, accountId: string): FraudCaseRecord => ({
  caseId,
  eventId: randomUUID(),
  clusterId: randomUUID(),
  status: 'APPEAL_PENDING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: REQUESTER,
  cancelDeadlineAtMs: REQUESTED + 20 * DAY,
  appealDueAtMs: REQUESTED - HOUR,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: REQUESTED - DAY,
  closedAtMs: null,
  members: [{ accountId, ticketCount: 1, signals: ['LINK_GRAPH'], addedBy: 'SYSTEM', removedAtMs: null, appealResult: 'REJECTED', appealDueAtMs: REQUESTED - HOUR, lockExpiresAtMs: null, objectionResult: 'NONE' }],
  events: [{ seq: 1, kind: 'CREATED', actorId: REQUESTER, note: null, detail: null, occurredAtMs: REQUESTED - DAY }],
});

/** 사건을 DB에 넣고 RESTRICT를 요청한다(REQUESTED), 시계는 실행 시각(EXEC)으로 둔다. 멱등 작업 이름은 DB 검사(idempotency_record_operation_check)가 받는 이름이다(fraud-action.int.test.ts와 같다) */
const requestRestrict = async (ops: Awaited<ReturnType<typeof boot>>, accountId: string) => {
  const caseId = randomUUID();
  await new DrizzleInvestigationStore(opsDb).putCase(caseOf(caseId, accountId));
  setClock(REQUESTED);
  const out = await ops.actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'CREATE_FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array(32) }, {
    fraudAction: 'RESTRICT',
    accountIds: [accountId],
    reason: '봇',
    restrictionEndsAt: iso(EXEC + 40 * DAY),
  });
  setClock(EXEC);
  return { caseId, approvalId: String(out.approvalId) };
};
const approve = async (ops: Awaited<ReturnType<typeof boot>>, approvalId: string) => {
  await new DrizzleFraudApprovalStore(opsDb).recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: fc.now() });
  return ops.actions.approve(approvalId, { accountId: APPROVER, sessionId: 'session', role: 'commander' }, 'reauth-token', { reason: '근거' });
};

const approvalRow = async (approvalId: string) =>
  (await admin.query<{ status: string; close_reason: string | null; execution_due_at: Date | null }>('select status, close_reason, execution_due_at from approval_request where id = $1', [approvalId])).rows[0];
const dispatchRows = async (accountId: string) =>
  (
    await admin.query<{ target: string; restriction_id: string; version: string; state: string; attempts: number; next_attempt_at: Date | null; failed_alert_key: string | null }>(
      'select target, restriction_id, version::text as version, state, attempts, next_attempt_at, failed_alert_key from booking_restriction_dispatch where account_id = $1 order by target desc',
      [accountId],
    )
  ).rows;
const failureCases = async (approvalId: string) =>
  (await admin.query<{ category: string; status: string; result_due_at: Date | null }>("select category, status, result_due_at from cs_case where kind = 'APPROVAL_EXECUTION_FAILED' and target_ref = $1", [approvalId])).rows;
const alerts = async (eventKey: string) =>
  (await admin.query<{ severity: string; source: string; detail: Record<string, unknown>; resolved_at: Date | null }>('select severity, source, detail, resolved_at from ops_alert where kind = $1 and event_key = $2', [ALERT_KIND, eventKey])).rows;

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-exec-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  opsDb = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-exec-it', max: 8 });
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
            if (identityFailNext) {
              identityFailNext = false;
              cb({ code: grpc.status.UNAVAILABLE, details: 'identity 장애 주입' } as grpc.ServiceError, null);
              return;
            }
            cb(null, { result: 'RESTRICTED_CI_HOLD_RESULT_OK' });
          },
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

describe('R-T34 ⑤ 예매 제한 승인은 실제 DB에서 두 곳 반영을 기다리고, 처리 기한 뒤 실행 실패가 된다(ADR-0422 결정 1·2)', () => {
  test('R-T34 ⑤ 세부 15 purchase를 끈 채 승인하면 approval_request는 EXECUTING·execution_due_at = 실행 + 1영업일이고, 다시 띄운 프로세스의 작업 워커 한 바퀴가 반영한 뒤 DONE으로 끝낸다', async () => {
    const accountId = randomUUID();
    const first = await boot();
    const { approvalId } = await requestRestrict(first, accountId);
    await stopPurchase();
    expect((await approve(first, approvalId)).status).toBe('EXECUTING');
    expect(await approvalRow(approvalId)).toEqual({ status: 'EXECUTING', close_reason: null, execution_due_at: new Date(DUE) });
    expect(await queueStore.read(accountId)).toMatchObject({ st: 'ACTIVE', ver: 1 });
    expect(await purchaseStore.read(accountId)).toBeUndefined();
    await first.close();

    // 재시작 흉내: purchase를 같은 포트로 다시 띄우고 새 프로세스가 DB에 남은 행으로 보낸 뒤 마무리한다
    await startPurchase();
    const second = await boot();
    try {
      setClock(EXEC + 10 * SEC);
      await second.job.runOnce();
      expect(purchaseStore.rows.get(accountId)).toMatchObject({ st: 'ACTIVE', ver: 1, untilMs: EXEC + 40 * DAY });
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'DONE', close_reason: null });
      expect(await failureCases(approvalId)).toEqual([]);
    } finally {
      await second.close();
    }
  });

  test('R-T34 ⑤ 세부 16 purchase를 끈 채 8번째 실패에 ops_alert 경보 한 행, 기한 − 1ms 바퀴는 EXECUTING·실행 실패 건 0, 앱 시계가 기한 정각에 닿으면 FAILED·실행 실패 건 한 행이고, purchase가 돌아와 반영되면 경보가 풀린다(승인은 FAILED 그대로)', async () => {
    const accountId = randomUUID();
    const ops = await boot();
    let opsClosed = false;
    let recovered: Awaited<ReturnType<typeof boot>> | undefined;
    try {
      const { approvalId } = await requestRestrict(ops, accountId);
      await stopPurchase();
      expect((await approve(ops, approvalId)).status).toBe('EXECUTING');
      // 첫 실패는 바로 보내기. 다음 시각마다 바퀴를 돌려 8번째 실패까지
      for (let n = 2; n <= 8; n++) {
        const row = (await dispatchRows(accountId)).find((r) => r.target === 'PURCHASE')!;
        expect([n, row.attempts, row.state]).toEqual([n, n - 1, 'PENDING']);
        setClock(row.next_attempt_at!.getTime());
        await ops.job.runOnce();
      }
      const failed = (await dispatchRows(accountId)).find((r) => r.target === 'PURCHASE')!;
      const key = `booking-restriction-dispatch:${failed.restriction_id}:PURCHASE`;
      expect([failed.state, failed.attempts, failed.failed_alert_key]).toEqual(['FAILED', 8, key]);
      expect(await alerts(key)).toEqual([{ severity: 'SEV3', source: 'ops-svc', detail: { target: 'PURCHASE', restrictionState: 'ACTIVE', grpcStatus: 'UNAVAILABLE', attempts: 8 }, resolved_at: null }]);
      // 아직 기한 전: 기다림. 기한 − 1ms 바퀴도 기다림이고 실행 실패 건이 없다(시험 리뷰 TR-04, 실제 SQL의 < 와 <=)
      expect((await approvalRow(approvalId))!.status).toBe('EXECUTING');
      setClock(DUE - 1);
      await ops.job.runOnce();
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'EXECUTING', close_reason: null });
      expect(await failureCases(approvalId)).toEqual([]);

      setClock(DUE);
      await ops.job.runOnce();
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'FAILED', close_reason: 'EXECUTION_DEADLINE' });
      expect(await failureCases(approvalId)).toEqual([{ category: 'FRAUD_ACTION', status: 'OPEN', result_due_at: new Date(FAILURE_CASE_DUE) }]);
      expect(await alerts(key)).toHaveLength(1);

      // purchase가 돌아온다: 다음 시각 바퀴에 반영되고 경보가 풀린다. T15 뒤라 승인은 그대로다.
      // 구현 시험 이의 12: 연결에 실패한 gRPC 채널은 실제 시간 약 1초 다시 붙기를 기다려 그동안 UNAVAILABLE이다. 정본은 작업 워커가 다시 보내 잇는 것만 정하므로
      // (ADR-0415, ADR-0422 결정 1) 세부 15·restriction-outbox ④처럼 다시 띄운 뒤의 바퀴는 새 프로세스(새 채널)가 DB에 남은 행으로 돈다
      await startPurchase();
      await ops.close();
      opsClosed = true;
      recovered = await boot();
      const pending = (await dispatchRows(accountId)).find((r) => r.target === 'PURCHASE')!;
      setClock(Math.max(pending.next_attempt_at!.getTime(), DUE + SEC));
      await recovered.job.runOnce();
      expect((await dispatchRows(accountId)).find((r) => r.target === 'PURCHASE')).toMatchObject({ state: 'APPLIED', failed_alert_key: null });
      const resolved = await alerts(key);
      expect(resolved).toHaveLength(1);
      expect(resolved[0]!.resolved_at).toBeInstanceOf(Date);
      expect(await purchaseStore.read(accountId)).toMatchObject({ st: 'ACTIVE' });
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'FAILED', close_reason: 'EXECUTION_DEADLINE' });
      expect((await failureCases(approvalId)).map((c) => c.status)).toEqual(['OPEN']);
    } finally {
      if (!opsClosed) await ops.close();
      await recovered?.close();
      if (!purchaseServer) await startPurchase();
    }
  });

  test('R-T34 ⑤ 세부 17 장애 주입: identity SetRestrictedCiHold가 실패하면 booking_restriction·보낼 사본 행이 0이고 작업 워커 바퀴 뒤에도 queue·purchase 사본이 없다', async () => {
    const accountId = randomUUID();
    const ops = await boot();
    try {
      const { approvalId } = await requestRestrict(ops, accountId);
      identityFailNext = true;
      expect((await approve(ops, approvalId)).status).toBe('FAILED');
      expect(identityFailNext).toBe(false);
      expect((await admin.query('select count(*)::int as n from booking_restriction where account_id = $1', [accountId])).rows[0]).toEqual({ n: 0 });
      expect(await dispatchRows(accountId)).toEqual([]);
      setClock(EXEC + 10 * MIN);
      await ops.job.runOnce();
      expect([await queueStore.read(accountId), await purchaseStore.read(accountId)]).toEqual([undefined, undefined]);
      expect((await approvalRow(approvalId))!.status).toBe('FAILED');
    } finally {
      await ops.close();
    }
  });
});

describe('R-T34 ⑤ 두 파드가 같은 DB에서 마무리를 겹쳐도 한 번이다(ADR-0422 결정 1, 시험 리뷰 TR-04)', () => {
  test('R-T34 ⑤ 세부 23 같은 DB의 서비스 둘이 반영된 기다림 승인을 작업 워커로 함께 마무리하면 approval_request DONE 한 번·조치 알림 한 번이다', async () => {
    const accountId = randomUUID();
    const a = await boot();
    const b = await boot();
    try {
      const { approvalId } = await requestRestrict(a, accountId);
      await stopPurchase();
      expect((await approve(a, approvalId)).status).toBe('EXECUTING');
      await startPurchase();
      // 보낼 사본은 한쪽이 반영해 둔다. 그다음 두 서비스가 같은 시각에 마무리를 함께 돈다.
      // 구현 시험 이의 12: a의 purchase 채널은 방금 연결에 실패해 실제 시간 약 1초 다시 붙기를 기다리므로, purchase를 아직 부르지 않은 b가 반영한다
      setClock(EXEC + 10 * SEC);
      await b.actions.dispatchRestrictions(EXEC + 10 * SEC);
      expect(purchaseStore.rows.get(accountId)).toMatchObject({ st: 'ACTIVE', ver: 1 });
      const before = actionNotices.length;
      await Promise.all([a.job.runOnce(), b.job.runOnce()]);
      expect(await approvalRow(approvalId)).toMatchObject({ status: 'DONE', close_reason: null });
      expect(actionNotices.slice(before)).toEqual([`RESTRICT:${accountId}`]);
      // 또 돌아도 그대로다
      await Promise.all([a.job.runOnce(), b.job.runOnce()]);
      expect(actionNotices.slice(before)).toEqual([`RESTRICT:${accountId}`]);
    } finally {
      await a.close();
      await b.close();
    }
  });
});

describe('ADR-0422 결정 6 마이그레이션 0060의 칸', () => {
  test('R-T34 ⑤ 세부 18 0060: approval_request.execution_due_at·booking_restriction.approval_id·booking_restriction_dispatch.failed_alert_key가 있고, 사유는 FRAUD·ABUSE만 받는다', async () => {
    const cols = await admin.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
        where (table_name, column_name) in (('approval_request','execution_due_at'), ('booking_restriction','approval_id'), ('booking_restriction_dispatch','failed_alert_key'))
        order by table_name, column_name`,
    );
    expect(cols.rows).toEqual([
      { table_name: 'approval_request', column_name: 'execution_due_at' },
      { table_name: 'booking_restriction', column_name: 'approval_id' },
      { table_name: 'booking_restriction_dispatch', column_name: 'failed_alert_key' },
    ]);
    const insert = (reason: string) =>
      admin.query(
        `insert into booking_restriction (id, account_id, reason_code, fraud_case_id, confirmed_by, starts_at, ends_at, appeal_due_at, status, version, approval_id)
         values ($1, $2, $3, null, $4, $5, $6, $7, 'ACTIVE', 1, $8)`,
        [randomUUID(), randomUUID(), reason, randomUUID(), new Date(EXEC), new Date(EXEC + 30 * DAY), new Date(EXEC + 3 * DAY), randomUUID()],
      );
    await expect(insert('ABUSE')).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert('FRAUD')).resolves.toMatchObject({ rowCount: 1 });
    for (const bad of ['OTHER', 'abuse', '']) await expect(insert(bad), bad).rejects.toMatchObject({ code: '23514' });
  });
});
