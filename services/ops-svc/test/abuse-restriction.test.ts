// 취소 남용 표시와 사람 확인 예매 제한·소명 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①~⑥, ADR-0422 결정 3·4).
// 정본: FR-061, POL-038 ⑤, ADR-0046 결정 9, docs/features/transfer-refund.md §3.2 '예매 제한(남용)' 행(요청 시스템 표시, 승인 cs_lead 확인, 소명 기한 1일 이상),
// §7.1 '남용 표시' 행(확인 1영업일)·'소명이 들어오는 길', §7.2 T5(반려 사유 필수), §11 R-T13, ADR-0422 결정 4(확인은 BOOKING_RESTRICTION 승인 업무,
// 제한 30일 [가정]·소명 기한 실행 + 3일 [가정], 사유 ABUSE, identity CI 보관은 사유 FRAUD만, Done이면 화면용 사본과 건 해결, 소명 기한 안이면 풀기 승인 업무).
// 실제 ops-svc 조립(AppModule 메모리)을 띄우고 내부 HTTP(/internal/v1/cs-cases, …/by-restriction/{id}/appeals)와 관제 HTTP(/v1/ops/approval-requests)를
// 실제 Fastify 경로로 부른다. 바깥 경계(queue·purchase SetBookingRestriction, identity SetRestrictedCiHold, core 화면용 사본, 재인증)만 포트를 구현한 대역이다.
// 메모리 조립은 보낼 사본 작업 워커가 없어 바로 보내고(ADR-0422 결정 1), '한 곳 실패면 EXECUTING 뒤 마무리'와 제한 행의 confirmed_by·입장 확정 403은
// test-int/abuse-restriction.int.test.ts(실제 PostgreSQL·실제 queue ConfirmAdmission)가 본다.
// 시각: 표시는 금 2026-12-04 10:00 KST, 시험 달력은 월 2026-12-07을 공휴일로 둔다.
// 시험 리뷰 뒤 보탬(ADR-0422 결정 4, 계획 3086bc44e): 이미 ACTIVE 제한(ABUSE·FRAUD)이 있는 계정의 표시는 건만 열고 시스템이 바로 해결(실행 때도 다시 검사),
// 끝났거나 풀린 제한의 소명은 INVALID(계정 → 끝남 → 기한 차례), 풀기 승인 만료는 제한 유지·소명 건 열린 채, 반려도 cs_lead만(commander 403 approval-role-required),
// 반려 사유 없음·빈 글·공백만은 400. 사유 FRAUD 제한은 실제 FraudActions(같은 조립)로 건다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock, ProblemError, type FakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { parseHolidayCalendar, type CsCaseKit } from '../src/modules/cases/index.js';
import {
  FraudActions,
  MemoryInvestigationStore,
  type FraudBookingRestrictionView,
  type FraudCaseRecord,
  type FraudIdentityHold,
  type FraudRestrictionCopies,
  type InvestigationsModuleDeps,
} from '../src/modules/investigations/index.js';
import type { ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const kst = (s: string): number => Date.parse(`${s}+09:00`);
const MS = 1;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 남용 표시: 금 10:00 KST */
const FLAGGED = kst('2026-12-04T10:00:00');
/** 남용 표시 건의 확인 기한: + 1영업일(토·일·월 공휴일을 넘긴 화 10:00 KST) */
const FLAG_CASE_DUE = kst('2026-12-08T10:00:00');
/** 확인 승인 업무 만료: 요청 + 5영업일 [가정, POL-038 공통](화·수·목·금·월) */
const CONFIRM_APPROVAL_DUE = kst('2026-12-14T10:00:00');
/** cs_lead 확인(실행): 금 11:00 KST */
const CONFIRMED = kst('2026-12-04T11:00:00');
/** 제한 끝: 실행 + 30일 [가정] */
const ENDS = CONFIRMED + 30 * DAY;
/** 소명 기한: 실행 + 3일 [가정](정본 '1일 이상') */
const APPEAL_DUE = CONFIRMED + 3 * DAY;
const HOLIDAYS = ['2026-12-07'];
/** 이미 제한 중인 계정의 표시를 시스템이 닫을 때의 결과 메모(ADR-0422 결정 4) */
const ALREADY_RESTRICTED_NOTE = '이미 예매 제한 중이라 확인 요청을 만들지 않음';

const iso = (ms: number) => new Date(ms).toISOString();
const json = (r: { payload: string }) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));
const typeOf = (b: Record<string, unknown>) => String(b.type ?? '').split('/').pop();

type Copy = { accountId: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number };

/** 받는 쪽 사본(q:rst·s:rst) 대역: 판이 지금 값보다 클 때만 바꾼다 */
class CopyReceiver implements FraudRestrictionCopies {
  readonly copies = new Map<string, Copy>();
  calls = 0;
  async set(i: { accountId: string; caseId?: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number }): Promise<void> {
    this.calls += 1;
    const cur = this.copies.get(i.accountId);
    if (!cur || cur.version < i.version) this.copies.set(i.accountId, { accountId: i.accountId, restrictionId: i.restrictionId, state: i.state, version: i.version, untilMs: i.untilMs });
  }
}

class IdentityHold implements FraudIdentityHold {
  readonly calls: string[] = [];
  async restrict(i: { accountId: string }): Promise<void> {
    this.calls.push(`RESTRICT:${i.accountId}`);
  }
  async lift(i: { accountId: string }): Promise<void> {
    this.calls.push(`LIFT:${i.accountId}`);
  }
}

type ViewSent = Parameters<FraudBookingRestrictionView['set']>[0];
class Views implements FraudBookingRestrictionView {
  readonly sent: ViewSent[] = [];
  async set(i: ViewSent): Promise<void> {
    this.sent.push(i);
  }
}

type Role = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead';

let svc: Awaited<ReturnType<typeof createService>> | undefined;
afterEach(async () => {
  await svc?.close();
  svc = undefined;
});

const harness = async () => {
  const fc: FakeClock = fakeClock({ now: FLAGGED });
  /** 앱 시계(서비스·조사 모듈이 같이 읽는다). set은 그 시각까지 민다 */
  const clock = { now: () => fc.now(), set: (t: number) => fc.advance(t - fc.now()) };
  const identity = new FakeIdentity();
  const admins = new FakeAdminIdentity();
  const audit = new MemoryAuditChain();
  const calendar = parseHolidayCalendar(JSON.stringify(HOLIDAYS));
  const tokenAccount = new Map<string, string>();
  const reauth: ApprovalReauthVerifier = {
    verify: async (token, o) => {
      if (token !== 'approval-token' || o.act !== 'APPROVAL') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
      return { accountId: tokenAccount.get(o.sessionId) ?? '', factors: ['password', 'totp'] };
    },
  };
  const queue = new CopyReceiver();
  const purchase = new CopyReceiver();
  const ciHold = new IdentityHold();
  const views = new Views();
  const invStore = new MemoryInvestigationStore((r) => audit.append(r));
  const investigations = {
    store: invStore,
    schedule: { get: async () => undefined },
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    notifier: { holderNotice: async () => undefined },
    labels: { apply: async () => undefined },
    alerts: { raise: async () => undefined },
    access: { record: async () => undefined },
    events: { emit: () => undefined },
    verifier: { verify: async () => ({ ok: true, mismatchedTables: [] }) },
    now: () => clock.now(),
    // 예매 제한 집행 경로(queue·purchase·identity·화면용 사본). AppModule이 FraudActions와 남용 제한에 같은 포트를 넘긴다
    fraudRestrictions: { identity: ciHold, queue, purchase, view: views, activeForCase: async () => [] },
    fraudApproverIdentity: { designations: async () => [], recentlyRevoked: async () => [] },
    calendar,
  };
  const deps: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = investigations;
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: audit, calendar, adminAccounts: { identity: admins }, approvals: { reauth }, investigations: deps }),
    env: { PEAKET_ENV: 'ci' },
    clock: fc,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const s = svc;
  const kit = s.app.get<CsCaseKit>(Symbol.for('peaket.ops.cs-case-kit'));
  const as = (role: Role) => identity.ops(role);
  const withReauth = (h: Record<string, string>) => {
    tokenAccount.set(h['x-session-id']!, h['x-user-id']!);
    return { ...h, 'x-reauth-token': 'approval-token' };
  };
  /** purchase-svc가 보내는 남용 표시 건 요청(asyncapi CaseRequested 모양) */
  const flag = async (accountId: string, eventKey = randomUUID()) => {
    const r = await s.http.inject({
      method: 'POST',
      url: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ eventKey, kind: 'ABUSE_FLAG', sourceId: accountId, category: 'CANCEL_COUNT', createdAt: iso(clock.now()) }),
    });
    return { status: r.statusCode, body: json(r) };
  };
  /** core-svc support가 보내는 소명 건 요청(kind APPEAL, 대상 = 소명 ID) */
  const appealCase = async (appealId: string) => {
    const r = await s.http.inject({
      method: 'POST',
      url: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ eventKey: randomUUID(), kind: 'APPEAL', sourceId: appealId, category: 'RESTRICTION', createdAt: iso(clock.now()) }),
    });
    expect([r.statusCode, json(r).accepted], r.payload).toEqual([202, true]);
    return String(json(r).caseId);
  };
  /** core-svc support의 대상 연결이 부르는 예매 제한 소명 대조 */
  const appeal = async (restrictionId: string, body: { appealId: string; accountId: string; submittedAt: number }) => {
    const r = await s.http.inject({
      method: 'POST',
      url: `/internal/v1/fraud-cases/by-restriction/${restrictionId}/appeals`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ appealId: body.appealId, accountId: body.accountId, submittedAt: iso(body.submittedAt) }),
    });
    return { status: r.statusCode, body: json(r) };
  };
  const casesOf = async (kind: 'ABUSE_FLAG' | 'APPEAL') =>
    (await kit.store.list({ statuses: ['OPEN', 'IN_PROGRESS', 'RESOLVED'], kinds: [kind], limit: 50 })).map((c) => ({ caseId: c.caseId, targetRef: c.targetRef, category: c.category, status: c.status, resultDueAtMs: c.resultDueAtMs }));
  const notesOf = async (kind: 'ABUSE_FLAG' | 'APPEAL') => (await kit.store.list({ statuses: ['OPEN', 'IN_PROGRESS', 'RESOLVED'], kinds: [kind], limit: 50 })).map((c) => [c.status, c.resultNote]);
  /**
   * 사유 FRAUD 제한을 실제 FraudActions(같은 조립)로 건다: 사건을 넣고 조치를 요청한 뒤 commander가 요약을 열고 재인증해 승인한다.
   * 돌려주는 것은 그 제한 ID(queue 사본에서 읽는다)
   */
  const fraudRestrict = async (accountId: string) => {
    const actions = s.app.get(FraudActions);
    const caseId = randomUUID();
    const nowMs = clock.now();
    const investigator = randomUUID();
    const c: FraudCaseRecord = {
      caseId,
      eventId: randomUUID(),
      clusterId: randomUUID(),
      status: 'APPEAL_PENDING',
      reasonCategory: 'MACRO_BOT',
      assigneeId: investigator,
      cancelDeadlineAtMs: nowMs + 20 * DAY,
      appealDueAtMs: nowMs - HOUR,
      approvalId: null,
      investigatorOpinion: null,
      outcomeLabel: null,
      version: 1,
      createdAtMs: nowMs - DAY,
      closedAtMs: null,
      members: [{ accountId, ticketCount: 1, signals: ['LINK_GRAPH'], addedBy: 'SYSTEM', removedAtMs: null, appealResult: 'REJECTED', appealDueAtMs: nowMs - HOUR, lockExpiresAtMs: null, objectionResult: 'NONE' }],
      events: [{ seq: 1, kind: 'CREATED', actorId: investigator, note: null, detail: null, occurredAtMs: nowMs - DAY }],
    };
    await invStore.putCase(c);
    const requested = await actions.request({ accountId: investigator, role: 'operator' }, caseId, { accountRef: investigator, operation: 'FRAUD_ACTION_REQUEST', key: randomUUID(), requestHash: new Uint8Array([1]) }, {
      fraudAction: 'RESTRICT',
      accountIds: [accountId],
      reason: '봇',
      restrictionEndsAt: iso(nowMs + 60 * DAY),
    });
    const approvalId = String(requested.approvalId);
    const cmd = as('commander');
    tokenAccount.set(cmd['x-session-id']!, cmd['x-user-id']!);
    // 사건 요약 열람은 법정 접속기록에 접속지와 함께 남으므로 실제 경로로 연다(ADR-0578)
    expect((await getApproval(approvalId, cmd)).status).toBe(200);
    const out = await actions.approve(approvalId, { accountId: cmd['x-user-id']!, sessionId: cmd['x-session-id']!, role: 'commander' }, 'approval-token', { reason: '근거' });
    expect(out.status).toBe('DONE');
    return queue.copies.get(accountId)!;
  };
  /** 그 사람(기본 cs_lead)이 보는 승인 업무 가운데 예매 제한(BOOKING_RESTRICTION) */
  const restrictionApprovals = async (headers = as('cs_lead'), limit = 100) => {
    const r = await s.http.inject({ method: 'GET', url: `/v1/ops/approval-requests?limit=${limit}`, headers });
    expect(r.statusCode, r.payload).toBe(200);
    return (json(r).items as Array<Record<string, any>>).filter((i) => i.kind === 'BOOKING_RESTRICTION');
  };
  const getApproval = async (approvalId: string, h = as('cs_lead')) => {
    const r = await s.http.inject({ method: 'GET', url: `/v1/ops/approval-requests/${approvalId}`, headers: h });
    return { status: r.statusCode, etag: typeof r.headers.etag === 'string' ? r.headers.etag : undefined, body: json(r) };
  };
  const ifMatchOf = async (approvalId: string) => {
    const g = await getApproval(approvalId);
    return g.etag ?? (g.body.version !== undefined ? `"${g.body.version}"` : undefined);
  };
  const decide = async (path: 'approvals' | 'rejections', approvalId: string, h: Record<string, string>, body: Record<string, unknown>) => {
    const ifMatch = await ifMatchOf(approvalId);
    const r = await s.http.inject({
      method: 'POST',
      url: `/v1/ops/approval-requests/${approvalId}/${path}`,
      headers: { ...h, 'content-type': 'application/json', ...(ifMatch ? { 'if-match': ifMatch } : {}) },
      payload: JSON.stringify(body),
    });
    return { status: r.statusCode, body: json(r) };
  };
  const approve = (approvalId: string, h: Record<string, string>) => decide('approvals', approvalId, h, { reason: '남용 기준 확인' });
  const reject = (approvalId: string, h: Record<string, string>, reason: string) => decide('rejections', approvalId, h, { reason });
  /** 표시 → 확인 승인 업무 하나 → cs_lead 확인(CONFIRMED)까지 하고 제한 ID를 돌려준다 */
  const confirmed = async (accountId: string) => {
    expect((await flag(accountId)).body.accepted).toBe(true);
    const list = await restrictionApprovals();
    expect(list.map((a) => a.status)).toEqual(['PENDING_APPROVAL']);
    const [pending] = list;
    clock.set(CONFIRMED);
    const r = await approve(String(pending!.approvalId), withReauth(as('cs_lead')));
    expect([r.status, r.body.status], JSON.stringify(r.body)).toEqual([200, 'DONE']);
    return queue.copies.get(accountId)!.restrictionId;
  };
  const activeList = async (role: Role = 'cs_agent', query = '') => {
    const r = await s.http.inject({ method: 'GET', url: `/v1/ops/booking-restrictions${query}`, headers: as(role) });
    return { status: r.statusCode, body: json(r) as { items: Record<string, unknown>[]; nextCursor: string | null }, text: r.payload };
  };
  const lift = async (restrictionId: string, h: Record<string, string>, reason = '본인이 산 표를 가족에게 나눠 준 것이 확인됨') => {
    const r = await s.http.inject({ method: 'POST', url: `/v1/ops/booking-restrictions/${restrictionId}/lifts`, headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify({ reason }) });
    return { status: r.statusCode, body: json(r) };
  };
  return { activeList, lift, clock, kit, as, withReauth, flag, appealCase, appeal, casesOf, notesOf, fraudRestrict, restrictionApprovals, getApproval, decide, approve, reject, confirmed, queue, purchase, ciHold, views };
};

describe('R-T13 취소 남용 표시는 표시만 하고 cs_lead 확인 뒤에 제한한다(ADR-0422 결정 4)', () => {
  test('R-T13 ① 남용 표시는 건 하나(결과 기한 1영업일)와 확인 대기 승인 업무 하나(BOOKING_RESTRICTION·ABUSE_FLAG·요청 + 5영업일)만 만들고 제한은 없다. 같은 계정의 새 표시도 하나다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const first = await h.flag(acc);
    expect([first.status, first.body.accepted]).toEqual([202, true]);
    expect(await h.casesOf('ABUSE_FLAG')).toEqual([{ caseId: first.body.caseId, targetRef: acc, category: 'CANCEL_COUNT', status: 'OPEN', resultDueAtMs: FLAG_CASE_DUE }]);
    const approvals = await h.restrictionApprovals();
    expect(approvals.map((a) => [a.kind, a.targetRef, a.reasonCode, a.status, a.dueAt])).toEqual([['BOOKING_RESTRICTION', first.body.caseId, 'ABUSE_FLAG', 'PENDING_APPROVAL', iso(CONFIRM_APPROVAL_DUE)]]);
    // 확인 전에는 예매를 막지 않는다: 집행 사본·화면 사본·CI 보관 호출이 0이다
    expect([h.queue.calls, h.purchase.calls, h.views.sent.length, h.ciHold.calls.length]).toEqual([0, 0, 0, 0]);

    // 같은 계정의 새 표시(다른 eventKey)는 열린 건으로 묶이고 승인 업무도 늘지 않는다
    h.clock.set(FLAGGED + HOUR);
    const second = await h.flag(acc);
    expect([second.status, second.body.accepted, second.body.caseId]).toEqual([202, true, first.body.caseId]);
    expect((await h.casesOf('ABUSE_FLAG')).length).toBe(1);
    expect((await h.restrictionApprovals()).length).toBe(1);
    expect([h.queue.calls, h.purchase.calls]).toEqual([0, 0]);
  });

  test('R-T13 ② cs_lead가 확인하면 사유 ABUSE·끝 = 실행 + 30일·소명 기한 = 실행 + 3일로 두 곳에 걸린 뒤 DONE이고, 화면용 사본 하나가 가며 남용 표시 건을 시스템이 닫는다. CI 보관(SetRestrictedCiHold)은 부르지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const { body } = await h.flag(acc);
    expect(body.accepted).toBe(true);
    const list = await h.restrictionApprovals();
    expect(list.map((a) => a.status)).toEqual(['PENDING_APPROVAL']);
    const [pending] = list;
    h.clock.set(CONFIRMED);
    const r = await h.approve(String(pending!.approvalId), h.withReauth(h.as('cs_lead')));
    expect([r.status, r.body.status]).toEqual([200, 'DONE']);
    const q = h.queue.copies.get(acc)!;
    expect(q).toEqual({ accountId: acc, restrictionId: q.restrictionId, state: 'ACTIVE', version: 1, untilMs: ENDS });
    expect(h.purchase.copies.get(acc)).toEqual(q);
    expect(h.views.sent).toEqual([
      { accountId: acc, restrictionId: q.restrictionId, reasonCode: 'ABUSE', state: 'ACTIVE', startsAtMs: CONFIRMED, endsAtMs: ENDS, appealDueAtMs: APPEAL_DUE, version: 1 },
    ]);
    expect(h.ciHold.calls).toEqual([]);
    expect((await h.casesOf('ABUSE_FLAG')).map((c) => [c.caseId, c.status])).toEqual([[body.caseId, 'RESOLVED']]);
    expect((await h.getApproval(String(pending!.approvalId))).body).toMatchObject({ status: 'DONE', kind: 'BOOKING_RESTRICTION' });
  });

  test('R-T13 ③ cs_lead가 사유를 적어 반려하면 제한 없이 건을 시스템이 닫는다. 사유가 없거나 빈 글자·공백만이면 400이고 아무것도 바뀌지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    expect((await h.flag(acc)).body.accepted).toBe(true);
    const list = await h.restrictionApprovals();
    expect(list.map((a) => a.status)).toEqual(['PENDING_APPROVAL']);
    const id = String(list[0]!.approvalId);
    // openapi createOpsApprovalRequestRejection: reason이 없거나 빈 글자면 about:blank, 앞뒤 공백을 빼면 비면 invalid-body로 400(승인 종류와 상관없다, 시험 리뷰 TR-11)
    for (const body of [{}, { reason: '' }, { reason: '   ' }]) {
      const blank = await h.decide('rejections', id, h.as('cs_lead'), body);
      expect([JSON.stringify(body), blank.status]).toEqual([JSON.stringify(body), 400]);
    }
    expect((await h.getApproval(id)).body.status).toBe('PENDING_APPROVAL');
    expect((await h.casesOf('ABUSE_FLAG')).map((c) => c.status)).toEqual(['OPEN']);

    const r = await h.reject(id, h.as('cs_lead'), '일정 변경으로 인한 정상 취소');
    expect([r.status, r.body.status]).toEqual([200, 'REJECTED']);
    expect([h.queue.calls, h.purchase.calls, h.views.sent.length, h.ciHold.calls.length]).toEqual([0, 0, 0, 0]);
    expect((await h.casesOf('ABUSE_FLAG')).map((c) => c.status)).toEqual(['RESOLVED']);
  });

  test('R-T13 ④ cs_agent·operator·commander가 확인하려 하면 403(commander는 approval-role-required)이고, commander의 반려도 403 approval-role-required, cs_lead도 재인증이 없으면 403이다. 제한은 걸리지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    expect((await h.flag(acc)).body.accepted).toBe(true);
    const list = await h.restrictionApprovals();
    expect(list.map((a) => a.status)).toEqual(['PENDING_APPROVAL']);
    const id = String(list[0]!.approvalId);
    h.clock.set(CONFIRMED);
    for (const role of ['cs_agent', 'operator', 'commander'] as const) {
      const r = await h.approve(id, h.withReauth(h.as(role)));
      expect([role, r.status]).toEqual([role, 403]);
      if (role === 'commander') expect(typeOf(r.body)).toBe('approval-role-required');
    }
    // 반려도 cs_lead만 한다(openapi 반려 경로는 commander도 받지만 BOOKING_RESTRICTION의 승인 역할이 cs_lead다, ADR-0422 결정 4)
    const commanderReject = await h.reject(id, h.withReauth(h.as('commander')), '남용 아님');
    expect([commanderReject.status, typeOf(commanderReject.body)]).toEqual([403, 'approval-role-required']);
    const noReauth = await h.approve(id, h.as('cs_lead'));
    expect([noReauth.status, typeOf(noReauth.body)]).toEqual([403, 'reauth-required']);
    expect((await h.getApproval(id)).body.status).toBe('PENDING_APPROVAL');
    expect([h.queue.calls, h.purchase.calls, h.views.sent.length]).toEqual([0, 0, 0]);
    expect((await h.casesOf('ABUSE_FLAG')).map((c) => c.status)).toEqual(['OPEN']);
  });

  test('SCR-046 예매 제한 승인 업무는 cs_lead와 넘긴 사람만 본다. 그 밖의 역할에는 목록에 줄이 없고 상세는 없는 업무와 같은 404다', async () => {
    const h = await harness();
    for (let n = 0; n < 3; n += 1) expect((await h.flag(randomUUID())).body.accepted).toBe(true);
    const [bySystem] = await h.restrictionApprovals();
    const agent = h.as('cs_agent');
    const handedOver = randomUUID();
    // 시스템이 만든 업무가 뒤에 더 쌓여도 넘긴 사람의 줄은 limit에 밀려 빠지지 않는다
    await h.kit.abuse.confirmations!.requestIn(undefined, { abuseCaseId: handedOver, accountId: randomUUID(), reasonText: '현장 확인', nowMs: h.clock.now() - 1, requestedBy: agent['x-user-id']!, requesterRole: 'cs_agent' });
    const listed = async (who: Record<string, string>) => (await h.restrictionApprovals(who, 1)).map((i) => i.targetRef);
    expect(await listed(agent)).toEqual([handedOver]);
    expect(await listed(h.as('commander'))).toEqual([]);
    expect(await listed(h.as('operator'))).toEqual([]);
    const id = String(bySystem!.approvalId);
    for (const role of ['operator', 'commander', 'cs_agent'] as const) expect([role, (await h.getApproval(id, h.as(role))).status]).toEqual([role, 404]);
    expect((await h.getApproval(id)).status).toBe(200);
  });

  test('R-T13 ⑤ 소명 기한 − 1ms에 낸 소명은 계정 링크를 먼저 적고 SUBMITTED이며 풀기 승인 업무 하나(같은 소명을 다시 내도 하나)가 생긴다. cs_lead가 받아들이면 두 곳에서 LIFTED(판 + 1)로 풀린 뒤 DONE이고 소명 건을 시스템이 닫는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const appealId = randomUUID();
    const at = APPEAL_DUE - MS;
    h.clock.set(at);
    const r = await h.appeal(restrictionId, { appealId, accountId: acc, submittedAt: at });
    // 남용 제한은 사건이 없다: 처리자·사건 ID 없이 결과만 준다(core HttpAppealTargets가 없는 칸을 받는다)
    expect([r.status, r.body]).toEqual([200, { result: 'SUBMITTED' }]);
    const again = await h.appeal(restrictionId, { appealId, accountId: acc, submittedAt: at });
    expect([again.status, again.body.result]).toEqual([200, 'SUBMITTED']);
    // 소명 건이 열리면 링크된 계정으로 병합 막기를 싣는다(ADR-0415)
    const appealCaseId = await h.appealCase(appealId);
    expect(await h.kit.store.appealHoldOf(appealCaseId)).toEqual({ accountId: acc });

    const lifts = (await h.restrictionApprovals()).filter((a) => a.targetRef === appealId);
    expect(lifts.map((a) => [a.kind, a.reasonCode, a.status])).toEqual([['BOOKING_RESTRICTION', 'APPEAL', 'PENDING_APPROVAL']]);
    // 아직 풀지 않았다
    expect(h.queue.copies.get(acc)).toMatchObject({ state: 'ACTIVE', version: 1 });

    h.clock.set(at + HOUR);
    const done = await h.approve(String(lifts[0]!.approvalId), h.withReauth(h.as('cs_lead')));
    expect([done.status, done.body.status]).toEqual([200, 'DONE']);
    expect(h.queue.copies.get(acc)).toMatchObject({ restrictionId, state: 'LIFTED', version: 2 });
    expect(h.purchase.copies.get(acc)).toMatchObject({ restrictionId, state: 'LIFTED', version: 2 });
    expect(h.views.sent.map((v) => [v.reasonCode, v.state, v.version])).toEqual([
      ['ABUSE', 'ACTIVE', 1],
      ['ABUSE', 'LIFTED', 2],
    ]);
    expect((await h.casesOf('APPEAL')).map((c) => [c.caseId, c.status])).toEqual([[appealCaseId, 'RESOLVED']]);
    expect(h.ciHold.calls).toEqual([]);
  });

  test('R-T13 ⑥ 소명 기한 정각에 낸 소명은 EXPIRED(기한 경과)이고 풀기 승인 업무가 없다. 다른 계정의 소명은 없는 것과 같은 404다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    h.clock.set(APPEAL_DUE);
    const other = await h.appeal(restrictionId, { appealId: randomUUID(), accountId: randomUUID(), submittedAt: APPEAL_DUE - MS });
    expect([other.status, typeOf(other.body)]).toEqual([404, 'not-found']);
    const late = await h.appeal(restrictionId, { appealId: randomUUID(), accountId: acc, submittedAt: APPEAL_DUE });
    expect([late.status, late.body]).toEqual([200, { result: 'EXPIRED' }]);
    expect((await h.restrictionApprovals()).map((a) => a.reasonCode)).toEqual(['ABUSE_FLAG']);
    expect(h.queue.copies.get(acc)).toMatchObject({ state: 'ACTIVE', version: 1 });
    // 없는 제한 ID도 같은 404
    const missing = await h.appeal(randomUUID(), { appealId: randomUUID(), accountId: acc, submittedAt: APPEAL_DUE - MS });
    expect([missing.status, typeOf(missing.body)]).toEqual([404, 'not-found']);
  });
});

describe('R-T13 시험 리뷰 뒤 보탬: 이미 제한 중인 계정·만료·소명 반려·끝난 제한(ADR-0422 결정 4)', () => {
  test('R-T13 ① 이미 ACTIVE ABUSE 제한이 있는 계정의 새 표시는 건을 열고 시스템이 바로 해결하며(메모) 확인 승인 업무를 만들지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    await h.confirmed(acc);
    const before = h.queue.copies.get(acc);
    h.clock.set(CONFIRMED + HOUR);
    const again = await h.flag(acc);
    expect([again.status, again.body.accepted]).toEqual([202, true]);
    expect(await h.notesOf('ABUSE_FLAG')).toEqual([
      ['RESOLVED', expect.any(String)],
      ['RESOLVED', ALREADY_RESTRICTED_NOTE],
    ]);
    expect((await h.restrictionApprovals()).map((a) => a.reasonCode)).toEqual(['ABUSE_FLAG']);
    expect(h.queue.copies.get(acc)).toEqual(before);
  });

  test('R-T13 ① 이미 ACTIVE FRAUD 제한이 있는 계정의 표시도 건만 열고 시스템이 바로 해결하며 확인 승인 업무가 없고 FRAUD 제한을 덮지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const fraud = await h.fraudRestrict(acc);
    const flagged = await h.flag(acc);
    expect([flagged.status, flagged.body.accepted]).toEqual([202, true]);
    expect(await h.notesOf('ABUSE_FLAG')).toEqual([['RESOLVED', ALREADY_RESTRICTED_NOTE]]);
    expect(await h.restrictionApprovals()).toEqual([]);
    expect(h.queue.copies.get(acc)).toEqual(fraud);
  });

  test('R-T13 ① 확인 승인 업무가 만료(요청 + 5영업일)되면 cs_lead 승인은 409이고 승인은 EXPIRED, 제한은 없으며 남용 표시 건은 열린 채다', async () => {
    const h = await harness();
    const acc = randomUUID();
    expect((await h.flag(acc)).body.accepted).toBe(true);
    const [pending] = await h.restrictionApprovals();
    h.clock.set(CONFIRM_APPROVAL_DUE);
    const r = await h.approve(String(pending!.approvalId), h.withReauth(h.as('cs_lead')));
    expect([r.status, typeOf(r.body)]).toEqual([409, 'approval-not-pending']);
    expect((await h.getApproval(String(pending!.approvalId))).body.status).toBe('EXPIRED');
    expect([h.queue.calls, h.purchase.calls, h.views.sent.length]).toEqual([0, 0, 0]);
    expect((await h.casesOf('ABUSE_FLAG')).map((c) => c.status)).toEqual(['OPEN']);
  });

  test('R-T13 ② 확인 승인 전에 그 계정에 다른 ACTIVE 제한(FRAUD)이 생기면 cs_lead 승인은 새 제한 없이 DONE이고 건을 같은 메모로 해결한다', async () => {
    const h = await harness();
    const acc = randomUUID();
    expect((await h.flag(acc)).body.accepted).toBe(true);
    const [pending] = await h.restrictionApprovals();
    const fraud = await h.fraudRestrict(acc);
    h.clock.set(CONFIRMED);
    const r = await h.approve(String(pending!.approvalId), h.withReauth(h.as('cs_lead')));
    expect([r.status, r.body.status]).toEqual([200, 'DONE']);
    expect(h.queue.copies.get(acc)).toEqual(fraud);
    expect(h.purchase.copies.get(acc)).toEqual(fraud);
    expect(h.views.sent.some((v) => v.reasonCode === 'ABUSE')).toBe(false);
    expect(await h.notesOf('ABUSE_FLAG')).toEqual([['RESOLVED', ALREADY_RESTRICTED_NOTE]]);
  });

  test('R-T13 ⑤ 소명을 cs_lead가 반려하면(소명 불인정) 제한은 그대로이고 소명 건만 시스템이 닫는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const appealId = randomUUID();
    h.clock.set(CONFIRMED + HOUR);
    expect((await h.appeal(restrictionId, { appealId, accountId: acc, submittedAt: CONFIRMED + HOUR })).body).toEqual({ result: 'SUBMITTED' });
    const appealCaseId = await h.appealCase(appealId);
    const [lift] = (await h.restrictionApprovals()).filter((a) => a.targetRef === appealId);
    const r = await h.reject(String(lift!.approvalId), h.as('cs_lead'), '소명 내용이 확인되지 않음');
    expect([r.status, r.body.status]).toEqual([200, 'REJECTED']);
    expect(h.queue.copies.get(acc)).toMatchObject({ restrictionId, state: 'ACTIVE', version: 1 });
    expect(h.purchase.copies.get(acc)).toMatchObject({ restrictionId, state: 'ACTIVE', version: 1 });
    expect((await h.casesOf('APPEAL')).map((c) => [c.caseId, c.status])).toEqual([[appealCaseId, 'RESOLVED']]);
    expect(h.views.sent.map((v) => v.state)).toEqual(['ACTIVE']);
  });

  test('R-T13 ⑤ 풀기 승인 업무가 만료(소명 + 5영업일)되면 승인은 409·EXPIRED이고 제한은 그대로, 소명 건은 열린 채이며 새 풀기 승인 업무가 생기지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const appealId = randomUUID();
    const at = APPEAL_DUE - MS;
    // 월 2026-12-07(공휴일) 10:59:59.999 KST + 5영업일 = 월 2026-12-14 같은 시각
    const liftDue = kst('2026-12-14T10:59:59.999');
    h.clock.set(at);
    expect((await h.appeal(restrictionId, { appealId, accountId: acc, submittedAt: at })).body).toEqual({ result: 'SUBMITTED' });
    await h.appealCase(appealId);
    const [lift] = (await h.restrictionApprovals()).filter((a) => a.targetRef === appealId);
    expect(lift).toMatchObject({ reasonCode: 'APPEAL', status: 'PENDING_APPROVAL', dueAt: iso(liftDue) });
    h.clock.set(liftDue);
    const r = await h.approve(String(lift!.approvalId), h.withReauth(h.as('cs_lead')));
    expect([r.status, typeOf(r.body)]).toEqual([409, 'approval-not-pending']);
    expect((await h.getApproval(String(lift!.approvalId))).body.status).toBe('EXPIRED');
    expect(h.queue.copies.get(acc)).toMatchObject({ restrictionId, state: 'ACTIVE', version: 1 });
    expect((await h.casesOf('APPEAL')).map((c) => c.status)).toEqual(['OPEN']);
    expect((await h.restrictionApprovals()).filter((a) => a.targetRef === appealId)).toHaveLength(1);
  });

  test('R-T13 ⑥ 이미 풀린(LIFTED) 제한에 소명 기한 안에 낸 소명은 INVALID(대상 아님)이고 풀기 승인 업무가 생기지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const first = randomUUID();
    h.clock.set(CONFIRMED + HOUR);
    expect((await h.appeal(restrictionId, { appealId: first, accountId: acc, submittedAt: CONFIRMED + HOUR })).body).toEqual({ result: 'SUBMITTED' });
    await h.appealCase(first);
    const [lift] = (await h.restrictionApprovals()).filter((a) => a.targetRef === first);
    expect((await h.approve(String(lift!.approvalId), h.withReauth(h.as('cs_lead')))).body.status).toBe('DONE');
    const second = randomUUID();
    h.clock.set(CONFIRMED + 2 * HOUR);
    const r = await h.appeal(restrictionId, { appealId: second, accountId: acc, submittedAt: CONFIRMED + 2 * HOUR });
    expect([r.status, r.body]).toEqual([200, { result: 'INVALID' }]);
    expect((await h.restrictionApprovals()).filter((a) => a.targetRef === second)).toEqual([]);
  });

  test('R-T13 ⑥ 끝 시각(실행 + 30일)이 지난 제한의 소명은 기한 경과보다 먼저 INVALID이고 풀기 승인 업무가 생기지 않는다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const appealId = randomUUID();
    h.clock.set(ENDS);
    const r = await h.appeal(restrictionId, { appealId, accountId: acc, submittedAt: ENDS });
    expect([r.status, r.body]).toEqual([200, { result: 'INVALID' }]);
    expect((await h.restrictionApprovals()).filter((a) => a.targetRef === appealId)).toEqual([]);
  });
});

describe('SCR-045 ⑦ 예매 제한 목록과 CS 책임자의 풀기(ADR-0679)', () => {
  test('R-T13 ⑦-1 끝나지 않은 제한을 최근에 건 것부터 까닭과 기한만 보인다. 조사 사건은 싣지 않고, viewer는 403이다', async () => {
    const h = await harness();
    const abuser = randomUUID();
    const fraudster = randomUUID();
    const abuse = await h.confirmed(abuser);
    h.clock.set(CONFIRMED + HOUR);
    const fraud = await h.fraudRestrict(fraudster);
    const { status, body, text } = await h.activeList();
    expect(status).toBe(200);
    expect(body.items).toEqual([
      expect.objectContaining({ restrictionId: fraud.restrictionId, accountId: fraudster, reason: 'FRAUD' }),
      { restrictionId: abuse, accountId: abuser, reason: 'ABUSE', startsAt: iso(CONFIRMED), endsAt: iso(ENDS), appealDueAt: iso(APPEAL_DUE) },
    ]);
    expect(text).not.toContain('case');
    const first = (await h.activeList('commander', '?limit=1')).body;
    expect((await h.activeList('commander', `?limit=1&cursor=${first.nextCursor}`)).body).toEqual({ items: [body.items[1]], nextCursor: null });
    expect((await h.activeList('viewer')).status).toBe(403);
    h.clock.set(ENDS);
    expect((await h.activeList()).body.items.map((r) => r.accountId)).toEqual([fraudster]);
  });

  test('R-T13 ⑦-2 CS 책임자가 사유와 재인증으로 풀면 두 곳과 팬 화면에서 풀리고, 승인 업무 한 줄로 남는다. 다시 풀면 409다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const lead = h.withReauth(h.as('cs_lead'));
    expect(await h.lift(restrictionId, lead)).toEqual({ status: 200, body: { restrictionId, state: 'LIFTED' } });
    expect([h.queue.copies.get(acc)?.state, h.purchase.copies.get(acc)?.state, h.views.sent.at(-1)?.state]).toEqual(['LIFTED', 'LIFTED', 'LIFTED']);
    expect((await h.activeList()).body.items).toEqual([]);
    const [approval] = (await h.restrictionApprovals()).filter((a) => a.reasonCode === 'DIRECT_LIFT');
    expect(approval).toMatchObject({ targetRef: restrictionId, status: 'DONE', reasonText: '본인이 산 표를 가족에게 나눠 준 것이 확인됨' });
    const again = await h.lift(restrictionId, lead);
    expect([again.status, typeOf(again.body)]).toEqual([409, 'booking-restriction-ended']);
  });

  test('R-T13 ⑦-3 ASVS-8.2.1 CS 담당자·총괄은 403, 재인증이 없으면 403, 빈 사유는 400, 부정 예매 제한은 409이고 제한은 그대로다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    for (const role of ['cs_agent', 'commander', 'operator'] as const) expect((await h.lift(restrictionId, h.withReauth(h.as(role)))).status, role).toBe(403);
    const noReauth = await h.lift(restrictionId, h.as('cs_lead'));
    expect([noReauth.status, typeOf(noReauth.body)]).toEqual([403, 'reauth-required']);
    expect((await h.lift(restrictionId, h.withReauth(h.as('cs_lead')), '  ')).status).toBe(400);
    expect((await h.lift(randomUUID(), h.withReauth(h.as('cs_lead')))).status).toBe(404);
    const fraud = await h.fraudRestrict(randomUUID());
    const refused = await h.lift(fraud.restrictionId, h.withReauth(h.as('cs_lead')));
    expect([refused.status, typeOf(refused.body)]).toEqual([409, 'booking-restriction-needs-case']);
    expect(h.queue.copies.get(acc)?.state).toBe('ACTIVE');
    expect((await h.activeList()).body.items).toHaveLength(2);
  });

  test('R-T13 ⑦-4 소명이 들어와 있어도 먼저 풀 수 있고, 뒤에 그 소명을 받아들이면 새로 풀 것 없이 소명 건만 닫힌다', async () => {
    const h = await harness();
    const acc = randomUUID();
    const restrictionId = await h.confirmed(acc);
    const appealId = randomUUID();
    expect((await h.appeal(restrictionId, { appealId, accountId: acc, submittedAt: CONFIRMED + HOUR })).body).toEqual({ result: 'SUBMITTED' });
    await h.appealCase(appealId);
    expect((await h.lift(restrictionId, h.withReauth(h.as('cs_lead')))).status).toBe(200);
    const calls = h.queue.calls;
    const [appeal] = (await h.restrictionApprovals()).filter((a) => a.reasonCode === 'APPEAL');
    expect((await h.approve(String(appeal!.approvalId), h.withReauth(h.as('cs_lead')))).body.status).toBe('DONE');
    expect(h.queue.calls).toBe(calls);
    expect((await h.casesOf('APPEAL')).map((c) => c.status)).toEqual(['RESOLVED']);
  });
});
