// F-06-3-notice 승인·지급 경보를 관제 경보 원장(ops_alert)에 여는 어댑터(ADR-0468 결정 4·5, 계획 §3.2).
// event_key는 중복 열쇠 그대로다. 같은 종류·같은 대상을 다시 열어도 (event_key, kind) 유일 제약이 한 행으로 모은다.
// sync는 그 kind의 열린 열쇠와 원하는 목록을 맞춰 없으면 열고 목록 밖만 푼다. 다른 kind는 건드리지 않는다.
import { randomUUID } from 'node:crypto';
import type { OpsAlertStore } from '../../alerts/index.js';
import type { ApprovalEscalationAlerts } from '../domain/lifecycle-ports.js';

type AlertInput = Parameters<ApprovalEscalationAlerts['open']>[0];

const recipientRoleOf = (recipient: AlertInput['recipient']): string =>
  recipient.kind === 'ROLE' ? recipient.role : recipient.kind === 'ACCOUNT' ? 'account' : 'partner';

const reasonOf = (i: AlertInput): string => {
  if (i.kind === 'settlement_batch_unapproved') {
    const date = i.postponedPayoutDate ?? i.payoutDate ?? '';
    return `지급 묶음 ${i.batchId ?? ''}이(가) 승인되지 않아 지급일이 ${date}(으)로 미뤄졌습니다`;
  }
  return `승인 업무 ${i.approvalId ?? ''}이(가) 1영업일 동안 처리되지 않아 상위 승인으로 올렸습니다`;
};

export class OpsAlertEscalations implements ApprovalEscalationAlerts {
  constructor(private readonly store: OpsAlertStore) {}

  async open(i: AlertInput): Promise<void> {
    const detail: Record<string, unknown> = {
      ...(i.approvalId !== undefined ? { approvalId: i.approvalId } : {}),
      ...(i.kind === 'settlement_batch_unapproved'
        ? {
            ...(i.batchId !== undefined ? { batchId: i.batchId } : {}),
            ...(i.pg !== undefined ? { pg: i.pg } : {}),
            ...(i.payoutDate !== undefined ? { payoutDate: i.payoutDate } : {}),
            ...(i.postponedPayoutDate !== undefined ? { postponedPayoutDate: i.postponedPayoutDate } : {}),
          }
        : {}),
      recipientRole: recipientRoleOf(i.recipient),
    };
    await this.store.open({
      alertId: randomUUID(),
      eventKey: i.dedupeKey,
      kind: i.kind,
      severity: 'SEV3',
      source: 'ops-svc',
      reason: reasonOf(i),
      detail,
      nowMs: Date.now(),
    });
  }

  async sync(kind: AlertInput['kind'], wanted: readonly AlertInput[]): Promise<void> {
    // 열린 목록을 먼저 읽는다. 읽지 못하면 아무것도 열거나 풀지 않고 던진다
    const openKeys = await this.store.openKeys(kind);
    const wantedByKey = new Map(wanted.filter((i) => i.kind === kind).map((i) => [i.dedupeKey, i]));
    for (const [key, item] of wantedByKey) {
      if (!openKeys.includes(key)) await this.open(item);
    }
    for (const key of openKeys) {
      if (!wantedByKey.has(key)) {
        await this.store.resolve({ eventKey: key, kind, reason: '지급일이 지나거나 승인이 끝나 경보를 닫았습니다', nowMs: Date.now() });
      }
    }
  }
}
