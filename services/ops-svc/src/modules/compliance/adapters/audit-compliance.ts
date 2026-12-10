// 법정 통보·자료 요청·사고·접속기록 점검 감사 기록(F-07-11). 기존 ops 감사 체인에 남긴다.
// 개인정보 원문·대상자 식별값은 payload에 싣지 않는다. 대상 행의 UUID와 상태·까닭만 남긴다.
import type { AuditChain, AuditRecord } from '../../audit/index.js';
import type { ComplianceAudit, ComplianceAuditInput, ComplianceEventAuditInput } from '../domain/ports.js';

/** 통보 감사 입력을 불변 체인의 기록 모양으로 바꾼다. 저장소 트랜잭션(appendAuditIn)과 체인 입구가 같은 값을 쓴다 */
export const complianceAuditRecord = (input: ComplianceAuditInput): AuditRecord => ({
  recordType: input.action,
  recordId: input.noticeId,
  payload: { noticeId: input.noticeId, actorId: input.actorId, role: input.role },
  nowMs: input.atMs,
});

export class AuditCompliance implements ComplianceAudit {
  constructor(private readonly chain: AuditChain) {}

  async record(input: ComplianceAuditInput): Promise<void> {
    await this.chain.append(complianceAuditRecord(input));
  }

  async event(input: ComplianceEventAuditInput): Promise<void> {
    await this.chain.append({
      recordType: input.action,
      recordId: input.recordId,
      payload: { recordId: input.recordId, actorId: input.actorId, role: input.role, ...(input.detail ?? {}) },
      nowMs: input.atMs,
    });
  }
}
