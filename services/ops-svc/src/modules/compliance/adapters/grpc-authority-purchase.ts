// ops-svc → purchase-svc AuthorityDataService 클라이언트(F-03-8-ops, 계약 docs/api/proto/peaket/purchase/v1/authority_data.proto, ADR-0430).
// 예매번호 대상자 잇기와 예매 내역(BOOKINGS)·예매자 칸(BUYER_INFO). 토큰은 내부 gRPC 토큰(PEAKET_INTERNAL_GRPC_TOKEN, 감독 결정 T-3).
import { purchaseV1Authoritydata } from '@peaket/contracts/proto';
import type { DataRequestSubject } from '../domain/data-request.js';
import type { AuthorityPage, AuthorityQuery, AuthorityRow, AuthorityRowSource, AuthoritySubjectSource } from '../domain/authority-extract.js';
import { AuthoritySourceError } from '../domain/authority-extract.js';
import { AuthorityGrpcChannel, countOf, krwOf, pageOf, requestOf, requiredMsOf, resolvedOf, textOf, type AuthorityChannelOptions } from './grpc-authority-channel.js';

const ITEMS = { BOOKINGS: 'AUTHORITY_DATA_ITEM_BOOKINGS', BUYER_INFO: 'AUTHORITY_DATA_ITEM_BUYER_INFO' } as const;

function itemOf(q: AuthorityQuery): string {
  if (q.item !== 'BOOKINGS' && q.item !== 'BUYER_INFO') throw new AuthoritySourceError('unsupported-item');
  return ITEMS[q.item];
}

function rowOf(field: string, v: Record<string, unknown>): AuthorityRow | undefined {
  if (field === 'booking') {
    return {
      kind: 'BOOKINGS',
      accountId: textOf(v.account_id),
      orderId: textOf(v.order_id),
      bookingNo: textOf(v.booking_no),
      eventId: textOf(v.event_id),
      status: textOf(v.status),
      amountKrw: krwOf(v.amount),
      orderedAtMs: requiredMsOf(v.ordered_at),
    };
  }
  if (field === 'buyer') {
    return { kind: 'BUYER', accountId: textOf(v.account_id), orderId: textOf(v.order_id), bookingNo: textOf(v.booking_no), buyerName: textOf(v.buyer_name), buyerPhone: textOf(v.buyer_phone) };
  }
  return undefined;
}

export class GrpcAuthorityPurchase implements AuthoritySubjectSource, AuthorityRowSource {
  readonly #channel: AuthorityGrpcChannel;

  constructor(o: AuthorityChannelOptions) {
    this.#channel = new AuthorityGrpcChannel({ ...o, proto: purchaseV1Authoritydata, owner: 'purchase', dependency: 'purchase-svc', settingName: 'PEAKET_PURCHASE_GRPC_ADDR' });
  }

  async resolve(q: { readonly dataRequestId: string; readonly subjects: readonly DataRequestSubject[] }): Promise<readonly (readonly string[])[]> {
    const r = await this.#channel.call('ResolveAuthoritySubjects', {
      data_request_id: q.dataRequestId,
      subjects: q.subjects.map((s) => ({ kind: `AUTHORITY_SUBJECT_KIND_${s.kind}`, value: s.value })),
    });
    return resolvedOf(r, q.subjects.length);
  }

  async count(q: AuthorityQuery): Promise<number> {
    return countOf(await this.#channel.call('CountAuthorityRows', requestOf(q, 'account_ids', itemOf(q))));
  }

  async page(q: AuthorityQuery, cursor: string): Promise<AuthorityPage> {
    return pageOf(await this.#channel.call('ExtractAuthorityRows', requestOf(q, 'account_ids', itemOf(q), cursor)), rowOf);
  }

  close(): void {
    this.#channel.close();
  }
}
