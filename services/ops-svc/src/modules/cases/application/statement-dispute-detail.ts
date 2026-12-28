// 정산 이의 건 상세의 statementDispute 칸(openapi CsCaseDetail.statementDispute). 열 때마다 payment-svc에서 읽고, 읽지 못하면 null이다.
import type { CsCase, CsCaseDetailReader } from '../domain/cs-case.js';
import type { StatementDisputes } from '../domain/statement-dispute.js';

export class StatementDisputeDetail implements CsCaseDetailReader {
  constructor(private readonly d: { disputes?: StatementDisputes; log?: { warn(obj: object, msg: string): void } }) {}

  async read(c: CsCase): Promise<Record<string, unknown>> {
    try {
      const found = await this.d.disputes?.find(c.targetRef);
      if (!found) return { statementDispute: null };
      const { disputeDueAt, ...rest } = found;
      return { statementDispute: { ...rest, ...(disputeDueAt === null ? {} : { disputeDueAt }) } };
    } catch (err) {
      this.d.log?.warn({ event: 'statement-dispute-read-failed', caseId: c.caseId, err: err instanceof Error ? err.name : 'unknown' }, '정산 이의를 읽지 못했다');
      return { statementDispute: null };
    }
  }
}
