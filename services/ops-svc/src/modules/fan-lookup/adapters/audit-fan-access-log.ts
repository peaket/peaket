// 가린 값 열람 기록의 첫 구현(F-06-5). 정본 표는 ops DB `admin_data_access`(action VIEW_UNMASKED, target_kind FAN_PROFILE)이지만
// 이 가지에는 그 표를 만드는 마이그레이션이 아직 없다. 표가 생기기 전까지 열람 기록을 불변 감사 체인에 같은 칸 이름으로 남긴다.
// 기록하지 못하면 유스케이스가 503으로 원문을 주지 않는다(openapi createOpsFanUnmasking 503).
// 원문 이름·전화·이메일은 이 기록에 넣지 않는다.
import { randomUUID } from 'node:crypto';
import type { AuditChain } from '../../audit/index.js';
import type { FanAccessEntry, FanAccessLog } from '../domain/ports.js';

export const FAN_ACCESS_RECORD_TYPE = 'ADMIN_DATA_ACCESS_RECORDED';

export class AuditFanAccessLog implements FanAccessLog {
  constructor(private readonly chain: AuditChain) {}

  async record(e: FanAccessEntry): Promise<void> {
    await this.chain.append({
      recordType: FAN_ACCESS_RECORD_TYPE,
      recordId: randomUUID(),
      payload: {
        action: 'VIEW_UNMASKED',
        targetKind: 'FAN_PROFILE',
        adminAccountId: e.adminAccountId,
        actorRole: e.actorRole,
        targetAccountId: e.fanAccountId,
        fields: [...e.fields],
        orderId: e.orderId,
        targetCount: e.targetCount,
        reason: e.reason,
        sourceIp: e.sourceIp,
        occurredAt: new Date(e.occurredAtMs).toISOString(),
      },
      nowMs: e.occurredAtMs,
    });
  }
}
