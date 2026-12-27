// 조치 결과·이의 판단 뒤 팬 화면용 사본 쓰기(F-04-13, IR-04·05). 값은 action-copies.ts가 만든다.
import { holderCopyOf, holderOutcomesOf, payerActionResult, payerCopyOf, payerPriorityPurchases, type ActionCopyInput } from './action-copies.js';
import type { FraudActionsDeps } from './fraud-action-deps.js';

/** 조치 결과·이의 판단 뒤 화면용 사본(PAYER·HOLDER)을 상태·조치 결과·우선 구매와 함께 쓴다(IR-04·05). */
export async function writeActionCopies(d: Pick<FraudActionsDeps, 'copies' | 'tickets'>, o: ActionCopyInput): Promise<void> {
  const copies = d.copies;
  if (!copies) return;
  // IR-05: 잠긴 표·가진 표 목록은 그 조치의 대상이 아니라 소명 요청 때 잠근 전체 목록이다.
  const allTickets = d.tickets ? await d.tickets.listForAction({ eventId: o.c.eventId, payerAccountIds: o.accounts }).catch(() => []) : [];
  for (const accountId of o.accounts) {
    const shown = { actionResult: payerActionResult(o, accountId), priorityPurchases: payerPriorityPurchases(o, accountId) };
    try {
      await copies.set(payerCopyOf(o, accountId, allTickets, shown));
    } catch {
      // 사본 실패는 조치 결과를 막지 않는다.
    }
  }
  for (const holder of holderOutcomesOf(o)) {
    try {
      await copies.set(holderCopyOf(o, holder, allTickets));
    } catch {
      // 위와 같다.
    }
  }
}
