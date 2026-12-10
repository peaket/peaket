// 공지 템플릿 감사 기록(F-03-5 OPS-410). 기존 ops 감사 체인에 만들기·고치기·승인을 남긴다.
// 본문 사본은 남기지 않고 templateId·판·행위자만 남긴다(감사 기록 최소화).
import type { AuditChain } from '../../audit/index.js';
import type { NoticeTemplateAudit, NoticeTemplateAuditInput } from '../domain/ports.js';

export class AuditNoticeTemplates implements NoticeTemplateAudit {
  constructor(private readonly chain: AuditChain) {}

  async record(input: NoticeTemplateAuditInput): Promise<void> {
    await this.chain.append({
      recordType: input.action,
      recordId: input.templateId,
      payload: {
        templateId: input.slug,
        actorId: input.actorId,
        role: input.role,
        version: input.version,
        ...(input.reviewedVersion !== undefined ? { reviewedVersion: input.reviewedVersion } : {}),
        ...(input.previousTemplateId !== undefined ? { previousTemplateId: input.previousTemplateId } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.emergency !== undefined ? { emergency: input.emergency } : {}),
      },
      nowMs: input.atMs,
    });
  }
}
