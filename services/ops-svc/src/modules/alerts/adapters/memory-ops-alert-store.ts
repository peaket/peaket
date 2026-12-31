// 운영 경보의 메모리 저장소(단위 시험).
import { compareAlertsForList, EVENT_BOUND_KEY, type OpsAlert, type OpsAlertHistory, type OpsAlertList, type OpsAlertStore } from '../domain/ops-alert.js';

export class MemoryOpsAlertStore implements OpsAlertStore, OpsAlertList, OpsAlertHistory {
  readonly alerts: OpsAlert[] = [];

  async open(input: Parameters<OpsAlertStore['open']>[0]): Promise<OpsAlert> {
    const existing = this.alerts.find((a) => a.eventKey === input.eventKey && a.kind === input.kind);
    if (existing) {
      // 열려 있으면 첫 경보를 그대로 둔다(멱등). 풀렸던 경보가 다시 나빠지면 다시 연다(이력은 한 행에 남긴다)
      if (existing.resolvedAtMs === undefined) return existing;
      const next: OpsAlert = {
        alertId: existing.alertId,
        eventKey: existing.eventKey,
        kind: existing.kind,
        severity: input.severity,
        source: input.source,
        reason: input.reason,
        detail: input.detail,
        createdAtMs: input.nowMs,
      };
      this.alerts[this.alerts.indexOf(existing)] = next;
      return next;
    }
    const alert: OpsAlert = {
      alertId: input.alertId,
      eventKey: input.eventKey,
      kind: input.kind,
      severity: input.severity,
      source: input.source,
      reason: input.reason,
      detail: input.detail,
      createdAtMs: input.nowMs,
    };
    this.alerts.push(alert);
    return alert;
  }

  async resolve(input: Parameters<OpsAlertStore['resolve']>[0]): Promise<OpsAlert | undefined> {
    const existing = this.alerts.find((a) => a.eventKey === input.eventKey && a.kind === input.kind);
    if (!existing) return undefined;
    if (existing.resolvedAtMs !== undefined) return existing;
    const next: OpsAlert = { ...existing, resolvedAtMs: input.nowMs, resolvedReason: input.reason };
    this.alerts[this.alerts.indexOf(existing)] = next;
    return next;
  }

  async list(q: Parameters<OpsAlertList['list']>[0]): Promise<readonly OpsAlert[]> {
    return this.alerts
      .filter((a) => (q.eventKey === undefined || a.eventKey === q.eventKey) && (a.resolvedAtMs === undefined || a.resolvedAtMs >= q.resolvedSinceMs))
      .sort(compareAlertsForList)
      .slice(0, Math.max(0, q.limit));
  }

  async overlapping(q: Parameters<OpsAlertHistory['overlapping']>[0]): Promise<readonly OpsAlert[]> {
    const isOfEvent = (key: string) => q.eventId === undefined || key.startsWith(q.eventId) || !new RegExp(EVENT_BOUND_KEY).test(key);
    return this.alerts
      .filter((a) => isOfEvent(a.eventKey) && a.createdAtMs < q.toMs && (a.resolvedAtMs === undefined || a.resolvedAtMs > q.fromMs))
      .sort((a, b) => a.createdAtMs - b.createdAtMs || (a.alertId < b.alertId ? -1 : 1))
      .slice(0, q.limit);
  }

  async openKeys(kind: string): Promise<readonly string[]> {
    return this.alerts.filter((a) => a.kind === kind && a.resolvedAtMs === undefined).map((a) => a.eventKey);
  }
}
