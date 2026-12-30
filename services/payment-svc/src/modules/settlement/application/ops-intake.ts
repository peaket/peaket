// 정산이 ops-svc에 보내는 일(CS 건·운영 경보·정산 계좌 변경 감사, ADR-0369 결정 10, ADR-0370 결정 5·8, F-07-7 계획 §5.1 (파) (마)).
// 요청 행은 정산 쓰기와 같은 트랜잭션에 이미 남아 있다. 여기서는 보내고, 거절을 세고, 보낸 표시를 한다.
import type { OpsIntakeRow, OpsIntakeTarget } from '../domain/ports.js';
import { type OpsRefusal, type PayoutAccountChangeRecord, SettlementProblem } from '../domain/settlement.js';
import type { SettlementDeps } from './settlement-deps.js';

/** ops에 다시 보내기의 한 번 상한 [가정] */
export const CASE_RETRY_LIMIT = 50;

/** ops 받기 거절 몇 번째에 영구 실패로 둘지 [가정 3번, F-07-7 계획 §5.1 (파) (마)] */
const OPS_REFUSAL_LIMIT = 3;
const REFUSALS = new Set(['NOT_ACCEPTED', 'HTTP_400', 'HTTP_422']);

/** ops 어댑터의 거절(OpsIntakeRefused: SettlementProblem 503에 refusal 칸)인지. 일시 실패면 undefined */
const refusalOf = (e: unknown): OpsRefusal | undefined => {
  const r = e instanceof SettlementProblem ? (e as SettlementProblem & { refusal?: unknown }).refusal : undefined;
  return typeof r === 'string' && REFUSALS.has(r) ? (r as OpsRefusal) : undefined;
};

export type OpsIntakeDeps = Pick<SettlementDeps, 'store' | 'clock' | 'log' | 'caseNotice' | 'signals' | 'payoutAccountAudit' | 'payoutAccountNotices' | 'alerts'>;

export class OpsIntake {
  constructor(private readonly d: OpsIntakeDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /** 보내지 못한 지급 쪽 CS 건 요청을 ops에 보낸다(정산 일꾼 30분마다, ADR-0369 결정 10). 한 건 실패가 나머지를 멈추지 않는다 */
  async retryPayoutCases(limit = CASE_RETRY_LIMIT): Promise<{ sent: number; pending: number }> {
    const rows = await this.d.store.listUnsentCaseRequests(limit);
    if (!this.d.caseNotice) return { sent: 0, pending: rows.length };
    let sent = 0;
    const notice = this.d.caseNotice;
    for (const c of rows) {
      // 건 본문 글이 있으면 같은 글을 다시 싣는다(F-07-7 계획 §5.1 (타) 결정 2). 거절은 세고 3번째에 영구 실패(§5.1 (파) (마))
      const ok = await this.deliver('case-request', 'cs-case', c.eventKey, c.eventKey, c.kind, () =>
        notice.openCase({ eventKey: c.eventKey, kind: c.kind, sourceId: c.sourceId, createdAt: c.createdAt, ...(c.detail ? { detail: c.detail } : {}) }),
      );
      if (!ok) {
        this.d.log?.payoutCaseNoticeFailed?.({ eventKey: c.eventKey, kind: c.kind, at: this.#now() });
        continue;
      }
      try {
        await this.d.store.markCaseRequestSent(c.eventKey, this.#now());
        sent += 1;
      } catch {
        this.d.log?.payoutCaseNoticeFailed?.({ eventKey: c.eventKey, kind: c.kind, at: this.#now() });
      }
    }
    return { sent, pending: rows.length - sent };
  }

  /**
   * 보내지 않은 정산 계좌 변경 행을 ops 감사(PAYOUT_ACCOUNT_CHANGED)로 보낸다(정산 일꾼 30분마다, ADR-0370 결정 5).
   * 바뀐 직후 파트너에게 알리지 못했을 수 있어 알림도 함께 다시 보낸다(ADR-0682). 둘 다 보내야 보낸 행이 된다
   */
  async retryPayoutAccountAudits(limit = CASE_RETRY_LIMIT): Promise<{ sent: number; pending: number }> {
    const rows = await this.d.store.listUnsentPayoutAccountChanges(limit);
    const sink = this.d.payoutAccountAudit;
    if (!sink) return { sent: 0, pending: rows.length };
    let sent = 0;
    for (const r of rows) {
      const eventKey = `payout-account-change:${r.id}`;
      const ok = await this.deliver('payout-account-change', 'audit-record', r.id, eventKey, 'PAYOUT_ACCOUNT_CHANGED', () =>
        sink.send({
          eventKey,
          recordId: r.id,
          occurredAt: r.createdAt,
          payload: {
            promoterId: r.promoterId,
            actorAccountId: r.actorAccountId,
            result: r.result,
            reauthFactors: [...(r.reauthFactors ?? [])],
            holderMatched: r.result !== 'HOLDER_MISMATCH',
            bankCode: r.bankCode,
            accountLast4: r.accountLast4,
            holdUntil: r.holdUntil ? r.holdUntil.toISOString() : null,
            agencies: { ...r.agencyResults },
          },
        }),
      );
      if (ok && (await this.#partnerTold(r))) {
        await this.d.store.markPayoutAccountChangeSent(r.id, this.#now());
        sent += 1;
      }
    }
    return { sent, pending: rows.length - sent };
  }

  /** 계좌가 바뀌지 않은 시도(예금주 불일치)는 알리지 않는다 */
  async #partnerTold(r: PayoutAccountChangeRecord): Promise<boolean> {
    if (r.result === 'HOLDER_MISMATCH' || !r.holdUntil || !this.d.payoutAccountNotices) return true;
    try {
      await this.d.payoutAccountNotices.changed({ changeId: r.id, promoterId: r.promoterId, changedAt: r.createdAt, holdUntil: r.holdUntil });
      return true;
    } catch (e) {
      this.d.log?.payoutJobFailed?.({ job: 'payout-account-notice', reason: e instanceof Error ? e.name : 'unknown', at: this.#now() });
      return false;
    }
  }

  /** 보내지 않은 운영 경보 요청을 ops 운영 경보 받기로 보낸다(정산 일꾼 30분마다, ADR-0370 결정 8) */
  async retrySettlementAlerts(limit = CASE_RETRY_LIMIT): Promise<{ sent: number; pending: number }> {
    const rows = await this.d.store.listUnsentAlertRequests(limit);
    const sink = this.d.alerts;
    if (!sink) return { sent: 0, pending: rows.length };
    let sent = 0;
    for (const a of rows) {
      const ok = await this.deliver('alert-request', 'ops-alert', a.eventKey, a.eventKey, a.kind, () =>
        sink.send({ eventKey: a.eventKey, kind: a.kind, severity: a.severity, sourceId: a.sourceId, reason: a.kind, createdAt: a.createdAt }),
      );
      if (ok) {
        await this.d.store.markAlertRequestSent(a.eventKey, this.#now());
        sent += 1;
      }
    }
    return { sent, pending: rows.length - sent };
  }

  /**
   * ops 받기 한 번(F-07-7 계획 §5.1 (파) (마)). 거절(202 accepted:false·400·422)은 거절 수를 올리고 3번째에 영구 실패로 남기며 로그 ops_intake_refused,
   * 일시 실패는 세지 않는다. 둘 다 보낸 것으로 보지 않는다(false)
   */
  async deliver(row: OpsIntakeRow, target: OpsIntakeTarget, key: string, eventKey: string, kind: string, send: () => Promise<void>): Promise<boolean> {
    try {
      await send();
      return true;
    } catch (e) {
      const refusal = refusalOf(e);
      if (!refusal) return false;
      const now = this.#now();
      this.d.signals?.opsIntakeRefused?.(target);
      const counted = await this.d.store.markRefused(row, key, refusal, now, OPS_REFUSAL_LIMIT);
      if (counted?.failed) {
        this.d.log?.opsIntakeRefused?.({ target, eventKey, kind, refusal, count: counted.refusedCount, at: now });
        this.d.signals?.opsIntakeFailed?.(target, await this.d.store.countIntakeFailed(row));
      }
      return false;
    }
  }
}
