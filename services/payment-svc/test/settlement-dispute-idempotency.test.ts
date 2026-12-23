// 이의 제기를 다시 보낼 때(계획 FEAT-partner-merch-money-2026-12-23 MV-13, ADR-0525 결정 5, FR-062).
// 정본: docs/api/guidelines.md §4(같은 키·같은 본문은 처음 답, 다른 본문은 422, 아무것도 바꾸지 않고 끝난 실패는 기억하지 않음), openapi createPartnerSettlementDispute(접수 202, 본문 없음).
// 동시에 두 번 온 요청과 두 파드는 test-int/settlement-dispute-idempotency.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { CountingProducts, fact, productItem, settlementFlow, type SettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-18T01:00:00.000Z');
const BODY = { reasonCode: 'OTHER', detail: '배송비가 빠졌습니다' };

let f: SettlementFlow;
afterEach(async () => {
  await f?.close();
});

/** 회차 정산서와 상품 정산서를 하나씩 통지한다 */
async function notified(kind: '회차' | '상품') {
  const promoterId = randomUUID();
  const products = new CountingProducts();
  f = await settlementFlow({ now: NOW, products });
  if (kind === '상품') {
    products.rows = [productItem({ promoterId, basisDate: '2026-11-10' })];
    const { items } = await f.settlements.calculateProduct({ periodStart: '2026-11-09', periodEnd: '2026-11-15' });
    return { promoterId, statementId: items[0]!.statementId };
  }
  const eventId = randomUUID();
  f.payments.set(eventId, 'TOSS', [fact()]);
  return { promoterId, statementId: (await f.settlements.calculateEvent({ promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' })).statementId };
}
/** 이의 하나가 남긴 것: 이의 행, 감사, 사건, 처리함 건 */
const traces = async (statementId: string) => ({
  rows: (await f.store.listDisputes(statementId)).length,
  audits: f.store.statementAudits.filter((a) => a.statementId === statementId && a.toStatus === 'DISPUTED').length,
  events: f.store.outbox.filter((m) => m.value.statementId === statementId && m.value.type === 'STATEMENT_DISPUTED').length,
  cases: f.caseNotice.opened.filter((c) => c.statementId === statementId).length,
});
const ONCE = { rows: 1, audits: 1, events: 1, cases: 1 };
const NONE = { rows: 0, audits: 0, events: 0, cases: 0 };
const answerOf = (res: { statusCode: number; payload: string }) => [res.statusCode, res.payload === '' ? '' : String((JSON.parse(res.payload) as { type?: string }).type).split('/').pop()];

describe.each(['회차', '상품'] as const)('MV-13 %s 정산서의 이의', (kind) => {
  test(`[ASVS v5.0.0-2.3.4] MV-13 ① ${kind}: 같은 키와 같은 내용이면 몇 번을 보내도 처음 답이고, 남은 것은 하나씩이다`, async () => {
    const s = await notified(kind);
    const headers = f.partnerHeaders(s.promoterId);
    for (let i = 0; i < 3; i += 1) expect(answerOf(await f.dispute(s.promoterId, s.statementId, BODY, headers))).toEqual([202, '']);
    expect(await traces(s.statementId)).toEqual(ONCE);
    // 다른 키로 보내면 지금처럼 409다
    expect(answerOf(await f.dispute(s.promoterId, s.statementId, BODY, { ...headers, 'idempotency-key': randomUUID() }))).toEqual([409, 'settlement-not-disputable']);
    expect(await traces(s.statementId)).toEqual(ONCE);
  });
});

describe('MV-13 처음 답을 돌려주는 조건', () => {
  test('MV-13 ② 이의가 기각돼 다시 통지된 뒤에 늦게 온 같은 요청은 처음 답을 받고, 새 이의가 되지 않는다', async () => {
    const s = await notified('상품');
    const headers = f.partnerHeaders(s.promoterId);
    await f.dispute(s.promoterId, s.statementId, BODY, headers);
    await f.settlements.dismissDispute(s.statementId, { reason: '금액이 맞습니다', actorId: randomUUID() });
    expect(answerOf(await f.dispute(s.promoterId, s.statementId, BODY, headers))).toEqual([202, '']);
    expect((await f.store.findStatementById(s.statementId))?.status).toBe('NOTIFIED');
    expect(await traces(s.statementId)).toEqual(ONCE);
  });

  test('MV-13 ③ 같은 키에 다른 내용이나 다른 정산서를 실으면 422 idempotency-key-reused이고 아무것도 바꾸지 않는다', async () => {
    const s = await notified('상품');
    const eventId = randomUUID();
    f.payments.set(eventId, 'TOSS', [fact()]);
    const other = await f.settlements.calculateEvent({ promoterId: s.promoterId, eventId, pg: 'TOSS', pgStore: 'STANDARD' });
    const headers = f.partnerHeaders(s.promoterId);
    await f.dispute(s.promoterId, s.statementId, BODY, headers);
    expect(answerOf(await f.dispute(s.promoterId, s.statementId, { reasonCode: 'COMMISSION' }, headers))).toEqual([422, 'idempotency-key-reused']);
    expect(answerOf(await f.dispute(s.promoterId, other.statementId, BODY, headers))).toEqual([422, 'idempotency-key-reused']);
    expect([await traces(s.statementId), await traces(other.statementId)]).toEqual([ONCE, NONE]);
  });

  test('MV-13 ④ 거절된 요청은 기억하지 않는다. 같은 키로 고쳐 보내면 접수된다', async () => {
    const s = await notified('상품');
    const headers = f.partnerHeaders(s.promoterId);
    expect((await f.dispute(s.promoterId, s.statementId, { reasonCode: 'OTHER' }, headers)).statusCode).toBe(422);
    expect((await f.dispute(s.promoterId, s.statementId, BODY, headers)).statusCode).toBe(202);
    expect(await traces(s.statementId)).toEqual(ONCE);
  });

  test('MV-13 ⑧ 다른 키로 보내 409를 받은 요청은 그 키로 다시 보내도 409다. 접수된 것으로 바뀌지 않는다', async () => {
    const s = await notified('상품');
    const headers = f.partnerHeaders(s.promoterId);
    await f.dispute(s.promoterId, s.statementId, BODY, headers);
    const late = { ...headers, 'idempotency-key': randomUUID() };
    for (let i = 0; i < 3; i += 1) expect(answerOf(await f.dispute(s.promoterId, s.statementId, BODY, late))).toEqual([409, 'settlement-not-disputable']);
    expect(await traces(s.statementId)).toEqual(ONCE);
  });

  test('[ASVS v5.0.0-8.2.2] MV-13 ⑤ 남이 같은 키를 보내도 처음 답을 주지 않는다. 남의 정산서는 없는 것과 같은 404다', async () => {
    const s = await notified('상품');
    const headers = f.partnerHeaders(s.promoterId);
    await f.dispute(s.promoterId, s.statementId, BODY, headers);
    const stranger = { ...f.partnerHeaders(randomUUID()), 'idempotency-key': headers['idempotency-key']! };
    expect((await f.dispute(s.promoterId, s.statementId, BODY, stranger)).statusCode).toBe(404);
    expect(await traces(s.statementId)).toEqual(ONCE);
  });
});
