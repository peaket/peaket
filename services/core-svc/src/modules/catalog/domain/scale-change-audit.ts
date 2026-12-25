// 회차 규모 올리기의 관제 감사 기록(POL-030, ADR-0078, docs/data.md event_scale_change, docs/api/guidelines.md §8.1).
// 사유는 운영자가 적은 업무 글이라 그대로 싣는다(운영 명령의 사유와 같다). 순수 함수와 포트만 둔다.
import type { ShowScale } from './show-scale.js';

/** ops 감사 받기의 기록 종류(ops-svc AUDIT_INTAKE_PAYLOADS의 키) */
export const SCALE_CHANGE_AUDIT_RECORD_TYPE = 'EVENT_SCALE_CHANGED';
export const SCALE_CHANGE_AUDIT_STORE = Symbol('SCALE_CHANGE_AUDIT_STORE');

/** 규모 올리기 한 번(event_scale_change 한 줄) */
export interface ScaleChangeRow {
  id: string;
  eventId: string;
  promoterId: string;
  fromScale: ShowScale | null;
  toScale: 'LARGE' | 'MEDIUM';
  reason: string;
  intervalException: boolean;
  changedBy: string;
  changedByRole: 'operator' | 'commander';
  changedAt: Date;
}

/** ops `POST /internal/v1/ops/audit-records` 본문 */
export interface ScaleChangeAuditRecord {
  eventKey: string;
  recordType: typeof SCALE_CHANGE_AUDIT_RECORD_TYPE;
  recordId: string;
  occurredAt: Date;
  payload: { eventId: string; promoterId: string; actorAccountId: string; role: ScaleChangeRow['changedByRole']; fromScale: ShowScale | null; toScale: ScaleChangeRow['toScale']; reason: string; intervalException: boolean };
}

/** 같은 줄은 늘 같은 본문과 사건 키다(바로 보내기와 다시 보내기가 겹쳐도 감사 기록은 하나다) */
export function scaleChangeAuditRecord(r: ScaleChangeRow): ScaleChangeAuditRecord {
  return {
    eventKey: `event-scale-change:${r.id}`,
    recordType: SCALE_CHANGE_AUDIT_RECORD_TYPE,
    recordId: r.id,
    occurredAt: r.changedAt,
    payload: { eventId: r.eventId, promoterId: r.promoterId, actorAccountId: r.changedBy, role: r.changedByRole, fromScale: r.fromScale, toScale: r.toScale, reason: r.reason, intervalException: r.intervalException },
  };
}

export interface ScaleChangeAuditStore {
  /** 아직 보내지 못한 줄을 바꾼 시각 차례로 */
  unsent(limit: number): Promise<ScaleChangeRow[]>;
  /** 처음 보낸 시각만 남긴다 */
  markSent(id: string, at: Date): Promise<void>;
  /** 거절 한 번을 센다. 정한 횟수(SELLER_CHANGE_AUDIT_MAX_REFUSALS)면 더 보내지 않는다 */
  refuse(id: string, at: Date): Promise<{ refusedCount: number; failed: boolean }>;
  backlog(): Promise<{ failed: number; oldestUnsentAt: Date | null }>;
}
