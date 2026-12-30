// 정산서 상태 전이에 함께 쓰는 규칙(ADR-0368 결정 2·10): 감사 행과 확정 전이.
import { type Clock, uuidv7 } from '@peaket/platform';
import type { StatementTransition } from '../domain/ports.js';
import {
  negativeStatementSourceRef,
  receivableOpenedEvent,
  type ReceivableRecord,
  type SettlementEventValue,
  type StatementAuditRecord,
  statementEvent,
  type StatementRecord,
  type StatementStatus,
} from '../domain/settlement.js';

/** 정산서·이의·조정 ID의 글자 꼴 */
export const SETTLEMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function statementAudit(clock: Clock, statementId: string, fromStatus: StatementStatus, toStatus: StatementStatus, reason: string, actor: string, at: Date): StatementAuditRecord {
  return { auditId: uuidv7(clock), statementId, fromStatus, toStatus, reason, actor, createdAt: at };
}

/**
 * 확정 전이(T5 자동 확정, T8 보류 풀림)와 이어지는 T6(ADR-0368 결정 10). 지급액이 0 이하면 같은 트랜잭션에서 CARRIED_OVER로 끝내고,
 * 0 아래면 그 결제사의 미수금 NEGATIVE_STATEMENT(근거 negative-statement:{정산서 ID})와 RECEIVABLE_OPENED를 함께 쓴다.
 */
export function confirmTransition(clock: Clock, s: StatementRecord, now: Date, o: { from: readonly StatementStatus[]; reason: string; actor: string; expect?: StatementTransition['expect'] }): { transition: StatementTransition; next: StatementRecord } {
  const confirmAudit = statementAudit(clock, s.statementId, s.status, 'CONFIRMED', o.reason, o.actor, now);
  const confirmed: StatementRecord = { ...s, status: 'CONFIRMED', holdReason: null, payoutBatchId: null, updatedAt: now };
  // 예약지급을 취소해 보류된 정산서는 옛 묶음에 붙어 있다. 빼지 않으면 다음 묶음이 집지 않는다(ADR-0673)
  const leaveBatch = s.payoutBatchId === null ? {} : { unbatch: { batchId: s.payoutBatchId, amount: s.payoutAmount } };
  const expect = s.payoutBatchId === null ? o.expect : { ...o.expect, noLivePayout: true as const };
  const audits = [confirmAudit];
  const events: SettlementEventValue[] = [statementEvent(confirmed, 'STATEMENT_CONFIRMED', now, confirmAudit.auditId)];
  if (s.payoutAmount > 0) {
    return { transition: { statementId: s.statementId, from: o.from, to: 'CONFIRMED', set: { holdReason: null }, ...(expect ? { expect } : {}), ...leaveBatch, updatedAt: now, audits, events }, next: confirmed };
  }
  const carryAudit = statementAudit(clock, s.statementId, 'CONFIRMED', 'CARRIED_OVER', 'payout-not-positive', o.actor, now);
  const carried: StatementRecord = { ...confirmed, status: 'CARRIED_OVER' };
  audits.push(carryAudit);
  events.push(statementEvent(carried, 'STATEMENT_CARRIED_OVER', now, carryAudit.auditId));
  let receivable: ReceivableRecord | undefined;
  if (s.payoutAmount < 0) {
    const amount = -s.payoutAmount;
    receivable = {
      receivableId: uuidv7(clock),
      promoterId: s.promoterId,
      pg: s.pg,
      cause: 'NEGATIVE_STATEMENT',
      eventId: s.eventId,
      sourceRef: negativeStatementSourceRef(s.statementId),
      amount,
      remaining: amount,
      status: 'OPEN',
      createdAt: now,
      updatedAt: now,
    };
    events.push(receivableOpenedEvent(s, amount, now, carryAudit.auditId));
  }
  return {
    transition: { statementId: s.statementId, from: o.from, to: 'CARRIED_OVER', set: { holdReason: null }, ...(expect ? { expect } : {}), ...leaveBatch, updatedAt: now, audits, events, ...(receivable ? { insertReceivable: receivable } : {}) },
    next: carried,
  };
}

/** KST 공휴일. 받지 않았으면 주말만 뺀다 [가정] */
export const holidaysOf = (d: { readonly holidays?: ReadonlySet<string> | undefined }): ReadonlySet<string> => d.holidays ?? new Set();
