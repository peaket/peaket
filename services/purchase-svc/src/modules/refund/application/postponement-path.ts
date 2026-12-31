// 연기된 회차의 표를 지금 취소하면 어느 길로 가는지 정한다(ADR-0671 결정 1·7, docs/features/transfer-refund.md §5 '연기').
// 견적과 취소가 같은 판단을 쓴다. 바뀐 공연의 입장이 시작되기 전이면 연기 환급으로 바로 돌려주고,
// 시작된 뒤에는 공제만 없애고 보통의 취소처럼 입장 기록을 확인한 다음 돌려준다. 이미 입장한 표는 받지 않는다.
import type { CancellationOrderView } from '../domain/cancellation.js';
import { ENTRY_LOOKUP_DEADLINE_MS, type EntryRecords, type PostponementRefund, type PostponementRefunds } from '../domain/ports.js';
import { eventStartsAtOf, refundDeferralStartMs } from '../domain/refund-policy.js';

export type PostponementPath =
  /** 연기 항목의 취소 ID로 바로 환급한다. 이미 신청한 표도 이 길로 처음 결과를 받는다 */
  | { readonly kind: 'REFUND_NOW'; readonly refund: PostponementRefund }
  /** 공제 없이 접수하고 환급은 입장 기록을 확인한 뒤에 한다 */
  | { readonly kind: 'AFTER_ENTRY_CLOSE'; readonly refund: PostponementRefund }
  | { readonly kind: 'ENTERED' };

export async function postponementPathOf(
  o: { readonly postponements?: PostponementRefunds; readonly entries?: EntryRecords },
  order: CancellationOrderView,
  q: { readonly ticketId: string; readonly nowMs: number },
): Promise<PostponementPath | undefined> {
  const refund = await o.postponements?.find({ eventId: order.eventId, ticketId: q.ticketId, nowMs: q.nowMs });
  if (!refund) return undefined;
  const entryStarted = q.nowMs >= refundDeferralStartMs({ eventStartsAtMs: eventStartsAtOf(order.saleEndsAtMs), ...(order.entryOpensAtMs === undefined ? {} : { entryOpensAtMs: order.entryOpensAtMs }) });
  if (refund.applied || !entryStarted) return { kind: 'REFUND_NOW', refund };
  // 읽지 못하면 접수한다: 환급하기 전에 환급 실행기가 입장 기록을 다시 확인한다
  const records = await o.entries?.lookup([q.ticketId], ENTRY_LOOKUP_DEADLINE_MS).catch(() => undefined);
  const record = records?.get(q.ticketId);
  // 바뀌기 전 날짜에 들어갔던 기록이면 이번에 들어갔는지 모른다. 접수하고 환급 전에 사람이 확인하게 한다
  const hasEntered = record?.entered === true && (record.firstEnteredAtMs === undefined || record.firstEnteredAtMs >= refund.confirmedAtMs);
  return hasEntered ? { kind: 'ENTERED' } : { kind: 'AFTER_ENTRY_CLOSE', refund };
}
