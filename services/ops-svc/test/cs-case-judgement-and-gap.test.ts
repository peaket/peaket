// CS 건 두 가지: 판정이 끝나면 '판정 대기'를 닫는다(소유자 결정 D25-8 라7), 공제 차액은 환급 실패와 따로 연다(라6). 메모리 저장소로 본다.
// 실제 PostgreSQL의 유일 인덱스는 test-int/cs-cases.int.test.ts가 본다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CsCases, MemoryCsCaseStore, ReceiveCaseRequested } from '../src/modules/cases/index.js';
import { CsCaseEventCancellationCases } from '../src/modules/event-cancellations/index.js';

const NOW = Date.parse('2026-12-25T01:00:00.000Z');
const REQUEST = '0194f000-0000-7000-8000-000000000001';
const world = () => {
  const store = new MemoryCsCaseStore();
  const receive = new ReceiveCaseRequested(store);
  const cases = new CsCases({ store, clock: fakeClock({ now: NOW }) } as never);
  return { store, receive, link: new CsCaseEventCancellationCases(receive, { store, cases }) };
};
const statuses = (store: MemoryCsCaseStore) => [...store.cases.values()].map((c) => [c.kind, c.category, c.status]);

describe('판정 대기 건', () => {
  test('R-T37 ③ 판정하면 해결로 닫고, 다시 판정을 기다리면 새 건을 열며, 닫기를 두 번 불러도 그대로다', async () => {
    const { store, link } = world();
    await link.judgementPending(REQUEST, NOW);
    await link.judgementDone(REQUEST, '판정했습니다', NOW + 1);
    await link.judgementDone(REQUEST, '판정했습니다', NOW + 2);
    expect(statuses(store)).toEqual([['JUDGEMENT_PENDING', 'EVENT_CANCELLATION', 'RESOLVED']]);
    await link.judgementPending(REQUEST, NOW + 3, 4);
    await link.judgementPending(REQUEST, NOW + 3, 4);
    expect(statuses(store)).toEqual([['JUDGEMENT_PENDING', 'EVENT_CANCELLATION', 'RESOLVED'], ['JUDGEMENT_PENDING', 'EVENT_CANCELLATION', 'OPEN']]);
  });
});

describe('같은 취소의 환급 실패와 공제 차액', () => {
  test.each([[['REFUND', 'DEDUCTION_GAP']], [['DEDUCTION_GAP', 'REFUND']]])('R-T38 ④ %j 차례로 와도 건이 둘이고, 같은 요청을 다시 보내면 늘지 않는다', async (order) => {
    const { store, receive } = world();
    const send = (category: string) => receive.handle({ eventKey: `key-${category}`, kind: 'REFUND_FAILED', sourceId: REQUEST, category, createdAt: new Date(NOW).toISOString() }, NOW);
    for (const c of [...order, ...order]) await send(c);
    expect(statuses(store).map((x) => x[1]).sort()).toEqual(['DEDUCTION_GAP', 'REFUND']);
  });
});

describe('처리함 목록의 다음 쪽', () => {
  test('한 쪽이 모두 볼 수 없는 건이어도 빈 쪽과 다음 쪽 표시를 준다', async () => {
    const { store, receive } = world();
    for (const n of [1, 2, 3]) await receive.handle({ eventKey: `key-${n}`, kind: 'REFUND_FAILED', sourceId: REQUEST.replace(/1$/, String(n)), category: 'REFUND', createdAt: new Date(NOW + n).toISOString() }, NOW);
    const rows = [...store.cases.values()];
    // 저장소가 거르지 못한 건(정산 쪽 종류)이 섞여 온다
    const hidden = rows.map((c, i) => (i < 2 ? { ...c, kind: 'PAYOUT_FAILED' as const } : c));
    const cases = new CsCases({ store: { list: async (q: { after?: unknown }) => (q.after ? hidden.slice(1) : hidden).slice(0, 2) }, clock: fakeClock({ now: NOW }) } as never);
    const actor = { accountId: 'a', role: 'cs_agent' } as never;
    const first = await cases.list(actor, { limit: '1' } as never);
    expect(first.items).toEqual([]);
    expect(first.nextCursor).toEqual(expect.any(String));
    await expect(cases.list(actor, { limit: '1', cursor: first.nextCursor! } as never)).resolves.toMatchObject({ items: [] });
  });
});
