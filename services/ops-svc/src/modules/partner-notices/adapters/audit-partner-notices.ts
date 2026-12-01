// 파트너 긴급 공지 감사 기록(F-03-5 OPS-410). 기존 ops 감사 체인에 보낸 사람·대상·말머리를 남긴다.
// 본문 사본은 남기지 않는다(감사 기록 최소화, 팬 개인정보 없음).
import type { AuditChain } from '../../audit/index.js';
import type { PartnerNoticeAudit, PartnerNoticeAuditInput } from '../domain/ports.js';

export class AuditPartnerNotices implements PartnerNoticeAudit {
  constructor(private readonly chain: AuditChain) {}

  async record(input: PartnerNoticeAuditInput): Promise<void> {
    await this.chain.append({
      recordType: 'PARTNER_NOTICE_SENT',
      recordId: input.noticeId,
      payload: {
        targetKind: input.targetKind,
        eventId: input.eventId,
        phase: input.phase,
        channels: [...input.channels],
        actorId: input.actorId,
        role: input.role,
      },
      nowMs: input.atMs,
    });
  }
}
