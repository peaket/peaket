// 조치 요청·승인·이의가 함께 쓰는 판단과 오류 바꾸기(F-04-13). 순수 함수다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { ProblemError } from '@peaket/platform';
import { undeliveredAppealNotices, undeliveredTargets } from '../domain/appeal-notice.js';
import type { FraudApprovalStatus } from '../domain/fraud-action.js';
import type { FraudCaseRecord } from '../domain/investigation.js';
import { FraudApprovalConflictError, FraudCaseConflictError, type FraudApprovalRecord } from '../domain/ports.js';
import { toProblemError } from './problem-answer.js';

export const openStatuses: readonly FraudApprovalStatus[] = ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'];

/** 승인 요청 저장이 거절된 까닭을 응답 오류로 바꾼다. 모르는 오류는 그대로다 */
export function approvalRequestError(e: unknown): unknown {
  if (e instanceof FraudApprovalConflictError) return new ProblemError({ type: 'approval-already-open' });
  if (e instanceof FraudCaseConflictError) return new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
  return e;
}

/** 이 요청의 대상 가운데 소명 요청이 전달됐다는 기록이 없는 사람. 풀기는 보지 않는다 */
export function undeliveredOf(r: FraudApprovalRecord, c: FraudCaseRecord, excludedAccounts: ReadonlySet<string> = new Set(), excludedTickets: ReadonlySet<string> = new Set()): string[] {
  if (r.action === 'LIFT_RESTRICTION') return [];
  const targets = r.targets.filter((t) => !excludedAccounts.has(t.payerAccountId) && !excludedTickets.has(t.ticketId));
  return [...new Set([...undeliveredAppealNotices(c, r.accountIds.filter((a) => !excludedAccounts.has(a))), ...undeliveredTargets(c, targets)])];
}

export function assertNoticesDelivered(missing: readonly string[]): void {
  if (missing.length === 0) return;
  throw new ProblemError({ type: 'appeal-notice-not-delivered', detail: `소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다(${missing.length}명). 전달되면 기한을 다시 세어 진행합니다` });
}

/** 도메인 규칙이 던진 오류를 이 묶음의 응답 오류로 바꾼다 */
export function domainRule<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw toProblemError(e);
  }
}
