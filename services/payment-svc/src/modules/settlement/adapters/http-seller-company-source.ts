// core-svc가 가진 지금 판매자 정보(GET /internal/v1/promoters/{promoterId}/seller, ADR-0673). 정산 계좌를 바꿀 때 예금주 비교와 결제사 요청에 쓴다.
// 판매자 정보가 덜 찼으면 404다. 그 밖의 실패는 던진다: 옛 상호나 빈 값으로 결제사에 보내지 않는다.
import { createExternalHttpClient, dependencyUnavailable, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { SellerCompanySource } from '../domain/ports.js';

const SellerResponse = z.object({
  businessType: z.enum(['INDIVIDUAL_BUSINESS', 'CORPORATE']),
  company: z.object({
    name: z.string().min(1),
    representativeName: z.string().min(1),
    businessRegistrationNumber: z.string().regex(/^\d{10}$/),
    email: z.string().min(1),
    phone: z.string().min(1),
  }),
});
const TIMEOUT_MS = 5_000;

export class HttpSellerCompanySource implements SellerCompanySource {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  constructor(
    baseUrl: string,
    private readonly internalToken?: string,
  ) {
    this.#client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: TIMEOUT_MS });
  }

  async current(promoterId: string): ReturnType<SellerCompanySource['current']> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/promoters/{promoterId}/seller',
      params: { promoterId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    const body = SellerResponse.safeParse(res.ok ? await res.json() : undefined);
    if (!body.success) throw dependencyUnavailable(1);
    return body.data;
  }
}
