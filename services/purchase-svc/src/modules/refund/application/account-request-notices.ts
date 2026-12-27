// 계좌 입력 요청 첫 발송·재발송 훑기(F-07-15 I-02, 정본 docs/features/notify.md).
// 계좌 대기 취소·배상 행을 읽어 count+1·next_at·Outbox 한 건을 한 트랜잭션에 쓴다(claim).
// 같은 행에는 claim이 한 번만 이기므로 두 파드가 함께 훑어도 안내가 두 번 나가지 않는다.
import type { EventRefundOutboxMessage } from '../domain/event-refund-ports.js';
import { accountNoticeKey, nextAccountNoticeAt, type AccountNoticeCalendar, type AccountNoticeRow, type AccountNoticeSource } from '../domain/account-request.js';

export type { AccountNoticeRow, AccountNoticeSource } from '../domain/account-request.js';

export interface AccountNoticeCodec {
  encode(message: object): Uint8Array;
}
const jsonCodec: AccountNoticeCodec = { encode: (m) => Buffer.from(JSON.stringify(m), 'utf8') };

export interface AccountRequestNoticesDeps {
  readonly refunds: AccountNoticeSource;
  readonly compensations: AccountNoticeSource;
  readonly calendar: AccountNoticeCalendar;
  readonly clock: { now(): number };
  readonly codec?: AccountNoticeCodec;
}

export class AccountRequestNotices {
  constructor(private readonly d: AccountRequestNoticesDeps) {}

  /**
   * 환급·배상 두 표를 차례로 훑어 보낼 때가 된 행마다 알림 Outbox 한 건을 남긴다(표마다 기본 50행).
   * sent는 claim에 이긴 수, skipped는 원천 읽기·claim이 실패했거나 다른 파드가 먼저 보낸 수다.
   * 행마다 따로 잡으므로 한 행이 실패해도 나머지는 이어 간다.
   */
  async run(limit = 50): Promise<{ sent: number; skipped: number }> {
    const nowMs = this.d.clock.now();
    let sent = 0;
    let skipped = 0;
    for (const [kind, source] of [
      ['REFUND', this.d.refunds],
      ['COMPENSATION', this.d.compensations],
    ] as const) {
      let rows: readonly AccountNoticeRow[];
      try {
        rows = await source.listDue(nowMs, limit);
      } catch {
        skipped++;
        continue;
      }
      for (const row of rows) {
        if (row.nextAtMs !== undefined && row.nextAtMs > nowMs) continue;
        if (await this.#claimNotice(kind, source, row, nowMs)) sent++;
        else skipped++;
      }
    }
    return { sent, skipped };
  }

  /** 행 하나를 잡으며 알림 한 건을 남긴다. 다른 파드가 먼저 보냈거나 잡기가 실패했으면 false */
  async #claimNotice(kind: 'REFUND' | 'COMPENSATION', source: AccountNoticeSource, row: AccountNoticeRow, nowMs: number): Promise<boolean> {
    const nextAtMs = nextAccountNoticeAt({ requiredAtMs: row.requiredAtMs, sentCount: row.sentCount + 1, calendar: this.d.calendar });
    const outbox = this.#message(kind, row, nextAtMs, nowMs);
    try {
      return await source.claim({ id: row.id, expectedCount: row.sentCount, nextAtMs, outbox, nowMs });
    } catch {
      return false;
    }
  }

  /**
   * 알림 Outbox 한 건(trade.orders). 실제 발송은 core-svc notify가 맡는다.
   * eventKey에 발송 순번(sentCount + 1)을 넣어, 같은 건의 재발송이 첫 발송으로 접히지 않고 새 안내로 가게 한다.
   */
  #message(kind: 'REFUND' | 'COMPENSATION', row: AccountNoticeRow, nextAtMs: number, nowMs: number): EventRefundOutboxMessage {
    const sequence = row.sentCount + 1;
    const payload = {
      eventId: row.eventId,
      orderId: row.orderId,
      accountId: row.accountId,
      type: kind === 'REFUND' ? 'REFUND_ACCOUNT_REQUESTED' : 'COMPENSATION_ACCOUNT_REQUESTED',
      amount: row.amount,
      refundAmount: row.amount,
      ...(kind === 'REFUND' ? { cancellationId: row.id } : { compensationId: row.id }),
      seatIds: [] as string[],
      refMissing: false,
      items: [] as { seatId: string; tierId: string; sectionId: string; price: number }[],
      seatAssignment: 'PICK',
      firstInStage: false,
      occurredAt: new Date(nowMs).toISOString(),
      eventKey: accountNoticeKey(kind, row.id, sequence),
    };
    return { topic: 'trade.orders', key: row.eventId, payload: (this.d.codec ?? jsonCodec).encode(payload) };
  }
}
