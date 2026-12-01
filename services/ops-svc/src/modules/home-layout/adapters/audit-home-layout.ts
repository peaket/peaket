// 홈 구성 감사 기록(F-03-5 OPS-410). 기존 ops 감사 체인에 저장 사유와 전후 구성을 남긴다.
// 홈 구성은 공개 콘텐츠라 값 전체를 남겨도 되고, 되돌리려면 이 기록의 이전 구성을 다시 저장한다(openapi 설명).
import type { AuditChain } from '../../audit/index.js';
import type { HomeLayoutAudit, HomeLayoutAuditInput } from '../domain/ports.js';

export class AuditHomeLayout implements HomeLayoutAudit {
  constructor(private readonly chain: AuditChain) {}

  async record(input: HomeLayoutAuditInput): Promise<void> {
    await this.chain.append({
      recordType: 'HOME_LAYOUT_PUBLISHED',
      recordId: input.layoutId,
      payload: {
        actorId: input.actorId,
        role: input.role,
        version: input.version,
        previousVersion: input.previousVersion,
        reason: input.reason,
        before: input.before,
        after: input.after,
      },
      nowMs: input.atMs,
    });
  }
}
