// 실제 DB 조립에서 사유 FRAUD 이용 제한의 끝이 조치 요청이 정한 끝을 따르는지 보는 재현 시험(F-06-4, §8.6 5 '버그를 찾으면', R-T34 ①⑥).
// 찾은 결함(IR-02 통합 실패 확인 중, 계획 '실패 확인'): FraudActions.request는 조치 요청 사건(ACTION_REQUESTED) detail에 끝을 ISO 글 `restrictionEndsAt`으로 남기는데,
// DB 판 DrizzleFraudApprovalStore.get은 `restrictionEndsAtMs`를 읽어 늘 null이 되고, 실행이 '실행 + 1년' 상한을 쓴다. 메모리 판은 요청 기록을 그대로 들고 있어
// 단위 시험에서는 드러나지 않는다(그래서 이 재현은 실제 PostgreSQL 조립이어야 한다).
// 정본: docs/features/transfer-refund.md §7.4 '이용 제한'·'기간의 상한(ADR-0173 결정 7)'(끝은 조치 요청의 끝 시각, 요청 시각 + 1년을 넘지 못함, 늘리려면 새 RESTRICT),
// §11 R-T34 ①(RESTRICT 승인 → booking_restriction이 두 곳에 반영)·⑥(늘리는 요청은 2인 승인 뒤 Done, restricted_ci_hold의 until이 새 끝),
// docs/api/openapi.yaml 조치 요청 `restrictionEndsAt`, ADR-0422 결정 7(화면용 사본은 집행 사본과 같은 효력 제한).
// 가짜로 끝내지 않는다. 띄우는 것: 실제 PostgreSQL 18(migrateOps)의 실제 AppModule DB 조립, queue-svc·purchase-svc 원본 SetBookingRestriction 처리기(실제 gRPC 서버),
// identity-svc RestrictedCiHoldService 처리기(받은 until·판을 남긴다). 화면용 사본(core SetBookingRestrictionView)만 같은 포트를 구현한 대역이다.
// 시각: 조치 요청 금 2026-12-04 14:00 KST, 승인 15:00. 첫 끝 = 요청 + 40일, 늘리기는 다음 날 요청·끝 = 그 요청 + 70일(둘 다 1년 상한 안).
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
import { parseHolidayCalendar } from '../src/modules/cases/index.js';
import {
  DrizzleFraudApprovalStore,
  DrizzleFraudRestrictions,
  DrizzleInvestigationStore,
  FraudActions,
  GrpcFraudRestrictions,
  type FraudBookingRestrictionView,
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
const TOKEN = 'f064-ends-internal-token';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 조치 요청: 금 14:00 KST, 승인(실행): 15:00 */
const REQUESTED = kst('2026-12-04T14:00:00');
const EXEC = kst('2026-12-04T15:00:00');
/** 요청한 끝: 요청 + 40일(1년 상한 안, '실행 + 1년'과 다르다) */
const ENDS = REQUESTED + 40 * DAY;
/** 늘리기: 다음 날 요청·승인, 새 끝 = 그 요청 + 70일 */
const EXTEND_REQUESTED = REQUESTED + DAY;
const EXTEND_EXEC = EXTEND_REQUESTED + HOUR;
const EXTENDED_ENDS = EXTEND_REQUESTED + 70 * DAY;
const HOLIDAYS = ['2026-12-07'];
const REQUESTER = '0194b252-0000-7000-8000-000000000121';
const APPROVER = '0194b252-0000-7000-8000-000000000122';
const iso = (ms: number) => new Date(ms).toISOString();

let container: PostgresContainer | undefined;
let admin: pg.Client;
let opsDb: Database;
let queueStore: QueueRestrictions;
let purchaseStore: PurchaseRestrictions;
let queueServer: StartedGrpcServer | undefined;
let purchaseServer: StartedGrpcServer | undefined;
let identityServer: StartedGrpcServer | undefined;
/** identity SetRestrictedCiHold가 받은 계정·until(ms)·판 */
const ciHolds: Array<{ accountId: string; untilMs: number; version: number }> = [];
const fc: FakeClock = fakeClock({ now: REQUESTED });
const setClock = (t: number) => fc.advance(t - fc.now());

type ViewSent = Parameters<FraudBookingRestrictionView['set']>[0];
/** core 화면용 사본(SetBookingRestrictionView) 대역: 받은 차례대로 남긴다 */
class Views implements FraudBookingRestrictionView {
  readonly sent: ViewSent[] = [];
  async set(i: ViewSent): Promise<void> {
    this.sent.push(i);
  }
}

/** ops-svc 한 벌(AppModule DB 조립). 화면용 사본만 대역으로 바꾼다 */
const boot = async (views: Views) => {
  const identity = new FakeIdentity();
  const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: APPROVER, factors: ['password', 'totp'] }) };
  const grpcCopies = new GrpcFraudRestrictions({
    identityAddress: `127.0.0.1:${identityServer!.port}`,
    queueAddress: `127.0.0.1:${queueServer!.port}`,
    purchaseAddress: `127.0.0.1:${purchaseServer!.port}`,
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
    // 집행 경로는 실제 gRPC 사본, 화면용 사본만 대역
    fraudRestrictions: { identity: grpcCopies.identity, queue: grpcCopies.queue, purchase: grpcCopies.purchase, view: views, activeForCase: (caseId: string) => grpcCopies.activeForCase(caseId) },
    fraudApproverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
    calendar,
  };
  const deps: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = investigations;
  const svc = await createService({
    name: 'ops-svc-f064-ends-it',
    module: AppModule.register({ database: opsDb, nowMs: REQUESTED, background: false, calendar, adminAccounts: { identity: new FakeAdminIdentity() }, approvals: { reauth }, investigations: deps }),
    env: { PEAKET_ENV: 'ci' },
    clock: fc,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const actions = svc.app.get(FraudActions);
  return {
    actions,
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

/** RESTRICT를 요청(at)하고 2인 승인(execAt)한다. 멱등 작업 이름은 DB 검사가 받는 이름이다(fraud-action.int.test.ts와 같다) */
const restrict = async (ops: Awaited<ReturnType<typeof boot>>, caseId: string, accountId: string, o: { at: number; execAt: number; endsAt: number }) => {
  setClock(o.at);
  const requested = await ops.actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'CREATE_FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array(32) }, {
    fraudAction: 'RESTRICT',
    accountIds: [accountId],
    reason: '봇',
    restrictionEndsAt: iso(o.endsAt),
  });
  const approvalId = String(requested.approvalId);
  setClock(o.execAt);
  await new DrizzleFraudApprovalStore(opsDb).recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: fc.now() });
  const out = await ops.actions.approve(approvalId, { accountId: APPROVER, sessionId: 'session', role: 'commander' }, 'reauth-token', { reason: '근거' });
  return { approvalId, status: String(out.status) };
};

const activeRows = async (accountId: string) =>
  (
    await admin.query<{ id: string; reason_code: string; ends_at: Date }>("select id, reason_code, ends_at from booking_restriction where account_id = $1 and status = 'ACTIVE' order by version", [accountId])
  ).rows;

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-ends-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  opsDb = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-ends-it', max: 8 });
  queueStore = new QueueRestrictions();
  purchaseStore = new PurchaseRestrictions();
  queueServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: queuePackage().BookingRestrictionService.service, handlers: bookingRestrictionHandlers({ apply: (i) => queueStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  purchaseServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: bookingRestrictionPackage().BookingRestrictionService.service, handlers: purchaseRestrictionHandlers({ apply: (i) => purchaseStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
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
          SetRestrictedCiHold: (call: grpc.ServerUnaryCall<{ account_id: string; until?: { seconds?: number; nanos?: number } | null; version: number }, unknown>, cb: grpc.sendUnaryData<unknown>) => {
            const until = call.request.until;
            ciHolds.push({ accountId: call.request.account_id, untilMs: Number(until?.seconds ?? 0) * 1000 + Math.floor(Number(until?.nanos ?? 0) / 1e6), version: Number(call.request.version) });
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

describe('R-T34 실제 DB 조립에서 사유 FRAUD 이용 제한의 끝은 조치 요청의 끝이다(transfer-refund §7.4 기간의 상한, openapi restrictionEndsAt)', () => {
  test('R-T34 ① 세부 26 RESTRICT를 요청 + 40일 끝으로 요청·2인 승인하면 DONE이고 booking_restriction.ends_at·CI 보관 until·queue·purchase 사본 끝·화면용 사본 끝이 모두 요청한 끝이다(실행 + 1년이 아니다)', async () => {
    const acc = randomUUID();
    const caseId = randomUUID();
    await new DrizzleInvestigationStore(opsDb).putCase(caseOf(caseId, acc));
    const views = new Views();
    const ops = await boot(views);
    try {
      const out = await restrict(ops, caseId, acc, { at: REQUESTED, execAt: EXEC, endsAt: ENDS });
      expect(out.status).toBe('DONE');
      const [row] = await activeRows(acc);
      expect(row).toMatchObject({ reason_code: 'FRAUD', ends_at: new Date(ENDS) });
      expect(ciHolds.filter((h) => h.accountId === acc).map((h) => h.untilMs)).toEqual([ENDS]);
      expect(await queueStore.read(acc)).toMatchObject({ st: 'ACTIVE', rid: row!.id, untilMs: ENDS });
      expect(purchaseStore.rows.get(acc)).toMatchObject({ st: 'ACTIVE', rid: row!.id, untilMs: ENDS });
      expect(views.sent.filter((v) => v.accountId === acc).map((v) => [v.restrictionId, v.state, v.endsAtMs])).toEqual([[row!.id, 'ACTIVE', ENDS]]);
    } finally {
      await ops.close();
    }
  });

  test('R-T34 ⑥ 세부 27 끝나기 전에 새 RESTRICT(새 요청 + 70일)로 늘리면 2인 승인 뒤 DONE이고 ACTIVE 행의 끝·CI 보관 until·두 사본 끝·화면용 사본 끝이 새로 요청한 끝이다', async () => {
    const acc = randomUUID();
    const caseId = randomUUID();
    await new DrizzleInvestigationStore(opsDb).putCase(caseOf(caseId, acc));
    const views = new Views();
    const ops = await boot(views);
    try {
      expect((await restrict(ops, caseId, acc, { at: REQUESTED, execAt: EXEC, endsAt: ENDS })).status).toBe('DONE');
      const extended = await restrict(ops, caseId, acc, { at: EXTEND_REQUESTED, execAt: EXTEND_EXEC, endsAt: EXTENDED_ENDS });
      expect(extended.status).toBe('DONE');
      const rows = await activeRows(acc);
      expect(rows.map((r) => [r.reason_code, r.ends_at])).toEqual([['FRAUD', new Date(EXTENDED_ENDS)]]);
      expect(ciHolds.filter((h) => h.accountId === acc).map((h) => h.untilMs)).toEqual([ENDS, EXTENDED_ENDS]);
      expect(await queueStore.read(acc)).toMatchObject({ st: 'ACTIVE', rid: rows[0]!.id, untilMs: EXTENDED_ENDS });
      expect(purchaseStore.rows.get(acc)).toMatchObject({ st: 'ACTIVE', rid: rows[0]!.id, untilMs: EXTENDED_ENDS });
      expect(views.sent.filter((v) => v.accountId === acc).at(-1)).toMatchObject({ restrictionId: rows[0]!.id, state: 'ACTIVE', endsAtMs: EXTENDED_ENDS });
    } finally {
      await ops.close();
    }
  });
});
