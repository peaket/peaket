// 감사 체인이 없는 시험 조립용 기본값. 운영 조립은 AuditChain을 넘긴다.
import type { PartnerNoticeAudit } from '../domain/ports.js';

export class NoopPartnerNoticeAudit implements PartnerNoticeAudit {
  async record(): Promise<void> {
    // 아무것도 남기지 않는다.
  }
}
