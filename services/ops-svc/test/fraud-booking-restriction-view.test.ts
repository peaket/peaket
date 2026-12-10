// F-04-15 예매 제한의 화면용 사본(core-svc `sup:rst:{account}`) 시험(동결 로컬, LCH-310).
// 정본: docs/data.md §3 `sup:rst:{account}`, docs/api/proto/peaket/core/v1/core.proto BookingRestrictionViewService,
// docs/features/queue-admission.md §6 '예매 제한 확인'. 집행 사본이 아니라 화면용이라 실패해도 실행은 끝난다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import {
  FraudActions,
  MemoryFraudApprovalStore,
  MemoryInvestigationStore,
  type FraudBookingRestrictionView,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
  type FraudRestrictionRows,
  type FraudRestrictionState,
} from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const CASE = '0194b230-0000-7000-8000-000000000001';
const EVENT = '0194b230-0000-7000-8000-000000000002';
const A1 = '0194b230-0000-7000-8000-000000000011';
const REQUESTER = '0194b230-0000-7000-8000-000000000021';
const APPROVER = '0194b230-0000-7000-8000-000000000022';
const ACTIVE_RESTRICTION = '0194b230-0000-7000-8000-000000000031';
const iso = (ms: number) => new Date(ms).toISOString();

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

class FakeRows implements FraudRestrictionRows {
  readonly calls: { op: string }[] = [];
  constructor(private readonly o: { restrict?: FraudRestrictionState; lift?: FraudRestrictionState; active?: readonly any[] } = {}) {}
  async restrict(i: { version: number }): Promise<FraudRestrictionState> {
    this.calls.push({ op: 'restrict' });
    return this.o.restrict ?? { version: i.version };
  }
  async lift(i: { version: number }): Promise<FraudRestrictionState> {
    this.calls.push({ op: 'lift' });
    return this.o.lift ?? { version: i.version };
  }
  async activeForCase(caseId: string): Promise<readonly any[]> {
    this.calls.push({ op: 'activeForCase' });
    return (this.o.active ?? []).filter((r) => r.caseId === caseId);
  }
}

const harness = async (o: { view?: FraudBookingRestrictionView; rows?: FakeRows; case?: Partial<FraudCaseRecord> } = {}) => {
  const store = new MemoryInvestigationStore();
  const approvals = new MemoryFraudApprovalStore(store);
  const enforcement: { op: string; [k: string]: unknown }[] = [];
  const restrictions = {
    identity: {
      restrict: async (i: Record<string, unknown>) => void enforcement.push({ op: 'identity.restrict', ...i }),
      lift: async (i: Record<string, unknown>) => void enforcement.push({ op: 'identity.lift', ...i }),
    },
    queue: { set: async (i: Record<string, unknown>) => void enforcement.push({ op: 'queue', ...i }) },
    purchase: { set: async (i: Record<string, unknown>) => void enforcement.push({ op: 'purchase', ...i }) },
    activeForCase: async (caseId: string) => (o.rows ? o.rows.activeForCase(caseId) : []),
    ...(o.view ? { view: o.view } : {}),
  };
  const actions = new FraudActions({
    store,
    approvals,
    schedule: { get: async () => undefined },
    restrictions,
    ...(o.rows ? { restrictionRows: o.rows } : {}),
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
  await store.putCase(caseOf(o.case));
  return { actions, approvals, store, enforcement };
};

/** 조치 요청 → 다른 운영자가 요약을 열고 승인. 승인 화면의 상태를 돌려준다. */
const requestAndApprove = async (h: Awaited<ReturnType<typeof harness>>, body: { fraudAction: 'RESTRICT' | 'LIFT_RESTRICTION'; accountIds: string[]; reason: string; restrictionEndsAt?: string }) => {
  const requested = await h.actions.request(
    { accountId: REQUESTER, role: 'cs_lead' },
    CASE,
    { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) },
    body,
  );
  const approvalId = String(requested.approvalId);
  await h.approvals.recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: NOW });
  return h.actions.approve(approvalId, { accountId: APPROVER, sessionId: 'session', role: 'commander' }, 'reauth-token', { reason: '근거' });
};

describe('F-04-15 예매 제한의 화면용 사본', () => {
  test('① ACTIVE는 행에서 읽은 사유·기간·판을 core 사본에 싣고 조치는 Done이다', async () => {
    const viewCalls: any[] = [];
    const row: FraudRestrictionState = { version: 2, reasonCode: 'FRAUD', startsAtMs: NOW - DAY, endsAtMs: NOW + 30 * DAY, appealDueAtMs: NOW + DAY };
    const h = await harness({ rows: new FakeRows({ restrict: row }), view: { set: async (i) => void viewCalls.push(i) } });
    const out = await requestAndApprove(h, { fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) });

    expect(out.status).toBe('DONE');
    const queue = h.enforcement.find((x) => x.op === 'queue')!;
    expect(viewCalls).toEqual([
      {
        accountId: A1,
        restrictionId: queue.restrictionId,
        reasonCode: 'FRAUD',
        state: 'ACTIVE',
        startsAtMs: NOW - DAY,
        endsAtMs: NOW + 30 * DAY,
        appealDueAtMs: NOW + DAY,
        version: 2,
      },
    ]);
    // 집행 사본(queue·purchase)과 화면용 사본이 같은 판을 쓴다.
    expect(h.enforcement.filter((x) => x.op === 'queue' || x.op === 'purchase').map((x) => x.version)).toEqual([2, 2]);
  });

  test('② LIFTED는 풀린 판과 행의 기간을 보낸다', async () => {
    const viewCalls: any[] = [];
    const activeRow = {
      accountId: A1,
      caseId: CASE,
      restrictionId: ACTIVE_RESTRICTION,
      untilMs: NOW + 30 * DAY,
      version: 3,
      reasonCode: 'FRAUD',
      startsAtMs: NOW - 10 * DAY,
      endsAtMs: NOW + 30 * DAY,
      appealDueAtMs: NOW - 9 * DAY,
    };
    const rows = new FakeRows({ active: [activeRow], lift: { version: 4, reasonCode: 'FRAUD', startsAtMs: NOW - 10 * DAY, endsAtMs: NOW + 30 * DAY, appealDueAtMs: NOW - 9 * DAY } });
    const h = await harness({
      rows,
      view: { set: async (i) => void viewCalls.push(i) },
      case: { status: 'OBJECTED', members: [memberOf(A1, { appealResult: 'REJECTED', actionNotifiedAtMs: NOW - 10 * DAY, objectionResult: 'ACCEPTED', objectionDecidedAtMs: NOW - DAY })] },
    });
    const out = await requestAndApprove(h, { fraudAction: 'LIFT_RESTRICTION', accountIds: [A1], reason: '이의 인정' });

    expect(out.status).toBe('DONE');
    expect(viewCalls).toEqual([
      {
        accountId: A1,
        restrictionId: ACTIVE_RESTRICTION,
        reasonCode: 'FRAUD',
        state: 'LIFTED',
        startsAtMs: NOW - 10 * DAY,
        endsAtMs: NOW + 30 * DAY,
        appealDueAtMs: NOW - 9 * DAY,
        version: 4,
      },
    ]);
  });

  test('③ 전송 실패는 경고만 남기고 조치 결과를 바꾸지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const row: FraudRestrictionState = { version: 1, reasonCode: 'FRAUD', startsAtMs: NOW, endsAtMs: NOW + 30 * DAY, appealDueAtMs: NOW + DAY };
    const h = await harness({ rows: new FakeRows({ restrict: row }), view: { set: async () => { throw new Error('core-svc down'); } } });
    const out = await requestAndApprove(h, { fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) });

    expect(out.status).toBe('DONE');
    expect((await h.store.getCase(CASE))!.status).toBe('ACTIONED');
    expect(warn).toHaveBeenCalled();
    const logged = warn.mock.calls.map((c) => String(c[0])).find((m) => m.includes('fraud-restriction-view'));
    expect(logged).toBeDefined();
    expect(JSON.parse(logged!)).toMatchObject({ level: 'warn', kind: 'fraud-restriction-view', state: 'ACTIVE' });
    warn.mockRestore();
  });

  test('④ 화면용 사본 경로가 없으면 보내지 않는다(집행과 조치는 그대로다)', async () => {
    const row: FraudRestrictionState = { version: 1, reasonCode: 'FRAUD', startsAtMs: NOW, endsAtMs: NOW + 30 * DAY, appealDueAtMs: NOW + DAY };
    const h = await harness({ rows: new FakeRows({ restrict: row }) });
    const out = await requestAndApprove(h, { fraudAction: 'RESTRICT', accountIds: [A1], reason: '봇', restrictionEndsAt: iso(NOW + 30 * DAY) });

    expect(out.status).toBe('DONE');
    expect(h.enforcement.map((x) => x.op)).toEqual(['identity.restrict', 'queue', 'purchase']);
  });
});
