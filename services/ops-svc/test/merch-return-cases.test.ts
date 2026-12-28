// CS가 판단하는 굿즈 반품 건(P-T87, ADR-0628, POL-016 §1.4, openapi createOpsCaseMerchReturnDecision). core-svc는 포트 대역이고 실제 gRPC 왕복은 test-int 몫이다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { WeekendHolidayCalendar } from '../src/modules/cases/domain/business-calendar.js';
import { lateRefundOf } from '../src/modules/cases/domain/merch-return.js';
import type { MerchReturnFact, MerchReturnsPort } from '../src/modules/cases/index.js';
import { caseRequest, csHarness, type CsHarness } from './cs-support.js';

const REASON = { decision: 'ACCEPT', reason: '사진으로 훼손을 확인하지 못함' };

class FakeCore implements MerchReturnsPort {
  down = false;
  decisions: MerchReturnFact['decisions'] = ['ACCEPT', 'DENY'];
  refund: MerchReturnFact['refund'] = null;
  readonly decided: string[] = [];
  async find(): Promise<MerchReturnFact> {
    if (this.down) throw new Error('core 503');
    return { orderNumber: 'M261228000001', productName: '응원봉', quantity: 1, goodsAmount: 10_000, returnFee: 3_000, itemStatus: 'DISPUTED', reason: 'CHANGE_OF_MIND', ticketLinked: false, requestedAtMs: Date.parse('2026-11-20T00:00:00Z'), receivedAtMs: Date.parse('2026-11-23T10:00:00+09:00'), refund: this.refund, rejection: { reasonCode: 'DAMAGED_BY_BUYER', evidence: '모서리가 찢어짐' }, decisions: this.decisions };
  }
  async decide(_itemId: string, decision: 'ACCEPT' | 'DENY'): Promise<'OK' | 'CONFLICT'> {
    if (this.down) throw new Error('core 503');
    if (!this.decisions.includes(decision) && !this.decided.includes(decision)) return 'CONFLICT';
    this.decided.push(decision);
    this.decisions = [];
    return 'OK';
  }
}

let h: CsHarness;
let core: FakeCore;
beforeEach(async () => {
  core = new FakeCore();
  h = await csHarness({ merchReturns: core });
});
afterEach(async () => {
  await h.close();
});

const open = async (kind: 'DISPUTE' | 'RETURN_DELAYED' | 'COMPENSATION_PENDING', category = 'MERCH_RETURN') => {
  const r = await h.intake(caseRequest(kind, { sourceId: randomUUID(), category }));
  expect(r.body.accepted, kind).toBe(true);
  return r.body.caseId!;
};
const decide = async (caseId: string, body: unknown = REASON, o: { role?: 'cs_agent' | 'cs_lead' | 'operator'; ifMatch?: string } = {}) => {
  const r = await h.svc.http.inject({ method: 'POST', url: `/v1/ops/cases/${caseId}/merch-return-decision`, headers: { ...h.as(o.role ?? 'cs_agent'), 'content-type': 'application/json', 'if-match': o.ifMatch ?? '"1"' }, payload: JSON.stringify(body) });
  return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
};

describe('P-T87 굿즈 반품 건', () => {
  test('P-T87 ① 거절된 반품과 늦은 반품을 받아 반품 내용을 싣고, 인정하면 core에 적은 뒤 건을 해결한다', async () => {
    for (const kind of ['DISPUTE', 'RETURN_DELAYED'] as const) {
      core.decisions = ['ACCEPT', 'DENY'];
      const id = await open(kind);
      const detail = await h.get(h.as('cs_agent'), id);
      expect(detail.body.merchReturn, kind).toMatchObject({ orderNumber: 'M261228000001', requestedAt: '2026-11-20T00:00:00.000Z', rejection: { evidence: '모서리가 찢어짐' }, decisions: ['ACCEPT', 'DENY'] });
      expect(detail.body.resultDueAt, kind).toBeDefined();
      const out = await decide(id);
      expect([out.status, out.body.status, out.body.resultNote], kind).toEqual([200, 'RESOLVED', `반품 인정: ${REASON.reason}`]);
    }
    expect(core.decided).toEqual(['ACCEPT', 'ACCEPT']);
  });

  test('P-T87 ② 판이 다르거나 본문이 틀렸거나 CS 담당자가 아니면 core를 부르지 않는다', async () => {
    const id = await open('DISPUTE');
    expect((await decide(id, REASON, { ifMatch: '"9"' })).status).toBe(412);
    for (const bad of [{ decision: 'MAYBE', reason: 'x' }, { decision: 'ACCEPT', reason: '  ' }, { ...REASON, extra: 1 }]) expect((await decide(id, bad)).status).toBe(400);
    expect((await decide(id, REASON, { role: 'operator' })).status).toBe(403);
    expect(core.decided).toEqual([]);
  });

  test('P-T87 ③ core가 답하지 않으면 503이고 건은 열린 채라 다시 누를 수 있다. 상세는 반품 내용만 비운다', async () => {
    const id = await open('DISPUTE');
    core.down = true;
    expect((await decide(id)).status).toBe(503);
    const detail = await h.get(h.as('cs_agent'), id);
    expect([detail.status, detail.body.status, detail.body.merchReturn]).toEqual([200, 'OPEN', null]);
    core.down = false;
    expect((await decide(id)).status).toBe(200);
    expect(await decide(id)).toMatchObject({ status: 409 });
  });

  test('P-T87 ④ 반품의 상태가 바뀌었으면 409다. 판단이 남은 건은 그냥 해결할 수 없고, 남지 않았으면 해결할 수 있다', async () => {
    const id = await open('RETURN_DELAYED');
    core.decisions = ['ACCEPT'];
    expect((await decide(id, { decision: 'DENY', reason: '거절' })).status).toBe(409);
    const close = () => h.patch(h.as('cs_agent'), id, { status: 'RESOLVED', resultNote: '판매자가 도착을 확인함' }, '"1"');
    expect((await close()).status).toBe(409);
    core.down = true;
    expect((await close()).status).toBe(503);
    core.down = false;
    core.decisions = [];
    expect((await close()).status).toBe(200);
  });

  test('P-T87 ⑤ 문의에서 온 분쟁은 반품 판단을 받지 않고, 반품의 분쟁은 문의 답변을 받지 않는다', async () => {
    const inquiry = await open('DISPUTE', 'SELLER_DISPUTE');
    expect((await decide(inquiry)).status).toBe(409);
    expect((await h.get(h.as('cs_agent'), inquiry)).body).not.toHaveProperty('merchReturn');
    const reply = await h.reply(h.as('cs_agent'), await open('DISPUTE'), { kind: 'ANSWER', body: '안내' });
    expect([reply.status, String(reply.body.type)]).toEqual([409, expect.stringContaining('case-not-inquiry')]);
  });
});

describe('P-T90 기한을 넘긴 환급의 지연배상금', () => {
  // 2026-11-23은 월요일이라 3영업일 뒤는 11-26(목)이다
  const late = (refundedAt: string, amount = 50_000, holidays: string[] = []) =>
    lateRefundOf({ receivedAtMs: Date.parse('2026-11-23T10:00:00+09:00'), refund: { amount, refundedAtMs: Date.parse(refundedAt), waitedForAccount: false } }, new WeekendHolidayCalendar(holidays));

  test('P-T90 ③ 기한 다음 날부터 세어 연 15%를 올림하고, 공휴일이 끼면 기한이 밀린다', () => {
    expect(late('2026-11-26T23:59:00+09:00')).toMatchObject({ dueDate: '2026-11-26', lateDays: 0, interest: 0 });
    // 50,000 × 15% × 1 ÷ 365 = 20.5…
    expect(late('2026-11-27T00:01:00+09:00')).toMatchObject({ lateDays: 1, interest: 21 });
    // 73,000 × 15% × 10 ÷ 365 = 300(딱 떨어지면 올리지 않는다)
    expect(late('2026-12-06T12:00:00+09:00', 73_000)).toMatchObject({ lateDays: 10, interest: 300 });
    expect(late('2026-11-27T12:00:00+09:00', 50_000, ['2026-11-25'])).toMatchObject({ dueDate: '2026-11-27', lateDays: 0, interest: 0 });
  });

  test('P-T90 ④ 배상 대기 건은 늦은 날과 금액을 싣고, 판단할 것이 없어 결과를 적고 닫는다. 회차 취소의 배상 대기에는 싣지 않는다', async () => {
    core.decisions = [];
    // 시험 달력의 공휴일 하루가 끼어 기한이 11-27이다
    core.refund = { amount: 50_000, refundedAtMs: Date.parse('2026-11-30T12:00:00+09:00'), waitedForAccount: true };
    const id = await open('COMPENSATION_PENDING');
    expect((await h.get(h.as('cs_agent'), id)).body.merchReturn).toMatchObject({ lateRefund: { refundAmount: 50_000, dueDate: '2026-11-27', lateDays: 3, interest: 62, waitedForAccount: true }, decisions: [] });
    expect((await h.patch(h.as('cs_agent'), id, { status: 'RESOLVED', resultNote: '12-01에 62원을 보냄' }, '"1"')).status).toBe(200);
    expect((await h.get(h.as('cs_agent'), await open('COMPENSATION_PENDING', 'TRANSFER_FAILED'))).body).not.toHaveProperty('merchReturn');
  });
});
