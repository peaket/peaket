// 조사관 지정 확인과 접속기록·감사 기록(F-04-12). 조사 화면의 모든 요청이 이것을 지난다.
import { assertInvestigator } from '../domain/investigation.js';
import type { CaseAuditRecord, InvestigationAccessLog } from '../domain/ports.js';
import type { FraudActor, InvestigationsDeps } from './investigations.js';

type AccessLine = Parameters<InvestigationAccessLog['record']>[0];

export class InvestigationAccess {
  constructor(private readonly d: Pick<InvestigationsDeps, 'store' | 'identity' | 'access' | 'audit' | 'now'>) {}

  #accessLine(
    actor: FraudActor,
    action: string,
    ids: { eventId?: string; caseId?: string; clusterId?: string },
    outcome: 'ALLOWED' | 'DENIED',
    rows?: number,
  ): AccessLine {
    return {
      accountId: actor.accountId,
      role: actor.role,
      action,
      ...(ids.eventId ? { eventId: ids.eventId } : {}),
      ...(ids.caseId ? { caseId: ids.caseId } : {}),
      ...(ids.clusterId ? { clusterId: ids.clusterId } : {}),
      ...(rows !== undefined ? { rows } : {}),
      outcome,
    };
  }

  /** 감사 체인의 record_id는 uuid다. 사건·묶음·회차가 없으면 요청 계정 ID를 쓴다(IR-03) */
  #recordId(actor: FraudActor, ids: { eventId?: string; caseId?: string; clusterId?: string }): string {
    return ids.caseId ?? ids.clusterId ?? ids.eventId ?? actor.accountId;
  }

  caseAudit(
    actor: FraudActor,
    action: string,
    ids: { eventId?: string; caseId?: string; clusterId?: string },
    rows: number,
  ): CaseAuditRecord {
    return {
      recordType: 'ADMIN_DATA_ACCESS',
      recordId: this.#recordId(actor, ids),
      payload: this.#accessLine(actor, action, ids, 'ALLOWED', rows),
      nowMs: this.d.now(),
    };
  }

  async record(
    actor: FraudActor,
    action: string,
    ids: { eventId?: string; caseId?: string; clusterId?: string },
    outcome: 'ALLOWED' | 'DENIED',
    rows?: number,
    opts: { audit?: boolean; accounts?: number } = {},
  ): Promise<void> {
    const line = this.#accessLine(actor, action, ids, outcome, rows);
    await this.d.access.record({ ...line, ...(opts.accounts !== undefined ? { accounts: opts.accounts } : {}) });
    if (this.d.audit && opts.audit !== false) {
      await this.d.audit.append({
        recordType: 'ADMIN_DATA_ACCESS',
        recordId: this.#recordId(actor, ids),
        payload: line,
        nowMs: this.d.now(),
      });
    }
  }

  /** 지정 확인은 요청마다 identity에 묻는다(캐시 없음). identity가 답하지 않으면 지정이 없는 것으로 본다(authz-matrix §2, C-T63 ④). 거절도 접속기록에 남긴다. */
  async authorize(actor: FraudActor, action: string, ids: { eventId?: string; caseId?: string; clusterId?: string }): Promise<void> {
    let allowed = false;
    if (actor.role === 'commander' || actor.role === 'cs_lead') {
      try {
        const designations = await this.d.identity.designations(actor.accountId);
        allowed = designations.includes('FRAUD_INVESTIGATOR') && !designations.includes('PSEUDONYM_HANDLER');
      } catch {
        allowed = false;
      }
    }
    if (!allowed) {
      await this.record(actor, action, ids, 'DENIED');
      assertInvestigator([]);
    }
  }

  async allow(
    actor: FraudActor,
    action: string,
    ids: { eventId?: string; caseId?: string; clusterId?: string },
    rows: number,
    opts: { audit?: boolean; accounts?: number } = {},
  ): Promise<void> {
    await this.record(actor, action, ids, 'ALLOWED', rows, opts);
  }

  /** 감사 기록을 사건 트랜잭션 밖에서만 남기는 저장소(메모리 판)를 위한 보완 */
  async auditIfStoreCannot(audit: CaseAuditRecord): Promise<void> {
    if (!this.d.store.auditsWrites && this.d.audit) await this.d.audit.append(audit);
  }
}
