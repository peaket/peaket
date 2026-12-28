// PRF-175(BAT-012) 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) CS 건과 '시스템 잘못이 확인된 환불'(ADR-0106 결정 3, ADR-0400).
// purchase-svc가 POST /internal/v1/cs-cases로 보내는 모양(eventKey·kind·sourceId = 주문 ID·category = 과금 사건 종류·createdAt)을 그대로 쓴다.
// 기한 확인 4시간(벽시계)은 TICKET_NOT_ISSUED와 같은 [가정]이다(계획 docs/review/plans/BAT-011.md '잔여 2026-12-03').
// 실제 AppModule(메모리)에 승인 수명주기를 꽂고, purchase 주문 근거(approval-basis)만 짝 가짜(ApprovalLifecycleTargets를 satisfies)로 바꾼다.
// PRF-175 S-03·S-06·S-07·S-08·S-10·S-12(시험 담당 claude-wave-cs-test-prf175, 계획 docs/review/plans/PRF-175.md §5): purchase 본문 짝 표, 해결 뒤 재전송·4시간 경계,
// 승인 역할·1원 경계, 거절(역할·종류·없는 건·근거·사유 길이·남는 칸·다시 발권), 승인 전 실행 0과 다른 cs_lead 1인 실행, 화면 생성 클라이언트 ↔ 서버.
// 정본: docs/features/transfer-refund.md §3.2(cs_lead 1인)·§7.1 '닫힌 주문에 과금' 행·§7.2 '첫 구현의 수명주기 규칙'(요청자 포함 2, 요청자 표는 세지 않음, 승인 ID가 멱등키),
// openapi createOpsCaseSystemRefund(cs_lead, reason 1~2,000자·남는 칸 없음, 201·403·404·409)·createOpsCaseTicketReissue(미발권만), d5 §7.6 SCR-045 '닫힌 주문에 과금' 행.
// 실행 포트(executors)는 purchase ApprovalRefunds를 부르는 다른 서비스 경계라 포트를 satisfies한 기록 대역이고, 답 모양은 purchase test-int/approval-refund.int.test.ts의 실제 답이다.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { caseViewOf, errorOf, systemRefundPanelOf } from '../../../apps/console-host/src/pages/cs-inbox/model/live.js';
import { AppModule } from '../src/app.module.js';
import type { ApprovalLifecycleDeps } from '../src/modules/approvals/index.js';
import { CasesController, deadlinesOf, MemoryCsCaseStore, ReceiveCaseRequested, weekendOnlyCalendar } from '../src/modules/cases/index.js';
import type { ApprovalReauthVerifier, ReauthAct } from '../src/modules/payouts/index.js';
import { caught, screenApi, type ScreenResponse } from './cs-screen-api.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T01:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();
const PAYER = randomUUID();
const bases = new Map<string, { refundableAmount: number }>();

const targets = {
  async basis(_kind: string, targetRef: string) {
    const b = bases.get(targetRef);
    return b ? { targetAccountId: PAYER, orderId: targetRef, refundableAmount: b.refundableAmount, entryRecorded: false } : undefined;
  },
  async changed() {
    return 'OK' as const;
  },
} satisfies NonNullable<ApprovalLifecycleDeps['targets']>;

type Executors = NonNullable<ApprovalLifecycleDeps['executors']>;
/** 승인 뒤 실행 호출(purchase ApprovalRefunds 경계). 시험마다 대상 주문으로 걸러 본다 */
const refundCalls: Parameters<Executors['refund']>[0][] = [];
const executors = {
  async refund(i: Parameters<Executors['refund']>[0]) {
    refundCalls.push(i);
    // purchase ApprovalRefunds는 첫 취소 행 ID로 승인 ID를 쓰고 남은 환급액 전액을 답한다(test-int/approval-refund.int.test.ts R-T26 ①)
    return { status: 'REFUNDED' as const, cancellationId: i.approvalId, refundAmount: i.amount };
  },
  async reclaim(): ReturnType<Executors['reclaim']> {
    throw new Error('이 시험은 양도 회수를 부르지 않는다');
  },
} satisfies Executors;

/** 승인 재인증 대역: 정한 토큰이면 그 세션의 계정이 다시 인증한 것으로 답한다(approval-lifecycle-http.test.ts의 TestReauth와 같은 꼴) */
const reauthSessions = new Map<string, string>();
class TestReauth implements ApprovalReauthVerifier {
  async verify(token: string | undefined, o: { sessionId: string; act: ReauthAct }): Promise<{ accountId: string; factors: string[] }> {
    if (token !== 'approval-token' || o.act !== 'APPROVAL') throw Object.assign(new Error('reauth-required'), { type: 'reauth-required', status: 403 });
    return { accountId: reauthSessions.get(o.sessionId) ?? '', factors: ['password', 'totp'] };
  }
}

const clock = fakeClock({ now: NOW });
let shifted = 0;
/** 시계를 민다(PRF-175 S-06 기한 경계). 시험이 끝나면 afterEach가 되돌린다 */
const shift = (ms: number): void => {
  clock.advance(ms);
  shifted += ms;
};
afterEach(() => {
  clock.advance(-shifted);
  shifted = 0;
});

let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-charged-closed',
    module: AppModule.register({ memory: true, approvals: { reauth: new TestReauth(), lifecycle: { targets, executors } } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

const open = (orderId: string, category = 'APPROVED', eventKey = randomUUID()) =>
  svc.http.inject({
    method: 'POST',
    url: '/internal/v1/cs-cases',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ eventKey, kind: 'CHARGED_ON_CLOSED_ORDER', sourceId: orderId, category, createdAt: new Date(NOW).toISOString() }),
  });
const post = (url: string, who: Record<string, string>, payload?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

/** 한 대상의 승인 업무(모든 종류 목록에서 대상으로 거른다) */
const approvalsOf = async (targetRef: string): Promise<Record<string, unknown>[]> => {
  const r = await get('/v1/ops/approval-requests?limit=100', identity.ops('cs_lead'));
  expect(r.statusCode, r.payload).toBe(200);
  return (json(r).items as Record<string, unknown>[]).filter((a) => a.targetRef === targetRef);
};
/** 한 주문의 CHARGED_ON_CLOSED_ORDER 건(세 상태 모두, 쪽을 끝까지 넘긴다): [caseId, status] */
const casesOf = async (orderId: string): Promise<[string, string][]> => {
  const lead = identity.ops('cs_lead');
  const out: [string, string][] = [];
  for (const status of ['OPEN', 'IN_PROGRESS', 'RESOLVED']) {
    let cursor: string | null = null;
    do {
      const r = await get(`/v1/ops/cases?kind=CHARGED_ON_CLOSED_ORDER&status=${status}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, lead);
      expect(r.statusCode, r.payload).toBe(200);
      const page = json(r) as { items: { caseId: string; targetRef: string; status: string }[]; nextCursor: string | null };
      for (const c of page.items) if (c.targetRef === orderId) out.push([c.caseId, c.status]);
      cursor = page.nextCursor;
    } while (cursor);
  }
  return out;
};
/** 승인(재인증 토큰·지금 판의 If-Match와 함께) */
const approve = async (who: Record<string, string>, approvalId: string) => {
  reauthSessions.set(who['x-session-id']!, who['x-user-id']!);
  const version = Number(json(await get(`/v1/ops/approval-requests/${approvalId}`, who)).version);
  return svc.http.inject({
    method: 'POST',
    url: `/v1/ops/approval-requests/${approvalId}/approvals`,
    headers: { ...who, 'content-type': 'application/json', 'x-reauth-token': 'approval-token', 'If-Match': `"${version}"` },
    payload: '{}',
  });
};
/** 남은 환급액을 정해 건 하나를 연다 */
const openWithBasis = async (refundableAmount: number): Promise<{ orderId: string; caseId: string }> => {
  const orderId = randomUUID();
  bases.set(orderId, { refundableAmount });
  const r = await open(orderId);
  expect(r.statusCode, r.payload).toBe(202);
  return { orderId, caseId: json(r).caseId as string };
};
const caseStatus = async (caseId: string): Promise<unknown> => json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead'))).status;

describe('PRF-175 닫힌 주문 과금 CS 건', () => {
  test('P-T39 ④ PRF-175 ① ops가 CHARGED_ON_CLOSED_ORDER 건을 받아 열고, 같은 eventKey 재전송은 같은 건이다', async () => {
    const orderId = randomUUID();
    const eventKey = randomUUID();
    const first = await open(orderId, 'APPROVED', eventKey);
    expect(first.statusCode).toBe(202);
    const body = json(first);
    expect(body).toEqual({ accepted: true, caseId: expect.any(String) });
    expect(json(await open(orderId, 'APPROVED', eventKey))).toEqual({ accepted: true, caseId: body.caseId });

    const lead = identity.ops('cs_lead');
    const view = json(await get(`/v1/ops/cases/${body.caseId as string}`, lead));
    expect(view).toMatchObject({ kind: 'CHARGED_ON_CLOSED_ORDER', targetRef: orderId, category: 'APPROVED', status: 'OPEN', resultDueAt: new Date(NOW + 4 * HOUR).toISOString() });
  });

  test('P-T39 ④ PRF-175 ② 기한은 결과 칸 하나, 벽시계 4시간이다(영업일 달력과 무관)', () => {
    const friday = Date.parse('2026-12-04T14:30:00.000Z');
    const d = deadlinesOf({ kind: 'CHARGED_ON_CLOSED_ORDER', category: 'AWAITING_DEPOSIT', baseMs: friday }, weekendOnlyCalendar);
    expect(d).toEqual({ progressDueMs: null, resultDueMs: friday + 4 * HOUR });
  });

  test('P-T39 ④ PRF-175 ③ cs_lead의 시스템 잘못 환불은 주문 ID·남은 환급액으로 SYSTEM_FAULT_REFUND 승인(사유 코드 CHARGED_ON_CLOSED_ORDER)을 만들고 건을 해결한다', async () => {
    const orderId = randomUUID();
    bases.set(orderId, { refundableAmount: 77_000 });
    const caseId = json(await open(orderId)).caseId as string;
    const lead = identity.ops('cs_lead');
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, lead, { reason: '닫힌 주문에 승인이 늦게 와 과금됨' });
    expect(r.statusCode, r.payload).toBe(201);
    expect(json(r)).toMatchObject({ kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount: 77_000, reasonCode: 'CHARGED_ON_CLOSED_ORDER', status: 'PENDING_APPROVAL' });
    expect(json(await get(`/v1/ops/cases/${caseId}`, lead))).toMatchObject({ status: 'RESOLVED' });
  });

  test('P-T39 ④ PRF-175 ④ 다시 발권은 이 종류에 409이고, 남은 환급액이 0이면 시스템 잘못 환불도 409이며 건은 열린 채다', async () => {
    const orderId = randomUUID();
    bases.set(orderId, { refundableAmount: 0 });
    const caseId = json(await open(orderId)).caseId as string;
    const agent = identity.ops('cs_agent');
    const reissue = await post(`/v1/ops/cases/${caseId}/ticket-reissue`, agent);
    expect(reissue.statusCode).toBe(409);
    const lead = identity.ops('cs_lead');
    const nothing = await post(`/v1/ops/cases/${caseId}/system-refund`, lead, { reason: '환불' });
    expect(nothing.statusCode).toBe(409);
    expect(json(nothing).type).toContain('case-nothing-to-refund');
    expect(json(await get(`/v1/ops/cases/${caseId}`, lead))).toMatchObject({ status: 'OPEN' });
  });
});

// PRF-175 S-03: purchase test/prf175-charged-closed-case.test.ts가 어댑터 본문을 같은 표와 견준다(P-T75 꼴 짝, 두 서비스가 한 파일을 읽는다)
interface BodyCase {
  name: string;
  body: Record<string, unknown> & { sourceId: string; category: string; createdAt: string };
}
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('../../purchase-svc/test/fixtures/charged-closed-case-body.json', import.meta.url)), 'utf8')) as { nowMs: number; cases: BodyCase[] };

describe('PRF-175 S-03 purchase 본문 짝 표를 실제 받는 층에 넣는다', () => {
  test('P-T39 ④ PRF-175 S-03 표의 본문마다 accepted: true·caseId이고 건 하나(대상 = 주문 ID, category = 사건 종류, OPEN, 진행 기한 없음, 결과 기한 = createdAt + 4시간)이며 다시 보내도 같은 건이다', async () => {
    expect(FIXTURE.cases).toHaveLength(2);
    for (const c of FIXTURE.cases) {
      const store = new MemoryCsCaseStore();
      const controller = new CasesController(new ReceiveCaseRequested(store), fakeClock({ now: FIXTURE.nowMs }));
      const first = await controller.create(c.body);
      expect(first, c.name).toMatchObject({ accepted: true, caseId: expect.any(String) });
      expect([...store.cases.values()], c.name).toEqual([
        expect.objectContaining({ caseId: first.caseId, kind: 'CHARGED_ON_CLOSED_ORDER', targetRef: c.body.sourceId, category: c.body.category, status: 'OPEN', progressDueAtMs: null, resultDueAtMs: Date.parse(c.body.createdAt) + 4 * HOUR }),
      ]);
      expect(await controller.create(c.body), `${c.name} 다시`).toEqual(first);
      expect(store.cases.size, `${c.name} 다시`).toBe(1);
    }
  });

  // 시험 리뷰 TR-07: 같은 본문을 실제 Fastify 내부 경로(JSON 파싱·본문 검사·가드)로 보낸다. purchase 어댑터는 JSON.stringify(본문)을 보낸다
  test('P-T39 ④ PRF-175 S-03 표의 본문을 실제 내부 경로 POST /internal/v1/cs-cases로 보내면 202 accepted: true·caseId이고, 상세가 종류·대상·category·결과 기한(createdAt + 4시간)을 주며 다시 보내도 같은 건이다', async () => {
    const send = (body: Record<string, unknown>) =>
      svc.http.inject({ method: 'POST', url: '/internal/v1/cs-cases', headers: { 'content-type': 'application/json', 'x-peaket-internal-token': 'it-token' }, payload: JSON.stringify(body) });
    for (const c of FIXTURE.cases) {
      const r = await send(c.body);
      expect(r.statusCode, `${c.name} ${r.payload}`).toBe(202);
      const caseId = json(r).caseId as string;
      expect(json(r), c.name).toEqual({ accepted: true, caseId: expect.any(String) });
      expect(json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead'))), c.name).toMatchObject({
        caseId,
        kind: 'CHARGED_ON_CLOSED_ORDER',
        targetRef: c.body.sourceId,
        category: c.body.category,
        resultDueAt: new Date(Date.parse(c.body.createdAt) + 4 * HOUR).toISOString(),
      });
      const again = await send(c.body);
      expect([again.statusCode, json(again)], `${c.name} 다시`).toEqual([202, { accepted: true, caseId }]);
      expect((await casesOf(c.body.sourceId)).map(([id]) => id), `${c.name} 다시`).toEqual([caseId]);
    }
  });
});

describe('PRF-175 S-06 해결 뒤 재전송과 확인 기한 경계', () => {
  test('P-T39 ④ PRF-175 S-06 해결된 건에 같은 eventKey를 다시 보내면 같은 건이고 해결 그대로이며 새 건은 0이다(transfer-refund §7.1 첫 구현 받는 종류)', async () => {
    const orderId = randomUUID();
    const eventKey = randomUUID();
    bases.set(orderId, { refundableAmount: 10_000 });
    const caseId = json(await open(orderId, 'APPROVED', eventKey)).caseId as string;
    expect((await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '닫힌 주문에 늦은 승인' })).statusCode).toBe(201);
    const again = await open(orderId, 'APPROVED', eventKey);
    expect([again.statusCode, json(again)]).toEqual([202, { accepted: true, caseId }]);
    expect(json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead')))).toMatchObject({ status: 'RESOLVED', dueState: 'NONE' });
    expect(await casesOf(orderId)).toEqual([[caseId, 'RESOLVED']]);
  });

  // 시험 리뷰 TR-05: 기한 정각의 기대값은 같은 기한 규칙(ADR-0364 결정 1·3)의 고정 시험 R-T12 ①(cs-case-deadlines.test.ts '기한 정각부터 넘김')을 따른다.
  // 4시간 건은 열리자마자 '1영업일 전'이 지나 임박이라 임박 여부는 경계 정보가 없어 단언하지 않고, OVERDUE로 바뀌는 때만 본다
  test('P-T39 ④ PRF-175 S-06 확인 기한 4시간 경계: 연 뒤 4시간 − 1ms는 기한 넘김이 아니고, 4시간 정각부터 OVERDUE다(+ 1ms도)', async () => {
    const { caseId } = await openWithBasis(10_000);
    const view = async () => json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead')));
    const opened = await view();
    // 기한은 결과 칸 하나다(진행 기한 칸은 비어 오지 않는다)
    expect([opened.resultDueAt, opened.progressDueAt ?? null]).toEqual([new Date(NOW + 4 * HOUR).toISOString(), null]);
    shift(4 * HOUR - 1);
    const before = await view();
    expect(before.status).toBe('OPEN');
    expect(before.dueState).not.toBe('OVERDUE');
    shift(1);
    expect(await view()).toMatchObject({ status: 'OPEN', dueState: 'OVERDUE' });
    shift(1);
    expect(await view()).toMatchObject({ status: 'OPEN', dueState: 'OVERDUE' });
  });
});

describe('PRF-175 S-07 시스템 잘못 환불 승인 업무의 모양', () => {
  test('P-T39 ④ PRF-175 S-07 남은 환급액 1원(0원 409의 바로 위)이면 201·금액 1이고, 요청자 포함 2인(requiredApprovals 2)·승인 역할 cs_lead라 다른 cs_lead만 승인할 수 있다', async () => {
    const { orderId, caseId } = await openWithBasis(1);
    const requester = identity.ops('cs_lead');
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, requester, { reason: '1원 남은 닫힌 주문' });
    expect(r.statusCode, r.payload).toBe(201);
    const a = json(r);
    expect(a).toMatchObject({
      kind: 'SYSTEM_FAULT_REFUND',
      targetRef: orderId,
      amount: 1,
      reasonCode: 'CHARGED_ON_CLOSED_ORDER',
      reasonText: '1원 남은 닫힌 주문',
      requiredApprovals: 2,
      approvals: [],
      status: 'PENDING_APPROVAL',
      requestedBy: expect.objectContaining({ adminAccountId: requester['x-user-id'] }),
      canApprove: false,
    });
    // 요청자와 승인할 수 있는 역할만 읽고, 그 밖은 없는 업무와 같은 404다(openapi getOpsApprovalRequest)
    for (const [role, status, can] of [
      ['cs_lead', 200, true],
      ['cs_agent', 404, undefined],
      ['commander', 404, undefined],
      ['operator', 404, undefined],
    ] as const) {
      const v = await get(`/v1/ops/approval-requests/${a.approvalId as string}`, identity.ops(role));
      expect([v.statusCode, json(v).canApprove], role).toEqual([status, can]);
    }
    expect(await approvalsOf(orderId)).toHaveLength(1);
    expect(await caseStatus(caseId)).toBe('RESOLVED');
  });
});

describe('PRF-175 S-08 시스템 잘못 환불 거절', () => {
  test.each(['cs_agent', 'operator', 'commander', 'viewer'] as const)('P-T39 ④ PRF-175 S-08 %s의 시스템 잘못 환불은 403이고 승인 업무 0·건은 열린 채다', async (role) => {
    const { orderId, caseId } = await openWithBasis(10_000);
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops(role), { reason: '환불' });
    expect(r.statusCode, r.payload).toBe(403);
    expect(await approvalsOf(orderId)).toEqual([]);
    expect(await caseStatus(caseId)).toBe('OPEN');
  });

  test.each([
    ['REFUND_FAILED', 'REFUND'],
    ['FLAGGED', 'ENTRY_AFTER_CANCEL'],
    ['REFUND_ACCOUNT_PENDING', 'REFUND'],
    ['DISPUTE', 'INQUIRY_DISPUTE'],
  ] as const)('P-T39 ④ PRF-175 S-08 미발권·닫힌 주문 과금이 아닌 %s 건은 409 case-not-refundable이고 승인 업무 0·건은 열린 채다', async (kind, category) => {
    const ref = randomUUID();
    bases.set(ref, { refundableAmount: 10_000 });
    const o = await svc.http.inject({
      method: 'POST',
      url: '/internal/v1/cs-cases',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ eventKey: randomUUID(), kind, sourceId: ref, category, createdAt: new Date(NOW).toISOString() }),
    });
    const caseId = json(o).caseId as string;
    expect(json(o)).toMatchObject({ accepted: true, caseId: expect.any(String) });
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '환불' });
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, expect.stringContaining('case-not-refundable')]);
    expect(await approvalsOf(ref)).toEqual([]);
    expect(await caseStatus(caseId)).toBe('OPEN');
  });

  test('P-T39 ④ PRF-175 S-08 없는 건은 404이고, 근거(purchase 주문)가 없는 건도 404이며 승인 업무 0·건은 열린 채다', async () => {
    const lead = identity.ops('cs_lead');
    const missing = await post(`/v1/ops/cases/${randomUUID()}/system-refund`, lead, { reason: '환불' });
    expect([missing.statusCode, json(missing).type]).toEqual([404, expect.stringContaining('not-found')]);
    const orderId = randomUUID();
    const caseId = json(await open(orderId)).caseId as string;
    const noBasis = await post(`/v1/ops/cases/${caseId}/system-refund`, lead, { reason: '환불' });
    expect([noBasis.statusCode, json(noBasis).type]).toEqual([404, expect.stringContaining('approval-target-not-found')]);
    expect(await approvalsOf(orderId)).toEqual([]);
    expect(await caseStatus(caseId)).toBe('OPEN');
  });

  test.each([
    ['빈 사유', { reason: '' }],
    ['사유 2,001자', { reason: '가'.repeat(2_001) }],
    ['이모지를 섞은 사유 2,001 코드 포인트', { reason: `${'가'.repeat(2_000)}🎫` }],
    ['사유 없음', {}],
    ['남는 칸(amount)', { reason: '환불', amount: 1 }],
    ['사유가 글이 아님', { reason: 2_000 }],
  ] as const)('P-T39 ④ PRF-175 S-08 %s은 400 invalid-body이고 승인 업무 0·건은 열린 채다', async (_name, body) => {
    const { orderId, caseId } = await openWithBasis(10_000);
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), body);
    expect([r.statusCode, json(r).type], r.payload).toEqual([400, expect.stringContaining('invalid-body')]);
    expect(await approvalsOf(orderId)).toEqual([]);
    expect(await caseStatus(caseId)).toBe('OPEN');
  });

  test.each([
    ['사유 1자', '가'],
    ['사유 2,000자', '가'.repeat(2_000)],
    // openapi maxLength는 코드 포인트로 센다(JSON Schema). UTF-16으로는 2,001이다
    ['이모지를 섞은 사유 2,000 코드 포인트', `${'가'.repeat(1_999)}🎫`],
  ] as const)('P-T39 ④ PRF-175 S-08 %s는 201이고 그 사유를 그대로 싣는다', async (_name, reason) => {
    const { orderId, caseId } = await openWithBasis(10_000);
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason });
    expect(r.statusCode, r.payload).toBe(201);
    expect(json(r)).toMatchObject({ targetRef: orderId, reasonText: reason });
    expect(await caseStatus(caseId)).toBe('RESOLVED');
  });

  test('P-T39 ④ PRF-175 S-08 다시 발권은 이 종류에 없다: cs_agent·cs_lead 모두 409 case-action-not-applicable이고 건은 열린 채다', async () => {
    const { caseId } = await openWithBasis(10_000);
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      const r = await post(`/v1/ops/cases/${caseId}/ticket-reissue`, identity.ops(role));
      expect([r.statusCode, json(r).type], role).toEqual([409, expect.stringContaining('case-action-not-applicable')]);
    }
    expect(await caseStatus(caseId)).toBe('OPEN');
  });
});

describe('PRF-175 S-10 승인 전 실행 0과 다른 cs_lead 1인 실행', () => {
  test('P-T39 ④ PRF-175 S-10 요청 직후 실행 0, 요청자 본인 승인은 403 approval-self-not-allowed(표 0), 다른 cs_lead 1인 승인으로 같은 승인 ID가 한 번 실행되어 DONE이고 다시 승인해도 실행은 한 번이다', async () => {
    const { orderId, caseId } = await openWithBasis(10_000);
    const requester = identity.ops('cs_lead');
    const a = json(await post(`/v1/ops/cases/${caseId}/system-refund`, requester, { reason: '닫힌 주문에 늦은 승인' }));
    const approvalId = a.approvalId as string;
    const calls = () => refundCalls.filter((c) => c.targetRef === orderId);
    expect(calls()).toEqual([]);

    const self = await approve(requester, approvalId);
    expect([self.statusCode, json(self).type], self.payload).toEqual([403, expect.stringContaining('approval-self-not-allowed')]);
    expect(json(await get(`/v1/ops/approval-requests/${approvalId}`, requester))).toMatchObject({ approvals: [], status: 'PENDING_APPROVAL' });
    expect(calls()).toEqual([]);

    const other = identity.ops('cs_lead');
    const ok = await approve(other, approvalId);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok)).toMatchObject({ approvalId, status: 'DONE', approvals: [other['x-user-id']] });
    expect(calls()).toEqual([{ approvalId, kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, targetAccountId: PAYER, amount: 10_000, reasonText: '닫힌 주문에 늦은 승인' }]);

    const again = await approve(other, approvalId);
    expect(again.statusCode, again.payload).toBe(409);
    expect(calls()).toHaveLength(1);
    expect(await approvalsOf(orderId)).toHaveLength(1);
  });
});

// PRF-175 S-12: 화면(apps/console-host ConnectedPage)과 같은 생성 클라이언트·값 해석으로 실제 ops-svc(메모리)의 경로를 부른다(MSW 없음).
// 이 묶음의 승인 근거·실행 포트가 꽂힌 조립이 이 파일에 있어 cs-inbox-screen-link.test.ts(근거 포트 없는 csHarness) 대신 여기에 둔다.
const OPS_ENDPOINTS = new URL('../../../packages/api-client/src/gen/endpoints/ops/ops.ts', import.meta.url).href;

describe('PRF-175 S-12 SCR-045 화면 ↔ ops-svc(닫힌 주문 과금)', () => {
  test('P-T39 ④ PRF-175 S-12 상세 → cs_lead 패널 → createOpsCaseSystemRefund 201 → 건 해결·패널 없음. cs_agent 패널에는 환불 단추가 없고 서버도 403(화면은 forbidden)이다', async () => {
    const { orderId, caseId } = await openWithBasis(10_000);
    const lead = identity.ops('cs_lead');
    const agent = identity.ops('cs_agent');
    let who = lead;
    const api = await screenApi(svc, () => who);
    // type-escape: api-client 원본은 NodeNext 타입 검사 밖이라 경로를 값으로 늦게 가져오고 쓰는 면만 묶는다(cs-screen-api.ts와 같은 까닭) PRF-175
    const ops = (await import(/* @vite-ignore */ OPS_ENDPOINTS)) as { createOpsCaseSystemRefund(caseId: string, body: { reason: string }): Promise<ScreenResponse> };

    const view = caseViewOf((await api.getOpsCase(caseId)).data);
    expect(view).toMatchObject({ caseId, kind: 'CHARGED_ON_CLOSED_ORDER', targetRef: orderId, category: 'APPROVED', status: 'OPEN' });
    expect(systemRefundPanelOf(view!.kind, 'cs_lead', view!.status)).toMatchObject({ heading: '닫힌 주문에 과금', canRefund: true, canReissue: false, leadOnlyNote: null });
    expect(systemRefundPanelOf(view!.kind, 'cs_agent', view!.status)).toMatchObject({ canRefund: false, canReissue: false, leadOnlyNote: '시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다.' });

    who = agent;
    const denied = await caught(ops.createOpsCaseSystemRefund(caseId, { reason: '환불' }));
    expect([denied.status, errorOf(denied).kind]).toEqual([403, 'forbidden']);
    expect(await caseStatus(caseId)).toBe('OPEN');

    who = lead;
    const r = await ops.createOpsCaseSystemRefund(caseId, { reason: '닫힌 주문에 늦은 승인' });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount: 10_000, reasonCode: 'CHARGED_ON_CLOSED_ORDER', status: 'PENDING_APPROVAL' });
    const after = caseViewOf((await api.getOpsCase(caseId)).data);
    expect(after).toMatchObject({ status: 'RESOLVED', dueState: 'NONE' });
    expect(systemRefundPanelOf(after!.kind, 'cs_lead', after!.status)).toBeNull();
    expect(api.sent.filter((s) => s.method === 'POST').map((s) => s.path)).toEqual([`/v1/ops/cases/${caseId}/system-refund`, `/v1/ops/cases/${caseId}/system-refund`]);
  });
});
