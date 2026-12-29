// ops-svc → identity-svc FanAccountService 클라이언트(F-06-5, SCR-066). identity가 가린 값을 만들고, 원문은 열람 응답에만 온다.
// 내부 gRPC 토큰과 호출자(ops-svc)를 싣는다. 받은 값은 로그에 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { FanDetail, FanSearchHit, FanSearchTerm, FanStatus, FanSummary, UnmaskField } from '../domain/fan-lookup.js';
import type { FanUnmaskResult } from '../domain/ports.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 2_000;
type Reply = Record<string, unknown>;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void) => grpc.ClientUnaryCall;

const STATUSES = new Set<FanStatus>(['ACTIVE', 'WITHDRAWAL_PENDING', 'MERGED', 'DELETED']);
// 모르는 상태는 DELETED로 본다. identity가 새 상태를 더해도 지워진 계정처럼 닫아 두는 편이 안전하다.
const statusOf = (v: unknown): FanStatus => (STATUSES.has(String(v) as FanStatus) ? (String(v) as FanStatus) : 'DELETED');

const iso = (v: unknown): string | null => {
  if (typeof v !== 'object' || v === null) return null;
  const t = v as { seconds?: unknown; nanos?: unknown };
  const s = Number(t.seconds);
  if (!Number.isFinite(s)) return null;
  const n = Number(t.nanos);
  return new Date(s * 1000 + (Number.isFinite(n) ? Math.floor(n / 1_000_000) : 0)).toISOString();
};

export interface IdentityFanBase {
  readonly view: FanDetail;
  readonly accountIds: readonly string[];
  readonly mergedIntoAccountId: string | null;
}

export interface IdentityFans {
  find(memberCode: string): Promise<FanSummary | undefined>;
  search(term: FanSearchTerm, limit: number): Promise<readonly FanSearchHit[]>;
  detail(accountId: string): Promise<IdentityFanBase | undefined>;
  unmask(accountId: string, fields: readonly UnmaskField[]): Promise<FanUnmaskResult>;
}

function summaryOf(v: unknown): FanSummary | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const a = v as Record<string, unknown>;
  if (typeof a.account_id !== 'string' || a.account_id === '') return undefined;
  return {
    accountId: a.account_id,
    memberCode: typeof a.member_code === 'string' ? a.member_code : '',
    nickname: typeof a.nickname === 'string' ? a.nickname : '',
    status: statusOf(a.status),
    mergedIntoAccountId: typeof a.merged_into_account_id === 'string' && a.merged_into_account_id !== '' ? a.merged_into_account_id : null,
  };
}

/** 없는 값은 gRPC에서 빈 글자로 온다 */
const maskedOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

function hitOf(v: unknown): FanSearchHit | undefined {
  const summary = summaryOf(v);
  if (!summary) return undefined;
  const { accountId, memberCode, nickname, status } = summary;
  const a = v as Record<string, unknown>;
  return {
    accountId,
    memberCode,
    nickname,
    status,
    nameMasked: maskedOf(a.name_masked),
    phoneMasked: maskedOf(a.phone_masked),
    emailMasked: maskedOf(a.email_masked),
  };
}

function detailOf(v: unknown): IdentityFanBase | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const a = v as Record<string, unknown>;
  const accountId = typeof a.account_id === 'string' ? a.account_id : '';
  if (accountId === '') return undefined;
  // 합병 이력은 모양이 맞는 항목만 남긴다. 깨진 항목 하나 때문에 팬 상세 전체를 잃지 않는다.
  const mergeHistory = Array.isArray(a.merge_history)
    ? a.merge_history.flatMap((m) => {
        const r = (m ?? {}) as Record<string, unknown>;
        const mergedAt = iso(r.merged_at);
        return typeof r.absorbed_account_id === 'string' && mergedAt !== null ? [{ absorbedAccountId: r.absorbed_account_id, mergedAt }] : [];
      })
    : [];
  const accountIds = Array.isArray(a.account_ids) ? a.account_ids.filter((id): id is string => typeof id === 'string') : [accountId];
  return {
    accountIds: accountIds.length > 0 ? accountIds : [accountId],
    mergedIntoAccountId: typeof a.merged_into_account_id === 'string' && a.merged_into_account_id !== '' ? a.merged_into_account_id : null,
    view: {
      accountId,
      memberCode: typeof a.member_code === 'string' ? a.member_code : '',
      nickname: typeof a.nickname === 'string' ? a.nickname : '',
      status: statusOf(a.status),
      nameMasked: typeof a.name_masked === 'string' ? a.name_masked : null,
      phoneMasked: typeof a.phone_masked === 'string' ? a.phone_masked : null,
      emailMasked: typeof a.email_masked === 'string' ? a.email_masked : null,
      identityVerifiedAt: iso(a.identity_verified_at),
      loginProviders: Array.isArray(a.login_providers) ? a.login_providers.filter((p): p is string => typeof p === 'string') : [],
      mergeHistory,
      bookingRestriction: null,
      selfRequestCaseIds: [],
    },
  };
}

export interface GrpcIdentityFansOptions {
  readonly address: string;
  readonly profile?: GrpcLbProfile;
  readonly internalToken?: string;
}

export class GrpcIdentityFans implements IdentityFans {
  readonly #client: grpc.Client & Record<string, Unary>;

  constructor(o: GrpcIdentityFansOptions) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_IDENTITY_GRPC_URL은 host:port여야 한다');
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { FanAccountService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1.FanAccountService;
    this.#client = createGrpcClient(Service, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'identity-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'ops-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & Record<string, Unary>;
  }

  #call<T>(method: 'FindFanAccount' | 'SearchFanAccounts' | 'GetFanAccount' | 'UnmaskFanAccount', req: object, answer: (v: Reply) => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.#client[method](req, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => {
        if (e) reject(e);
        else resolve(answer(v ?? {}));
      });
    });
  }

  async find(memberCode: string): Promise<FanSummary | undefined> {
    const r = await this.#call('FindFanAccount', { member_code: memberCode }, (v) => v);
    return r.found === true ? summaryOf(r.account) : undefined;
  }

  async search(term: FanSearchTerm, limit: number): Promise<readonly FanSearchHit[]> {
    const r = await this.#call('SearchFanAccounts', { [term.by]: term.value, limit }, (v) => v);
    return (Array.isArray(r.accounts) ? r.accounts : []).flatMap((a) => hitOf(a) ?? []);
  }

  async detail(accountId: string): Promise<IdentityFanBase | undefined> {
    const r = await this.#call('GetFanAccount', { account_id: accountId }, (v) => v);
    return r.found === true ? detailOf(r.account) : undefined;
  }

  async unmask(accountId: string, fields: readonly UnmaskField[]): Promise<FanUnmaskResult> {
    const r = await this.#call('UnmaskFanAccount', { account_id: accountId, fields: [...fields] }, (v) => v);
    const result = String(r.result ?? '');
    if (result === 'NOT_FOUND') return { kind: 'not-found' };
    if (result === 'RETENTION_ENDED') return { kind: 'retention-ended' };
    return {
      kind: 'unmasked',
      name: typeof r.name === 'string' ? r.name : null,
      phone: typeof r.phone === 'string' ? r.phone : null,
      email: typeof r.email === 'string' ? r.email : null,
    };
  }
}
