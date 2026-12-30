// 운영 결제 도구의 서비스 사이 HTTP 클라이언트(FEAT-payment-ops-tools-2026-12-18, ADR-0477).
// ops-svc → payment-svc 결제 조회·사전 확인·원장 보정, ops-svc → purchase-svc·core-svc 도메인 환불 도구.
// 모든 호출에 내부 토큰과 x-peaket-caller: ops-svc를 싣고(조회 GET 포함), 연결 실패·시간 초과·5xx는 503 dependency-unavailable로 닫는다.
// 응답 원문을 로그에 남기지 않고, 4xx는 상대가 준 오류 이름표를 그대로 돌려준다.
import { createExternalHttpClient, ProblemError, type ExternalHttpClient } from '@peaket/platform';
import type { PaymentOpsDomain } from '../domain/payment-ops.js';
import type {
  PaymentLedgerCorrectionInput,
  PaymentToolCheckInput,
  PaymentToolsClient,
  RefundOpsCheckInput,
  RefundOpsClient,
  RefundOpsConfirmInput,
  RefundOpsResendInput,
} from '../domain/ports.js';

const internalHeaders = (token?: string): Record<string, string> => ({
  'content-type': 'application/json',
  ...(token ? { 'x-peaket-internal-token': token } : {}),
  'x-peaket-caller': 'ops-svc',
});

const dependencyUnavailable = (): never => {
  throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' });
};

const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

async function errorOf(res: Response, fallbackTitle: string): Promise<never> {
  if (res.status >= 500) dependencyUnavailable();
  let slug: string | undefined;
  let title: string | undefined;
  try {
    const body = (await res.json()) as { type?: unknown; title?: unknown };
    if (typeof body?.type === 'string') {
      const tail = body.type.split('/').pop();
      if (tail && SLUG.test(tail)) slug = tail;
    }
    if (typeof body?.title === 'string' && body.title.length > 0) title = body.title.slice(0, 200);
  } catch {
    // 응답 본문을 읽지 못하면 상태 코드로만 닫는다
  }
  throw new ProblemError({ type: slug ?? (res.status === 404 ? 'not-found' : 'request-rejected'), status: res.status >= 400 && res.status < 500 ? res.status : 502, title: title ?? fallbackTitle });
}

export class HttpPaymentToolsClient implements PaymentToolsClient {
  readonly #client: Pick<ExternalHttpClient, 'request'>;

  constructor(baseUrl: string, private readonly token?: string) {
    // 조회는 결제사 원문 조회 10초와 payment 여유를 합쳐 15초 [가정]까지 기다린다
    this.#client = createExternalHttpClient({ provider: 'payment-svc', baseUrl, timeoutCapMs: 15_000 });
  }

  async #json(res: Response, title: string): Promise<unknown> {
    if (!res.ok) await errorOf(res, title);
    try {
      return (await res.json()) as unknown;
    } catch {
      return dependencyUnavailable();
    }
  }

  async lookup(input: { orderId?: string; paymentId?: string }): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#client.request({
        method: 'GET',
        path: '/internal/v1/payment-tools/pg-lookups',
        query: { ...(input.orderId === undefined ? {} : { orderId: input.orderId }), ...(input.paymentId === undefined ? {} : { paymentId: input.paymentId }) },
        headers: { ...internalHeaders(this.token) },
        timeoutCapMs: 15_000,
      });
    } catch {
      return dependencyUnavailable();
    }
    return this.#json(res, '결제사 조회에 실패했습니다');
  }

  async refundResendCheck(input: PaymentToolCheckInput): Promise<unknown> {
    return this.#post('/internal/v1/payment-tools/refund-resend-checks', {
      action: 'REFUND_RESEND',
      domain: input.domain,
      targetId: input.targetId,
      orderId: input.orderId,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
    });
  }

  async ledgerCorrectionCheck(input: PaymentToolCheckInput): Promise<unknown> {
    return this.#post('/internal/v1/payment-tools/ledger-correction-checks', {
      action: 'RECORD_PG_REFUND',
      domain: input.domain,
      targetId: input.targetId,
      orderId: input.orderId,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
    });
  }

  async ledgerCorrection(input: PaymentLedgerCorrectionInput): Promise<unknown> {
    return this.#post('/internal/v1/payment-tools/ledger-corrections', {
      approvalId: input.approvalId,
      domain: input.domain,
      targetId: input.targetId,
      orderId: input.orderId,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
    });
  }

  async #post(path: string, body: Record<string, unknown>): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#client.request({
        method: 'POST',
        path,
        headers: internalHeaders(this.token),
        body: JSON.stringify(body),
        timeoutCapMs: 15_000,
      });
    } catch {
      return dependencyUnavailable();
    }
    return this.#json(res, '결제 도구 요청에 실패했습니다');
  }
}

export class HttpRefundOpsClient implements RefundOpsClient {
  readonly #purchase: Pick<ExternalHttpClient, 'request'>;
  readonly #core: Pick<ExternalHttpClient, 'request'>;

  constructor(purchaseBaseUrl: string, coreBaseUrl: string, private readonly token?: string) {
    this.#purchase = createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseBaseUrl, timeoutCapMs: 10_000 });
    this.#core = createExternalHttpClient({ provider: 'core-svc', baseUrl: coreBaseUrl, timeoutCapMs: 10_000 });
  }

  /** 굿즈는 core-svc, 표(온라인·매표소)는 purchase-svc가 판매 기록의 주인이다 */
  #clientOf(domain: PaymentOpsDomain): Pick<ExternalHttpClient, 'request'> {
    return domain === 'GOODS' ? this.#core : this.#purchase;
  }

  /** 굿즈는 환급 번호로, 표는 취소 번호로 찾는다 */
  #pathOf({ domain, targetId, cancellationId }: Pick<RefundOpsCheckInput, 'domain' | 'targetId' | 'cancellationId'>, suffix: string): string {
    switch (domain) {
      case 'TICKET':
        return `/internal/v1/refund-ops/cancellations/${encodeURIComponent(cancellationId)}/${suffix}`;
      case 'WALKUP':
        return `/internal/v1/refund-ops/walkup-sales/${encodeURIComponent(cancellationId)}/${suffix}`;
      case 'GOODS':
        return `/internal/v1/shop/refund-ops/merch-refunds/${encodeURIComponent(targetId)}/${suffix}`;
    }
  }

  async check(input: RefundOpsCheckInput): Promise<unknown> {
    const body = {
      action: input.action,
      domain: input.domain,
      targetId: input.targetId,
      orderId: input.orderId,
      cancellationId: input.cancellationId,
      attempt: input.attempt,
      amount: input.amount,
    };
    // 경로 값은 경로 틀 대신 완성 경로로 보낸다(값 검증은 도메인이 하고, 여기서는 encodeURIComponent로 고정한다)
    return this.#post(input.domain, this.#pathOf(input, 'refund-checks'), body);
  }

  async resend(input: RefundOpsResendInput): Promise<unknown> {
    const body = { approvalId: input.approvalId, orderId: input.orderId, cancellationId: input.cancellationId, attempt: input.attempt, amount: input.amount };
    return this.#post(input.domain, this.#pathOf(input, 'refund-resends'), body);
  }

  async confirm(input: RefundOpsConfirmInput): Promise<unknown> {
    const body = {
      approvalId: input.approvalId,
      requestedBy: input.requestedBy,
      approvedBy: input.approvedBy,
      orderId: input.orderId,
      ...(input.domain === 'GOODS' ? { cancellationId: input.cancellationId } : {}),
      amount: input.amount,
      attempt: input.attempt,
    };
    return this.#post(input.domain, this.#pathOf(input, 'refund-confirmations'), body);
  }

  async #post(domain: PaymentOpsDomain, path: string, body: Record<string, unknown>): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#clientOf(domain).request({
        method: 'POST',
        path,
        headers: internalHeaders(this.token),
        body: JSON.stringify(body),
        timeoutCapMs: 10_000,
      });
    } catch {
      return dependencyUnavailable();
    }
    if (!res.ok) await errorOf(res, '환불 도구 요청에 실패했습니다');
    try {
      return (await res.json()) as unknown;
    } catch {
      return dependencyUnavailable();
    }
  }
}

export class UnavailablePaymentToolsClient implements PaymentToolsClient {
  async lookup(): Promise<unknown> {
    return dependencyUnavailable();
  }
  async refundResendCheck(): Promise<unknown> {
    return dependencyUnavailable();
  }
  async ledgerCorrectionCheck(): Promise<unknown> {
    return dependencyUnavailable();
  }
  async ledgerCorrection(): Promise<unknown> {
    return dependencyUnavailable();
  }
}

export class UnavailableRefundOpsClient implements RefundOpsClient {
  async check(): Promise<unknown> {
    return dependencyUnavailable();
  }
  async resend(): Promise<unknown> {
    return dependencyUnavailable();
  }
  async confirm(): Promise<unknown> {
    return dependencyUnavailable();
  }
}
