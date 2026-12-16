// core-svc 지금 계약 조건 HTTP 클라이언트(GET /internal/v1/promoters/{promoterId}/contract).
// 계약이 없으면 404이고 payment-svc는 보증 충당을 409 guarantee-contract-missing으로 닫는다.
// 계약을 읽지 못했을 때(5xx·시간 초과·모양이 틀린 답)도 undefined를 돌려 '모른다'로 다룬다.
// 0%로 읽어 버리면 보증을 받아야 할 회차를 그냥 지나가므로, 모르면 보증 충당을 만들지 않는 쪽이 안전하다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { PromoterContractSource } from '../domain/ports.js';
import type { GuaranteeKind } from '../domain/settlement.js';

export class HttpPromoterContractSource implements PromoterContractSource {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  /** baseUrl은 core-svc 주소. internalToken은 내부 전용 경로를 여는 값이다 */
  constructor(
    baseUrl: string,
    private readonly internalToken?: string,
  ) {
    this.#client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: 5_000 });
  }

  /**
   * 지금 계약 조건을 읽는다. 계약이 없거나(404) 읽지 못하면 undefined다.
   * 비율 두 개와 보증 종류가 모두 있어야 답으로 인정하고, 하나라도 빠지면 없는 것으로 본다.
   */
  async current(promoterId: string): Promise<{ commissionRateBp: number; guaranteeRateBp: number; guaranteeKind: GuaranteeKind } | undefined> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/promoters/{promoterId}/contract',
      params: { promoterId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: 5_000,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) return undefined;
    const body = (await res.json()) as { commissionRateBp?: unknown; guaranteeRateBp?: unknown; guaranteeKind?: unknown };
    if (typeof body.commissionRateBp !== 'number' || typeof body.guaranteeRateBp !== 'number') return undefined;
    if (body.guaranteeKind !== 'DEPOSIT' && body.guaranteeKind !== 'PERFORMANCE_BOND') return undefined;
    return { commissionRateBp: body.commissionRateBp, guaranteeRateBp: body.guaranteeRateBp, guaranteeKind: body.guaranteeKind };
  }
}

export class UnavailablePromoterContractSource implements PromoterContractSource {
  async current(): Promise<undefined> {
    return undefined;
  }
}
