// 표 여러 장을 재인증 한 번으로 취소한다(POST /v1/ticket-cancellations, ADR-0672, docs/features/transfer-refund.md §3.1).
// 표마다 한 장 취소와 똑같은 절차(CancelTicket)를 차례로 돈다. 같은 결제의 부분 취소가 겹치지 않게 나란히 돌리지 않는다.
// 한 장이 거절되거나 실패해도 나머지는 이어 가고, 결과를 표마다 준다.
import { fixedCancellationId } from '../domain/cancellation-id.js';
import type { CancelTicketResult, RefundAccount } from '../domain/cancellation.js';
import type { CancelTicket } from './cancel-ticket.js';

/** 표 한 장에 주는 시간(한 장 취소와 같다) */
const TICKET_DEADLINE_MS = 5_000;
/** 이만큼 지나면 다음 표를 시작하지 않는다 [가정]. 시작한 표는 끝까지 간다 */
export const START_WINDOW_MS = 8_000;

export interface CancelTicketsInput {
  readonly accountId: string;
  /** 요청의 Idempotency-Key. 표마다의 취소 ID를 여기서 만들어, 같은 요청을 다시 보내도 같은 취소로 이어진다 */
  readonly requestId: string;
  readonly tickets: readonly { readonly ticketId: string; readonly expectedRefundAmount?: number }[];
  readonly refundAccount?: RefundAccount;
}

export interface TicketOutcome {
  readonly ticketId: string;
  /** NOT_ATTEMPTED: 시간이 다 되어 시작하지 않았다. FAILED: 예상하지 못한 오류라 처리됐는지 다시 봐야 한다 */
  readonly result: CancelTicketResult | { readonly status: 'NOT_ATTEMPTED' } | { readonly status: 'FAILED'; readonly error: unknown };
}

export class CancelTickets {
  constructor(private readonly o: { readonly cancel: Pick<CancelTicket, 'execute'>; readonly now: () => number }) {}

  async execute(i: CancelTicketsInput): Promise<readonly TicketOutcome[]> {
    const startedAtMs = this.o.now();
    const outcomes: TicketOutcome[] = [];
    for (const { ticketId, expectedRefundAmount } of i.tickets) {
      const nowMs = this.o.now();
      if (nowMs - startedAtMs >= START_WINDOW_MS) {
        outcomes.push({ ticketId, result: { status: 'NOT_ATTEMPTED' } });
        continue;
      }
      const result = await this.o.cancel
        .execute({
          accountId: i.accountId,
          ticketId,
          cancellationId: fixedCancellationId(`TicketCancellation:${i.requestId}:${ticketId}`),
          reason: 'USER',
          nowMs,
          deadlineMs: TICKET_DEADLINE_MS,
          ...(i.refundAccount === undefined ? {} : { refundAccount: i.refundAccount }),
          ...(expectedRefundAmount === undefined ? {} : { expectedRefundAmount }),
        })
        .catch((error: unknown) => ({ status: 'FAILED' as const, error }));
      outcomes.push({ ticketId, result });
    }
    return outcomes;
  }
}
