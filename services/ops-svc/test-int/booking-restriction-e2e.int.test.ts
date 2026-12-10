// F-06-4 예매 제한 집행 E2E(ops → queue/purchase → 입장 확정, GAT-310, Q-T59·R-T34).
// 실제 gRPC 경계를 쓴다: ops의 GrpcFraudRestrictions가 queue-svc·purchase-svc의 실제 SetBookingRestriction 처리기에 닿고,
// 그 사본을 queue-svc ConfirmAdmission과 purchase-svc bookingRestricted가 집행한다. DB·Valkey 대신 제품 메모리 저장소를 쓴다.
// 사본이 지워지면 10분 다시 보내기 작업(FraudActions.resendRestrictions)이 같은 판으로 다시 세우는 것까지 본다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { fakeClock, startGrpcServer as startPlatformGrpcServer } from '@peaket/platform';
import { identityV1Identity } from '@peaket/contracts/proto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FraudActions, GrpcFraudRestrictions, MemoryFraudApprovalStore, MemoryInvestigationStore, type FraudCaseRecord, type FraudClusterMemberRecord, type FraudRestrictionRows, type FraudRestrictionState } from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';
import { bookingRestrictionHandlers, MemoryBookingRestrictions as QueueRestrictions } from '../../queue-svc/src/modules/admission/index.js';
import { queuePackage } from '../../queue-svc/src/grpc-package.js';
import { ConfirmAdmission } from '../../queue-svc/src/modules/admission/application/confirm-admission.js';
import { MemoryAdmissionStore } from '../../queue-svc/src/modules/admission/adapters/memory-admission-store.js';
import { MemoryEventSchedules } from '../../queue-svc/src/modules/entry/adapters/memory-entry-store.js';
import { recordingSignals, signer } from '../../queue-svc/test/admission-cases.js';
import { DEVICE, JNY, openSchedule, tokens } from '../../queue-svc/test/support.js';
import { bookingRestrictionHandlers as purchaseRestrictionHandlers, bookingRestrictionPackage, MemoryBookingRestrictions as PurchaseRestrictions } from '../../purchase-svc/src/modules/booking/index.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKEN = 'f064-internal-token';
const CASE = '0194b230-0000-7000-8000-000000000001';
const EVENT = '0194b230-0000-7000-8000-000000000002';
const A1 = '0194b230-0000-7000-8000-000000000011';
const B1 = '0194b230-0000-7000-8000-000000000012';
const REQUESTER = '0194b230-0000-7000-8000-000000000021';
const APPROVER = '0194b230-0000-7000-8000-000000000022';
const iso = (ms: number) => new Date(ms).toISOString();
/** purchase-svc create-order.ts의 같은 판정(ACTIVE이고 끝 시각 전이면 403 booking-restricted) */
const purchaseBlocked = (r: { st?: string; untilMs?: number } | undefined, nowMs: number) => r?.st === 'ACTIVE' && (r.untilMs === undefined || nowMs < r.untilMs);

const memberOf = (accountId: string, o: Record<string, unknown> = {}): FraudClusterMemberRecord =>
  ({
    accountId,
    ticketCount: 1,
    signals: ['LINK_GRAPH'],
    addedBy: 'SYSTEM',
    removedAtMs: null,
    appealResult: 'NOT_REQUESTED',
    appealDueAtMs: null,
    lockExpiresAtMs: null,
    objectionResult: 'NONE',
    ...o,
  }) as FraudClusterMemberRecord;

const caseOf = (o: Partial<FraudCaseRecord> = {}): FraudCaseRecord =>
  ({
    caseId: CASE,
    eventId: EVENT,
    clusterId: randomUUID(),
    status: 'APPEAL_PENDING',
    reasonCategory: 'MACRO_BOT',
    assigneeId: REQUESTER,
    cancelDeadlineAtMs: NOW + 10 * DAY,
    appealDueAtMs: NOW - HOUR,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: NOW - DAY,
    closedAtMs: null,
    members: [memberOf(A1, { appealResult: 'REJECTED', appealDueAtMs: NOW - HOUR })],
    events: [{ seq: 1, kind: 'CREATED', actorId: REQUESTER, note: null, detail: null, occurredAtMs: NOW - DAY }],
    ...o,
  }) as FraudCaseRecord;

/** booking_restriction 행 대역. 판은 계정마다 오르고, listActive는 다시 보내기 작업에 쓴다. */
class Rows implements FraudRestrictionRows {
  readonly rows = new Map<string, ReturnType<typeof this.rowOf>>();
  rowOf(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number }) {
    return { accountId: i.accountId, caseId: i.caseId, restrictionId: i.restrictionId, version: i.version, untilMs: i.untilMs } as FraudRestrictionState & { accountId: string; caseId: string; restrictionId: string; untilMs: number };
  }
  async restrict(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number }): Promise<FraudRestrictionState> {
    const r = this.rowOf(i);
    this.rows.set(i.accountId, r);
    return r;
  }
  async lift(i: { accountId: string; caseId: string; restrictionId: string; version: number; actedBy: string }): Promise<FraudRestrictionState> {
    this.rows.delete(i.accountId);
    return { version: i.version };
  }
  async activeForCase(caseId: string) {
    return [...this.rows.values()].filter((r) => r.caseId === caseId);
  }
  async listActive() {
    return [...this.rows.values()];
  }
}

let queueStore: QueueRestrictions;
let purchaseStore: PurchaseRestrictions;
let rows: Rows;
let queueServer: Awaited<ReturnType<typeof startPlatformGrpcServer>>;
let purchaseServer: Awaited<ReturnType<typeof startPlatformGrpcServer>>;
let identityServer: Awaited<ReturnType<typeof startPlatformGrpcServer>>;
let restrictions: GrpcFraudRestrictions;
let actions: FraudActions;
let approvals: MemoryFraudApprovalStore;
let store: MemoryInvestigationStore;
let admission: MemoryAdmissionStore;
let schedules: MemoryEventSchedules;
let confirmAdmission: ConfirmAdmission;
let clock: ReturnType<typeof fakeClock>;

const confirm = (accountId: string) =>
  confirmAdmission.run({ accountId, pid: `pid-${accountId.slice(-12)}`, sessionId: 'sess-1', eventId: EVENT, body: { queueTicket: tokens.ticket({ e: EVENT, a: accountId, d: DEVICE, s: 3, g: 1, seg: 0, rq: randomUUID(), jny: JNY }) } });

const requestAction = async (body: { fraudAction: 'RESTRICT' | 'LIFT_RESTRICTION'; accountIds: string[]; reason: string; restrictionEndsAt?: string }) => {
  const requested = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, CASE, { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, body);
  return String(requested.approvalId);
};

const approveAction = async (approvalId: string, role: 'commander' | 'cs_lead' = 'commander') => {
  await approvals.recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: NOW });
  return actions.approve(approvalId, { accountId: APPROVER, sessionId: 'session', role }, 'reauth-token', { reason: '근거' });
};

const approves = async (body: { fraudAction: 'RESTRICT' | 'LIFT_RESTRICTION'; accountIds: string[]; reason: string; restrictionEndsAt?: string }) => approveAction(await requestAction(body));

beforeAll(async () => {
  queueStore = new QueueRestrictions();
  purchaseStore = new PurchaseRestrictions();
  rows = new Rows();
  queueServer = await startPlatformGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    services: [{ definition: queuePackage().BookingRestrictionService.service, handlers: bookingRestrictionHandlers({ apply: (i) => queueStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  purchaseServer = await startPlatformGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    services: [{ definition: bookingRestrictionPackage().BookingRestrictionService.service, handlers: purchaseRestrictionHandlers({ apply: (i) => purchaseStore.apply(i) }, () => undefined, { internalToken: TOKEN }) }],
  });
  const identityPkg = (grpc.loadPackageDefinition(protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true })) as unknown as { peaket: { identity: { v1: { RestrictedCiHoldService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1;
  identityServer = await startPlatformGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    services: [
      {
        definition: identityPkg.RestrictedCiHoldService.service,
        handlers: { SetRestrictedCiHold: (_call: grpc.ServerUnaryCall<unknown, unknown>, cb: grpc.sendUnaryData<unknown>) => cb(null, { result: 'RESTRICTED_CI_HOLD_RESULT_OK' }) },
      },
    ],
  });
  restrictions = new GrpcFraudRestrictions({
    identityAddress: `127.0.0.1:${identityServer.port}`,
    queueAddress: `127.0.0.1:${queueServer.port}`,
    purchaseAddress: `127.0.0.1:${purchaseServer.port}`,
    token: TOKEN,
    rows,
  });
  store = new MemoryInvestigationStore();
  approvals = new MemoryFraudApprovalStore(store);
  await store.putCase(caseOf());
  actions = new FraudActions({
    store,
    approvals,
    schedule: { get: async () => undefined },
    restrictions: {
      identity: restrictions.identity,
      queue: restrictions.queue,
      purchase: restrictions.purchase,
      activeForCase: (caseId) => rows.activeForCase(caseId),
    },
    restrictionRows: rows,
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    labels: { apply: async () => undefined },
    notifier: {
      holderNotice: async () => undefined,
      actionNotice: async () => undefined,
      holderResult: async () => undefined,
      objectionDecided: async () => undefined,
      restrictionLifted: async () => undefined,
      transferLockReleased: async () => undefined,
      deadlineNotice: async () => undefined,
    },
    approverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
    reauth: { verify: async () => ({ accountId: APPROVER, factors: ['TOTP'] }) },
    calendar: new WeekendHolidayCalendar(),
    now: () => NOW,
  });
  clock = fakeClock({ now: NOW });
  admission = new MemoryAdmissionStore(clock);
  schedules = new MemoryEventSchedules();
  await schedules.set(EVENT, openSchedule(NOW));
  admission.db.ev(EVENT).set('serving', 5);
  admission.db.servingLog(EVENT).set(String(Math.floor((NOW - 60_000) / 1000)), 5);
  confirmAdmission = new ConfirmAdmission(admission, schedules, tokens, signer, recordingSignals(), clock, undefined, undefined, queueStore);
});

afterAll(async () => {
  restrictions?.close();
  await Promise.all([queueServer?.close(), purchaseServer?.close(), identityServer?.close()]);
});

describe('F-06-4 예매 제한 집행 E2E', () => {
  test('R-T34 ① ② Q-T59 ①③ ops RESTRICT 승인은 queue·purchase 사본을 세우고 입장 확정·주문을 막는다', async () => {
    const out = await approves({ fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) });
    expect(out.status).toBe('DONE');
    const q = await queueStore.read(A1);
    const p = await purchaseStore.read(A1);
    expect(q).toMatchObject({ st: 'ACTIVE', untilMs: NOW + 30 * DAY });
    expect(p).toMatchObject({ st: 'ACTIVE' });
    expect(purchaseBlocked(p, NOW)).toBe(true);
    await expect(confirm(A1)).rejects.toMatchObject({ code: 'BOOKING_RESTRICTED' });
    // 관계없는 계정은 그대로 입장한다
    expect((await confirm(B1)).status).toBe('ADMITTED');
  });

  test('Q-T59 ⑤ 사본을 지운 뒤 다시 보내기 작업이 같은 판으로 다시 세우고, 그 뒤 입장 확정은 403이다', async () => {
    // 첫 시험이 세운 ACTIVE 사본을 지운다(장애 전환 흉내)
    queueStore.rows.delete(A1);
    purchaseStore.rows.delete(A1);
    expect(await queueStore.read(A1)).toBeUndefined();
    expect(await actions.resendRestrictions(NOW)).toEqual({ resent: 1, failed: 0 });
    expect(await queueStore.read(A1)).toMatchObject({ st: 'ACTIVE' });
    expect(await purchaseStore.read(A1)).toMatchObject({ st: 'ACTIVE' });
    await expect(confirm(A1)).rejects.toMatchObject({ code: 'BOOKING_RESTRICTED' });
  });

  test('R-T34 ②③④ Q-T59 ③ cs_lead 혼자 풀기는 403이고, 풀기 승인 대기 중에는 계속 막히며 승인 뒤 두 곳에서 풀려 입장한다', async () => {
    // 사건을 OBJECTED로 옮기고 이의를 인정한 뒤 풀기 요청을 만든다(도메인 규칙)
    const c = await store.getCase(CASE);
    await store.updateCase(
      { ...c!, status: 'OBJECTED', version: c!.version + 1, members: c!.members.map((m) => ({ ...m, actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: NOW - DAY })) },
      c!.version,
      [],
      {},
    );
    const approvalId = await requestAction({ fraudAction: 'LIFT_RESTRICTION', accountIds: [A1], reason: '이의 인정' });
    // ③ 풀기 승인이 대기 중이면 제한이 그대로다
    await expect(confirm(A1)).rejects.toMatchObject({ code: 'BOOKING_RESTRICTED' });
    // ② cs_lead 혼자 풀기는 403이고 상태·사본이 그대로다
    await expect(approveAction(approvalId, 'cs_lead')).rejects.toMatchObject({ status: 403 });
    expect(await queueStore.read(A1)).toMatchObject({ st: 'ACTIVE' });
    // ④ commander 승인 뒤 두 곳에서 풀린다
    expect(await approveAction(approvalId, 'commander')).toMatchObject({ status: 'DONE' });
    expect(await queueStore.read(A1)).toMatchObject({ st: 'LIFTED' });
    expect(await purchaseStore.read(A1)).toMatchObject({ st: 'LIFTED' });
    expect(purchaseBlocked(await purchaseStore.read(A1), NOW)).toBe(false);
    expect((await confirm(A1)).status).toBe('ADMITTED');
  });
});
