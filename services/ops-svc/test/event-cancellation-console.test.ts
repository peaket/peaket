// SCR-047 관제 화면이 받는 회차 취소 응답: 목록의 공연 이름, 쓰기 뒤의 상세, 재판정을 요구한 까닭, 환불 작업 상태 따라가기(docs/planning/03 §2.11 T11~T15).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { COMMANDER_A, EVENT, JOB, NOW, OPERATOR_B, TENANT, fixture, recordOf, type Fixture } from './event-cancellation-fixtures.js';

const STARTS_AT = NOW + 86_400_000;
const JUDGEMENT = { fault: 'ORGANIZER' as const, reason: '판정', fanNoticeReason: '공연이 취소되었습니다' };
const seed = (f: Fixture, over: Parameters<typeof recordOf>[0] = {}) => {
  const r = recordOf(over);
  f.store.rows.set(r.requestId, r);
  return r;
};
const known = (f: Fixture, eventId = EVENT, title = '겨울 콘서트') => f.behaviour.owners.set(eventId, { promoterId: TENANT, startsAtMs: STARTS_AT, title });

describe('SCR-047 관제가 보는 회차 취소', () => {
  test('SCR-047 목록은 공연 이름과 시작 시각을 싣고 같은 회차는 한 번만 묻는다', async () => {
    const f = fixture();
    known(f);
    seed(f);
    seed(f, { status: 'REJECTED' });
    const { items } = await f.app.list({ limit: 50 });
    expect(items.map((i) => [i.title, i.startsAt])).toEqual([['겨울 콘서트', new Date(STARTS_AT).toISOString()], ['겨울 콘서트', new Date(STARTS_AT).toISOString()]]);
    expect(f.ownerCalls).toEqual([EVENT]);
  });

  test('SCR-047 공연 이름을 읽지 못해도 목록은 열리고, 첫 묶음이 실패하면 나머지 회차를 묻지 않는다', async () => {
    const f = fixture();
    for (let i = 0; i < 25; i += 1) {
      const { eventId } = seed(f, { eventId: randomUUID() });
      f.behaviour.owners.set(eventId, 'throw');
    }
    const { items } = await f.app.list({ limit: 50 });
    expect(items).toHaveLength(25);
    expect(items.every((i) => i.title === undefined)).toBe(true);
    expect(f.ownerCalls).toHaveLength(10);
  });

  test('SCR-047 판정·일시정지·재개의 답은 상세와 같아 공연 이름과 결제사별 진행률이 빠지지 않는다', async () => {
    const f = fixture();
    known(f);
    const judged = await f.app.judge(seed(f).requestId, JUDGEMENT, COMMANDER_A);
    expect(judged).toMatchObject({ status: 'PENDING_APPROVAL', title: '겨울 콘서트', judgementReason: '판정', dryRun: { targetOrders: 3 } });
    const { requestId } = seed(f, { status: 'RUNNING', refundJobState: 'RUNNING' });
    for (const answer of [await f.app.pause(requestId, COMMANDER_A, { reason: '점검' }), await f.app.resume(requestId, COMMANDER_A, { reason: '점검 끝' })]) {
      expect(answer).toMatchObject({ title: '겨울 콘서트', progress: { total: JOB.total, done: JOB.done } });
      expect(answer.progress?.perPg).toHaveLength(2);
    }
  });

  test('SCR-047 판정 뒤 반려의 사유는 관제에만 남고 파트너에게 보이지 않으며, 다시 판정하면 비워진다', async () => {
    const f = fixture();
    known(f);
    const { requestId } = seed(f, { status: 'PENDING_APPROVAL', requestedVia: 'PARTNER', promoterId: TENANT, judgedBy: COMMANDER_A.accountId, fault: 'ORGANIZER' });
    await f.app.reject(requestId, OPERATOR_B, '배상 대상이 빠졌습니다');
    expect(await f.app.get(requestId)).toMatchObject({ status: 'JUDGED', rejectionReason: '배상 대상이 빠졌습니다' });
    expect((await f.app.partnerStatus(EVENT, TENANT)).rejectionReason).toBeNull();
    expect((await f.app.judge(requestId, JUDGEMENT, COMMANDER_A)).rejectionReason).toBeNull();
  });

  test('SCR-047 연기 확정 뒤에는 환급 신청 수와 기한을 싣는다', async () => {
    const f = fixture();
    const closesAt = new Date(STARTS_AT).toISOString();
    f.behaviour.job = { ...JOB, state: 'REFUND_WINDOW', appliedOrders: 7, refundWindowClosesAt: closesAt };
    const { requestId } = seed(f, { kind: 'POSTPONE', status: 'REFUND_WINDOW', refundJobState: 'REFUND_WINDOW', newStartsAt: new Date(STARTS_AT) });
    expect((await f.app.get(requestId)).postponement).toEqual({ refundApplicationCount: 7, refundDeadlineAt: closesAt });
  });
});

describe('SCR-047 환불 작업의 상태를 요청에 옮기기', () => {
  test('SCR-047 다 돌려준 요청은 완료가 되어 진행 중 목록에서 빠지고, 바뀐 것만 감사에 한 번 남긴다', async () => {
    const f = fixture();
    const { requestId } = seed(f, { status: 'RUNNING', refundJobState: 'RUNNING' });
    expect(await f.app.followRefundJobs()).toBe(0);
    f.behaviour.job = { ...JOB, state: 'COMPLETED' };
    expect((await f.app.get(requestId)).status).toBe('COMPLETED');
    expect(await f.app.followRefundJobs()).toBe(1);
    expect(await f.app.followRefundJobs()).toBe(0);
    expect(f.store.rows.get(requestId)).toMatchObject({ status: 'COMPLETED', refundJobState: 'COMPLETED' });
    expect((await f.app.list({ status: ['RUNNING', 'PAUSED'], limit: 50 })).items).toEqual([]);
    expect(f.audit.entries.filter((e) => e.recordType === 'EVENT_CANCELLATION_REFUND_STATE_CHANGED')).toHaveLength(1);
  });

  test('SCR-047 스스로 멈춘 작업은 일시정지가 되고, 확정 도중인 요청과 읽지 못한 작업은 건드리지 않는다', async () => {
    const f = fixture();
    const stopped = seed(f, { status: 'RUNNING', refundJobState: 'RUNNING' });
    const starting = seed(f, { eventId: randomUUID(), status: 'RUNNING', refundJobState: null });
    f.behaviour.job = { ...JOB, state: 'PAUSED' };
    await f.app.followRefundJobs();
    expect(f.store.rows.get(stopped.requestId)?.status).toBe('PAUSED');
    expect(f.store.rows.get(starting.requestId)).toEqual(starting);
    f.behaviour.jobFails = true;
    expect(await f.app.followRefundJobs()).toBe(0);
  });

  test('SCR-047 일시정지를 적는 사이 고리가 판을 올렸으면 새 판에 다시 적어 누가 왜 멈췄는지 남긴다', async () => {
    const f = fixture();
    const { requestId } = seed(f, { status: 'RUNNING', refundJobState: 'RUNNING' });
    const save = f.store.save.bind(f.store);
    let raced = false;
    f.store.save = async (record, audit) => {
      if (!raced) {
        raced = true;
        const now = f.store.rows.get(requestId)!;
        await save({ ...now, version: now.version + 1 });
      }
      return save(record, audit);
    };
    expect((await f.app.pause(requestId, COMMANDER_A, { reason: '결제사 점검' })).status).toBe('PAUSED');
    expect(f.audit.entries.map((e) => e.recordType)).toEqual(['EVENT_CANCELLATION_PAUSED']);
    expect(f.audit.entries[0]!.record.payload).toMatchObject({ reason: '결제사 점검' });
  });
});
