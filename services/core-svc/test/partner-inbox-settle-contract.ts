// 정산·회차 취소 판정 알림의 공용 계약 사례(PS-01~PS-06·PS-11·PS-12, ADR-0517, SCR-062).
// 메모리(test/partner-inbox-settle.http.test.ts)와 실제 PostgreSQL(test-int/partner-inbox-settle.int.test.ts)이 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: 계획 FEAT-partner-inbox-settle-2026-12-22 §2·§2.1, docs/api/asyncapi.yaml SettlementEvent, docs/api/openapi.yaml PartnerNotification.
// 사례끼리 판매자를 나눠 쓰지 않는다. 시계는 앞으로만 간다.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { bodyOf, DAY, SEC, typeOf } from './partner-inbox-support.js';
import { payoutCompleted, PRODUCT, type SettleDriver, settlementEvent, STARTS_AT } from './partner-inbox-settle-support.js';

export interface SettleCase {
  readonly name: string;
  run(d: SettleDriver): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOTIFIED = 'SETTLEMENT_NOTIFIED';
const PAID = 'PAYOUT_COMPLETED';
const DECIDED = 'EVENT_CANCELLATION_DECIDED';
const ago = (d: SettleDriver, ms: number): Date => new Date(d.clock.now() - ms);
/** 아직 읽지 않은 알림 하나의 온전한 모양. 칸이 더 있어도(금액·정산서 ID 등) 실패한다 */
const row = (kind: string, vars: Record<string, unknown>, targetId: string | null, createdAt: Date) => ({ notificationId: expect.stringMatching(UUID), kind, vars, targetId, createdAt: createdAt.toISOString(), readAt: null });

export const settleCases: readonly SettleCase[] = [
  // ---- PS-01 ----
  {
    name: 'PS-01 ① PS-04 회차 정산서를 통지하면 그 판매자에게만 공연 이름·회차가 든 알림 한 줄이 생기고, 만든 시각은 사건의 occurredAt이다 [ASVS v5.0.0-14.2.6]',
    async run(d) {
      const r = await d.round('가을 뮤지컬');
      const other = await d.seller();
      const at = ago(d, 2 * 3_600 * SEC);
      await d.lane().take(settlementEvent(r, at));
      expect(await d.inbox(r.sellerId)).toStrictEqual([row(NOTIFIED, { statementKind: 'EVENT', reason: 'FIRST', productionTitle: '가을 뮤지컬', eventId: r.eventId, startsAt: STARTS_AT }, r.productionId, at)]);
      expect(await d.inbox(other)).toEqual([]);
      expect(d.lane().held).toEqual([]);
    },
  },
  {
    name: 'PS-01 ② 같은 eventKey가 다시 와도 한 줄이고 보류하지 않으며, 같은 정산서라도 eventKey가 다르면 새 줄이다 [ASVS v5.0.0-2.3.4]',
    async run(d) {
      const r = await d.round();
      const first = settlementEvent(r, ago(d, 60 * SEC));
      for (let i = 0; i < 3; i += 1) await d.lane().take(first);
      expect(await d.inbox(r.sellerId)).toHaveLength(1);
      await d.lane().take({ ...first, eventKey: randomUUID(), noticeReason: 'DISPUTE_DISMISSED', occurredAt: d.now().toISOString() });
      expect((await d.inbox(r.sellerId)).map((i) => i.vars['reason'])).toEqual(['DISPUTE_DISMISSED', 'FIRST']);
      expect(d.lane().held).toEqual([]);
    },
  },

  // ---- PS-02 ----
  {
    name: 'PS-02 ① 까닭은 noticeReason을 따르고, 없거나 모르는 값이면 revision 2 이상이 REVISED, 아니면 FIRST다',
    async run(d) {
      const r = await d.round();
      const table: [noticeReason: string | undefined, revision: number | undefined, want: string][] = [
        ['FIRST', 1, 'FIRST'],
        // 조정은 판본이 그대로인데 정정이고, 기각은 판본이 높아도 정정이 아니다
        ['REVISED', 1, 'REVISED'],
        ['DISPUTE_DISMISSED', 1, 'DISPUTE_DISMISSED'],
        ['DISPUTE_DISMISSED', 3, 'DISPUTE_DISMISSED'],
        [undefined, 1, 'FIRST'],
        [undefined, 2, 'REVISED'],
        [undefined, 10, 'REVISED'],
        [undefined, undefined, 'FIRST'],
        ['CORRECTED_LATER', 1, 'FIRST'],
        ['CORRECTED_LATER', 2, 'REVISED'],
      ];
      const got: unknown[] = [];
      for (const [noticeReason, revision] of table) {
        d.clock.advance(SEC);
        await d.lane().take(settlementEvent(r, d.now(), { noticeReason, revision }));
        got.push([noticeReason, revision, (await d.inbox(r.sellerId))[0]?.vars['reason']]);
      }
      expect(got).toEqual(table);
      expect(d.lane().held).toEqual([]);
    },
  },

  // ---- PS-03 ----
  {
    name: 'PS-03 ① PS-04 지급이 끝나면 까닭 없는 지급 알림 한 줄이 생기고, 같은 사건이 다시 와도 한 줄이다 [ASVS v5.0.0-14.2.6]',
    async run(d) {
      const r = await d.round('봄 연극');
      const at = ago(d, SEC);
      const paid = payoutCompleted(r, at);
      await d.lane().take(paid);
      await d.lane().take(paid);
      expect(await d.inbox(r.sellerId)).toStrictEqual([row(PAID, { statementKind: 'EVENT', productionTitle: '봄 연극', eventId: r.eventId, startsAt: STARTS_AT }, r.productionId, at)]);
    },
  },
  {
    name: 'PS-03 ② 나머지 종류와 모르는 종류는 알림 없이 지나가고 보류하지 않으며, 뒤의 통지는 그대로 생긴다',
    async run(d) {
      const r = await d.round();
      const types = ['STATEMENT_DISPUTED', 'STATEMENT_CONFIRMED', 'STATEMENT_CARRIED_OVER', 'PAYOUT_SCHEDULED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'RECEIVABLE_OPENED', 'RECEIVABLE_CLOSED', 'STATEMENT_REOPENED_LATER'];
      for (const type of types) await d.lane().take(payoutCompleted(r, d.now(), { type }));
      expect(d.lane().held).toEqual([]);
      expect(await d.inbox(r.sellerId)).toEqual([]);
      await d.lane().take(settlementEvent(r, d.now()));
      expect(await d.kinds(r.sellerId)).toEqual([NOTIFIED]);
    },
  },

  // ---- PS-04 ----
  {
    name: 'PS-04 ① 상품 정산서의 통지와 지급은 주 시작·끝만 싣고 가는 곳 ID가 없다 [ASVS v5.0.0-14.2.6]',
    async run(d) {
      const r = await d.round();
      const [first, second] = [ago(d, 2 * SEC), ago(d, SEC)];
      await d.lane().take(settlementEvent(r, first, PRODUCT));
      await d.lane().take(payoutCompleted(r, second, PRODUCT));
      const week = { statementKind: 'PRODUCT', periodStart: '2026-12-14', periodEnd: '2026-12-20' };
      expect(await d.inbox(r.sellerId)).toStrictEqual([row(PAID, week, null, second), row(NOTIFIED, { ...week, reason: 'FIRST' }, null, first)]);
    },
  },
  {
    name: 'PS-04 ② 상품 정산서의 eventId가 null이어도(asyncapi) 받는다',
    async run(d) {
      const r = await d.round();
      await d.lane().take(settlementEvent(r, d.now(), { ...PRODUCT, eventId: null }));
      expect((await d.inbox(r.sellerId)).map((i) => [i.vars['statementKind'], i.targetId])).toEqual([['PRODUCT', null]]);
    },
  },

  // ---- PS-05 ----
  {
    name: 'PS-05 ① 꼴이 틀린 사건은 하나씩 보류하고, 같은 판매자의 뒤 사건을 막지 않는다 [ASVS v5.0.0-2.2.1]',
    async run(d) {
      const r = await d.round();
      const bad: Record<string, Record<string, unknown> | Buffer | null> = {
        'JSON이 아님': Buffer.from('{not json', 'utf8'),
        '값이 없음': null,
        '판매자 ID가 UUID가 아님': settlementEvent(r, d.now(), { promoterId: 'seller-1' }),
        '회차 정산서인데 회차가 없음': settlementEvent(r, d.now(), { eventId: undefined }),
        '회차가 null': settlementEvent(r, d.now(), { eventId: null }),
        '회차 ID가 UUID가 아님': settlementEvent(r, d.now(), { eventId: 'round-1' }),
        '상품 정산서인데 주가 없음': settlementEvent(r, d.now(), { ...PRODUCT, periodStart: undefined }),
        '없는 날짜': settlementEvent(r, d.now(), { ...PRODUCT, periodEnd: '2026-02-30' }),
        '시각이 틀림': settlementEvent(r, d.now(), { occurredAt: '어제' }),
        'eventKey가 없음': settlementEvent(r, d.now(), { eventKey: undefined }),
      };
      for (const [what, value] of Object.entries(bad)) {
        const before = d.lane().held.length;
        await d.lane().take(value, r.sellerId);
        expect({ what, held: d.lane().held.length - before }).toEqual({ what, held: 1 });
      }
      expect(await d.inbox(r.sellerId)).toEqual([]);
      const good = d.lane().held.length;
      await d.lane().take(settlementEvent(r, d.now()));
      await d.lane().take(payoutCompleted(r, d.now()));
      expect(d.lane().held.length).toBe(good);
      expect((await d.kinds(r.sellerId)).sort()).toEqual([PAID, NOTIFIED]);
    },
  },
  {
    name: 'PS-05 ② 없는 회차와 남의 회차를 가리키는 사건은 누구에게도 알리지 않고 보류하며, 같은 판매자·정산서와 그 회차 주인의 바른 사건은 생긴다 [ASVS v5.0.0-8.2.2]',
    async run(d) {
      const [mine, theirs] = [await d.round(), await d.round('남의 공연')];
      const missing = settlementEvent(mine, d.now(), { eventId: randomUUID() });
      const foreign = settlementEvent(mine, d.now(), { eventId: theirs.eventId });
      await d.lane().take(missing);
      await d.lane().take(foreign);
      await d.lane().take(payoutCompleted(mine, d.now(), { eventId: theirs.eventId }));
      expect(d.lane().held).toHaveLength(3);
      expect(await d.inbox(mine.sellerId)).toEqual([]);
      expect(await d.inbox(theirs.sellerId)).toEqual([]);
      // 보류는 업무 키 단위다. 틀린 사건과 정산서·회차·판매자가 같아도 바른 사건은 지나간다
      for (const bad of [missing, foreign]) await d.lane().take({ ...bad, eventId: mine.eventId, eventKey: randomUUID() });
      expect(await d.kinds(mine.sellerId)).toEqual([NOTIFIED, NOTIFIED]);
      await d.lane().take(settlementEvent(theirs, d.now()));
      await d.lane().take(payoutCompleted(theirs, d.now()));
      expect((await d.kinds(theirs.sellerId)).sort()).toEqual([PAID, NOTIFIED]);
      expect(d.lane().held).toHaveLength(3);
    },
  },
  {
    name: 'PS-05 ③ 없는 판매자의 상품 정산서는 보류하고, 뒤의 다른 판매자 사건은 생긴다',
    async run(d) {
      const r = await d.round();
      await d.lane().take(settlementEvent({ ...r, sellerId: randomUUID() }, d.now(), PRODUCT));
      expect(d.lane().held).toHaveLength(1);
      await d.lane().take(settlementEvent(r, d.now(), PRODUCT));
      expect(await d.kinds(r.sellerId)).toEqual([NOTIFIED]);
      expect(d.lane().held).toHaveLength(1);
    },
  },

  // ---- PS-06 ----
  {
    name: 'PS-06 ① 90일보다 오래된 사건은 알림도 보류도 없이 지나가고, 90일이 안 된 사건은 생긴다',
    async run(d) {
      const r = await d.round();
      await d.lane().take(settlementEvent(r, ago(d, 90 * DAY + SEC)));
      await d.lane().take(payoutCompleted(r, ago(d, 400 * DAY)));
      expect(await d.inbox(r.sellerId)).toEqual([]);
      const edge = ago(d, 90 * DAY - SEC);
      await d.lane().take(settlementEvent(r, edge));
      expect((await d.inbox(r.sellerId)).map((i) => i.createdAt)).toEqual([edge.toISOString()]);
      expect(d.lane().held).toEqual([]);
    },
  },

  {
    name: 'PS-06 ② 90일보다 오래된 사건은 회차가 없거나 남의 회차여도 보류하지 않고 지나간다(나이를 먼저 본다)',
    async run(d) {
      const [mine, theirs] = [await d.round(), await d.round()];
      const old = ago(d, 91 * DAY);
      await d.lane().take(settlementEvent(mine, old, { eventId: randomUUID() }));
      await d.lane().take(payoutCompleted(mine, old, { eventId: theirs.eventId }));
      await d.lane().take(settlementEvent({ ...mine, sellerId: randomUUID() }, old, PRODUCT));
      expect(d.lane().held).toEqual([]);
      expect([await d.inbox(mine.sellerId), await d.inbox(theirs.sellerId)]).toEqual([[], []]);
    },
  },

  // ---- PS-11 ----
  {
    name: 'PS-11 ① 내부 토큰이 없거나 틀리면 401이고 알림이 없다 [ASVS v5.0.0-13.2.1]',
    async run(d) {
      const r = await d.round();
      for (const headers of [{}, { 'x-peaket-internal-token': 'wrong' }, d.person(r.sellerId)]) expect((await d.decided(d.decision(r), headers)).statusCode).toBe(401);
      expect(await d.inbox(r.sellerId)).toEqual([]);
    },
  },
  {
    name: 'PS-11 ② 꼴이 틀린 판정은 422 invalid-notify-event이고, 받은 값을 오류 글에 싣지 않으며, 알림이 없다 [ASVS v5.0.0-2.2.1]',
    async run(d) {
      const r = await d.round();
      const secret = '내부메모-7f3a';
      const bad: Record<string, unknown> = {
        배열: [d.decision(r)],
        '요청 ID가 없음': d.decision(r, { requestId: undefined }),
        '요청 ID가 UUID가 아님': d.decision(r, { requestId: secret }),
        '회차 ID가 UUID가 아님': d.decision(r, { eventId: secret }),
        '판매자가 없음': d.decision(r, { promoterId: undefined }),
        '모르는 종류': d.decision(r, { kind: secret }),
        '모르는 결과': d.decision(r, { result: 'JUDGED' }),
        '반려인데 사유가 없음': d.decision(r, { result: 'REJECTED' }),
        '연기 확정인데 새 시각이 없음': d.decision(r, { kind: 'POSTPONE' }),
        '새 시각이 틀림': d.decision(r, { kind: 'POSTPONE', newStartsAt: secret }),
        // 정한 칸이 아니면 받지 않는다. 내부 판정 사유·귀책이 실려 와도 조용히 저장되지 않는다
        '모르는 칸': d.decision(r, { judgementReason: secret, fault: 'ORGANIZER' }),
      };
      for (const [what, body] of Object.entries(bad)) {
        const res = await d.decided(body);
        expect([what, res.statusCode, typeOf(res)]).toEqual([what, 422, 'invalid-notify-event']);
        expect(res.payload).not.toContain(secret);
      }
      expect(await d.inbox(r.sellerId)).toEqual([]);
    },
  },
  {
    name: 'PS-11 ③ 회차의 판매자가 다르거나 회차·판매자가 없으면 422이고 누구에게도 알리지 않는다 [ASVS v5.0.0-8.2.2]',
    async run(d) {
      const [mine, theirs] = [await d.round(), await d.round()];
      for (const over of [{ eventId: theirs.eventId }, { eventId: randomUUID() }, { promoterId: randomUUID() }]) {
        const res = await d.decided(d.decision(mine, over));
        expect([res.statusCode, typeOf(res)]).toEqual([422, 'invalid-notify-event']);
        for (const id of [mine.eventId, theirs.eventId, mine.sellerId, theirs.sellerId]) expect(res.payload).not.toContain(id);
      }
      expect([await d.inbox(mine.sellerId), await d.inbox(theirs.sellerId)]).toEqual([[], []]);
    },
  },
  {
    name: 'PS-11 ④ 같은 요청의 같은 결과를 다시 보내면 새 줄이 없다는 답이고, 다른 요청이면 새 줄이다 [ASVS v5.0.0-2.3.4]',
    async run(d) {
      const r = await d.round();
      const body = d.decision(r, { result: 'REJECTED', reason: '증빙이 모자랍니다' });
      const post = async (b: unknown) => {
        const res = await d.decided(b);
        return [res.statusCode, bodyOf(res)];
      };
      expect(await post(body)).toEqual([202, { created: 1, duplicate: 0 }]);
      d.clock.advance(DAY);
      expect(await post(body)).toEqual([202, { created: 0, duplicate: 1 }]);
      expect(await d.kinds(r.sellerId)).toEqual([DECIDED]);
      expect(await post(d.decision(r))).toEqual([202, { created: 1, duplicate: 0 }]);
      expect((await d.inbox(r.sellerId)).map((i) => i.vars['result'])).toEqual(['CONFIRMED', 'REJECTED']);
    },
  },

  // ---- PS-12 ----
  {
    name: 'PS-12 ① 취소 확정 알림은 공연 이름·회차·종류·결과만 싣는다 [ASVS v5.0.0-14.2.6]',
    async run(d) {
      const r = await d.round('가을 뮤지컬');
      expect((await d.decided(d.decision(r))).statusCode).toBe(202);
      expect(await d.inbox(r.sellerId)).toStrictEqual([row(DECIDED, { requestKind: 'CANCEL', result: 'CONFIRMED', productionTitle: '가을 뮤지컬', eventId: r.eventId, startsAt: STARTS_AT }, r.productionId, d.now())]);
    },
  },
  {
    name: 'PS-12 ② 연기 확정 알림은 새 시작 시각을 UTC로 싣고, 연기 반려 알림은 사유만 싣는다',
    async run(d) {
      const r = await d.round('가을 뮤지컬');
      const common = { requestKind: 'POSTPONE', productionTitle: '가을 뮤지컬', eventId: r.eventId, startsAt: STARTS_AT };
      expect((await d.decided(d.decision(r, { kind: 'POSTPONE', result: 'REJECTED', reason: '대관이 확정되지 않았습니다' }))).statusCode).toBe(202);
      d.clock.advance(SEC);
      expect((await d.decided(d.decision(r, { kind: 'POSTPONE', newStartsAt: '2027-03-05T19:00:00+09:00' }))).statusCode).toBe(202);
      expect((await d.inbox(r.sellerId)).map((i) => i.vars)).toStrictEqual([
        { ...common, result: 'CONFIRMED', newStartsAt: '2027-03-05T10:00:00.000Z' },
        { ...common, result: 'REJECTED', reason: '대관이 확정되지 않았습니다' },
      ]);
    },
  },
  {
    name: 'PS-12 ③ 반려 사유는 200자에서 자르고, 이모지가 자르는 자리에 걸려도 글자가 깨지지 않으며, 긴 사유도 받는다',
    async run(d) {
      const r = await d.round();
      const reasons = ['가'.repeat(200), `${'가'.repeat(199)}🎫🎫`, '나'.repeat(5_000)];
      const got: string[] = [];
      for (const reason of reasons) {
        d.clock.advance(SEC);
        const res = await d.decided(d.decision(r, { result: 'REJECTED', reason }));
        expect(res.statusCode, res.payload).toBe(202);
        got.push(String((await d.inbox(r.sellerId))[0]!.vars['reason']));
      }
      expect(got).toEqual(['가'.repeat(200), `${'가'.repeat(199)}🎫`, '나'.repeat(200)]);
    },
  },
];
