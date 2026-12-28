// 회차 취소 요청·판정·2인 확정(BAT-425 GAT-130 잔여, FR-055, POL-038) 단위 시험.
// BAT-420(2026-11-16, 시험 담당): 정본이 바뀌어(transfer-refund §5 '요청 두 길'·'판정·미리보기·확정의 차례') 요청은 판매 중지·재인증·멱등 키를,
// 판정은 미리보기(PENDING_APPROVAL)를, 확정은 판매 멈춤을 거친다. 같은 회차의 진행 중 요청은 event-cancellation-active, 판정 뒤 반려는 JUDGED다.
import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { EventCancellations, type EventCancellationReauth } from '../src/modules/event-cancellations/application/event-cancellations.js';
import { EventCancellationProblem } from '../src/modules/event-cancellations/domain/event-cancellation.js';
import { MemoryEventCancellationStore } from '../src/modules/event-cancellations/adapters/memory-store.js';
import type { EventCancellationDryRun } from '../src/modules/event-cancellations/domain/event-cancellation.js';
import type { EventRefundReader, EventRefundStarter, EventSaleStopper, SaleSuspensionLookup } from '../src/modules/event-cancellations/domain/ports.js';
import { okHolds } from './event-cancellation-fixtures.js';

const EVENT = '01900000-0000-7000-8000-000000000001';
const COMMANDER = { accountId: '01900000-0000-7000-8000-000000000002', sessionId: 's-c', role: 'commander' };
const OPERATOR = { accountId: '01900000-0000-7000-8000-000000000003', sessionId: 's-o', role: 'operator' };
const NOW = Date.parse('2026-11-15T08:00:00.000Z');
const tokenFor = (accountId: string, act = 'APPROVAL') => `${act}:${accountId}`;

const reauth: EventCancellationReauth = {
  verify: async (token, o) => {
    if (token === undefined) throw new EventCancellationProblem('reauth-required', 403, '다시 인증해 주세요');
    const [act, accountId] = token.split(':');
    if (act !== o.act) throw new EventCancellationProblem('reauth-required', 403, '다시 인증해 주세요');
    return { accountId: accountId ?? '', factors: ['passkey'] };
  },
};
const DRY_RUN: EventCancellationDryRun = { targetOrders: 2, refundTotal: 66_666, compensationTargets: 2, compensationTotal: 6_668, perPg: [{ pg: 'TOSS', orders: 2, estimatedSeconds: 1 }] };
const suspension: SaleSuspensionLookup = { isSuspended: async () => true };
const reader: EventRefundReader = { preview: async () => DRY_RUN, job: async () => ({ state: 'RUNNING', total: 2, done: 0, failed: 0, perPg: [] }) };
const stopper: EventSaleStopper = { stop: async () => undefined };
const idem = (accountRef: string) => ({ accountRef, operation: 'CREATE_EVENT_CANCELLATION', key: randomUUID(), requestHash: new Uint8Array(createHash('sha256').update(randomUUID()).digest()) });

const fixture = (withRefunds = true) => {
  const audit = new MemoryAuditChain();
  const store = new MemoryEventCancellationStore(audit);
  const calls: string[] = [];
  const refunds: EventRefundStarter = {
    start: async (i) => {
      calls.push(`start:${i.requestId}:${i.fault}`);
      return { jobId: i.requestId, state: 'RUNNING' };
    },
    pause: async (i) => {
      calls.push(`pause:${i.requestId}:${i.pg ?? 'ALL'}`);
      return { jobId: i.requestId, state: 'PAUSED' };
    },
    resume: async (i) => {
      calls.push(`resume:${i.requestId}:${i.pg ?? 'ALL'}`);
      return { jobId: i.requestId, state: 'RUNNING' };
    },
  };
  const app = new EventCancellations(store, withRefunds ? refunds : undefined, () => NOW, audit, reauth, { suspension, reader, stopper, holds: okHolds() });
  return { store, calls, app, audit };
};

const request = (f: ReturnType<typeof fixture>, reason = '공연 취소', eventId = EVENT) => f.app.request({ eventId, reason }, COMMANDER, tokenFor(COMMANDER.accountId), idem(COMMANDER.accountId));
const approve = (f: ReturnType<typeof fixture>, requestId: string, actor = OPERATOR, token = tokenFor(OPERATOR.accountId)) => f.app.approve(requestId, actor, token);

describe('회차 취소 요청 [BAT-425]', () => {
  test('commander가 요청하고 판정한 뒤 판정자가 아닌 operator가 재인증 뒤 확정하면 일괄 환불을 시작한다', async () => {
    const f = fixture();
    const r = await request(f);
    expect(r).toMatchObject({ eventId: EVENT, kind: 'CANCEL', status: 'REQUESTED' });
    const j = await f.app.judge(r.requestId, { fault: 'ORGANIZER', reason: '주최 측 사정', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    expect(j).toMatchObject({ status: 'PENDING_APPROVAL', fault: 'ORGANIZER' });
    await expect(approve(f, r.requestId, COMMANDER)).rejects.toMatchObject({ type: 'approver-ineligible', status: 403 });
    const a = await approve(f, r.requestId);
    expect(a).toMatchObject({ status: 'RUNNING', progress: { state: 'RUNNING' } });
    expect(f.calls).toEqual([`start:${r.requestId}:ORGANIZER`]);
    await expect(f.app.judge(r.requestId, { fault: 'ORGANIZER', reason: '뒤', fanNoticeReason: '뒤' }, COMMANDER)).rejects.toMatchObject({ type: 'judgement-not-allowed', status: 409 });
    expect(f.audit.entries.map((e) => e.recordType)).toEqual(['EVENT_CANCELLATION_REQUESTED', 'EVENT_CANCELLATION_JUDGED', 'EVENT_CANCELLATION_PREVIEWED', 'EVENT_CANCELLATION_APPROVED', 'EVENT_CANCELLATION_STARTED']);
  });

  test('SEC-02 확정은 재인증 토큰이 없거나 다른 계정·다른 동작이면 거절한다', async () => {
    const f = fixture();
    const r = await request(f);
    await f.app.judge(r.requestId, { fault: 'ORGANIZER', reason: 'x', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    await expect(f.app.approve(r.requestId, OPERATOR)).rejects.toMatchObject({ type: 'reauth-required', status: 403 });
    await expect(approve(f, r.requestId, OPERATOR, tokenFor(COMMANDER.accountId))).rejects.toMatchObject({ type: 'reauth-required', status: 403 });
    await expect(approve(f, r.requestId, OPERATOR, tokenFor(OPERATOR.accountId, 'WITHDRAW'))).rejects.toMatchObject({ type: 'reauth-required', status: 403 });
    expect(f.calls).toEqual([]);
  });

  test('판정 전 확정은 409이고, 같은 회차의 진행 중 요청은 하나만 받는다', async () => {
    const f = fixture();
    const r = await request(f);
    await expect(approve(f, r.requestId)).rejects.toMatchObject({ type: 'judgement-required', status: 409 });
    await expect(request(f, '또')).rejects.toMatchObject({ type: expect.stringMatching(/(^|\/)event-cancellation-active$/), status: 409, extensions: { requestId: r.requestId } });
  });

  test('R-T36 취소가 끝난 회차는 새 요청을 409 event-cancelled로 막고 미룸도 걸지 않으며, 연기가 끝난 회차와 다른 회차는 받는다', async () => {
    const f = fixture();
    const finish = async (requestId: string, kind: 'CANCEL' | 'POSTPONE') => {
      const now = (await f.store.find(requestId))!;
      expect(await f.store.save({ ...now, kind, status: 'COMPLETED', version: now.version + 1 })).toBe(true);
    };
    const key = idem(COMMANDER.accountId);
    const send = () => f.app.request({ eventId: EVENT, reason: '공연 취소' }, COMMANDER, tokenFor(COMMANDER.accountId), key);
    const first = await send();
    await finish(first.requestId, 'CANCEL');
    await expect(request(f, '또')).rejects.toMatchObject({ type: expect.stringMatching(/(^|\/)event-cancelled$/), status: 409 });
    // 답을 잃어 같은 키로 다시 보낸 요청은 처음 응답을 그대로 준다
    expect((await send()).requestId).toBe(first.requestId);

    const other = '01900000-0000-7000-8000-0000000000aa';
    const postponed = await request(f, '연기', other);
    await finish(postponed.requestId, 'POSTPONE');
    expect((await request(f, '연기한 공연을 취소', other)).status).toBe('REQUESTED');
  });

  test('판정 뒤 반려는 재판정 대기(JUDGED)로 돌리고 미리보기를 지우며, 판정자 본인은 반려할 수 없다', async () => {
    const f = fixture();
    const r = await request(f);
    await f.app.judge(r.requestId, { fault: 'FORCE_MAJEURE', reason: '불가항력', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    await expect(f.app.reject(r.requestId, COMMANDER, '본인')).rejects.toMatchObject({ type: 'approver-ineligible', status: 403 });
    const rej = await f.app.reject(r.requestId, OPERATOR, '증빙 부족');
    expect(rej).toMatchObject({ status: 'JUDGED' });
    expect(rej.dryRun).toBeUndefined();
    await f.app.judge(r.requestId, { fault: 'ORGANIZER', reason: '재판정', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    await approve(f, r.requestId);
    await expect(f.app.reject(r.requestId, OPERATOR, '늦음')).rejects.toMatchObject({ type: 'already-approved', status: 409 });
  });

  test('M4-05 COMPLETED·REFUND_WINDOW를 RUNNING으로 뭉개지 않는다', async () => {
    for (const [jobState, status] of [['COMPLETED', 'COMPLETED'], ['REFUND_WINDOW', 'REFUND_WINDOW']] as const) {
      const audit = new MemoryAuditChain();
      const store = new MemoryEventCancellationStore(audit);
      const app = new EventCancellations(store, { start: async (i) => ({ jobId: i.requestId, state: jobState }), pause: async () => ({ jobId: '', state: 'PAUSED' }), resume: async () => ({ jobId: '', state: 'RUNNING' }) }, () => NOW, audit, reauth, { suspension, reader, stopper, holds: okHolds() });
      const r = await app.request({ eventId: EVENT, reason: '공연 취소' }, COMMANDER, tokenFor(COMMANDER.accountId), idem(COMMANDER.accountId));
      await app.judge(r.requestId, { fault: 'ORGANIZER', reason: 'x', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
      expect(await approve({ app } as never, r.requestId)).toMatchObject({ status });
    }
  });

  test('동시 확정은 하나만 성공하고 다른 하나는 409다', async () => {
    const f = fixture();
    const r = await request(f);
    await f.app.judge(r.requestId, { fault: 'ORGANIZER', reason: 'x', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    const results = await Promise.allSettled([approve(f, r.requestId), approve(f, r.requestId)]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((x) => x.status === 'rejected')).toMatchObject({ reason: { type: 'event-cancellation-conflict', status: 409 } });
  });

  test('R-T22 ② 결제사 몫 하나만 멈추고 다른 몫이 도는 작업은 RUNNING이고, 전체를 멈추면 PAUSED다', async () => {
    const audit = new MemoryAuditChain();
    const store = new MemoryEventCancellationStore(audit);
    const refunds = {
      start: async (i: { requestId: string }) => ({ jobId: i.requestId, state: 'RUNNING' as const }),
      pause: async (i: { pg?: string }) => ({ jobId: '', state: i.pg ? ('RUNNING' as const) : ('PAUSED' as const) }),
      resume: async () => ({ jobId: '', state: 'RUNNING' as const }),
    };
    const app = new EventCancellations(store, refunds, () => NOW, audit, reauth, { suspension, reader, stopper, holds: okHolds() });
    const r = await app.request({ eventId: EVENT, reason: '공연 취소' }, COMMANDER, tokenFor(COMMANDER.accountId), idem(COMMANDER.accountId));
    await app.judge(r.requestId, { fault: 'ORGANIZER', reason: 'x', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    await approve({ app } as never, r.requestId);
    expect(await app.pause(r.requestId, COMMANDER, { pg: 'TOSS', reason: '토스만' })).toMatchObject({ status: 'RUNNING' });
    expect(await app.pause(r.requestId, COMMANDER, { reason: '전체' })).toMatchObject({ status: 'PAUSED' });
  });

  test('멈춤·재개는 purchase-svc 일괄 환불에 그대로 잇고, 실행기가 없으면 503이다', async () => {
    const f = fixture();
    const r = await request(f);
    await f.app.judge(r.requestId, { fault: 'CONTENT_CHANGE', reason: '내용 변경', fanNoticeReason: '공연 내용이 바뀌었습니다' }, COMMANDER);
    await approve(f, r.requestId);
    expect(await f.app.pause(r.requestId, COMMANDER, { pg: 'TOSS', reason: '수동' })).toMatchObject({ status: 'PAUSED' });
    expect(await f.app.resume(r.requestId, COMMANDER, { pg: 'TOSS', reason: '재개' })).toMatchObject({ status: 'RUNNING' });
    expect(f.calls).toEqual([`start:${r.requestId}:CONTENT_CHANGE`, `pause:${r.requestId}:TOSS`, `resume:${r.requestId}:TOSS`]);

    const g = fixture(false);
    const q = await request(g);
    await g.app.judge(q.requestId, { fault: 'ORGANIZER', reason: 'x', fanNoticeReason: '공연이 취소되었습니다' }, COMMANDER);
    await expect(approve(g, q.requestId)).rejects.toMatchObject({ type: 'event-refund-unavailable', status: 503 });
  });
});
