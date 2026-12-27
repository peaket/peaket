// 조치가 사건에 남기는 다음 모습과 사건 기록 만들기(F-04-13). 순수 함수다. 저장소·시계를 쓰지 않는다.
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/features/transfer-refund.md §7.4.
import { nextSeqOf, type FraudCaseEventRecord, type FraudCaseRecord, type FraudClusterMemberRecord } from '../domain/investigation.js';

export const clone = <T>(v: T): T => structuredClone(v);

/** 사건에 쓸 다음 모습과 새로 남길 기록 */
export interface CaseChange {
  readonly next: FraudCaseRecord;
  readonly events: FraudCaseEventRecord[];
}

/** 조치가 끝난 사건의 모습과 커밋 뒤에 알릴 사람 */
export interface ActionOutcome extends CaseChange {
  readonly label: 'BOT' | 'HUMAN' | null;
  readonly noticeAccounts: readonly string[];
}

/** 사건 상태·판은 그대로 두고 기록 하나를 뒤에 붙인다 */
export const withEvent = (o: CaseChange, event: FraudCaseEventRecord): CaseChange => ({ next: { ...o.next, events: [...o.next.events, event] }, events: [...o.events, event] });
export const notifiedOfAction = (m: FraudClusterMemberRecord): boolean => m.actionNotifiedAtMs !== undefined && m.actionNotifiedAtMs !== null;

export function actionedCase(c: FraudCaseRecord, accounts: readonly string[], detail: Record<string, unknown>, nowMs: number, actorId: string): { next: FraudCaseRecord; events: FraudCaseEventRecord[] } {
  const next = clone(c);
  next.status = 'ACTIONED';
  next.outcomeLabel = 'BOT';
  next.version = c.version + 1;
  for (const m of next.members) if (accounts.includes(m.accountId)) m.actionNotifiedAtMs = nowMs;
  const event: FraudCaseEventRecord = { seq: nextSeqOf(c), kind: 'ACTION_EXECUTED', actorId, note: null, detail, occurredAtMs: nowMs };
  next.events = [...c.events, event];
  return { next, events: [event] };
}
