// ops-svc → identity-svc AuthorityDataService 클라이언트(F-03-8-ops, 계약 docs/api/proto/peaket/identity/v1/authority_data.proto, ADR-0430).
// 대상자(계정 ID·전화·이메일) 잇기와 통신이용자정보(SUBSCRIBER_INFO). 토큰은 내부 gRPC 토큰(PEAKET_INTERNAL_GRPC_TOKEN, 감독 결정 T-3).
import { identityV1Authoritydata } from '@peaket/contracts/proto';
import type { DataRequestSubject } from '../domain/data-request.js';
import type { AuthorityPage, AuthorityQuery, AuthorityRow, AuthorityRowSource, AuthoritySubjectSource } from '../domain/authority-extract.js';
import { AuthoritySourceError } from '../domain/authority-extract.js';
import { AuthorityGrpcChannel, countOf, pageOf, requestOf, requiredMsOf, resolvedOf, textOf, type AuthorityChannelOptions } from './grpc-authority-channel.js';

const ITEM = { SUBSCRIBER_INFO: 'AUTHORITY_DATA_ITEM_SUBSCRIBER_INFO' } as const;

function itemOf(q: AuthorityQuery): string {
  if (q.item !== 'SUBSCRIBER_INFO') throw new AuthoritySourceError('unsupported-item');
  return ITEM.SUBSCRIBER_INFO;
}

function rowOf(field: string, v: Record<string, unknown>): AuthorityRow | undefined {
  if (field !== 'subscriber_info') return undefined;
  return {
    kind: 'SUBSCRIBER_INFO',
    accountId: textOf(v.account_id),
    phone: textOf(v.phone),
    email: textOf(v.email),
    joinedAtMs: requiredMsOf(v.joined_at),
    savedBookerName: textOf(v.saved_booker_name),
  };
}

export class GrpcAuthorityIdentity implements AuthoritySubjectSource, AuthorityRowSource {
  readonly #channel: AuthorityGrpcChannel;

  constructor(o: AuthorityChannelOptions) {
    this.#channel = new AuthorityGrpcChannel({ ...o, proto: identityV1Authoritydata, owner: 'identity', dependency: 'identity-svc', settingName: 'PEAKET_IDENTITY_GRPC_URL' });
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
