// F-04-12 외부 포트의 기록 구현(표준 출력 한 줄). 관제 경보는 ops-fraud-alerts.ts가 ops_alert에도 남긴다.
// 이 줄들은 플랫폼 로거를 거치지 않아 가림 규칙이 걸리지 않는다. 그래서 계정 ID 원문을 쓰지 않고 로그 가명(accountRef)만 쓴다(ADR-0053 결정 1, docs/observability.md §2·§7).
import type { FraudAlerts, FraudLabels, FraudNotifier, FraudOpsEventSink, InvestigationAccessLog, SnapshotVerifier, FraudForensicsRunner } from '../domain/ports.js';

const line = (kind: string, fields: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify({ level: 'info', service: 'ops-svc', kind, ...fields })}\n`);
};

/** 계정 ID를 로그 가명으로 바꾸는 함수(LogPseudonymizer.ref) */
export type AccountRef = (accountId: string) => string;

export class LoggingFraudNotifier implements FraudNotifier {
  constructor(private readonly ref: AccountRef) {}

  async holderNotice(i: { eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; dueAtMs: number }): Promise<void> {
    line('fraud_holder_notice', { eventId: i.eventId, caseId: i.caseId, accountRef: this.ref(i.accountId), ticketCount: i.ticketIds.length, dueAt: new Date(i.dueAtMs).toISOString() });
  }
  async actionNotice(i: { eventId: string; caseId: string; accountId: string; action: string; ticketIds: readonly string[]; restrictionEndsAtMs: number | null }): Promise<void> {
    line('fraud_action_notice', { eventId: i.eventId, caseId: i.caseId, accountRef: this.ref(i.accountId), action: i.action, ticketCount: i.ticketIds.length, restrictionEndsAtMs: i.restrictionEndsAtMs });
  }
  async holderResult(i: { eventId: string; caseId: string; accountId: string; ticketIds: readonly string[]; result: string }): Promise<void> {
    line('fraud_holder_result', { eventId: i.eventId, caseId: i.caseId, accountRef: this.ref(i.accountId), ticketCount: i.ticketIds.length, result: i.result });
  }
  async objectionDecided(i: { eventId: string; caseId: string; accountId: string; decision: string; reason: string; restrictionLifted: boolean }): Promise<void> {
    line('fraud_objection_decided', { eventId: i.eventId, caseId: i.caseId, accountRef: this.ref(i.accountId), decision: i.decision, restrictionLifted: i.restrictionLifted });
  }
  async restrictionLifted(i: { eventId: string; caseId: string; accountId: string }): Promise<void> {
    line('fraud_restriction_lifted', { eventId: i.eventId, caseId: i.caseId, accountRef: this.ref(i.accountId) });
  }
  async transferLockReleased(i: { eventId: string; caseId: string; accountId: string }): Promise<void> {
    line('fraud_transfer_lock_released', { eventId: i.eventId, caseId: i.caseId, accountRef: this.ref(i.accountId) });
  }
  async deadlineNotice(i: { eventId: string; caseId: string; approvalId: string; leadMs: number; recipients: readonly string[] }): Promise<void> {
    line('fraud_deadline_notice', { eventId: i.eventId, caseId: i.caseId, approvalId: i.approvalId, leadMs: i.leadMs, recipientCount: i.recipients.length });
  }
}

export class LoggingFraudLabels implements FraudLabels {
  async apply(i: { eventId: string; caseId: string; accountIds: readonly string[]; label: 'HUMAN' | 'BOT' }): Promise<void> {
    line('fraud_label', { eventId: i.eventId, caseId: i.caseId, accountCount: i.accountIds.length, label: i.label });
  }
}

export class LoggingFraudAlerts implements FraudAlerts {
  async raise(i: { eventId: string; version: number; severity: 'SEV2' | 'SEV3'; kind: string }): Promise<void> {
    line('fraud_alert', { eventId: i.eventId, version: i.version, severity: i.severity, alertKind: i.kind });
  }
}

/** 조사 화면 조회 줄(docs/observability.md §7 '조사 화면 조회 줄'). 사건 내용·연결 값·IP는 싣지 않는다 */
export class LoggingInvestigationAccess implements InvestigationAccessLog {
  constructor(private readonly ref: AccountRef) {}

  async record(i: Parameters<InvestigationAccessLog['record']>[0]): Promise<void> {
    const caseRef = i.caseId ?? i.clusterId;
    line('inv_access', {
      invAccess: i.action,
      outcome: i.outcome,
      role: i.role,
      accountRef: this.ref(i.accountId),
      ...(caseRef !== undefined ? { caseRef } : {}),
      ...(i.eventId !== undefined ? { eventId: i.eventId } : {}),
      ...(i.rows !== undefined ? { rows: i.rows } : {}),
      ...(i.detail !== undefined ? { detail: i.detail } : {}),
    });
  }
}

export class LoggingFraudOpsEvent implements FraudOpsEventSink {
  emit(i: Parameters<FraudOpsEventSink['emit']>[0]): void {
    line('ops_event', { opsEvent: i.opsEvent, stage: i.stage, eventId: i.eventId, generation: i.generation, attempt: i.attempt, trigger: i.trigger, result: i.result, clusterCount: i.clusterCount, changedClusterCount: i.changedClusterCount, durationMs: i.durationMs });
  }
}

/** F-04-12에서는 실제 기록 재계산기를 붙이지 않았다. 하루 검증은 이 경우 판정하지 않는다. */
export class UnavailableSnapshotVerifier implements SnapshotVerifier {
  async verify(): Promise<never> {
    throw new Error('기록 검증기(inv-forensics)가 조립되지 않았다');
  }
}

export class UnavailableFraudForensicsRunner implements FraudForensicsRunner {
  async run(): Promise<never> {
    throw new Error('후보 계산 실행기(inv-forensics)가 조립되지 않았다');
  }
}
