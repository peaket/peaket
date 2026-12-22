// payment-svc가 실제로 만든 정산 사건을 core-svc 처리기에 그대로 넣는다(PS-01~PS-04·PS-07, ADR-0517, SCR-062).
// 장면은 payment-svc test/support/settlement-notices.ts가 진짜 유스케이스로 만든 Outbox 값이다(의존 선언 밖 상대 경로). 어느 쪽이 꼴을 바꾸면 여기서 드러난다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { adjustedNotice, dismissedNotice, firstNotice, firstProductNotice, paidNotice, recalculatedNotice, type Scene } from '../../payment-svc/test/support/settlement-notices.js';
import { memoryStage, type Review, type Stage } from './partner-inbox-support.js';
import { payoutCompleted, PRODUCT, settleDriverOf, type SettleDriver, settlementEvent } from './partner-inbox-settle-support.js';

let stage: Stage;
let d: SettleDriver;
beforeEach(async () => {
  stage = await memoryStage();
  d = settleDriverOf(stage);
});
afterEach(() => stage.svc.close());

/** 그 사건들의 판매자와 회차를 core에 심고, 사건을 차례대로 처리한 뒤 알림을 준다(새것부터) */
async function delivered(scene: Scene): Promise<{ round: Review; items: Awaited<ReturnType<SettleDriver['inbox']>> }> {
  const { promoterId, eventId } = scene.events[0]!;
  const round: Review = { sellerId: promoterId, productionId: randomUUID(), eventId: eventId ?? randomUUID(), title: '겨울 콘서트' };
  await d.seeds.seller(promoterId, null);
  await d.seeds.submitted(round, null);
  for (const e of scene.events) await d.lane().take({ ...e });
  expect(d.lane().held.map((h) => h.error)).toEqual([]);
  return { round, items: await d.inbox(promoterId) };
}

describe('payment-svc가 만든 정산 사건이 파트너 알림이 된다', () => {
  test.each([
    ['PS-01 ③ 첫 통지', firstNotice, ['FIRST']],
    ['PS-02 ② 이의 기각(판본 1)', () => dismissedNotice('dismissal'), ['DISPUTE_DISMISSED', 'FIRST']],
    ['PS-02 ③ 이의 기각(판본 3)', () => dismissedNotice('resolution', 3), ['DISPUTE_DISMISSED', 'FIRST']],
    ['PS-02 ④ 조정', adjustedNotice, ['REVISED', 'FIRST']],
    ['PS-02 ⑤ 다시 계산한 새 판', recalculatedNotice, ['REVISED']],
  ] as const)('%s', async (_name, scene, want) => {
    const { round, items } = await delivered(await scene());
    expect(items.map((i) => [i.kind, i.vars['reason'], i.vars['eventId'], i.targetId])).toEqual(want.map((reason) => ['SETTLEMENT_NOTIFIED', reason, round.eventId, round.productionId]));
  });

  test('PS-04 ③ 상품 정산서', async () => {
    const { items } = await delivered(await firstProductNotice());
    expect(items.map((i) => [i.kind, i.vars, i.targetId])).toEqual([['SETTLEMENT_NOTIFIED', { statementKind: 'PRODUCT', reason: 'FIRST', periodStart: '2026-11-09', periodEnd: '2026-11-15' }, null]]);
  });

  test('PS-03 ③ 지급 완료(그 앞의 확정·지급 접수는 알리지 않는다)', async () => {
    const scene = await paidNotice();
    expect(scene.events.length).toBeGreaterThan(1);
    const { items } = await delivered(scene);
    expect(items.map((i) => [i.kind, i.createdAt])).toEqual([['PAYOUT_COMPLETED', scene.events.at(-1)!.occurredAt]]);
  });

  test('PS-01 ④ 시험이 손으로 만든 사건의 칸 구성이 payment-svc의 실제 값과 같다', async () => {
    const round = await d.round();
    const keys = (v: object): string[] => Object.keys(JSON.parse(JSON.stringify(v)) as object).sort();
    expect(keys(settlementEvent(round, d.now()))).toEqual(keys((await firstNotice()).events[0]!));
    expect(keys(settlementEvent(round, d.now(), PRODUCT))).toEqual(keys((await firstProductNotice()).events[0]!));
    expect(keys(payoutCompleted(round, d.now()))).toEqual(keys((await paidNotice()).events.at(-1)!));
  });
});
