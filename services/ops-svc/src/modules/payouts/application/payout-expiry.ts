// 15시 미승인 만료 한 바퀴(F-06-3, settlement §5.1 '15시 만료의 구현'·'만료 응답 유실', ADR-0452 '고침', 계획 F-06-3-ir02-impl §2.4).
// payment를 부르기 전에 시도를 적고, 답을 모르면 다음 바퀴가 다시 묻는다. 확인한 만료의 알림·경보는 보낸 뒤에 적으므로 적어도 한 번 나가고,
// 받는 쪽이 중복 열쇠로 한 번만 처리한다. payment 호출과 발송 동안에는 트랜잭션을 열어 두지 않는다.
import { ProblemError, type Clock } from '@peaket/platform';
import { approvalDueAt, nextBusinessDayOf, type PayoutApprovalRecord } from '../domain/payout-approval.js';
import { expiryAnswerOf, expiryFailureOf, kstDateOf, ownsNotice, pendingBatchLane, type ConfirmedExpiry } from '../domain/payout-expiry.js';
import type { PayoutApprovalStore, PayoutExpiryAttempt, PayoutPaymentClient } from '../domain/ports.js';
import { auditRecord, payoutBase } from './payout-audit.js';

type Recipient = { kind: 'ACCOUNT'; accountId: string } | { kind: 'ROLE'; role: 'cs_lead' | 'commander' } | { kind: 'PARTNER'; promoterId: string };

/** 15시 만료가 쓰는 알림 포트(ApprovalNotifier와 같은 모양, F-06-3 S1b의 dedupeKey 포함) */
export interface PayoutExpiryNotifier {
  send(i: { approvalId: string; event: 'EXPIRED' | 'ESCALATED' | 'WITHDRAWN' | 'PAYOUT_POSTPONED'; recipient: Recipient; payoutDate?: string; dedupeKey?: string }): Promise<void>;
}

export type PayoutExpiryAlertInput = {
  approvalId?: string;
  kind: 'APPROVAL_ESCALATED' | 'settlement_batch_unapproved';
  dedupeKey: string;
  batchId?: string;
  postponedPayoutDate?: string;
  recipient: Recipient;
  pg?: 'TOSS' | 'PORTONE';
  payoutDate?: string;
};

/** 15시 만료가 쓰는 운영 경보 포트 */
export interface PayoutExpiryAlerts {
  open(i: PayoutExpiryAlertInput): Promise<void>;
  sync?(kind: PayoutExpiryAlertInput['kind'], wanted: readonly PayoutExpiryAlertInput[]): Promise<void>;
}

export interface PayoutExpiryPorts {
  notifier?: PayoutExpiryNotifier;
  alerts?: PayoutExpiryAlerts;
}

export interface PayoutExpiryDeps {
  readonly store: PayoutApprovalStore;
  readonly payments: PayoutPaymentClient;
  readonly clock: Clock;
}

const PENDING_LIMIT = 10_000;
const OPEN_ATTEMPT_LIMIT = 1_000;
/** payment가 한 번에 주는 묶음의 상한(internal-settlement.controller.ts listBatches). 꽉 차면 뒤가 잘렸을 수 있다 */
const BATCH_LIST_LIMIT = 100;

interface ExpiryTarget {
  readonly batchId: string;
  readonly approvalId: string | null;
  readonly pg: 'TOSS' | 'PORTONE';
  readonly payoutDate: string;
}

/** 실패해도 다음 일을 막지 않는 쓰기. 남은 원장 행이 밀림 지표(ops_payout_expiry_open)로 드러나고 다음 바퀴가 이어 간다 */
const attempted = async (fn: () => Promise<unknown>): Promise<boolean> => {
  try {
    await fn();
    return true;
  } catch {
    return false;
  }
};

export class PayoutExpiry {
  constructor(private readonly d: PayoutExpiryDeps) {}

  /**
   * 기한이 지난 묶음을 한 바퀴 만료한다. expired는 payment가 만료를 확인한 수, failed는 확인하지 못했거나 읽지 못한 수다.
   * 발송 실패는 failed에 넣지 않는다(지표와 경보가 드러낸다).
   */
  async run(nowMs: number, ports: PayoutExpiryPorts): Promise<{ expired: number; failed: number }> {
    const tally = { expired: 0, failed: 0 };
    const handled = new Set<string>();
    const isDue = (payoutDate: string) => nowMs >= approvalDueAt(payoutDate).getTime();
    /** 확인하면 만료로 세고 바로 보낸다 */
    const settle = async (target: ExpiryTarget) => {
      if (!(await this.#ask(target, { approvalPending: false }))) {
        tally.failed += 1;
        return;
      }
      tally.expired += 1;
      await this.#deliver(target.batchId, ports);
    };

    // 1. 승인이 대기 중인 묶음: 만료를 확인하고 승인을 EXPIRED로 저장한 뒤에만 보낸다
    for (const approval of await this.d.store.list({ status: ['PENDING_APPROVAL'], limit: PENDING_LIMIT })) {
      if (!isDue(approval.payoutDate)) continue;
      handled.add(approval.batchId);
      const answer = await this.#ask(approval, { approvalPending: true });
      if (!answer || !(await this.#closeApproval(approval, answer, nowMs))) {
        tally.failed += 1;
        continue;
      }
      tally.expired += 1;
      await this.#deliver(approval.batchId, ports);
    }

    // 2. 앞 바퀴가 남긴 시도: 답을 모르면 다시 묻고, 확인한 것은 승인 상태와 상관없이 덜 보낸 것만 이어 보낸다.
    //    읽지 못해도 3은 한다. 앞선 시도가 있었는지는 이 목록이 아니라 부르기 전에 쓰는 행이 알려 준다
    for (const row of await this.#openAttempts(tally)) {
      if (handled.has(row.batchId)) continue;
      if (row.status === 'CONFIRMED') {
        handled.add(row.batchId);
        await this.#deliver(row.batchId, ports);
      } else if (isDue(row.payoutDate)) {
        handled.add(row.batchId);
        await settle(row);
      }
    }

    // 3. payment 목록의 남은 묶음: 09시 PREPARED 묶음과, payment만 승인 대기로 남은 묶음
    for (const b of await this.#unapprovedBatches(tally)) {
      if (handled.has(b.batchId) || !isDue(b.payoutDate)) continue;
      handled.add(b.batchId);
      if (b.status === 'PREPARED') {
        await settle({ batchId: b.batchId, approvalId: b.approvalId ?? null, pg: b.pg, payoutDate: b.payoutDate });
        continue;
      }
      if (b.status !== 'PENDING_APPROVAL') continue;
      const lane = await this.#laneOf(b.batchId);
      if (lane.kind === 'EXPIRE') await settle({ batchId: b.batchId, approvalId: lane.approvalId, pg: b.pg, payoutDate: b.payoutDate });
      else if (lane.kind === 'IMPOSSIBLE') tally.failed += 1;
    }
    // 이 바퀴 끝에 '지금 열려 있어야 할' 결제사별 미승인 경보를 원장과 맞춘다. 읽거나 맞추지 못해도 실패로 세지 않는다
    await this.#syncUnapprovedAlerts(nowMs, ports.alerts);
    return tally;
  }

  async #syncUnapprovedAlerts(nowMs: number, alerts: PayoutExpiryAlerts | undefined): Promise<void> {
    if (!alerts?.sync) return;
    try {
      const rows = await this.d.store.expiry.listUnapproved(kstDateOf(nowMs));
      const wanted: PayoutExpiryAlertInput[] = rows.map((r) => ({
        ...(r.approvalId === null ? {} : { approvalId: r.approvalId }),
        kind: 'settlement_batch_unapproved',
        dedupeKey: `payout-batch-unapproved:${r.batchId}`,
        batchId: r.batchId,
        pg: r.pg,
        payoutDate: r.payoutDate,
        ...(r.postponedPayoutDate === null ? {} : { postponedPayoutDate: r.postponedPayoutDate }),
        recipient: { kind: 'ROLE', role: 'commander' },
      }));
      await alerts.sync('settlement_batch_unapproved', wanted);
    } catch {
      // 목록을 읽거나 맞추지 못하면 아무것도 풀지 않는다. 다음 바퀴가 다시 맞춘다
    }
  }

  async #openAttempts(tally: { failed: number }): Promise<readonly PayoutExpiryAttempt[]> {
    try {
      return await this.d.store.expiry.listOpen(OPEN_ATTEMPT_LIMIT);
    } catch {
      tally.failed += 1;
      return [];
    }
  }

  async #unapprovedBatches(tally: { failed: number }) {
    try {
      const batches = await this.d.payments.listBatches({ status: ['PREPARED', 'PENDING_APPROVAL'], limit: BATCH_LIST_LIMIT });
      if (batches.length >= BATCH_LIST_LIMIT) tally.failed += 1;
      return batches;
    } catch {
      // 목록을 못 읽어도 승인 만료와 남은 시도는 이미 처리했다. 다음 바퀴가 다시 읽는다
      return [];
    }
  }

  /** 승인 상태를 읽지 못하면 만료하지 않고 실패로 드러낸다('승인 행 없음'으로 보지 않는다) */
  async #laneOf(batchId: string): Promise<ReturnType<typeof pendingBatchLane>> {
    try {
      return pendingBatchLane(await this.d.store.listByBatch(batchId), this.d.clock.now());
    } catch {
      return { kind: 'IMPOSSIBLE' };
    }
  }

  /**
   * payment에 만료를 묻는다. 시도를 먼저 적고, 적지 못하면 부르지 않는다. payment가 만료를 확인했고 그 답을 원장에 적었을 때만 답을 준다.
   * 그 밖에는 undefined이고, 행이 REQUESTED로 남아 다음 바퀴가 다시 묻는다(거절이면 닫힌다).
   */
  async #ask(target: ExpiryTarget, o: { approvalPending: boolean }): Promise<ConfirmedExpiry | undefined> {
    const { payments, store, clock } = this.d;
    // 만료 포트가 없으면 원장에 쓰지 않고 닫힌 실패로 센다(fail-closed)
    if (typeof payments.expireBatch !== 'function') return undefined;
    const { batchId, approvalId, pg, payoutDate } = target;
    try {
      const attempt = await store.expiry.open({ batchId, approvalId, pg, payoutDate }, clock.now());
      let reply: unknown;
      try {
        reply = await payments.expireBatch(batchId, { approvalId: approvalId ?? `system:${batchId}`, postponedPayoutDate: nextBusinessDayOf(payoutDate) });
      } catch (e) {
        await this.#recordFailure(batchId, e);
        return undefined;
      }
      const answer = expiryAnswerOf(reply);
      if (!answer) {
        await store.expiry.unknown(batchId, 'BAD_REPLY', clock.now());
        return undefined;
      }
      const notifyRequired = ownsNotice({ approvalPending: o.approvalPending, firstExpiry: answer.firstExpiry, attempt });
      await store.expiry.confirm(batchId, { postponedPayoutDate: answer.postponedPayoutDate, promoterIds: answer.promoterIds, notifyRequired }, clock.now());
      return answer;
    } catch {
      // 원장을 읽거나 쓰지 못했다. 만료됐어도 확인한 것으로 세지 않는다
      return undefined;
    }
  }

  /** 만료하지 않았다는 증거가 있을 때만 닫고, 나머지는 모름으로 적는다. 반려 여부를 읽지 못하면 던진다(행은 REQUESTED 그대로) */
  async #recordFailure(batchId: string, e: unknown): Promise<void> {
    const { expiry } = this.d.store;
    const failure = expiryFailureOf(e instanceof ProblemError ? e : undefined);
    // 404는 주소·배포 문제일 수도 있다. 운영자가 반려해 payment가 지운 묶음만 만료된 적이 없다(payment는 만료된 묶음을 지우지 않는다)
    const refused = failure === 'NOT_EXPELLABLE' || (failure === 'BATCH_GONE' && (await this.d.store.wasReleased(batchId)));
    const nowMs = this.d.clock.now();
    if (refused) await expiry.refuse(batchId, nowMs);
    else await expiry.unknown(batchId, failure === 'BATCH_GONE' ? 'REJECTED' : failure, nowMs);
  }

  /** 승인을 EXPIRED로 저장한다(version 조건부 + 감사). 다른 처리에 졌거나 저장하지 못하면 false이고 이 바퀴에는 보내지 않는다 */
  async #closeApproval(approval: PayoutApprovalRecord, answer: ConfirmedExpiry, nowMs: number): Promise<boolean> {
    const next: PayoutApprovalRecord = { ...approval, status: 'EXPIRED', failure: 'DEADLINE_PASSED', updatedAt: new Date(this.d.clock.now()), version: approval.version + 1 };
    // 감사에는 호출 전 계산 값이 아니라 payment가 확인한 첫 답(이미 만료면 처음 미룬 날짜)을 쓴다
    const audit = auditRecord('PAYOUT_APPROVAL_EXPIRED', next.approvalId, { ...payoutBase(next), status: next.status, closeReason: 'DEADLINE_PASSED', postponedPayoutDate: answer.postponedPayoutDate }, nowMs);
    try {
      return await this.d.store.save(next, audit);
    } catch {
      return false;
    }
  }

  /**
   * 확인한 만료의 덜 보낸 알림과 경보를 보낸다(판매자마다 한 번, 경보 한 번). 잡은 파드만 보내고, 보낸 뒤에 적는다.
   * 한 판매자의 실패는 다음 판매자·경보·다음 묶음을 막지 않고, 실패한 것만 다음 바퀴가 다시 보낸다. 포트가 없으면 보낸 것으로 적지 않는다.
   */
  async #deliver(batchId: string, ports: PayoutExpiryPorts): Promise<void> {
    const { clock } = this.d;
    const { expiry } = this.d.store;
    let row: PayoutExpiryAttempt | undefined;
    try {
      row = await expiry.claimDelivery(batchId, clock.now());
    } catch {
      // 잡지 못했으면 보내지 않는다. 행이 남아 다음 바퀴가 잡는다
      return;
    }
    if (!row) return;
    const { notifier, alerts } = ports;
    const delivered = new Set(row.deliveredPromoterIds);
    for (const promoterId of (row.promoterIds ?? []).filter((id) => !delivered.has(id))) {
      if (!notifier) break;
      const sent = await attempted(() =>
        notifier.send({
          approvalId: row.approvalId ?? batchId,
          event: 'PAYOUT_POSTPONED',
          recipient: { kind: 'PARTNER', promoterId },
          ...(row.postponedPayoutDate === null ? {} : { payoutDate: row.postponedPayoutDate }),
          dedupeKey: `payout-postponed:${batchId}:${promoterId}`,
        }),
      );
      await attempted(() => (sent ? expiry.recordDelivered(batchId, promoterId) : expiry.recordDeliveryFailure(batchId, 'NOTIFY_FAILED')));
    }
    if (alerts && row.alertedAtMs === null) {
      const opened = await attempted(() =>
        alerts.open({
          ...(row.approvalId === null ? {} : { approvalId: row.approvalId }),
          kind: 'settlement_batch_unapproved',
          dedupeKey: `payout-batch-unapproved:${batchId}`,
          batchId,
          pg: row.pg,
          payoutDate: row.payoutDate,
          ...(row.postponedPayoutDate === null ? {} : { postponedPayoutDate: row.postponedPayoutDate }),
          recipient: { kind: 'ROLE', role: 'commander' },
        }),
      );
      await attempted(() => (opened ? expiry.recordAlerted(batchId, clock.now()) : expiry.recordDeliveryFailure(batchId, 'ALERT_FAILED')));
    }
    // 다 보냈는지는 원장이 다시 센다. 덜 보냈으면 열린 채 남는다
    await attempted(() => expiry.finishDelivery(batchId, clock.now()));
  }
}
