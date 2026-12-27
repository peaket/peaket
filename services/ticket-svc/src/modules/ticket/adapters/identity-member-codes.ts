// identity 받는 사람 찾기 클라이언트: 회원 코드는 MemberCodeService(BUILD_ORDER GAT-050, ADR-0261 결정 6), 휴대폰·닉네임은 RecipientQueryService(F-05-11, identity.md §6.2).
// 양도 받는 사람 찾기(회원 코드)에 쓴다. 한 코드씩 부르고 데드라인 2초 [가정]다. 실패는 삼키지 않고 UNAVAILABLE로 던진다(부르는 쪽이 503).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { MemberCodeDirectory } from '../domain/transfer-ports.js';

const DEADLINE_CAP_MS = 2_000;
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class GrpcMemberCodeDirectory implements MemberCodeDirectory {
  readonly #codes: grpc.Client & { ResolveMemberCodes: Unary };
  readonly #recipients: grpc.Client & { ResolvePhone: Unary; BatchGetNicknames: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, unknown> } } }).peaket.identity.v1;
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error(`PEAKET_IDENTITY_GRPC_URL이 host:port여야 한다: ${address}`);
    const options = {
      host: address.slice(0, at),
      port,
      profile,
      dependency: 'identity-svc',
      timeoutCapMs: DEADLINE_CAP_MS,
      caller: 'ticket-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    };
    this.#codes = createGrpcClient(pkg.MemberCodeService as grpc.ServiceClientConstructor, options) as unknown as grpc.Client & { ResolveMemberCodes: Unary };
    this.#recipients = createGrpcClient(pkg.RecipientQueryService as grpc.ServiceClientConstructor, options) as unknown as grpc.Client & { ResolvePhone: Unary; BatchGetNicknames: Unary };
  }

  async resolveMemberCode(code: string): Promise<{ accountId: string; nickname: string } | undefined> {
    const resolved = await new Promise<unknown>((resolve, reject) => {
      this.#codes.ResolveMemberCodes({ member_codes: [code] }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_CAP_MS }, (e, v) => (e ? reject(e) : resolve(v?.resolved)));
    });
    if (!Array.isArray(resolved)) throw new Error('회원 코드 답의 모양이 틀렸다');
    const row = resolved[0] as Record<string, unknown> | undefined;
    const accountId = typeof row?.account_id === 'string' ? row.account_id.toLowerCase() : undefined;
    if (accountId === undefined) return undefined;
    if (!UUID.test(accountId)) throw new Error('회원 코드 답의 계정 ID가 UUID가 아니다');
    // ResolveMemberCodes 답에는 닉네임이 없어 따로 묻는다. 닉네임을 못 읽어도 양도는 막지 않는다(identity.md §6.2): 빈 값이면 화면에 '회원'으로 보인다
    const nicknames = await this.resolveNicknames([accountId]).catch(() => new Map<string, string>());
    return { accountId, nickname: nicknames.get(accountId) ?? '' };
  }

  async resolvePhone(phoneDigits: string): Promise<{ accountId: string; nickname: string } | undefined> {
    const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#recipients.ResolvePhone({ phone_number: phoneDigits }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_CAP_MS }, (e, r) => (e ? reject(e) : resolve(r ?? {})));
    });
    if (v.found !== true) return undefined;
    const accountId = typeof v.account_id === 'string' ? v.account_id.toLowerCase() : '';
    if (!UUID.test(accountId)) throw new Error('휴대폰 답의 계정 ID가 UUID가 아니다');
    return { accountId, nickname: typeof v.nickname === 'string' ? v.nickname : '' };
  }

  async resolveNicknames(accountIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const ids = [...new Set(accountIds.filter((id) => UUID.test(id)))].slice(0, 500);
    if (ids.length === 0) return new Map();
    const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#recipients.BatchGetNicknames({ account_ids: ids }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_CAP_MS }, (e, r) => (e ? reject(e) : resolve(r ?? {})));
    });
    const rows = Array.isArray(v.recipients) ? (v.recipients as Record<string, unknown>[]) : [];
    const out = new Map<string, string>();
    for (const r of rows) {
      const id = typeof r.account_id === 'string' ? r.account_id.toLowerCase() : '';
      const nickname = typeof r.nickname === 'string' ? r.nickname : '';
      if (UUID.test(id) && nickname.trim() !== '') out.set(id, nickname);
    }
    return out;
  }

  close(): void {
    this.#codes.close();
    this.#recipients.close();
  }
}
