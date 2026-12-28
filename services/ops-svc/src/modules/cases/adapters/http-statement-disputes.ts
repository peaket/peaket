// ops-svc → payment-svc 정산 이의 읽기 내부 HTTP(GET /internal/v1/settlements/statements/{statementId}/dispute). 내부 토큰, 3초 상한.
import type { ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { StatementDispute, StatementDisputes } from '../domain/statement-dispute.js';

const TIMEOUT_MS = 3_000;
const amount = z.number().int();

/** 아는 칸만 남긴다. payment가 결제사·계좌 칸을 더 보내도 CS 화면으로 나가지 않는다 */
const Answer = z.object({
  statementId: z.string().min(1),
  kind: z.enum(['EVENT', 'PRODUCT']),
  eventId: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  grossAmount: amount,
  refundAmount: amount,
  commissionAmount: amount,
  commissionVat: amount,
  offsetAmount: amount,
  payoutAmount: amount,
  status: z.string().min(1),
  disputeDueAt: z.string().nullable(),
  disputeId: z.string().min(1),
  disputeReasonCode: z.enum(['GROSS_AMOUNT', 'REFUND_AMOUNT', 'COMMISSION', 'OFFSET', 'OTHER']),
  disputeDetail: z.string().nullable(),
  disputedAt: z.string(),
  disputeResult: z.enum(['ADJUSTED', 'DISMISSED', 'SUPERSEDED']).nullable(),
}) satisfies z.ZodType<StatementDispute>;

export class HttpStatementDisputes implements StatementDisputes {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async find(statementId: string): Promise<StatementDispute | undefined> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/settlements/statements/{statementId}/dispute',
      params: { statementId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) {
      await res.text().catch(() => undefined);
      return undefined;
    }
    if (res.status !== 200) throw new Error(`payment-svc 정산 이의 ${res.status}`);
    const dispute = Answer.parse(await res.json());
    if (dispute.statementId !== statementId) throw new Error('payment-svc가 다른 정산서를 답했다');
    return dispute;
  }
}
