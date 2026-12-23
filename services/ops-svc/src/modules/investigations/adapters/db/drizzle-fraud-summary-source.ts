// 부정 예매 요약의 원천(ops DB fraud_case·fraud_cluster_member, docs/features/analytics.md §3.2, ADR-0526).
// 집계에 드는 칸만 읽는다. 사건 기록·메모·소명 글·담당자는 읽지 않는다.
import type { Database } from '@peaket/platform';
import { asc, eq, gte } from 'drizzle-orm';
import type { FraudSummaryCase } from '../../domain/fraud-summary.js';
import type { FraudSummarySource } from '../../domain/ports.js';
import { fraudCase, fraudClusterMember } from './schema.js';

export class DrizzleFraudSummarySource implements FraudSummarySource {
  constructor(private readonly database: Database) {}

  async eventsWithCases(createdFromMs: number): Promise<string[]> {
    const rows = await this.database.db
      .selectDistinct({ eventId: fraudCase.eventId })
      .from(fraudCase)
      .where(gte(fraudCase.createdAt, new Date(createdFromMs)))
      .orderBy(asc(fraudCase.eventId));
    return rows.map((r) => r.eventId);
  }

  async casesOf(eventId: string): Promise<FraudSummaryCase[]> {
    const rows = await this.database.db
      .select({
        caseId: fraudCase.id,
        reasonCategory: fraudCase.reasonCategory,
        accountId: fraudClusterMember.accountId,
        ticketCount: fraudClusterMember.ticketCount,
        removedAt: fraudClusterMember.removedAt,
        appealRequestedAt: fraudClusterMember.appealRequestedAt,
        appealResult: fraudClusterMember.appealResult,
        objectionResult: fraudClusterMember.objectionResult,
        actionNotifiedAt: fraudClusterMember.actionNotifiedAt,
      })
      .from(fraudCase)
      .leftJoin(fraudClusterMember, eq(fraudClusterMember.clusterId, fraudCase.clusterId))
      .where(eq(fraudCase.eventId, eventId))
      .orderBy(asc(fraudCase.id), asc(fraudClusterMember.accountId));
    const byCase = new Map<string, { eventId: string; reasonCategory: FraudSummaryCase['reasonCategory']; members: FraudSummaryCase['members'][number][] }>();
    for (const r of rows) {
      const c = byCase.get(r.caseId) ?? { eventId, reasonCategory: r.reasonCategory as FraudSummaryCase['reasonCategory'], members: [] };
      byCase.set(r.caseId, c);
      // 계정이 하나도 없는 사건도 사건 수에는 든다
      if (r.accountId === null) continue;
      c.members.push({
        accountId: r.accountId,
        ticketCount: r.ticketCount ?? 0,
        removedAtMs: r.removedAt?.getTime() ?? null,
        appealRequestedAtMs: r.appealRequestedAt?.getTime() ?? null,
        appealResult: r.appealResult ?? 'NOT_REQUESTED',
        objectionResult: r.objectionResult,
        actionNotifiedAtMs: r.actionNotifiedAt?.getTime() ?? null,
      });
    }
    return [...byCase.values()];
  }
}
