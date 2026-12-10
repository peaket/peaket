// ops-svc → payment-svc AuthorityDataService 클라이언트(F-03-8-ops, 계약 docs/api/proto/peaket/payment/v1/authority_data.proto, ADR-0430).
// 구매자 정보의 결제 메타(주문 ID로 묻고, 기간은 승인 시각으로 payment가 거른다 — 감독 결정 T-1). 토큰은 내부 gRPC 토큰(T-3).
import { paymentV1Authoritydata } from '@peaket/contracts/proto';
import type { AuthorityPage, AuthorityQuery, AuthorityRow, AuthorityRowSource } from '../domain/authority-extract.js';
import { AuthoritySourceError } from '../domain/authority-extract.js';
import { AuthorityGrpcChannel, countOf, krwOf, msOf, pageOf, requestOf, textOf, type AuthorityChannelOptions } from './grpc-authority-channel.js';

function itemOf(q: AuthorityQuery): string {
  if (q.item !== 'BUYER_INFO') throw new AuthoritySourceError('unsupported-item');
  return 'AUTHORITY_DATA_ITEM_BUYER_INFO';
}

function rowOf(field: string, v: Record<string, unknown>): AuthorityRow | undefined {
  if (field !== 'payment_meta') return undefined;
  return { kind: 'PAYMENT_META', orderId: textOf(v.order_id), method: textOf(v.method), amountKrw: krwOf(v.amount), status: textOf(v.status), approvedAtMs: msOf(v.approved_at) };
}

export class GrpcAuthorityPayment implements AuthorityRowSource {
  readonly #channel: AuthorityGrpcChannel;

  constructor(o: AuthorityChannelOptions) {
    this.#channel = new AuthorityGrpcChannel({ ...o, proto: paymentV1Authoritydata, owner: 'payment', dependency: 'payment-svc', settingName: 'PEAKET_PAYMENT_GRPC_ADDR' });
  }

  async count(q: AuthorityQuery): Promise<number> {
    return countOf(await this.#channel.call('CountAuthorityRows', requestOf(q, 'order_ids', itemOf(q))));
  }

  async page(q: AuthorityQuery, cursor: string): Promise<AuthorityPage> {
    return pageOf(await this.#channel.call('ExtractAuthorityRows', requestOf(q, 'order_ids', itemOf(q), cursor)), rowOf);
  }

  close(): void {
    this.#channel.close();
  }
}
