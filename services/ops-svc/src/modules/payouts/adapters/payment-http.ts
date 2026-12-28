// payment-svc 내부 정산·지급 HTTP 클라이언트. 5xx·연결 실패는 503으로 닫는다.
// 정산서 이의 기각·수기 조정 경로(F-07-5, ADR-0368 결정 6·7·8)는 payment 4xx를 그 상태·종류 그대로, 5xx·시간 초과·연결 실패를 503으로 전한다.
import { createExternalHttpClient, ProblemError, type ExternalHttpClient } from '@peaket/platform';
import type { PayoutPaymentClient, ReceivablePageView, SettlementAdjustmentRow, SettlementPaymentClient } from '../domain/ports.js';
import { PayoutApprovalProblem, type PayoutBatchDetailView, type PayoutBatchView, type PayoutPgStore } from '../domain/payout-approval.js';

const headers = (token?: string): Record<string, string> => ({ 'content-type': 'application/json', ...(token ? { 'x-peaket-internal-token': token } : {}) });

const settlementUnavailable = () => new ProblemError({ type: 'settlement-dependency-unavailable', status: 503, title: '정산 서비스에 연결하지 못했습니다' });
/** 승인 브리프 어댑터는 응용 층(PayoutApprovals.guard)이 HTTP Problem으로 바꾸는 도메인 오류를 던진다(직접 부르는 시험이 짧은 type을 본다) */
const briefUnavailable = () => new PayoutApprovalProblem('settlement-dependency-unavailable', 503, '정산 서비스에 연결하지 못했습니다');

export class HttpPayoutPaymentClient implements PayoutPaymentClient, SettlementPaymentClient {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  constructor(
    baseUrl: string,
    private readonly token?: string,
  ) {
    this.#client = createExternalHttpClient({ provider: 'payment-svc', baseUrl, timeoutCapMs: 10_000 });
  }

  async #json<T>(res: { ok: boolean; status: number; json(): Promise<unknown> }, title: string): Promise<T> {
    if (!res.ok) {
      if (res.status >= 500) throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title });
      const body = (await res.json().catch(() => undefined)) as { type?: unknown; title?: unknown } | undefined;
      const slug = typeof body?.type === 'string' ? body.type.split('/').pop() : undefined;
      throw new ProblemError({ type: slug && /^[a-z0-9-]+$/.test(slug) ? slug : 'payout-request-rejected', status: res.status, title: typeof body?.title === 'string' ? body.title : title });
    }
    return (await res.json()) as T;
  }

  async createBatch(input: { pg: 'TOSS' | 'PORTONE'; pgStore: PayoutPgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } | undefined; actor: string }) {
    return this.#json<PayoutBatchView>(
      await this.#client.request({ method: 'POST', path: '/internal/v1/settlements/payout-batches', headers: headers(this.token), body: JSON.stringify(input), timeoutCapMs: 10_000 }),
      '지급 묶음을 만들지 못했습니다',
    );
  }

  async listBatches(filter: { payoutDate?: string | undefined; pg?: string | undefined; pgStore?: string | undefined; status?: readonly string[] | undefined; limit: number }) {
    // 조건은 쿼리다. params(경로 값)로 넘기면 경로에 자리가 없어 조용히 버려지고 모든 상태가 온다. 값이 없는 칸은 공용 클라이언트가 뺀다
    const query = { payoutDate: filter.payoutDate, pg: filter.pg, pgStore: filter.pgStore, status: filter.status?.join(','), limit: filter.limit };
    const res = await this.#client.request({ method: 'GET', path: '/internal/v1/settlements/payout-batches', query, headers: headers(this.token), timeoutCapMs: 10_000 });
    return (await this.#json<{ items: PayoutBatchView[] }>(res, '지급 묶음 목록을 읽지 못했습니다')).items;
  }

  async getBatchDetail(batchId: string) {
    return this.#json<PayoutBatchDetailView>(
      await this.#client.request({ method: 'GET', path: `/internal/v1/settlements/payout-batches/${batchId}`, headers: headers(this.token), timeoutCapMs: 10_000 }),
      '지급 묶음 상세를 읽지 못했습니다',
    );
  }

  async collectGuarantee(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }) {
    return this.#json<unknown>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/receivables/${receivableId}/guarantee-collections`, headers: headers(this.token), body: JSON.stringify(input), timeoutCapMs: 10_000 }),
      '보증 충당을 저장하지 못했습니다',
    );
  }

  async billReceivable(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }) {
    return this.#json<unknown>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/receivables/${receivableId}/billing`, headers: headers(this.token), body: JSON.stringify(input), timeoutCapMs: 10_000 }),
      '미수금 청구를 저장하지 못했습니다',
    );
  }

  async collectReceivable(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string; amount: number }) {
    return this.#json<unknown>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/receivables/${receivableId}/collections`, headers: headers(this.token), body: JSON.stringify(input), timeoutCapMs: 10_000 }),
      '미수금 회수를 저장하지 못했습니다',
    );
  }

  async writeOffReceivable(receivableId: string, input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string }) {
    return this.#json<unknown>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/receivables/${receivableId}/write-offs`, headers: headers(this.token), body: JSON.stringify(input), timeoutCapMs: 10_000 }),
      '미수금 손실 처리를 저장하지 못했습니다',
    );
  }

  async approveBatch(batchId: string, approvalId: string, payeeDigest?: string) {
    return this.#json<PayoutBatchView>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/payout-batches/${batchId}/approvals`, headers: headers(this.token), body: JSON.stringify({ approvalId, ...(payeeDigest === undefined ? {} : { payeeDigest }) }), timeoutCapMs: 10_000 }),
      '지급 묶음을 승인하지 못했습니다',
    );
  }

  async expireBatch(batchId: string, input: { approvalId: string; postponedPayoutDate: string }) {
    return this.#json<{ batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: readonly string[]; firstExpiry: boolean }>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/payout-batches/${batchId}/expiry`, headers: headers(this.token), body: JSON.stringify(input), timeoutCapMs: 10_000 }),
      '지급 묶음을 만료하지 못했습니다',
    );
  }

  async executeBatch(batchId: string) {
    return this.#json<PayoutBatchView>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/payout-batches/${batchId}/execution`, headers: headers(this.token), body: JSON.stringify({}), timeoutCapMs: 10_000 }),
      '지급 묶음을 실행하지 못했습니다',
    );
  }

  async releaseBatch(batchId: string): Promise<void> {
    await this.#json<{ released: true }>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/payout-batches/${batchId}/release`, headers: headers(this.token), body: JSON.stringify({}), timeoutCapMs: 10_000 }),
      '지급 묶음을 풀지 못했습니다',
    );
  }

  async recordPortoneExecution(batchId: string, bulkPayoutId: string) {
    return this.#json<PayoutBatchView>(
      await this.#client.request({ method: 'POST', path: `/internal/v1/settlements/payout-batches/${batchId}/portone-execution`, headers: headers(this.token), body: JSON.stringify({ bulkPayoutId }), timeoutCapMs: 10_000 }),
      '포트원 실행을 기록하지 못했습니다',
    );
  }

  async listStatements(filter: { kind?: string | undefined; status?: string | undefined; pg?: string | undefined; pgStore?: string | undefined; payoutDate?: string | undefined; limit: number }) {
    const query = { kind: filter.kind, status: filter.status, pg: filter.pg, pgStore: filter.pgStore, payoutDate: filter.payoutDate, limit: filter.limit };
    const res = await this.#client.request({ method: 'GET', path: '/internal/v1/settlements/statements', query, headers: headers(this.token), timeoutCapMs: 10_000 });
    return (await this.#json<{ items: unknown[] }>(res, '정산서 목록을 읽지 못했습니다')).items;
  }

  /**
   * 정산서 단건 승인 브리프(F-06-3 S3). 연결 실패·시간 초과·payment 5xx는 503 settlement-dependency-unavailable,
   * payment 404는 404, 그 밖 4xx는 그 상태·종류 그대로다. 응답 원본은 응용 층이 여덟 칸으로 좁힌다.
   */
  async getStatementBrief(statementId: string): Promise<unknown> {
    let res: Awaited<ReturnType<ExternalHttpClient['request']>>;
    try {
      res = await this.#client.request({
        method: 'GET',
        path: '/internal/v1/settlements/statements/{statementId}/approval-brief',
        params: { statementId },
        headers: headers(this.token),
        timeoutCapMs: 10_000,
      });
    } catch {
      throw briefUnavailable();
    }
    if (res.status >= 500) throw briefUnavailable();
    if (!res.ok) {
      // payment 404(없는 정산서)와 그 밖 4xx는 그 상태·이름 그대로다. 응용 층 guard가 ProblemError로 바꾼다
      const body = (await res.json().catch(() => undefined)) as { type?: unknown; title?: unknown } | undefined;
      const slug = typeof body?.type === 'string' ? body.type.split('/').pop() : undefined;
      throw new PayoutApprovalProblem(slug && /^[a-z0-9-]+$/.test(slug) ? slug : 'settlement-request-rejected', res.status, typeof body?.title === 'string' ? body.title : '정산서를 읽지 못했습니다');
    }
    // 200이라도 본문이 JSON이 아닐 수 있다(프록시 오류 페이지·잘린 본문). SyntaxError가 500으로 새지 않게 503으로 닫는다
    let text: string;
    try {
      text = await res.text();
    } catch {
      throw briefUnavailable();
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw briefUnavailable();
    }
  }

  /**
   * 미수금 목록(SCR-049 ⑤, F-07-15-cursor). limit·cursor·status를 쿼리에 싣고 page를 그대로 돌려준다.
   * 200이라도 items가 배열이 아니거나 nextCursor가 null·빈 문자열 아닌 문자열이 아니면 503으로 닫는다
   * (잘린 목록을 완료로 남기지 않는다). payment 4xx는 그 상태·종류 그대로 전한다.
   */
  async listReceivables(filter: { limit: number; cursor?: string | undefined; status?: readonly string[] | undefined }): Promise<ReceivablePageView> {
    const params = Object.fromEntries(
      Object.entries({ limit: String(filter.limit), cursor: filter.cursor, status: filter.status?.join(',') }).filter(([, v]) => v !== undefined),
    ) as Record<string, string>;
    const res = await this.#client.request({ method: 'GET', path: '/internal/v1/settlements/receivables', query: params, headers: headers(this.token), timeoutCapMs: 10_000 });
    const body = await this.#json<unknown>(res, '미수금 목록을 읽지 못했습니다');
    const page = body && typeof body === 'object' && !Array.isArray(body) ? (body as { items?: unknown; nextCursor?: unknown }) : undefined;
    const nextCursor = page?.nextCursor;
    if (!page || !Array.isArray(page.items) || !(nextCursor === null || (typeof nextCursor === 'string' && nextCursor !== ''))) {
      throw new ProblemError({
        type: 'payout-dependency-unavailable',
        status: 503,
        title: '지급 서비스에 연결하지 못했습니다',
        detail: '미수금 목록 응답 모양이 맞지 않습니다',
      });
    }
    return { items: page.items, nextCursor: nextCursor as string | null };
  }

  async listCircuits() {
    const res = await this.#client.request({ method: 'GET', path: '/internal/v1/circuits', headers: headers(this.token), timeoutCapMs: 5_000 });
    return this.#json<{ items: { pg: 'TOSS' | 'PORTONE' | 'SIMULATOR'; state: 'closed' | 'half_open' | 'open' }[] }>(res, '결제사 서킷 상태를 읽지 못했습니다');
  }

  /** 정산 경로 POST. 연결 실패·시간 초과는 503, payment 5xx도 503, 4xx는 그대로 */
  async #settlementPost<T>(path: string, params: Record<string, string>, body: unknown, title: string): Promise<T> {
    let res: Awaited<ReturnType<ExternalHttpClient['request']>>;
    try {
      res = await this.#client.request({ method: 'POST', path, params, headers: headers(this.token), body: JSON.stringify(body), timeoutCapMs: 10_000 });
    } catch {
      throw settlementUnavailable();
    }
    if (res.status >= 500) throw settlementUnavailable();
    return this.#json<T>(res, title);
  }

  async dismissDispute(statementId: string, input: { reason: string; actorId: string }): Promise<unknown> {
    return this.#settlementPost('/internal/v1/settlements/statements/{statementId}/dispute-dismissal', { statementId }, input, '이의를 기각하지 못했습니다');
  }

  async registerAdjustment(statementId: string, input: { approvalId: string; amount: number; reasonCode: string; disputeId?: string | undefined; evidenceNote?: string | undefined; requestedBy: string }): Promise<SettlementAdjustmentRow> {
    const body = {
      approvalId: input.approvalId,
      amount: input.amount,
      reasonCode: input.reasonCode,
      requestedBy: input.requestedBy,
      ...(input.disputeId !== undefined ? { disputeId: input.disputeId } : {}),
      ...(input.evidenceNote !== undefined ? { evidenceNote: input.evidenceNote } : {}),
    };
    return this.#settlementPost('/internal/v1/settlements/statements/{statementId}/adjustments', { statementId }, body, '조정을 등록하지 못했습니다');
  }

  async applyAdjustment(approvalId: string): Promise<unknown> {
    return this.#settlementPost('/internal/v1/settlements/adjustments/{approvalId}/application', { approvalId }, {}, '조정을 적용하지 못했습니다');
  }

  async voidAdjustment(approvalId: string): Promise<unknown> {
    return this.#settlementPost('/internal/v1/settlements/adjustments/{approvalId}/void', { approvalId }, {}, '조정을 닫지 못했습니다');
  }
}

/** payment-svc를 잇지 않은 조립(시험·주소 없는 local)의 자리. 모든 호출이 503으로 닫힌다 */
export class UnavailablePayoutPaymentClient implements PayoutPaymentClient, SettlementPaymentClient {
  async dismissDispute(): Promise<unknown> {
    throw settlementUnavailable();
  }
  async registerAdjustment(): Promise<SettlementAdjustmentRow> {
    throw settlementUnavailable();
  }
  async applyAdjustment(): Promise<unknown> {
    throw settlementUnavailable();
  }
  async voidAdjustment(): Promise<unknown> {
    throw settlementUnavailable();
  }
  async getStatementBrief(_statementId: string): Promise<unknown> {
    throw briefUnavailable();
  }
  async createBatch(): Promise<PayoutBatchView> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async listBatches(): Promise<PayoutBatchView[]> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async getBatchDetail(): Promise<PayoutBatchDetailView> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async collectGuarantee(): Promise<unknown> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async approveBatch(): Promise<PayoutBatchView> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async executeBatch(): Promise<PayoutBatchView> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async expireBatch(): Promise<{ batchId: string; status: 'EXPIRED'; postponedPayoutDate: string; promoterIds: readonly string[]; firstExpiry: boolean }> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async releaseBatch(): Promise<void> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async recordPortoneExecution(): Promise<PayoutBatchView> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async listStatements(): Promise<unknown[]> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async listReceivables(): Promise<ReceivablePageView> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
  async listCircuits(): Promise<{ items: { pg: 'TOSS' | 'PORTONE' | 'SIMULATOR'; state: 'closed' | 'half_open' | 'open' }[] }> {
    throw new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
  }
}
