// 부정 예매 조사 경보를 관제 경보(ops_alert)에 남긴다. 콘솔 경보 목록과 배너가 이 표를 읽는다.
// 정본: docs/features/control-tower.md §9.2 '취소 마감 알림'(ops-svc가 직접 띄운다. 회차와 사건 수만), docs/features/forensic-replay.md §6(기록 불일치 SEV2, 후보 계산 실패 SEV3).
// 계정·사건 ID·사유는 싣지 않는다. 같은 회차·판·종류는 한 건이다(OpsAlertStore.open의 멱등).
import { RecordOpsAlert, type OpsAlertStore } from '../../alerts/index.js';
import type { CancelDeadlineAlert, FraudAlerts } from '../domain/ports.js';

const DEADLINE_KINDS = { SEV3: 'fraud-cancel-deadline-12h', SEV2: 'fraud-cancel-deadline-2h' } as const;
const SOURCE = 'investigations';

export class OpsFraudAlerts implements FraudAlerts {
  readonly #record: RecordOpsAlert;

  constructor(
    private readonly store: OpsAlertStore,
    now: () => number,
    /** 표준 출력에도 같은 줄을 남기는 기록기(LoggingFraudAlerts). 없으면 표에만 남긴다 */
    private readonly line?: FraudAlerts,
  ) {
    this.#record = new RecordOpsAlert(store, now);
  }

  async raise(i: Parameters<FraudAlerts['raise']>[0]): Promise<void> {
    await this.line?.raise(i);
    await this.#record.handle({
      eventKey: `${i.eventId}:${i.version}`,
      kind: i.kind,
      severity: i.severity,
      source: SOURCE,
      reason: '부정 예매 조사 작업에 확인할 일이 생겼습니다',
      detail: { eventId: i.eventId, version: i.version },
    });
  }

  /** 지금 걸려 있어야 할 취소 마감 경보를 통째로 받아 새것은 열고, 결정이 끝났거나 마감이 지나 목록에서 빠진 것은 푼다 */
  async syncCancelDeadlines(alerts: readonly CancelDeadlineAlert[]): Promise<void> {
    for (const severity of ['SEV3', 'SEV2'] as const) {
      const kind = DEADLINE_KINDS[severity];
      const wanted = new Map(alerts.filter((a) => a.severity === severity).map((a) => [a.eventId, a]));
      for (const a of wanted.values()) {
        await this.#record.handle({
          eventKey: a.eventId,
          kind,
          severity,
          source: SOURCE,
          reason: severity === 'SEV2' ? '취소 마감까지 2시간이 남지 않았는데 결정하지 않은 부정 예매 사건이 있습니다' : '취소 마감까지 12시간이 남지 않았는데 결정하지 않은 부정 예매 사건이 있습니다',
          detail: { eventId: a.eventId, caseCount: a.caseCount, category: 'legal' },
        });
      }
      for (const eventKey of await this.store.openKeys(kind)) {
        if (!wanted.has(eventKey)) await this.#record.resolve({ eventKey, kind, reason: '남은 사건이 없거나 다음 단계 경보로 바뀌었거나 취소 마감이 지났습니다' });
      }
    }
  }
}
