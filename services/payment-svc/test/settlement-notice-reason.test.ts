// PS-07 정산서를 알린 까닭(asyncapi SettlementEvent.noticeReason, ADR-0517 결정 2, SCR-062). 계획 docs/review/plans/FEAT-partner-inbox-settle-2026-12-22.md §2.
// 장면마다 진짜 유스케이스로 사건을 만들고(test/support/settlement-notices.ts), Outbox에 적힌 값을 통째로 본다: 다른 칸과 사건 키는 바뀌지 않는다.
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { adjustedNotice, dismissedNotice, firstNotice, firstProductNotice, paidNotice, recalculatedNotice, type Scene } from './support/settlement-notices.js';

/** 사건 키(asyncapi eventKey, ADR-0368): sha256('<정산서 ID>:<종류>:<전이 감사 ID>') 앞 16바이트를 UUID 꼴로. 구현을 부르지 않고 다시 센다 */
function keyOf(statementId: string, type: string, auditId: string): string {
  const b = createHash('sha256').update(`${statementId}:${type}:${auditId}`, 'utf8').digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
/** 그 장면의 마지막 통지. 상태가 NOTIFIED로 바뀐 마지막 감사가 그 사건의 짝이다 */
const last = (s: Scene) => ({
  event: s.events.at(-1)!,
  auditId: s.store.statementAudits.filter((a) => a.statementId === s.events.at(-1)!.statementId && a.toStatus === 'NOTIFIED').at(-1)!.auditId,
});
const reasons = (s: Scene) => s.events.map((e) => [e.type, (e as { noticeReason?: string }).noticeReason]);

describe('PS-07 정산서 통지의 까닭', () => {
  // 서버 조립을 처음 불러오는 데 드는 시간이 첫 시험의 제한(5초)에 들지 않게 한 번 돌려 둔다. 준비만 60초다(settlement-portone-transport.test.ts와 같다)
  beforeAll(async () => {
    await firstNotice();
  }, 60_000);

  test('PS-07 ① 첫 통지는 FIRST이고 나머지 칸과 사건 키는 그대로다', async () => {
    const s = await firstNotice();
    const { event, auditId } = last(s);
    expect(s.events).toHaveLength(1);
    const statement = s.store.statements.get(event.statementId)!;
    expect(event).toStrictEqual({
      promoterId: statement.promoterId,
      statementId: statement.statementId,
      kind: 'EVENT',
      eventId: statement.eventId,
      pg: 'TOSS',
      pgStore: 'STANDARD',
      salesAmount: 30_000_000,
      refundAmount: 2_000_000,
      feeAmount: 2_800_000,
      revision: 1,
      supersedesId: null,
      type: 'STATEMENT_NOTIFIED',
      occurredAt: '2026-11-18T01:00:00.000Z',
      eventKey: keyOf(statement.statementId, 'STATEMENT_NOTIFIED', auditId),
      noticeReason: 'FIRST',
      // 파트너 웹훅이 쓰는 두 칸(ADR-0564): 지급액과 이의 기한(2영업일)
      payoutAmount: 24_920_000,
      disputeDueAt: '2026-11-20T01:00:00.000Z',
    });
  });

  test('PS-07 ② 상품 정산서의 첫 통지도 FIRST다', async () => {
    const s = await firstProductNotice();
    expect(s.events.map((e) => e.kind)).toEqual(['PRODUCT']);
    expect(reasons(s)).toEqual([['STATEMENT_NOTIFIED', 'FIRST']]);
  });

  test.each([
    ['③', '기각 입구(dispute-dismissal)', 'dismissal', 1],
    ['④', '이의 결과 입력(resolveDispute)', 'resolution', 1],
    ['⑤', '판본이 3인 정산서의 기각', 'dismissal', 3],
  ] as const)('PS-07 %s 이의를 기각한 통지는 DISPUTE_DISMISSED이고 이의 사건에는 까닭이 없다: %s', async (_n, _what, via, revision) => {
    const s = await dismissedNotice(via, revision);
    expect(reasons(s)).toEqual([
      ['STATEMENT_NOTIFIED', 'FIRST'],
      ['STATEMENT_DISPUTED', undefined],
      ['STATEMENT_NOTIFIED', 'DISPUTE_DISMISSED'],
    ]);
    const { event, auditId } = last(s);
    expect(event).toMatchObject({ revision, supersedesId: null, salesAmount: 30_000_000, eventKey: keyOf(event.statementId, 'STATEMENT_NOTIFIED', auditId) });
  });

  test('PS-07 ⑥ 조정을 적용한 통지는 판본이 1이어도 REVISED다', async () => {
    const s = await adjustedNotice();
    expect(reasons(s).at(-1)).toEqual(['STATEMENT_NOTIFIED', 'REVISED']);
    const { event, auditId } = last(s);
    expect(event).toMatchObject({ revision: 1, eventKey: keyOf(event.statementId, 'STATEMENT_NOTIFIED', auditId) });
  });

  test('PS-07 ⑦ 다시 계산한 새 판의 통지는 REVISED이고 판본 2·옛 판을 싣는다', async () => {
    const s = await recalculatedNotice();
    expect(reasons(s)).toEqual([['STATEMENT_NOTIFIED', 'REVISED']]);
    const { event, auditId } = last(s);
    expect(event).toMatchObject({ revision: 2, supersedesId: expect.any(String), eventKey: keyOf(event.statementId, 'STATEMENT_NOTIFIED', auditId) });
  });

  test('PS-07 ⑧ 통지가 아닌 사건(지급 접수·완료)에는 noticeReason 칸이 없다', async () => {
    const s = await paidNotice();
    expect(s.events.map((e) => e.type)).toContain('PAYOUT_COMPLETED');
    for (const e of s.events) expect(Object.keys(e), e.type).not.toContain('noticeReason');
  });
});
