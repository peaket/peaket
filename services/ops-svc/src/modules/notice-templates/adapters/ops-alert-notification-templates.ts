// F-06-11 SCR-073 알림 템플릿 정합 경보(ADR-0391 결정 7). ACTIVE 판이 제공자에서 정지·삭제되면 ops_alert에 SEV2를 연다.
// 같은 판은 eventKey `notify-template:<templateId>`로 한 건으로 모이고, 본문 원문·수신자 정보는 싣지 않는다.
import { randomUUID } from 'node:crypto';
import type { OpsAlertStore } from '../../alerts/index.js';
import type { NotificationTemplateAlertInput, NotificationTemplateAlerts } from '../domain/notification-template-ports.js';

export class OpsAlertNotificationTemplates implements NotificationTemplateAlerts {
  constructor(private readonly store: OpsAlertStore) {}

  async raise(input: NotificationTemplateAlertInput): Promise<void> {
    await this.store.open({
      alertId: randomUUID(),
      eventKey: input.eventKey,
      kind: input.kind,
      severity: input.severity,
      source: input.source,
      reason: input.reason,
      detail: input.detail,
      nowMs: input.atMs,
    });
  }
}
