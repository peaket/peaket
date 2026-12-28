// 굿즈 반품 건 상세의 merchReturn 칸(openapi CsCaseDetail.merchReturn, ADR-0628). core-svc에서 그때 읽고, 읽지 못하면 null이다.
import type { CsActor, CsCase, CsCaseDetailReader } from '../domain/cs-case.js';
import type { BusinessCalendar } from '../domain/business-calendar.js';
import { isInquiryCase, isMerchReturnCase, lateRefundOf, type MerchReturnsPort } from '../domain/merch-return.js';

export class MerchReturnDetail implements CsCaseDetailReader {
  constructor(private readonly d: { calendar: BusinessCalendar; returns?: MerchReturnsPort; /** 문의에서 온 분쟁 건의 칸 */ inquiry?: CsCaseDetailReader; log?: { warn(obj: object, msg: string): void } }) {}

  async read(c: CsCase, actor: CsActor): Promise<Record<string, unknown>> {
    if (!isMerchReturnCase(c)) return (isInquiryCase(c) ? await this.d.inquiry?.read(c, actor) : undefined) ?? {};
    try {
      const f = await this.d.returns?.find(c.targetRef);
      if (!f) return { merchReturn: null };
      const { requestedAtMs, receivedAtMs, refund, ...rest } = f;
      return { merchReturn: { ...rest, requestedAt: new Date(requestedAtMs).toISOString(), lateRefund: lateRefundOf({ receivedAtMs, refund }, this.d.calendar) } };
    } catch (err) {
      this.d.log?.warn({ event: 'merch-return-read-failed', caseId: c.caseId, err: err instanceof Error ? err.name : 'unknown' }, '반품 정보를 읽지 못했다');
      return { merchReturn: null };
    }
  }
}
