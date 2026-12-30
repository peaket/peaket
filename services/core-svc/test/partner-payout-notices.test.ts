// N-T52 파트너에게 알리는 지급 문제·정산 계좌 변경·반품 요청(ADR-0682, docs/features/notify.md §4.16·§4.17).
// 가짜는 시계·메일에만 쓰고, 저장소는 운영 구현과 같은 계약 시험을 지나는 메모리 저장소다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { FakeMailTransport, MemoryPartnerNoticeStore, PartnerInboxSources, PartnerNotices, PartnerNotificationWorker, SettlementNoticeHandler } from '../src/modules/notify/index.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');

function setup() {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryPartnerNoticeStore();
  const mail = new FakeMailTransport();
  const promoterId = randomUUID();
  const eventId = randomUUID();
  store.emails.set(promoterId, 'seller@example.test');
  const round = { eventId, productionId: randomUUID(), promoterId, productionTitle: '겨울 콘서트', startsAt: new Date('2026-12-20T10:30:00.000Z') };
  const sources = new PartnerInboxSources({ subjects: { findRound: async () => round, hasSeller: async () => true }, writer: { insert: async (e) => store.inbox.insert(e) }, mails: store, clock });
  const handler = new SettlementNoticeHandler(sources);
  const deliver = async (type: string, fields: Record<string, unknown> = {}) => {
    const value = { promoterId, statementId: randomUUID(), kind: 'EVENT', eventId, pg: 'TOSS', pgStore: 'STANDARD', type, amount: 700_000, occurredAt: new Date(NOW).toISOString(), eventKey: randomUUID(), ...fields };
    const m = { topic: 'trade.settlements', key: promoterId, value: Buffer.from(JSON.stringify(value)), partition: 0, offset: '7' } as unknown as Parameters<SettlementNoticeHandler['decode']>[0]; // type-escape: Kafka 메시지의 나머지 칸은 이 처리기가 읽지 않는다 N-T52
    await handler.handle(handler.decode(m));
  };
  const worker = new PartnerNotificationWorker({ store, mail, clock });
  const inbox = async () => (await store.inbox.list({ promoterId, accountId: randomUUID() }, { cursor: null, limit: 50 })).map((r) => [r.kind, r.vars]);
  return { store, mail, promoterId, deliver, inbox, notices: new PartnerNotices(store, clock, { findRound: async () => undefined }), send: () => worker.processRound(new Date(NOW)) };
}

describe('N-T52 지급 문제', () => {
  test('N-T52 ① 지급 실패는 알림함과 이메일로 알리고 금액은 싣지 않는다. 같은 사건은 한 번이다', async () => {
    const t = setup();
    const eventKey = randomUUID();
    await t.deliver('PAYOUT_FAILED', { eventKey });
    await t.deliver('PAYOUT_FAILED', { eventKey });
    await t.send();
    expect((await t.inbox()).map(([kind]) => kind)).toEqual(['PAYOUT_FAILED']);
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['seller@example.test', '[PEAKET] 정산금을 보내지 못했습니다']]);
    expect(t.mail.sent[0]!.body).toContain('겨울 콘서트 · 회차 2026-12-20 19:30');
    expect(t.mail.sent[0]!.body).not.toContain('700,000');
  });

  test('N-T52 ② 판매자 확인과 예금주 문제는 이메일로도 알리고, 우리가 처리하는 보류는 알림함에만 남긴다', async () => {
    const t = setup();
    for (const holdReason of ['KYC', 'ACCOUNT_MISMATCH', 'BALANCE', 'SALE_SUSPENDED', 'RECALCULATION']) await t.deliver('PAYOUT_HELD', { holdReason });
    await t.send();
    expect((await t.inbox()).map(([, vars]) => (vars as { reason: string }).reason).sort()).toEqual(['ACCOUNT_MISMATCH', 'BALANCE', 'KYC', 'RECALCULATION', 'SALE_SUSPENDED']);
    expect(t.mail.sent).toHaveLength(2);
    expect(t.mail.sent.map((m) => m.body)).toEqual(expect.arrayContaining([expect.stringContaining('판매자 확인이 끝나지 않아'), expect.stringContaining('예금주가 판매자 정보와 달라')]));
  });

  test('N-T52 ③ 계좌를 바꿔 생긴 보류와 까닭이 없는 보류는 알리지 않는다(다른 알림이 간다)', async () => {
    const t = setup();
    await t.deliver('PAYOUT_HELD', { holdReason: 'ACCOUNT_CHANGE' });
    await t.deliver('PAYOUT_HELD');
    expect(await t.inbox()).toEqual([]);
    expect(t.store.rows.size).toBe(0);
  });

  test('N-T52 ④ 전송 마감을 넘겨 미룬 지급일은 정산서가 여럿이어도 한 번 알린다', async () => {
    const t = setup();
    await t.deliver('PAYOUT_HELD', { postponedTo: '2027-01-04' });
    await t.deliver('PAYOUT_HELD', { postponedTo: '2027-01-04' });
    await t.send();
    expect(await t.inbox()).toEqual([['PAYOUT_POSTPONED', { payoutDate: '2027-01-04' }]]);
    expect(t.mail.sent.map((m) => m.subject)).toEqual(['[PEAKET] 정산 지급일이 1월 4일(월)로 바뀌었습니다']);
  });
});

describe('N-T52 정산 계좌 변경과 반품 요청', () => {
  test('N-T52 ⑤ 바뀐 때와 보류가 끝나는 때, 직접 바꾸지 않았을 때 할 일을 알린다', async () => {
    const t = setup();
    const change = { noticeId: `payout-account-changed:${randomUUID()}`, promoterId: t.promoterId, changedAt: new Date(NOW), holdUntil: new Date('2027-01-05T03:00:00.000Z') };
    expect(await t.notices.payoutAccountChanged(change)).toEqual({ created: 1, duplicate: 0 });
    expect(await t.notices.payoutAccountChanged(change)).toEqual({ created: 0, duplicate: 1 });
    await t.send();
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]!.body).toMatch(/2026-12-30 12:00에 .*2027-01-05 12:00까지는 새 계좌로 지급하지 않습니다/);
    expect(t.mail.sent[0]!.body).toContain('직접 바꾸지 않으셨다면');
  });

  test('N-T52 ⑪ 처음 등록한 계좌는 보류가 없으므로 바뀌었다고도, 지급을 멈춘다고도 하지 않는다(ADR-0674)', async () => {
    const t = setup();
    await t.notices.payoutAccountChanged({ noticeId: `payout-account-changed:${randomUUID()}`, promoterId: t.promoterId, changedAt: new Date(NOW), holdUntil: new Date(NOW) });
    await t.send();
    expect(t.mail.sent[0]!.subject).toBe('[PEAKET] 정산 계좌가 등록되었습니다');
    expect(t.mail.sent[0]!.body).toContain('직접 등록하지 않으셨다면');
    expect(t.mail.sent[0]!.body).not.toMatch(/바뀌|지급하지 않습니다/);
  });

  test('N-T52 ⑥ 반품 요청은 주문번호와 확인 기한만 싣는다', async () => {
    const t = setup();
    const request = { orderId: randomUUID(), orderNumber: 'M261230000001', promoterId: t.promoterId, requestedAt: new Date(NOW) };
    await t.notices.merchReturnRequested(request);
    await t.notices.merchReturnRequested(request);
    await t.send();
    expect(await t.inbox()).toEqual([['MERCH_RETURN_REQUESTED', { orderNumber: 'M261230000001' }]]);
    expect(t.mail.sent.map((m) => m.body)).toEqual([expect.stringMatching(/M261230000001.*7일 안에 확인하지 않으면/)]);
  });
});
