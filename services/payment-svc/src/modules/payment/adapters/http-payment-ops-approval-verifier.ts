// ops-svc 결제 도구 승인 사실 확인(ADR-0477 결정 1·4, ADR-0345·0368과 같은 방식).
// payment-svc는 승인 ID만 믿지 않는다. ops-svc 내부 GET /internal/v1/payment-ops-actions/{approvalId}로
// 종류·동작·대상·금액·시도·상태·2인 승인·승인자를 읽어 대조한다.
// ops가 5xx·시간 초과·응답 모양 위반이면 503으로 닫고, 없는 승인·다른 종류는 404/모양 위반으로 닫는다(fail-closed).
import { createExternalHttpClient, type ExternalHttpClient, ProblemError } from '@peaket/platform';
import { z } from 'zod';
import type { PaymentOpsApprovalFacts, PaymentOpsApprovalVerifier } from '../domain/payment-tool.js';

const ApprovalFacts = z
  .object({
    approvalId: z.string().min(1),
    kind: z.literal('PAYMENT_LEDGER_CORRECTION'),
    action: z.literal('RECORD_PG_REFUND'),
    domain: z.enum(['TICKET', 'GOODS', 'WALKUP']),
    targetId: z.string().min(1),
    orderId: z.string().min(1),
    cancellationId: z.string().min(1),
    attempt: z.number().int().min(0).max(3),
    amount: z.number().int().positive(),
    pg: z.enum(['TOSS', 'PORTONE', 'SIMULATOR']),
    status: z.enum(['PENDING_APPROVAL', 'EXECUTING', 'DONE', 'FAILED', 'REJECTED']),
    requiredApprovals: z.number().int().nonnegative(),
    requestedBy: z.string().min(1),
    approvals: z.array(z.string().min(1)),
    approvedBy: z.string().min(1).nullable(),
    approvedAt: z.string().nullable(),
    resultCode: z.string().nullable(),
  })
  .strict();

const unavailable = (detail: string): never => {
  throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: `결제 도구 승인 사실을 확인할 수 없습니다(${detail})` });
};

export class HttpPaymentOpsApprovalVerifier implements PaymentOpsApprovalVerifier {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  readonly #internalToken: string | undefined;
  readonly #timeoutCapMs: number;

  constructor(
    baseUrl: string,
    internalToken?: string,
    fetchImpl?: typeof fetch,
    timeoutCapMs = 3_000,
  ) {
    this.#client = createExternalHttpClient({ provider: 'ops-svc', baseUrl, timeoutCapMs, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
    this.#internalToken = internalToken;
    this.#timeoutCapMs = timeoutCapMs;
  }

  async verify(approvalId: string): Promise<PaymentOpsApprovalFacts | undefined> {
    let res: Response;
    try {
      res = await this.#client.request({
        method: 'GET',
        path: '/internal/v1/payment-ops-actions/{approvalId}',
        params: { approvalId },
        headers: this.#internalToken ? { 'x-peaket-internal-token': this.#internalToken } : {},
        timeoutCapMs: this.#timeoutCapMs,
      });
    } catch {
      return unavailable('connection');
    }
    if (res.status === 404) return undefined;
    if (!res.ok) return unavailable(`status-${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return unavailable('json');
    }
    const parsed = ApprovalFacts.safeParse(body);
    if (!parsed.success) return unavailable('shape');
    return parsed.data;
  }
}

/** ops 주소가 없는 조립에서 결제 도구 승인을 무조건 막는다(503) */
export class UnavailablePaymentOpsApprovalVerifier implements PaymentOpsApprovalVerifier {
  async verify(): Promise<PaymentOpsApprovalFacts | undefined> {
    return unavailable('not-configured');
  }
}
