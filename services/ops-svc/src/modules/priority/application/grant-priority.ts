// 우선 구매 권리 발급(GAT-135). purchase-svc가 만든 권리의 판 번호·만료를 queue-svc 사본에 그대로 잇는다.
// NO_SEAT·ENTRY_STARTED면 권리가 없으므로 queue-svc를 부르지 않는다.
import type { AuditChain } from '../../audit/audit.js';
import type { GrantPriorityInput, GrantPriorityView, PurchasePriorityGrants, QueuePriorityGrantCopies } from '../domain/priority.js';

export class GrantPriority {
  constructor(
    private readonly purchase: PurchasePriorityGrants,
    private readonly copies: QueuePriorityGrantCopies,
    private readonly audit?: AuditChain,
  ) {}

  /**
   * purchase-svc에서 권리를 발급받고, 권리 ID·만료·판이 있으면 queue-svc 사본(OFFERED)과 감사 기록을 잇는다.
   * NO_SEAT·ENTRY_STARTED처럼 발급되지 않은 결과는 사본을 만들지 않는다(권리가 없으므로).
   */
  async run(i: GrantPriorityInput): Promise<GrantPriorityView> {
    const g = await this.purchase.grant(i);
    if (g.grantId !== undefined && g.expiresAt !== undefined && g.version !== undefined) {
      await this.copies.set({ accountId: i.accountId, eventId: i.eventId, grantId: g.grantId, state: 'OFFERED', expiresAt: g.expiresAt, version: g.version });
      await this.audit?.append({
        recordType: 'PRIORITY_GRANT_ISSUED',
        recordId: g.grantId,
        payload: { eventId: i.eventId, accountId: i.accountId, fraudCaseId: i.fraudCaseId, actedBy: i.actedBy, result: g.result, version: g.version },
        nowMs: Date.now(),
      });
    }
    return g;
  }
}
