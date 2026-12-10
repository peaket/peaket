// ops-svc → core-svc AuthorityDataService 클라이언트(F-03-8-ops, 계약 docs/api/proto/peaket/core/v1/authority_data.proto, ADR-0430).
// 관련 게시물(POSTS). core는 내부 http 토큰(PEAKET_INTERNAL_TOKEN)을 쓴다(감독 결정 T-3) — 조립이 그 토큰을 넘긴다.
import { coreV1Authoritydata } from '@peaket/contracts/proto';
import type { AuthorityPage, AuthorityQuery, AuthorityRow, AuthorityRowSource } from '../domain/authority-extract.js';
import { AuthoritySourceError } from '../domain/authority-extract.js';
import { AuthorityGrpcChannel, countOf, pageOf, requestOf, requiredMsOf, textOf, type AuthorityChannelOptions } from './grpc-authority-channel.js';

function itemOf(q: AuthorityQuery): string {
  if (q.item !== 'POSTS') throw new AuthoritySourceError('unsupported-item');
  return 'AUTHORITY_DATA_ITEM_POSTS';
}

function rowOf(field: string, v: Record<string, unknown>): AuthorityRow | undefined {
  if (field !== 'post') return undefined;
  return {
    kind: 'POSTS',
    accountId: textOf(v.account_id),
    reviewId: textOf(v.review_id),
    eventId: textOf(v.event_id),
    body: textOf(v.body),
    status: textOf(v.status),
    createdAtMs: requiredMsOf(v.created_at),
  };
}

export class GrpcAuthorityCore implements AuthorityRowSource {
  readonly #channel: AuthorityGrpcChannel;

  constructor(o: AuthorityChannelOptions) {
    this.#channel = new AuthorityGrpcChannel({ ...o, proto: coreV1Authoritydata, owner: 'core', dependency: 'core-svc', settingName: 'PEAKET_CORE_GRPC_URL' });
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
