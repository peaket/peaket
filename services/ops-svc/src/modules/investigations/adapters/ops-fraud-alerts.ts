// 부정 예매 조사 경보를 관제 경보(ops_alert)에 남긴다. 콘솔 경보 목록과 배너가 이 표를 읽는다.
// 정본: docs/features/control-tower.md §9.2 '취소 마감 알림'(ops-svc가 직접 띄운다. 회차와 사건 수만), docs/features/forensic-replay.md §6(기록 불일치 SEV2, 후보 계산 실패 SEV3).
// 계정·사건 ID·사유는 싣지 않는다. 같은 회차·판·종류는 한 건이다(OpsAlertStore.open의 멱등).
import { RecordOpsAlert, type OpsAlertStore } from '../../alerts/index.js';
import type { FraudAction } from '../domain/fraud-action.js';
import type { CancelDeadlineAlert, FraudAlerts, SourceExpiryAlert } from '../domain/ports.js';

const DEADLINE_KINDS = { SEV3: 'fraud-cancel-deadline-12h', SEV2: 'fraud-cancel-deadline-2h' } as const;
const EXPIRY_KINDS = { IP: 'fraud-ip-removal-7d', ALL: 'fraud-source-removal-7d' } as const;
const EXPIRY_REASONS: Readonly<Record<SourceExpiryAlert['scope'], string>> = {
  IP: '7일 안에 이 회차 조사 기록의 원래 IP와 행동 요약을 지웁니다. 필요한 사건은 그 전에 증거 묶음을 만드세요',
  ALL: '7일 안에 이 회차의 조사 기록을 모두 지웁니다. 필요한 사건은 그 전에 증거 묶음을 만드세요',
};
const SOURCE = 'investigations';
const EXPIRED_REASONS: Readonly<Record<FraudAction, string>> = {
  CANCEL_TICKETS: '표 취소 요청이 승인되지 않은 채 취소 마감이 지나 만료됐습니다. 이제 표는 취소할 수 없고 이용 제한만 요청할 수 있습니다',
  RESTRICT: '이용 제한 요청이 기한 안에 승인되지 않아 만료됐습니다. 필요하면 다시 요청하세요',
  LIFT_RESTRICTION: '이용 제한 풀기 요청이 기한 안에 승인되지 않아 만료됐습니다. 필요하면 다시 요청하세요',
};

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

  /** 누가 요청했고 무슨 사건인지는 싣지 않는다. 사건 기록(ACTION_EXPIRED)이 가진다 */
  async approvalExpired(i: Parameters<NonNullable<FraudAlerts['approvalExpired']>>[0]): Promise<void> {
    await this.#record.handle({
      eventKey: i.approvalId,
      kind: 'fraud-approval-expired',
      severity: 'SEV3',
      source: SOURCE,
      reason: EXPIRED_REASONS[i.action],
      detail: { eventId: i.eventId, category: 'legal' },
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

  /** 지금 걸려 있어야 할 보존 끝 안내에 맞춘다. 지운 뒤나 공연이 미뤄진 회차의 안내는 내린다 */
  async syncSourceExpiry(alerts: readonly SourceExpiryAlert[]): Promise<void> {
    for (const scope of ['IP', 'ALL'] as const) {
      const kind = EXPIRY_KINDS[scope];
      const wanted = new Map(alerts.filter((a) => a.scope === scope).map((a) => [a.eventId, a]));
      for (const a of wanted.values()) {
        await this.#record.handle({
          eventKey: a.eventId,
          kind,
          severity: 'SEV3',
          source: SOURCE,
          reason: EXPIRY_REASONS[scope],
          detail: { eventId: a.eventId, caseCount: a.openCaseCount, dueAt: new Date(a.expiresAtMs).toISOString(), category: 'legal' },
        });
      }
      for (const eventKey of await this.store.openKeys(kind)) {
        if (!wanted.has(eventKey)) await this.#record.resolve({ eventKey, kind, reason: '기록을 지웠거나 공연일이 바뀌었습니다' });
      }
    }
  }
}
