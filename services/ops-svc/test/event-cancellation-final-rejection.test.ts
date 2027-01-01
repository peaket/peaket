// 판정한 회차 취소·연기 요청의 최종 반려(ADR-0719 결정 7, ADR-0721 결정 4, transfer-refund §5 '최종 반려', 시험 R-T58).
// 대역은 event-cancellation-fixtures의 것이고 모두 포트를 구현한다. purchase-svc가 늦은 시작을 막는 쪽은 purchase-svc 통합 시험이 본다.
import { describe, expect, test } from 'vitest';
import { COMMANDER_A, COMMANDER_C, EVENT, JUDGEMENT, NOW, OPERATOR_B, PARTNER_ADMIN, approveBy, fixture, idemOf, ownEvent, pendingApproval, problem, requested, tokenFor, type Fixture } from './event-cancellation-fixtures.js';

const HOLD_MS = 259_200_000;
const REASON = '대관 계약이 그대로 유지됩니다';
const rejectFinally = (f: Fixture, requestId: string, actor = COMMANDER_C, token: string | undefined = tokenFor(actor.accountId)) => f.app.rejectFinally(requestId, actor, REASON, token);

/** 판정까지 끝났고 purchase-svc에는 일괄 환불이 없는 요청 */
async function judged() {
  const f = fixture();
  f.behaviour.jobMissing = true;
  const requestId = await pendingApproval(f);
  f.holdCalls.length = 0;
  return { f, requestId };
}

describe('R-T58 판정한 요청의 최종 반려', () => {
  test('R-T58 ① 요청이 끝나고 까닭과 감사가 남으며, 미뤄 둔 환급을 푼다. 같은 회차에 새 요청을 낼 수 있다', async () => {
    const { f, requestId } = await judged();
    expect(await rejectFinally(f, requestId)).toMatchObject({ status: 'REJECTED', rejectionReason: REASON });
    expect(f.holdCalls).toEqual([{ eventId: EVENT, requestId, held: false }]);
    expect(f.audit.entries.at(-1)).toMatchObject({ recordType: 'EVENT_CANCELLATION_FINALLY_REJECTED', recordId: requestId, payload: { eventId: EVENT, status: 'REJECTED', fault: 'ORGANIZER', reason: REASON, rejectedBy: COMMANDER_C.accountId } });
    expect(await requested(f, EVENT, COMMANDER_A)).toMatchObject({ status: 'REQUESTED' });
  });

  test('R-T58 ② 재판정을 기다리는 요청도 끝낼 수 있고, 다시 열린 판정 대기 건을 닫는다', async () => {
    const { f, requestId } = await judged();
    await f.app.reject(requestId, OPERATOR_B, '귀책을 다시 봐 주세요');
    expect((await rejectFinally(f, requestId)).status).toBe('REJECTED');
    expect(f.caseDone).toEqual([{ requestId, resultNote: '판정했습니다' }, { requestId, resultNote: '최종 반려했습니다' }]);
  });

  test('R-T58 ③ 기획사에는 반려와 까닭이 보이고, 연기 요청도 끝낼 수 있다', async () => {
    const f = fixture();
    f.behaviour.jobMissing = true;
    const startsAtMs = NOW + 10 * 86_400_000;
    const eventId = ownEvent(f, { startsAtMs });
    const { requestId } = await f.app.requestByPartner(eventId, { kind: 'POSTPONE', reason: '출연자 사정', newStartsAt: new Date(startsAtMs + 86_400_000).toISOString() }, PARTNER_ADMIN, idemOf(PARTNER_ADMIN.accountId));
    await f.app.judge(requestId, { ...JUDGEMENT }, COMMANDER_A);
    await rejectFinally(f, requestId);
    expect(await f.app.partnerStatus(eventId, PARTNER_ADMIN.tenantId)).toMatchObject({ status: 'REJECTED', rejectionReason: REASON });
    // 연기는 미룸을 걸지 않으므로, 늦은 시작을 막을 표시를 남기려고 걸었다 바로 푼다
    expect(f.holdCalls).toEqual([{ eventId, requestId, held: true, expiresAtMs: NOW + HOLD_MS }, { eventId, requestId, held: false }]);
  });

  test('R-T58 ④ 재인증이 없거나 다른 사람의 것이면 403이고 아무것도 바뀌지 않는다', async () => {
    const { f, requestId } = await judged();
    for (const token of [undefined, tokenFor(OPERATOR_B.accountId), tokenFor(COMMANDER_C.accountId, { factors: ['password'] })]) {
      await expect(f.app.rejectFinally(requestId, COMMANDER_C, REASON, token)).rejects.toMatchObject(problem('reauth-required', 403));
    }
    expect((await f.store.find(requestId))?.status).toBe('PENDING_APPROVAL');
    expect(f.holdCalls).toEqual([]);
  });

  test('R-T58 ⑤ 판정 전 요청은 보통의 반려로 끝내게 하고, 확정했거나 이미 끝난 요청은 거절한다', async () => {
    const f = fixture();
    const { requestId } = await requested(f);
    await expect(rejectFinally(f, requestId)).rejects.toMatchObject(problem('judgement-required', 409));
    await f.app.judge(requestId, { ...JUDGEMENT }, COMMANDER_A);
    await approveBy(f, requestId);
    await expect(rejectFinally(f, requestId)).rejects.toMatchObject(problem('already-approved', 409));
    const { f: g, requestId: ended } = await judged();
    await rejectFinally(g, ended);
    await expect(rejectFinally(g, ended)).rejects.toMatchObject(problem('event-cancellation-conflict', 409));
  });

  test('R-T58 ⑥ 답을 잃은 확정이 이미 일괄 환불을 시작했으면 거절하고, 시작했는지 모르면 503이다. 요청은 그대로다', async () => {
    const { f, requestId } = await judged();
    f.behaviour.startFails = true;
    await expect(approveBy(f, requestId)).rejects.toThrow('purchase down');
    f.behaviour.jobMissing = false;
    await expect(rejectFinally(f, requestId)).rejects.toMatchObject(problem('already-approved', 409));
    f.behaviour.jobFails = true;
    await expect(rejectFinally(f, requestId)).rejects.toMatchObject(problem('event-refund-unavailable', 503));
    expect((await f.store.find(requestId))?.status).toBe('PENDING_APPROVAL');
  });

  test('R-T58 ⑦ 확정과 최종 반려를 동시에 누르면 하나만 된다', async () => {
    const { f, requestId } = await judged();
    const [approved, rejected] = await Promise.allSettled([approveBy(f, requestId), rejectFinally(f, requestId)]);
    expect([approved.status, rejected.status].sort()).toEqual(['fulfilled', 'rejected']);
    const status = (await f.store.find(requestId))?.status;
    expect(status).toBe(approved.status === 'fulfilled' ? 'RUNNING' : 'REJECTED');
    expect(f.startCalls).toHaveLength(approved.status === 'fulfilled' ? 1 : 0);
  });

  test('R-T58 ⑦ 확정이 미룸을 늘리는 사이 최종 반려가 끝났으면, 확정은 409이고 미룸은 풀린 채로 남는다', async () => {
    const { f, requestId } = await judged();
    f.behaviour.onHold = async (q) => {
      if (!q.held) return;
      f.behaviour.onHold = undefined;
      await rejectFinally(f, requestId);
    };
    await expect(approveBy(f, requestId)).rejects.toMatchObject(problem('event-cancellation-conflict', 409));
    expect(f.holdCalls.at(-1)).toEqual({ eventId: EVENT, requestId, held: false });
    expect(f.startCalls).toEqual([]);
  });

  test('R-T58 ⑧ 반려를 적는 사이 늦은 확정이 일괄 환불을 시작했으면, 반려를 거두고 진행 중으로 맞춘다', async () => {
    const { f, requestId } = await judged();
    f.behaviour.onHold = async () => void (f.behaviour.jobMissing = false);
    await expect(rejectFinally(f, requestId)).rejects.toMatchObject(problem('already-approved', 409));
    expect(await f.store.find(requestId)).toMatchObject({ status: 'RUNNING', refundJobState: 'RUNNING', rejectionReason: null });
    expect(f.errors.map((e) => e.obj)).toEqual([{ event: 'event-cancellation-final-rejection-undone', requestId }]);
  });

  test('R-T58 ⑨ 미룸을 풀지 못해도 반려는 끝나고 경고를 남긴다', async () => {
    const { f, requestId } = await judged();
    f.behaviour.releaseFails = true;
    expect((await rejectFinally(f, requestId)).status).toBe('REJECTED');
    expect(f.warns.map((w) => w.msg)).toEqual(['event-refund-hold-release-failed']);
  });
});
