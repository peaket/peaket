// 굿즈 반품 건 상세의 merchReturn 칸(openapi CsCaseDetail.merchReturn, ADR-0628). core-svc에서 그때 읽고, 읽지 못하면 null이다.
import type { CsActor, CsCase, CsCaseDetailReader } from '../domain/cs-case.js';
import { isMerchReturnCase, type MerchReturnsPort } from '../domain/merch-return.js';

export class MerchReturnDetail implements CsCaseDetailReader {
  constructor(private readonly d: { returns?: MerchReturnsPort; /** 문의에서 온 분쟁 건의 칸 */ inquiry?: CsCaseDetailReader; log?: { warn(obj: object, msg: string): void } }) {}

  async read(c: CsCase, actor: CsActor): Promise<Record<string, unknown>> {
    if (!isMerchReturnCase(c)) return (await this.d.inquiry?.read(c, actor)) ?? {};
    try {
      const f = await this.d.returns?.find(c.targetRef);
      if (!f) return { merchReturn: null };
      const { requestedAtMs, ...rest } = f;
      return { merchReturn: { ...rest, requestedAt: new Date(requestedAtMs).toISOString() } };
    } catch (err) {
      this.d.log?.warn({ event: 'merch-return-read-failed', caseId: c.caseId, err: err instanceof Error ? err.name : 'unknown' }, '반품 정보를 읽지 못했다');
      return { merchReturn: null };
    }
  }
}
