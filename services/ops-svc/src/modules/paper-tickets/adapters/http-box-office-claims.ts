// purchase-svc 매표소 내부 경로 클라이언트(ADR-0691, docs/api/guidelines.md §8.1). 오류 글에 영수증과 계좌를 싣지 않는다.
import { type ExternalHttpClient, ProblemError } from '@peaket/platform';
import type { BoxOfficeClaims, PaperTicket, PaperTicketCompensation } from '../domain/paper-ticket.js';

const TIMEOUT_MS = 8_000;
const PROBLEM_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const unavailable = (cause?: unknown) => new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: 5, cause });

export class HttpBoxOfficeClaims implements BoxOfficeClaims {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  look(ticketId: string): Promise<PaperTicket> {
    return this.#call('GET', `/internal/v1/box-office/paper-tickets/${encodeURIComponent(ticketId)}`);
  }

  refundPostponed({ ticketId, ...body }: Parameters<BoxOfficeClaims['refundPostponed']>[0]): Promise<PaperTicket> {
    return this.#call('POST', `/internal/v1/box-office/paper-tickets/${encodeURIComponent(ticketId)}/postponement-refunds`, body);
  }

  claimCompensation({ ticketId, ...body }: Parameters<BoxOfficeClaims['claimCompensation']>[0]): Promise<PaperTicketCompensation> {
    return this.#call('POST', `/internal/v1/box-office/paper-tickets/${encodeURIComponent(ticketId)}/compensation-claims`, body);
  }

  sendCompensation({ compensationId, ...body }: Parameters<BoxOfficeClaims['sendCompensation']>[0]): Promise<PaperTicketCompensation> {
    return this.#call('POST', `/internal/v1/box-office/compensations/${encodeURIComponent(compensationId)}/account`, body);
  }

  async #call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    let res: Response;
    let answer: unknown;
    try {
      res = await this.client.request({
        method,
        path,
        headers: { 'x-peaket-caller': 'ops-svc', ...(body ? { 'content-type': 'application/json' } : {}), ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        timeoutCapMs: TIMEOUT_MS,
      });
      answer = await res.json();
    } catch (cause) {
      throw unavailable(cause);
    }
    if (res.ok) return answer as T;
    throw problemOf(res.status, answer);
  }
}

/** purchase-svc가 거절한 까닭을 그대로 넘긴다. 읽지 못한 답과 내부 토큰 오류는 의존 서비스 장애로 본다 */
function problemOf(status: number, answer: unknown): ProblemError {
  const { type, title } = (answer ?? {}) as { type?: unknown; title?: unknown };
  const name = typeof type === 'string' ? (type.split('/').pop() ?? '') : '';
  const isOurFault = status === 401 || name === 'forbidden' || (status >= 500 && name !== 'compensation-transfer-unavailable');
  if (isOurFault || !PROBLEM_NAME.test(name) || typeof title !== 'string') return unavailable();
  return new ProblemError({ type: name, status, title, ...(status === 503 ? { retryAfterSeconds: 5 } : {}) });
}

/** purchase-svc 주소가 없는 조립(로컬 일부, 시험) */
export class UnavailableBoxOfficeClaims implements BoxOfficeClaims {
  async look(): Promise<PaperTicket> {
    throw unavailable();
  }
  async refundPostponed(): Promise<PaperTicket> {
    throw unavailable();
  }
  async claimCompensation(): Promise<PaperTicketCompensation> {
    throw unavailable();
  }
  async sendCompensation(): Promise<PaperTicketCompensation> {
    throw unavailable();
  }
}
