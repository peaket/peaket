// 같은 계정에 사유 ABUSE(사람 확인 남용 제한)와 사유 FRAUD(부정 예매 이용 제한)가 겹칠 때 집행 사본이 약해지지 않는지 보는 시험
// (F-06-4 구현 리뷰 IR-02, 보안: 집행 약화. GAT-310, R-T13 ②⑤, R-T34 ⑤, Q-T59 ⑤).
// 정본: ADR-0422 결정 7(겹친 제한의 계정 사본: 판은 계정 안에서 한 줄로 올리고 풀기도 계정 최대 판 + 1, 사본·화면용 사본은 그 계정의 끝나지 않은 ACTIVE 제한 가운데
// 끝이 가장 늦은 하나(같으면 FRAUD, 그다음 판이 큰 것)를 방금 쓴 행의 판으로 싣고, 없으면 방금 쓴 행의 LIFTED. 10분 다시 세우기·T16 다시 넣기는 효력 제한을 계정 최대 판으로
// 올리지 않고 넣는다. restrictAbuse는 같은 계정 잠금 안에서 끝나지 않은 ACTIVE 행이 있으면 쓰지 않는다), ADR-0422 결정 4(그새 생긴 ACTIVE 제한이 있으면 새 제한 없이
// DONE·같은 메모), queue-admission §6 '상태를 두는 곳'(정본은 ops DB booking_restriction, 받는 쪽 사본은 계정 단위이고 판이 지금 값보다 클 때만 쓴다),
// transfer-refund §11 R-T13 ②(cs_lead가 걸면 예매가 막힌다)·⑤(소명을 받아들이면 그 제한이 풀린다)·R-T34 ⑤(다시 실행), 계획 '### IR-02 계정 사본 규칙'.
// 실제 FraudActions·AbuseRestrictions·RestrictionDispatch·CS 처리함(csCaseKit)을 같은 메모리 저장소(MemoryFraudRestrictions, DB 조립과 같이 보낼 사본을 쓴다)로 묶는다.
// queue·purchase·identity·화면용 사본(core)은 다른 서비스 경계라 같은 포트를 구현한 대역이다(받는 쪽 대역은 정본대로 판이 클 때만 쓴다).
// 같은 흐름의 PostgreSQL 판(실제 queue·purchase SetBookingRestriction 처리기)은 test-int/restriction-reason-overlap.int.test.ts가 본다.
// 시각: 남용 표시 금 2026-12-04 10:00 KST, cs_lead 확인 11:00(남용 제한 끝 = + 30일 [가정], 소명 기한 = + 3일 [가정]). 시험 달력은 월 2026-12-07을 공휴일로 둔다.
// 사유 FRAUD 제한은 끝을 요청 + 60일로 둬 남용 제한(30일)보다 길다(세부 9·25는 끝이 이른 FRAUD, 세부 10은 끝이 같은 FRAUD).
// 판: 새 계정이라 남용 제한 1 → FRAUD 2 → 풀기 3이다(풀기도 계정 최대 판 + 1).
// 시험 리뷰 TR-14~17 뒤 보탬(ADR-0422 결정 7 '잠금 열쇠'·끝 경계, 계획 12719db66): 세부 13은 메모리 저장소의 계정 잠금(holdAccountLock)을 쥔 채 그 계정 쓰기가
// 끝나지 않음을 본다(고정 대기 없음: 다른 계정 쓰기가 끝난 것과 매크로 작업 한 번을 조건으로 삼는다). 세부 15·16은 끝 − 1ms·정각, 세부 17은 끝난 ACTIVE 행 위의 걸기,
// 세부 9의 identity 판(TR-16), 세부 2·19의 남용 소명 인정 경로 화면용 사본(TR-17).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { MemoryCsCaseStore, csCaseKit, parseHolidayCalendar } from '../src/modules/cases/index.js';
import {
  AbuseRestrictions,
  FraudActions,
  MemoryBookingRestrictionApprovals,
  MemoryFraudApprovalStore,
  MemoryFraudRestrictions,
  MemoryInvestigationStore,
  RestrictionDispatch,
  type FraudBookingRestrictionView,
  type FraudCaseRecord,
  type FraudIdentityHold,
  type FraudRestrictionCopies,
} from '../src/modules/investigations/index.js';
import { caseRequest } from './cs-support.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 남용 표시: 금 10:00 KST */
const FLAGGED = kst('2026-12-04T10:00:00');
/** cs_lead 확인(남용 제한 실행): 금 11:00 KST */
const CONFIRMED = kst('2026-12-04T11:00:00');
/** 남용 제한 끝: 실행 + 30일 [가정](ADR-0422 결정 4) */
const ABUSE_ENDS = CONFIRMED + 30 * DAY;
/** 남용 제한 소명 기한: 실행 + 3일 [가정] */
const APPEAL_DUE = CONFIRMED + 3 * DAY;
/** 사유 FRAUD 조치 요청·승인(남용 제한 뒤) */
const FRAUD_REQ = CONFIRMED + HOUR;
const FRAUD_EXEC = CONFIRMED + 2 * HOUR;
/** 사유 FRAUD 제한 끝: 요청 + 60일(남용 제한보다 길다) */
const FRAUD_ENDS = FRAUD_REQ + 60 * DAY;
/** 남용 제한보다 끝이 이른 FRAUD 제한의 끝: 요청 + 10일 */
const FRAUD_SHORT_ENDS = FRAUD_REQ + 10 * DAY;
/** FRAUD 승인의 처리 기한: 실행 + 1영업일(토·일·월 공휴일을 넘긴 화 13:00 KST) */
const FRAUD_DUE = kst('2026-12-08T13:00:00');
/** 사유 FRAUD 풀기(이의 인정) 요청·승인 */
const LIFT_REQ = CONFIRMED + DAY;
const LIFT_EXEC = LIFT_REQ + HOUR;
/** 남용 제한 소명(기한 실행 + 3일 안)과 cs_lead의 소명 인정 */
const APPEAL_AT = CONFIRMED + 3 * HOUR;
const APPEAL_ACCEPTED = APPEAL_AT + HOUR;
/** 작업 워커 한 바퀴(10초 [가정])와 10분 [가정] 다시 세우기 */
const TICK = 10 * SEC;
const REARM = 10 * MIN;
const HOLIDAYS = ['2026-12-07'];
const UNAVAILABLE = 14;
/** 이미 제한 중인 계정의 남용 표시를 시스템이 닫을 때의 결과 메모(ADR-0422 결정 4) */
const ALREADY_RESTRICTED_NOTE = '이미 예매 제한 중이라 확인 요청을 만들지 않음';

const REQUESTER = '0194b250-0000-7000-8000-000000000121';
const APPROVER = '0194b250-0000-7000-8000-000000000122';
const CS_LEAD = '0194b250-0000-7000-8000-000000000123';
const LEAD = { accountId: CS_LEAD, sessionId: 'lead-session', role: 'cs_lead' };
const iso = (ms: number) => new Date(ms).toISOString();
const grpcError = (code: number) => Object.assign(new Error(`grpc ${code}`), { code });

type Copy = { accountId: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number };

/** 받는 쪽 사본(q:rst·s:rst) 대역: 판이 지금 값보다 클 때만 바꾼다(queue-admission §6, queue·purchase SetBookingRestriction 규칙) */
class CopyReceiver implements FraudRestrictionCopies {
  readonly copies = new Map<string, Copy>();
  fail: number[] = [];
  /** 켜면 부를 때마다 UNAVAILABLE(서비스가 내려간 상태) */
  down = false;
  async set(i: { accountId: string; caseId?: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number }): Promise<void> {
    if (this.down) throw grpcError(UNAVAILABLE);
    const code = this.fail.shift();
    if (code !== undefined) throw grpcError(code);
    const cur = this.copies.get(i.accountId);
    if (!cur || cur.version < i.version) this.copies.set(i.accountId, { accountId: i.accountId, restrictionId: i.restrictionId, state: i.state, version: i.version, untilMs: i.untilMs });
  }
}

/** identity-svc SetRestrictedCiHold 대역: 받은 계정·판을 남긴다(identity는 판 비교로 늦게 온 호출을 거른다) */
class IdentityHold implements FraudIdentityHold {
  readonly calls: string[] = [];
  async restrict(i: { accountId: string; version: number }): Promise<void> {
    this.calls.push(`RESTRICT:${i.accountId}:${i.version}`);
  }
  async lift(i: { accountId: string; version: number }): Promise<void> {
    this.calls.push(`LIFT:${i.accountId}:${i.version}`);
  }
}

type ViewSent = Parameters<FraudBookingRestrictionView['set']>[0];
/** core 화면용 사본(SetBookingRestrictionView) 대역: 받은 차례대로 남긴다 */
class Views implements FraudBookingRestrictionView {
  readonly sent: ViewSent[] = [];
  async set(i: ViewSent): Promise<void> {
    this.sent.push(i);
  }
}

/**
 * 실제 메모리 저장소에 '남용 제한을 쓰기 직전에 그 계정에 다른 제한이 커밋되는 순간'만 끼운다(IR-02 ③의 경합 흉내).
 * 걸어 둔 일은 다음 restrictAbuse 한 번 앞에서 한 번만 돈다. 나머지는 실제 메모리 저장소 그대로다
 */
class RacingRows extends MemoryFraudRestrictions {
  beforeAbuseWrite: (() => Promise<void>) | undefined;
  override async restrictAbuse(i: Parameters<MemoryFraudRestrictions['restrictAbuse']>[0]) {
    const hook = this.beforeAbuseWrite;
    this.beforeAbuseWrite = undefined;
    if (hook) await hook();
    return super.restrictAbuse(i);
  }
}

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

const harness = () => {
  let now = FLAGGED;
  const clock = { now: () => now, set: (t: number) => void (now = t) };
  const calendar = parseHolidayCalendar(JSON.stringify(HOLIDAYS));
  const store = new MemoryInvestigationStore();
  const fraudApprovals = new MemoryFraudApprovalStore(store);
  const rows = new RacingRows(() => now);
  const queue = new CopyReceiver();
  const purchase = new CopyReceiver();
  const identity = new IdentityHold();
  const views = new Views();
  const cases = csCaseKit({ store: new MemoryCsCaseStore(new MemoryAuditChain()), alerts: new MemoryOpsAlertStore(), calendar });
  // DB 조립과 같이 두 갈래(FRAUD·ABUSE)가 한 행 저장소·한 보낼 사본을 함께 쓴다(app.module restrictionWiringOf)
  const dispatch = new RestrictionDispatch({ store: rows, copies: { queue, purchase } });
  const abuse = new AbuseRestrictions({
    approvals: new MemoryBookingRestrictionApprovals(),
    rows,
    restrictionDispatch: dispatch,
    copies: { queue, purchase, view: views },
    cases: {
      find: (caseId) => cases.store.find(caseId),
      findOpen: (kind, targetRef) => cases.store.findOpen(kind, targetRef),
      resolveAsSystem: (caseId, note, nowMs) => cases.system.resolveAsSystem(caseId, note, nowMs),
    },
    appealAccounts: cases.store,
    reauth: { verify: async () => ({ accountId: CS_LEAD, factors: ['password', 'totp'] }) },
    failureCases: cases.approvalFailures,
    calendar,
    now: () => now,
  });
  cases.receive.onReceived('ABUSE_FLAG', (c, nowMs) => abuse.flagReceived(c, nowMs));
  const actions = new FraudActions({
    store,
    approvals: fraudApprovals,
    schedule: { get: async () => undefined },
    restrictions: { identity, queue, purchase, view: views, activeForCase: (caseId) => rows.activeForCase(caseId) },
    restrictionRows: rows,
    restrictionDispatch: dispatch,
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
    calendar,
    failureCases: cases.approvalFailures,
    abuse,
    now: () => now,
  });

  const restrictionApprovals = async (targetRef: string) =>
    (await abuse.list({ limit: 100 }, LEAD)).items.filter((i) => i.targetRef === targetRef).map((i) => ({ approvalId: String(i.approvalId), reasonCode: i.reasonCode, status: i.status }));
  /** purchase-svc가 보내는 남용 표시 건(at, 기본 FLAGGED) → 확인 승인 업무 하나. 건 ID와 그 승인 ID */
  const flag = async (accountId: string, at = FLAGGED) => {
    clock.set(at);
    const r = await cases.receive.handle(caseRequest('ABUSE_FLAG', { sourceId: accountId, category: 'CANCEL_COUNT', createdAt: iso(at) }), at);
    expect(r.accepted).toBe(true);
    const caseId = r.case!.caseId;
    const pending = await restrictionApprovals(caseId);
    expect(pending.map((a) => [a.reasonCode, a.status])).toEqual([['ABUSE_FLAG', 'PENDING_APPROVAL']]);
    return { caseId, approvalId: pending[0]!.approvalId };
  };
  /** 표시 → cs_lead 확인(CONFIRMED)까지 하고 남용 제한 ID를 돌려준다(두 곳 반영, DONE, 판 1) */
  const confirmAbuse = async (accountId: string) => {
    const { approvalId } = await flag(accountId);
    clock.set(CONFIRMED);
    expect((await abuse.approve(approvalId, LEAD, 'reauth-token', '남용 기준 확인', undefined)).status).toBe('DONE');
    const abuseRow = (await rows.activeOfAccount(accountId, CONFIRMED)).find((r) => r.reasonCode === 'ABUSE');
    expect(abuseRow).toMatchObject({ status: 'ACTIVE', untilMs: ABUSE_ENDS, version: 1 });
    expect(queue.copies.get(accountId)).toEqual({ accountId, restrictionId: abuseRow!.restrictionId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 1 });
    expect(purchase.copies.get(accountId)).toEqual(queue.copies.get(accountId));
    return abuseRow!.restrictionId;
  };
  /** 사유 FRAUD 사건을 넣고 RESTRICT(끝 endsAt)를 요청한다. 승인은 따로 한다 */
  const requestFraudRestrict = async (accountId: string, at = FRAUD_REQ, endsAt = FRAUD_ENDS) => {
    const caseId = randomUUID();
    await store.putCase(fraudCaseOf(caseId, accountId, at));
    clock.set(at);
    const out = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, {
      fraudAction: 'RESTRICT',
      accountIds: [accountId],
      reason: '봇',
      restrictionEndsAt: iso(endsAt),
    });
    return { caseId, approvalId: String(out.approvalId) };
  };
  const approveFraud = async (approvalId: string) => {
    await fraudApprovals.recordSummaryView({ approvalId, adminAccountId: APPROVER, nowMs: now });
    return actions.approve(approvalId, { accountId: APPROVER, sessionId: 'commander-session', role: 'commander' }, 'reauth-token', { reason: '근거' });
  };
  /** 사유 FRAUD 제한을 건다(FRAUD_EXEC에 승인). 사건 ID·승인 ID·결과 상태·그 제한 ID */
  const fraudRestrict = async (accountId: string, o: { purchaseFailsOnce?: boolean; purchaseDown?: boolean; endsAt?: number } = {}) => {
    const endsAt = o.endsAt ?? FRAUD_ENDS;
    const { caseId, approvalId } = await requestFraudRestrict(accountId, FRAUD_REQ, endsAt);
    clock.set(FRAUD_EXEC);
    if (o.purchaseFailsOnce) purchase.fail = [UNAVAILABLE];
    if (o.purchaseDown) purchase.down = true;
    const out = await approveFraud(approvalId);
    const [row] = await rows.activeForCase(caseId);
    expect(row).toMatchObject({ accountId, untilMs: endsAt });
    return { caseId, approvalId, status: out.status, restrictionId: row!.restrictionId };
  };
  /** 사유 FRAUD 제한을 이의 인정으로 푼다(사건을 OBJECTED·인정으로 옮긴 뒤 LIFT_RESTRICTION을 liftAt − 1시간에 요청·liftAt에 승인, 기본 LIFT_EXEC) */
  const fraudLift = async (accountId: string, caseId: string, liftAt = LIFT_EXEC) => {
    const liftReq = liftAt - HOUR;
    clock.set(liftReq);
    const c = (await store.getCase(caseId))!;
    await store.updateCase(
      { ...c, status: 'OBJECTED', version: c.version + 1, members: c.members.map((m) => ({ ...m, actionNotifiedAtMs: liftReq - 10 * DAY, objectionResult: 'ACCEPTED' as const, objectionDecidedAtMs: liftReq - HOUR })) },
      c.version,
      [],
      {},
    );
    const out = await actions.request({ accountId: REQUESTER, role: 'cs_lead' }, caseId, { accountRef: REQUESTER, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, {
      fraudAction: 'LIFT_RESTRICTION',
      accountIds: [accountId],
      reason: '이의 인정',
    });
    clock.set(liftAt);
    await approveFraud(String(out.approvalId));
    return String(out.approvalId);
  };
  /** 남용 제한 소명(APPEAL_AT, 기한 안)과 cs_lead의 소명 인정(APPEAL_ACCEPTED). 풀기 승인 ID */
  const acceptAppeal = async (accountId: string, abuseRestrictionId: string) => {
    clock.set(APPEAL_AT);
    const appealId = randomUUID();
    expect(await actions.receiveRestrictionAppeal(abuseRestrictionId, { appealId, accountId, submittedAt: iso(APPEAL_AT) })).toEqual({ result: 'SUBMITTED' });
    const [lift] = await restrictionApprovals(appealId);
    expect(lift).toMatchObject({ reasonCode: 'APPEAL', status: 'PENDING_APPROVAL' });
    clock.set(APPEAL_ACCEPTED);
    await abuse.approve(lift!.approvalId, LEAD, 'reauth-token', '소명 인정', undefined);
    return lift!.approvalId;
  };
  /** 작업 워커 한 바퀴(RestrictionDispatchJob: 보낼 사본 한 바퀴 뒤 기다리는 승인 마무리) */
  const tick = async (t: number) => {
    clock.set(t);
    await actions.dispatchRestrictions(t);
    await actions.settleRestrictionExecutions(t);
  };
  /** 10분 [가정] 다시 세우기(Q-T59 ⑤, ADR-0415 결정 1·ADR-0422 결정 7) */
  const rearm = async (t: number) => {
    clock.set(t);
    await actions.resendRestrictions(t);
  };
  const activeOf = async (accountId: string) => (await rows.activeOfAccount(accountId, now)).map((r) => [r.restrictionId, r.reasonCode, r.untilMs]);
  /** 제한 행 하나의 상태·판(ops DB 정본) */
  const rowOf = async (restrictionId: string) => {
    const r = await rows.restrictionOf(restrictionId);
    return r && { status: r.status, version: r.version };
  };
  const abuseCaseNotes = async () => (await cases.store.list({ statuses: ['OPEN', 'IN_PROGRESS', 'RESOLVED'], kinds: ['ABUSE_FLAG'], limit: 50 })).map((c) => [c.status, c.resultNote]);
  return {
    clock,
    rows,
    queue,
    purchase,
    identity,
    views,
    fraudApprovals,
    abuse,
    actions,
    flag,
    confirmAbuse,
    requestFraudRestrict,
    approveFraud,
    fraudRestrict,
    fraudLift,
    acceptAppeal,
    restrictionApprovals,
    tick,
    rearm,
    activeOf,
    rowOf,
    abuseCaseNotes,
  };
};

describe('IR-02 같은 계정에 사유 ABUSE·FRAUD 제한이 겹쳐도 집행 사본이 약해지지 않는다(ADR-0422 결정 4·7, queue-admission §6)', () => {
  test('R-T13 ② 세부 1 Q-T59 ⑤ IR-02 ① 남용 제한(ACTIVE, 판 1) 위에 FRAUD 제한(판 2)을 걸었다가 풀면(판 3), 남은 남용 제한이 두 받는 곳 사본에 ACTIVE(끝 = 확인 + 30일 그대로)·판 3으로 서고 10분 다시 세우기 뒤에도 판 3 그대로다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc);
    expect(fraud.status).toBe('DONE');
    // 더 긴 FRAUD 제한이 사본에 선다(판 2)
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 2 });

    const liftId = await h.fraudLift(acc, fraud.caseId);
    await h.tick(LIFT_EXEC + TICK);
    // ops DB(정본)에는 사람이 확인한 남용 제한만 ACTIVE로 남는다. 풀기 판 = 계정 최대 판 + 1 = 3, 남은 남용 행은 판 1 그대로
    expect(await h.activeOf(acc)).toEqual([[abuseId, 'ABUSE', ABUSE_ENDS]]);
    expect([await h.rowOf(fraud.restrictionId), await h.rowOf(abuseId)]).toEqual([
      { status: 'LIFTED', version: 3 },
      { status: 'ACTIVE', version: 1 },
    ]);
    // FRAUD 풀기는 두 곳 반영 뒤 끝난다(R-T34 ④)
    expect((await h.fraudApprovals.get(liftId))?.status).toBe('DONE');
    // 받는 쪽 사본도 정본과 같아야 한다: 풀린 FRAUD(LIFTED)가 아니라 남은 남용 제한이 방금 푼 행의 판(3 > 남은 행의 판 1)으로 ACTIVE다
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 3 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));

    // 10분 다시 세우기도 끝나지 않은 ACTIVE 제한(남용)을 계정 최대 판(올리지 않음)으로 사본에 둔다
    await h.rearm(LIFT_EXEC + REARM);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 3 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
    expect((await h.rows.dispatchRowsOf(acc)).map((r) => [r.target, r.restrictionId, r.restrictionState, r.version])).toEqual([
      ['QUEUE', abuseId, 'ACTIVE', 3],
      ['PURCHASE', abuseId, 'ACTIVE', 3],
    ]);
  });

  test('R-T13 ⑤ 세부 2 IR-02 ② 두 곳에 반영된 FRAUD 제한(판 2, 남용 제한 뒤에 건 것) 위에서 남용 제한 소명을 받아들이면 남용 제한만 풀리고(판 3 = 계정 최대 + 1) 두 받는 곳 사본은 FRAUD ACTIVE(끝 그대로)·판 3이다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc);
    expect(fraud.status).toBe('DONE');
    // FRAUD를 건 뒤의 화면용 사본(FRAUD 행의 값·판 2)
    const fraudView = h.views.sent.at(-1)!;
    expect(fraudView).toMatchObject({ accountId: acc, restrictionId: fraud.restrictionId, reasonCode: 'FRAUD', state: 'ACTIVE', endsAtMs: FRAUD_ENDS, version: 2 });

    const liftId = await h.acceptAppeal(acc, abuseId);
    await h.tick(APPEAL_ACCEPTED + TICK);
    expect((await h.abuse.get(liftId, LEAD)).status).toBe('DONE');
    expect(await h.activeOf(acc)).toEqual([[fraud.restrictionId, 'FRAUD', FRAUD_ENDS]]);
    // 풀기 판은 행 판 + 1(2)이 아니라 계정 최대 판 + 1(3)이다
    expect([await h.rowOf(abuseId), await h.rowOf(fraud.restrictionId)]).toEqual([
      { status: 'LIFTED', version: 3 },
      { status: 'ACTIVE', version: 2 },
    ]);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 3 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
    // TR-17: 남용 소명 인정(AbuseRestrictions의 풀기) 경로의 화면용 사본도 효력 제한(남은 FRAUD, 그 행의 값)·판 3이다(ADR-0422 결정 7 '화면용 사본')
    expect(h.views.sent.at(-1)).toEqual({ ...fraudView, version: 3 });

    await h.rearm(APPEAL_ACCEPTED + REARM);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 3 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ⑤ 세부 3 IR-02 ② FRAUD 제한(판 2)이 purchase에 아직 반영되지 않은(EXECUTING) 사이 남용 제한 소명을 받아들여도, 두 받는 곳 사본은 FRAUD ACTIVE(끝 그대로)·판 3이고 10분 다시 세우기 뒤에도 그대로다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    // purchase가 한 번 실패해 FRAUD 승인은 두 곳 반영을 기다린다(ADR-0422 결정 1): queue는 FRAUD, purchase는 아직 남용 제한 사본
    const fraud = await h.fraudRestrict(acc, { purchaseFailsOnce: true });
    expect(fraud.status).toBe('EXECUTING');
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 1 });

    await h.acceptAppeal(acc, abuseId);
    // 소명을 받아들인 직후에도 purchase 사본이 풀린(LIFTED) 상태가 되면 안 된다: 계정에는 아직 FRAUD 제한이 ACTIVE다
    expect(h.purchase.copies.get(acc)?.state).toBe('ACTIVE');
    await h.tick(APPEAL_ACCEPTED + TICK);
    expect(await h.activeOf(acc)).toEqual([[fraud.restrictionId, 'FRAUD', FRAUD_ENDS]]);
    expect(await h.rowOf(abuseId)).toEqual({ status: 'LIFTED', version: 3 });
    expect((await h.fraudApprovals.get(fraud.approvalId))?.status).toBe('DONE');
    expect(h.purchase.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 3 });
    expect(h.queue.copies.get(acc)).toEqual(h.purchase.copies.get(acc));

    await h.rearm(APPEAL_ACCEPTED + REARM);
    expect(h.purchase.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 3 });
    expect(h.queue.copies.get(acc)).toEqual(h.purchase.copies.get(acc));
  });

  test('R-T13 ② 세부 4 IR-02 ③ 확인 실행의 활성 검사 뒤·남용 제한 쓰기 전에 FRAUD 제한이 커밋되면 남용 제한을 쓰지 않고 승인은 DONE·건은 같은 메모로 닫히며, 두 받는 곳 사본은 FRAUD ACTIVE(끝 그대로)·판 1이다', async () => {
    const h = harness();
    const acc = randomUUID();
    const { approvalId } = await h.flag(acc);
    // FRAUD 조치는 표시 뒤에 요청돼 있고, cs_lead 확인과 같은 때 commander가 승인한다
    const fraudReq = await h.requestFraudRestrict(acc, FLAGGED + 30 * MIN);
    h.clock.set(CONFIRMED);
    let fraudStatus: string | undefined;
    h.rows.beforeAbuseWrite = async () => {
      fraudStatus = String((await h.approveFraud(fraudReq.approvalId)).status);
    };
    const out = await h.abuse.approve(approvalId, LEAD, 'reauth-token', '남용 기준 확인', undefined);
    // 경합이 실제로 일어났다(FRAUD 승인이 남용 제한 쓰기 바로 앞에 끝났다)
    expect(fraudStatus).toBe('DONE');
    const [fraudRow] = await h.rows.activeForCase(fraudReq.caseId);
    expect(fraudRow).toMatchObject({ accountId: acc, untilMs: FRAUD_ENDS });

    // ADR-0422 결정 4·7: restrictAbuse는 같은 잠금 안에서 ACTIVE 행을 보고 쓰지 않는다. 승인은 DONE(실행 실패 아님), 건은 같은 메모로 해결
    expect(out.status).toBe('DONE');
    expect(await h.abuseCaseNotes()).toEqual([['RESOLVED', ALREADY_RESTRICTED_NOTE]]);
    expect(await h.activeOf(acc)).toEqual([[fraudRow!.restrictionId, 'FRAUD', FRAUD_ENDS]]);
    await h.tick(CONFIRMED + TICK);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraudRow!.restrictionId, state: 'ACTIVE', untilMs: FRAUD_ENDS, version: 1 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ② 세부 9 IR-02 남용 제한(판 1)보다 끝이 이른 FRAUD 제한을 걸면 승인은 DONE이고, 두 받는 곳 사본은 끝이 더 늦은 남용 제한(끝 그대로)이 더 큰 판 2로 서며 10분 다시 세우기 뒤에도 그대로다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc, { endsAt: FRAUD_SHORT_ENDS });
    expect(fraud.status).toBe('DONE');
    // 두 제한 모두 ops DB에 ACTIVE다(사유 FRAUD 걸기는 남용 제한이 있어도 막지 않는다, ADR-0422 결정 7)
    expect([await h.rowOf(abuseId), await h.rowOf(fraud.restrictionId)]).toEqual([
      { status: 'ACTIVE', version: 1 },
      { status: 'ACTIVE', version: 2 },
    ]);
    // TR-16: identity에 미리 실은 판(previewVersion)이 실제로 쓴 FRAUD 행의 판(2 = 계정 최대 + 1)과 같다(남용 제한 확인은 identity를 부르지 않는다)
    expect(h.identity.calls).toEqual([`RESTRICT:${acc}:2`]);
    // 효력 제한 = 끝이 가장 늦은 남용 제한. 판은 방금 쓴 FRAUD 행의 판(2)이라 받는 쪽이 바꾼다
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));

    await h.rearm(FRAUD_EXEC + REARM);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ② 세부 10 IR-02 남용 제한과 끝 시각이 같은 FRAUD 제한을 걸면 두 받는 곳 사본은 FRAUD(끝이 같으면 FRAUD)·판 2다', async () => {
    const h = harness();
    const acc = randomUUID();
    await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc, { endsAt: ABUSE_ENDS });
    expect(fraud.status).toBe('DONE');
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));

    await h.rearm(FRAUD_EXEC + REARM);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ② 세부 11 IR-02 화면용 사본은 집행 사본과 같은 효력 제한·판이다: 남용 제한 위 FRAUD를 걸면 FRAUD(판 2), FRAUD를 풀면 남용 제한(제한 ID·사유·시작·끝·소명 기한은 그 행의 값, 판 3)으로 바뀐다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    expect(h.views.sent.at(-1)).toEqual({ accountId: acc, restrictionId: abuseId, reasonCode: 'ABUSE', state: 'ACTIVE', startsAtMs: CONFIRMED, endsAtMs: ABUSE_ENDS, appealDueAtMs: APPEAL_DUE, version: 1 });

    const fraud = await h.fraudRestrict(acc);
    expect(fraud.status).toBe('DONE');
    const enforcedAfterRestrict = h.queue.copies.get(acc)!;
    expect(h.views.sent.at(-1)).toMatchObject({ accountId: acc, restrictionId: fraud.restrictionId, reasonCode: 'FRAUD', state: 'ACTIVE', endsAtMs: FRAUD_ENDS, version: 2 });
    expect(h.views.sent.at(-1)).toMatchObject({ restrictionId: enforcedAfterRestrict.restrictionId, endsAtMs: enforcedAfterRestrict.untilMs, version: enforcedAfterRestrict.version });

    await h.fraudLift(acc, fraud.caseId);
    await h.tick(LIFT_EXEC + TICK);
    const enforced = h.queue.copies.get(acc)!;
    // 화면과 입장 확정이 서로 다른 제한을 말하지 않는다: 화면용 사본도 남은 남용 제한이고 판은 집행 사본과 같은 3이다
    expect(h.views.sent.at(-1)).toEqual({ accountId: acc, restrictionId: abuseId, reasonCode: 'ABUSE', state: 'ACTIVE', startsAtMs: CONFIRMED, endsAtMs: ABUSE_ENDS, appealDueAtMs: APPEAL_DUE, version: 3 });
    expect([enforced.restrictionId, enforced.state, enforced.untilMs, enforced.version]).toEqual([abuseId, 'ACTIVE', ABUSE_ENDS, 3]);
  });
});

describe('IR-02 시험 리뷰 TR-14·15·17: 계정 잠금·끝 경계·남은 제한 없는 화면용 사본(ADR-0422 결정 7)', () => {
  test('R-T13 ② 세부 13 IR-02 TR-14 그 계정 잠금(holdAccountLock)을 쥔 동안 그 계정의 FRAUD 걸기·남용 풀기·restrictAbuse는 끝나지 않고 다른 계정의 쓰기는 끝나며, 놓으면 셋 다 끝나고 계정 판이 겹치지 않는다', async () => {
    const h = harness();
    const acc = randomUUID();
    const other = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    h.clock.set(FRAUD_EXEC);
    // ADR-0422 결정 7 '잠금 열쇠': 메모리 저장소도 계정마다 쓰기를 차례대로 하고, 시험용으로 그 계정 잠금을 잡는 holdAccountLock(놓기 함수를 돌려줌)을 연다
    const release = await h.rows.holdAccountLock(acc);
    const fraudId = randomUUID();
    const newAbuseId = randomUUID();
    const settled: string[] = [];
    const track = <T>(name: string, p: Promise<T>) =>
      p.then(
        (v) => (settled.push(name), v),
        (e: unknown) => (settled.push(name), Promise.reject(e)),
      );
    const writes = Promise.allSettled([
      track('restrict', h.rows.restrict({ accountId: acc, caseId: randomUUID(), restrictionId: fraudId, version: 1, untilMs: FRAUD_ENDS, actedBy: APPROVER, nowMs: FRAUD_EXEC })),
      track('liftRestriction', h.rows.liftRestriction({ restrictionId: abuseId, approvalId: randomUUID(), nowMs: FRAUD_EXEC })),
      track('restrictAbuse', h.rows.restrictAbuse({ accountId: acc, restrictionId: newAbuseId, startsAtMs: FRAUD_EXEC, endsAtMs: FRAUD_EXEC + 30 * DAY, appealDueAtMs: FRAUD_EXEC + 3 * DAY, confirmedBy: CS_LEAD, approvalId: randomUUID(), nowMs: FRAUD_EXEC })),
    ]);
    // 다른 계정은 막히지 않는다: 그 쓰기가 끝난 것이 이벤트 루프가 진행했다는 조건이다
    await h.rows.restrictAbuse({ accountId: other, restrictionId: randomUUID(), startsAtMs: FRAUD_EXEC, endsAtMs: FRAUD_EXEC + 30 * DAY, appealDueAtMs: FRAUD_EXEC + 3 * DAY, confirmedBy: CS_LEAD, approvalId: randomUUID(), nowMs: FRAUD_EXEC });
    expect((await h.rows.activeOfAccount(other, FRAUD_EXEC)).map((r) => r.reasonCode)).toEqual(['ABUSE']);
    await new Promise<void>((r) => setImmediate(r));
    expect(settled).toEqual([]);
    expect(await h.rowOf(abuseId)).toEqual({ status: 'ACTIVE', version: 1 });

    await release();
    const results = await writes;
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', expect.stringMatching(/^(fulfilled|rejected)$/)]);
    expect([...settled].sort()).toEqual(['liftRestriction', 'restrict', 'restrictAbuse']);
    // 판은 계정 안에서 한 줄: 쓰인 행들의 판이 서로 다르다
    const versions = (await Promise.all([abuseId, fraudId, newAbuseId].map((id) => h.rowOf(id)))).filter((r) => r !== undefined).map((r) => r!.version);
    expect(new Set(versions).size).toBe(versions.length);
  });

  test('R-T13 ② 세부 15 IR-02 TR-15 남용 제한 끝 − 1ms에 FRAUD를 풀면 남용 제한은 아직 끝나지 않아 두 사본이 남용 제한 ACTIVE(끝 그대로)·판 3이다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc);
    await h.fraudLift(acc, fraud.caseId, ABUSE_ENDS - 1);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 3 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ② 세부 16 IR-02 TR-15 남용 제한 끝 정각에 FRAUD를 풀면 남은 효력 제한이 없어(끝 = 지금은 끝난 것) 두 사본은 방금 푼 FRAUD의 LIFTED(끝 = 지금)·판 3(계정 최대 + 1)이다', async () => {
    const h = harness();
    const acc = randomUUID();
    await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc);
    await h.fraudLift(acc, fraud.caseId, ABUSE_ENDS);
    expect(await h.rowOf(fraud.restrictionId)).toEqual({ status: 'LIFTED', version: 3 });
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fraud.restrictionId, state: 'LIFTED', untilMs: ABUSE_ENDS, version: 3 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ② 세부 17 IR-02 TR-15 끝이 지난(끝 = 지금) ACTIVE 남용 행은 새 남용 표시·확인을 막지 않는다: 끝 정각의 표시는 확인 승인 업무를 만들고 정각의 확인은 새 남용 제한(판 2)을 써서 두 사본에 건다', async () => {
    const h = harness();
    const acc = randomUUID();
    const oldId = await h.confirmAbuse(acc);
    const { approvalId } = await h.flag(acc, ABUSE_ENDS);
    h.clock.set(ABUSE_ENDS);
    expect((await h.abuse.approve(approvalId, LEAD, 'reauth-token', '남용 기준 확인', undefined)).status).toBe('DONE');
    const [fresh] = (await h.rows.activeOfAccount(acc, ABUSE_ENDS)).filter((r) => r.reasonCode === 'ABUSE');
    expect(fresh).toMatchObject({ status: 'ACTIVE', untilMs: ABUSE_ENDS + 30 * DAY, version: 2 });
    expect(fresh!.restrictionId).not.toBe(oldId);
    expect(h.queue.copies.get(acc)).toEqual({ accountId: acc, restrictionId: fresh!.restrictionId, state: 'ACTIVE', untilMs: ABUSE_ENDS + 30 * DAY, version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
  });

  test('R-T13 ⑤ 세부 19 IR-02 TR-17 남은 제한이 없는 남용 소명 인정은 두 사본과 화면용 사본 모두 방금 푼 남용 행의 LIFTED·판 2다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    await h.acceptAppeal(acc, abuseId);
    expect(await h.rowOf(abuseId)).toEqual({ status: 'LIFTED', version: 2 });
    expect(h.queue.copies.get(acc)).toMatchObject({ accountId: acc, restrictionId: abuseId, state: 'LIFTED', version: 2 });
    expect(h.purchase.copies.get(acc)).toEqual(h.queue.copies.get(acc));
    expect(h.views.sent.at(-1)).toMatchObject({ accountId: acc, restrictionId: abuseId, reasonCode: 'ABUSE', state: 'LIFTED', version: 2 });
  });
});

describe('R-T34 ⑤ 겹친 계정의 다시 실행(T16)은 판을 올리지 않고 효력 제한을 다시 넣는다(ADR-0422 결정 1·7)', () => {
  test('R-T34 ⑤ 세부 25 IR-02 남용 제한(판 1) 위 끝이 이른 FRAUD 승인(판 2)이 purchase 장애로 처리 기한에 FAILED가 된 뒤 다시 승인하면, FRAUD 행은 판 2 그대로이고 보낼 사본·두 받는 곳 사본은 효력 제한(남용, 끝 그대로)·판 2이며 승인은 DONE이다', async () => {
    const h = harness();
    const acc = randomUUID();
    const abuseId = await h.confirmAbuse(acc);
    const fraud = await h.fraudRestrict(acc, { endsAt: FRAUD_SHORT_ENDS, purchaseDown: true });
    expect(fraud.status).toBe('EXECUTING');
    // 처리 기한 정각까지 purchase가 반영하지 못해 실행 실패(T15)
    await h.tick(FRAUD_DUE);
    expect((await h.fraudApprovals.get(fraud.approvalId))?.status).toBe('FAILED');

    // purchase가 돌아온 뒤 다시 승인(T16): 그 승인의 행을 다시 쓰지 않는다
    h.purchase.down = false;
    h.clock.set(FRAUD_DUE + HOUR);
    expect((await h.approveFraud(fraud.approvalId)).status).toBe('DONE');
    expect([await h.rowOf(abuseId), await h.rowOf(fraud.restrictionId)]).toEqual([
      { status: 'ACTIVE', version: 1 },
      { status: 'ACTIVE', version: 2 },
    ]);
    // 다시 넣기는 그 FRAUD 행이 아니라 계정의 효력 제한(끝이 늦은 남용 제한)을 계정 최대 판(2, 올리지 않음)으로 넣는다
    expect((await h.rows.dispatchRowsOf(acc)).map((r) => [r.target, r.restrictionId, r.restrictionState, r.endsAtMs, r.version, r.state])).toEqual([
      ['QUEUE', abuseId, 'ACTIVE', ABUSE_ENDS, 2, 'APPLIED'],
      ['PURCHASE', abuseId, 'ACTIVE', ABUSE_ENDS, 2, 'APPLIED'],
    ]);
    expect(h.purchase.copies.get(acc)).toEqual({ accountId: acc, restrictionId: abuseId, state: 'ACTIVE', untilMs: ABUSE_ENDS, version: 2 });
    expect(h.queue.copies.get(acc)).toEqual(h.purchase.copies.get(acc));
  });
});
