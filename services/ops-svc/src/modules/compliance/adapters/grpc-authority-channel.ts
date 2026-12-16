// 자료 주인 넷(identity·purchase·payment·core)의 AuthorityDataService gRPC 클라이언트가 함께 쓰는 통로(F-03-8-ops, ADR-0430 결정 4·5,
// 계약 docs/api/proto/peaket/{identity,purchase,payment,core}/v1/authority_data.proto, 계획 docs/review/plans/F-03-8-ops.md §3.2·§3.5).
// - 클라이언트는 platform createGrpcClient로만 만들고, 호출자 머리 값 ops-svc와 내부 토큰을 싣는다(받는 쪽이 둘을 본다, 감독 결정 T-3).
// - 호출 한 번의 데드라인은 5초 [가정](계약 머리 주석). 요청 안이면 플랫폼이 요청의 남은 시간으로 더 줄인다.
// - 받은 값·오류 글은 로그에 싣지 않는다. 실패는 grpc ServiceError 그대로 던지고, 유스케이스가 상태 번호만 남긴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { createGrpcClient } from '@peaket/platform';
import type { AuthorityQuery, AuthorityRow } from '../domain/authority-extract.js';
import { AuthoritySourceError } from '../domain/authority-extract.js';

/** 자료 주인 호출 한 번의 상한(ms, 정본 §9·계약 [가정]) */
export const AUTHORITY_SOURCE_CALL_MS = 5_000;
/** proto-loader 옵션: 필드 이름을 계약 그대로(keepCase) 두고, 64비트 정수는 Number, 열거형은 이름으로 읽는다 */
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Reply = Record<string, unknown>;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void) => grpc.ClientUnaryCall;

export type AuthorityRpc = 'ResolveAuthoritySubjects' | 'CountAuthorityRows' | 'ExtractAuthorityRows';

export interface AuthorityChannelOptions {
  /** 'host:port' */
  readonly address: string;
  readonly internalToken?: string;
}

/** host:port를 나눈다. 틀리면 설정 이름만 담아 던진다(값은 싣지 않는다) */
function hostPortOf(address: string, settingName: string): { host: string; port: number } {
  const at = address.lastIndexOf(':');
  const port = Number(address.slice(at + 1));
  if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error(`${settingName}은 host:port여야 한다`);
  return { host: address.slice(0, at), port };
}

/** 한 자료 주인의 AuthorityDataService 통로 */
export class AuthorityGrpcChannel {
  readonly #client: grpc.Client & Record<string, Unary>;

  constructor(
    o: AuthorityChannelOptions & {
      /** 계약 생성물(@peaket/contracts/proto) */
      readonly proto: unknown;
      /** 패키지 이름 peaket.<owner>.v1 */
      readonly owner: 'identity' | 'purchase' | 'payment' | 'core';
      /** platform 의존성 이름(예 identity-svc) */
      readonly dependency: string;
      /** 주소 설정 이름(오류 글용) */
      readonly settingName: string;
    },
  ) {
    const { host, port } = hostPortOf(o.address, o.settingName);
    const def = protoLoader.fromJSON(o.proto as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const root = grpc.loadPackageDefinition(def) as unknown as { peaket: Record<string, { v1: { AuthorityDataService: grpc.ServiceClientConstructor } }> };
    const Service = root.peaket[o.owner]!.v1.AuthorityDataService;
    this.#client = createGrpcClient(Service, {
      host,
      port,
      profile: 'service',
      dependency: o.dependency,
      timeoutCapMs: AUTHORITY_SOURCE_CALL_MS,
      caller: 'ops-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & Record<string, Unary>;
  }

  call(method: AuthorityRpc, req: object): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      this.#client[method]!(req, new grpc.Metadata(), { deadline: Date.now() + AUTHORITY_SOURCE_CALL_MS }, (e, v) => {
        if (e) reject(e);
        else resolve(v ?? {});
      });
    });
  }

  close(): void {
    this.#client.close();
  }
}

/** 밀리초 → google.protobuf.Timestamp */
export const timestampOf = (ms: number): { seconds: number; nanos: number } => ({ seconds: Math.floor(ms / 1000), nanos: (((ms % 1000) + 1000) % 1000) * 1_000_000 });

/** google.protobuf.Timestamp → 밀리초. 없으면 null, 모양이 틀리면 던진다 */
export function msOf(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object') throw new AuthoritySourceError('malformed-row');
  const t = v as { seconds?: unknown; nanos?: unknown };
  const seconds = Number(t.seconds ?? 0);
  const nanos = Number(t.nanos ?? 0);
  if (!Number.isFinite(seconds) || !Number.isFinite(nanos)) throw new AuthoritySourceError('malformed-row');
  return seconds * 1000 + Math.floor(nanos / 1_000_000);
}

/** 꼭 있어야 하는 시각 */
export const requiredMsOf = (v: unknown): number => {
  const ms = msOf(v);
  if (ms === null) throw new AuthoritySourceError('malformed-row');
  return ms;
};

/** 질의의 공통 칸(요청 ID·기간·커서). ID 칸 이름은 원천마다 다르다(account_ids·order_ids) */
export function requestOf(q: AuthorityQuery, idField: 'account_ids' | 'order_ids', item: string, cursor?: string): Record<string, unknown> {
  return {
    data_request_id: q.dataRequestId,
    [idField]: [...q.ids],
    item,
    ...(q.periodFromMs !== undefined ? { period_from: timestampOf(q.periodFromMs) } : {}),
    ...(q.periodToMs !== undefined ? { period_to: timestampOf(q.periodToMs) } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
  };
}

export const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
/** common.v1.Money → 원 */
export const krwOf = (v: unknown): number => {
  const krw = Number((v as { krw?: unknown } | null | undefined)?.krw ?? 0);
  if (!Number.isFinite(krw)) throw new AuthoritySourceError('malformed-row');
  return krw;
};
export const countOf = (r: Reply): number => Number(r.row_count ?? Number.NaN);

/**
 * 뽑기 응답 → 꼬리표 붙은 행. oneof row의 칸 이름으로 꼬리표를 고른다(물은 항목과 다른 칸이 오면 꼬리표가 달라 한 번 더 보기가 잡는다).
 * 칸이 하나도 없는 행(계약 밖)은 원천 결함으로 던진다
 */
export function pageOf(r: Reply, rowOf: (field: string, value: Record<string, unknown>) => AuthorityRow | undefined): { rows: AuthorityRow[]; nextCursor: string } {
  const raw = Array.isArray(r.rows) ? (r.rows as unknown[]) : [];
  const rows = raw.map((x) => {
    const one = (x ?? {}) as Record<string, unknown>;
    const field = typeof one.row === 'string' ? one.row : undefined;
    const value = field ? one[field] : undefined;
    const row = field && typeof value === 'object' && value !== null ? rowOf(field, value as Record<string, unknown>) : undefined;
    if (!row) throw new AuthoritySourceError('malformed-row');
    return row;
  });
  return { rows, nextCursor: textOf(r.next_cursor) };
}

/** ResolveAuthoritySubjectsResponse → 대상자 자리마다 계정 ID 목록(subject_index로 맞춘다, 자리 밖은 원천 결함) */
export function resolvedOf(r: Record<string, unknown>, size: number): string[][] {
  const out: string[][] = Array.from({ length: size }, () => []);
  for (const x of Array.isArray(r.subjects) ? (r.subjects as unknown[]) : []) {
    const one = (x ?? {}) as { subject_index?: unknown; account_ids?: unknown };
    const at = Number(one.subject_index ?? 0);
    if (!Number.isInteger(at) || at < 0 || at >= size) throw new AuthoritySourceError('malformed-subject');
    out[at] = Array.isArray(one.account_ids) ? one.account_ids.filter((id): id is string => typeof id === 'string' && id !== '') : [];
  }
  return out;
}
