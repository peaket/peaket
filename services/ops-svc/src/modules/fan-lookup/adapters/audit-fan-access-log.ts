// 가린 값 열람 기록(F-06-5). 정본 표는 ops DB `admin_data_access`(action VIEW_UNMASKED, target_kind FAN_PROFILE)이고,
// 행과 감사 체인 기록을 같은 트랜잭션에 쓴다(저장소가 맡는다). 체인 payload는 행 해시 하나뿐이며,
// 접속지(sourceIp)·사유·대상 계정 원문은 행에만 두고 체인에 복사하지 않는다.
// 기록하지 못하면 유스케이스가 503으로 원문을 주지 않는다(openapi createOpsFanUnmasking 503).
// 원문 이름·전화·이메일은 이 기록에 넣지 않는다.
import { randomUUID } from 'node:crypto';
import { ADMIN_DATA_ACCESS_RECORD_TYPE, accessLogRetainUntil, type AdminDataAccessRow, type AdminDataAccessStore } from '../../audit/index.js';
import type { FanAccessEntry, FanAccessLog } from '../domain/ports.js';

export const FAN_ACCESS_RECORD_TYPE = ADMIN_DATA_ACCESS_RECORD_TYPE;

/** 열람 한 건을 admin_data_access 행으로 만든다. 대상 팬·고른 칸·주문은 filter에만 둔다 */
export function fanAccessRowOf(e: FanAccessEntry): AdminDataAccessRow {
  return {
    id: randomUUID(),
    adminAccountId: e.adminAccountId,
    actorRole: e.actorRole,
    promoterId: null,
    action: 'VIEW_UNMASKED',
    targetKind: 'FAN_PROFILE',
    eventId: null,
    filter: {
      targetAccountId: e.fanAccountId,
      fields: [...e.fields],
      ...(e.orderId !== null ? { orderId: e.orderId } : {}),
    },
    occurredAtMs: e.occurredAtMs,
    reason: e.reason,
    targetCount: e.targetCount,
    format: null,
    sourceIp: e.sourceIp,
    sourceService: 'ops-svc',
    recordedAtMs: e.occurredAtMs,
    retainUntilMs: accessLogRetainUntil(e.occurredAtMs),
  };
}

export class AuditFanAccessLog implements FanAccessLog {
  constructor(private readonly store: AdminDataAccessStore) {}

  async record(e: FanAccessEntry): Promise<void> {
    if ((await this.store.record(fanAccessRowOf(e))) === 'conflict') throw new Error('access log id conflict');
  }
}
