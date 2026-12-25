// 토스페이먼츠 지급대행 지급 어댑터(BAT-630 LCH-110, F-07-6 ADR-0369 결정 7, settlement §5.2).
// 지급 건을 지급일별로, 정산서 ID·순번 차례로 요청당 20건씩 나눠 보내고, 묶음마다 멱등키(정렬한 refPayoutId + 지급일)를 정한다.
// 던지지 않고 묶음별 결과(ACCEPTED·REJECTED·NO_RESPONSE·PROCESSING)를 돌려준다. 결과를 저장·정산서로 잇는 일은 응용 층(Settlements)이 한다.
// 웹훅 수신기는 응용 층(application/receive-settlement-webhook.ts)으로 옮겼다.
import type { PayoutBatchRecord, PayoutRecord, PgStore } from '../domain/settlement.js';
import type { PayoutGateway, PayoutSubmitResult, TossPayoutTransport, TossSendResult } from '../domain/ports.js';
import { tossIdempotencyKey, tossPayoutRequests } from '../domain/payout-adapters.js';

export { tossIdempotencyKey };

export class TossPayoutGateway implements PayoutGateway {
  readonly pg = 'TOSS' as const;
  constructor(private readonly transport: TossPayoutTransport) {}

  canSend(pgStore: PgStore): boolean {
    return this.transport.configured?.(pgStore) ?? true;
  }

  async submit(input: { batch: PayoutBatchRecord; payouts: readonly PayoutRecord[]; now?: Date; tossSellerIds?: Readonly<Record<string, string>> }): Promise<PayoutSubmitResult & { groups: NonNullable<PayoutSubmitResult['groups']> }> {
    // 부르는 쪽이 보내기 전에 같은 규칙으로 멱등키를 적어 두었다(ADR-0568). 다시 만들 수 없는 요청은 그쪽이 먼저 멈춘다
    const requests = tossPayoutRequests(input.payouts, input.batch.payoutDate, input.now ?? new Date(0));
    if (requests === undefined) return { status: 'PENDING', groups: [] };
    const groups: { idempotencyKey: string; refPayoutIds: string[]; result: TossSendResult }[] = [];
    for (const { idempotencyKey, payoutDate, payouts: group } of requests) {
      const missing = group.find((p) => !input.tossSellerIds?.[p.payoutId]);
      const result: TossSendResult = missing
        ? { kind: 'REJECTED', code: 'SELLER_NOT_REGISTERED', refPayoutId: missing.refPayoutId }
        : await this.transport.requestPayouts(input.batch.pgStore, {
            payoutDate,
            idempotencyKey,
            items: group.map((p) => ({ refPayoutId: p.refPayoutId, amount: p.amount, tossSellerId: input.tossSellerIds![p.payoutId]! })),
          });
      groups.push({ idempotencyKey, refPayoutIds: group.map((p) => p.refPayoutId), result });
    }
    return { status: groups.every((g) => g.result.kind === 'ACCEPTED') ? 'SUBMITTED' : 'PENDING', groups };
  }
}
