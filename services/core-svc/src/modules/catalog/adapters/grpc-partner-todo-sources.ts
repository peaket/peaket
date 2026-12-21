// 파트너 홈 할 일 카드 원천 셋의 gRPC 클라이언트(F-07-12-todo, ADR-0506 결정 1).
// payment·identity·ticket의 PartnerTodoQueryService(docs/api/proto/peaket/*/v1/partner_todo.proto)를 부른다. 부르는 쪽 이름 core-svc와
// 내부 gRPC 공유 토큰을 머리에 싣는다(createGrpcClient의 가로채기). 데드라인은 부를 때마다 deadlineMs(1초 [가정])다.
// 실패는 gRPC 상태 코드만 단 PartnerTodoSourceError로 거부한다(오류 글·요청 값은 싣지 않는다). 받은 값의 모양 검사는 집계(application/partner-todo.ts)가 한다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Partnertodo, paymentV1Partnertodo, ticketV1Partnertodo } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { PARTNER_TODO_SOURCE_LIMIT_MS, type PartnerTodoSources } from '../domain/partner-todo-sources.js';
import { hostPort } from './seatmap-worker-client.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const CALLER = 'core-svc';

type Res = Record<string, unknown>;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Res) => void) => grpc.ClientUnaryCall;

/** 원천 실패. code는 gRPC 상태 코드다(UNAVAILABLE·DEADLINE_EXCEEDED·UNAUTHENTICATED 등) */
export class PartnerTodoSourceError extends Error {
  constructor(
    readonly source: 'payment' | 'identity' | 'ticket',
    readonly code: grpc.status,
  ) {
    super(`할 일 카드 원천 ${source} 실패: ${grpc.status[code] ?? code}`);
    this.name = 'PartnerTodoSourceError';
  }
}

function serviceCtor(json: unknown, pkg: 'payment' | 'identity' | 'ticket'): grpc.ServiceClientConstructor {
  const def = protoLoader.fromJSON(json as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
  return (grpc.loadPackageDefinition(def) as unknown as { peaket: Record<string, { v1: { PartnerTodoQueryService: grpc.ServiceClientConstructor } }> }).peaket[pkg]!.v1.PartnerTodoQueryService;
}

/** proto Timestamp → Date. 없으면 null, 모양이 틀리면 NaN 시각(집계가 모르는 답으로 본다) */
function dateOf(v: unknown): Date | null {
  if (v === undefined || v === null) return null;
  const o = v as { seconds?: unknown; nanos?: unknown };
  const seconds = Number(o.seconds);
  const nanos = o.nanos === undefined ? 0 : Number(o.nanos);
  return new Date(seconds * 1000 + Math.floor(nanos / 1_000_000));
}

export interface GrpcPartnerTodoSourcesOptions {
  /** 원천 주소 host:port. 없는 원천은 잇지 않고, 그 메서드는 네트워크 없이 UNAVAILABLE로 거부한다 */
  readonly payment?: string;
  readonly identity?: string;
  readonly ticket?: string;
  /** 내부 gRPC 공유 토큰(local·ci는 없을 수 있다) */
  readonly internalToken?: string;
  /** 부를 때마다의 데드라인(ms). 기본 PARTNER_TODO_SOURCE_LIMIT_MS */
  readonly deadlineMs?: number;
  readonly profile?: GrpcLbProfile;
}

export class GrpcPartnerTodoSources implements PartnerTodoSources {
  readonly #payment: (grpc.Client & { GetSettlementDisputeSummary: Unary }) | undefined;
  readonly #identity: (grpc.Client & { CountPendingStaffInvitations: Unary }) | undefined;
  readonly #ticket: (grpc.Client & { CountOpenGateFlags: Unary }) | undefined;
  readonly #deadlineMs: number;

  constructor(o: GrpcPartnerTodoSourcesOptions) {
    this.#deadlineMs = o.deadlineMs ?? PARTNER_TODO_SOURCE_LIMIT_MS;
    const common = { profile: o.profile ?? 'service', caller: CALLER, timeoutCapMs: this.#deadlineMs, ...(o.internalToken ? { internalToken: o.internalToken } : {}) } as const;
    const open = <T extends grpc.Client>(json: unknown, pkg: 'payment' | 'identity' | 'ticket', address: string | undefined, env: string): T | undefined =>
      // type-escape: 생성자에서 만든 클라이언트는 메서드 이름이 타입에 없다(proto-loader 동적 생성) F-07-12-todo
      address ? (createGrpcClient(serviceCtor(json, pkg), { ...hostPort(address, env), ...common, dependency: `${pkg}-svc` }) as unknown as T) : undefined;
    this.#payment = open(paymentV1Partnertodo, 'payment', o.payment, 'PEAKET_PAYMENT_GRPC_ADDR');
    this.#identity = open(identityV1Partnertodo, 'identity', o.identity, 'PEAKET_IDENTITY_GRPC_URL');
    this.#ticket = open(ticketV1Partnertodo, 'ticket', o.ticket, 'PEAKET_TICKET_GRPC_URL');
  }

  #call(source: 'payment' | 'identity' | 'ticket', method: Unary | undefined, client: grpc.Client | undefined, req: object): Promise<Res> {
    if (!client || !method) return Promise.reject(new PartnerTodoSourceError(source, grpc.status.UNAVAILABLE));
    return new Promise((resolve, reject) => {
      method.call(client, req, new grpc.Metadata(), { deadline: Date.now() + this.#deadlineMs }, (e, res) => (e ? reject(new PartnerTodoSourceError(source, e.code)) : resolve(res ?? {})));
    });
  }

  async settlementDisputeSummary(promoterId: string): Promise<{ dueCount: number; earliestDueAt: Date | null }> {
    const r = await this.#call('payment', this.#payment?.GetSettlementDisputeSummary, this.#payment, { promoter_id: promoterId });
    return { dueCount: r.due_count as number, earliestDueAt: dateOf(r.earliest_due_at) };
  }

  async pendingStaffInvitationCount(promoterId: string): Promise<number> {
    const r = await this.#call('identity', this.#identity?.CountPendingStaffInvitations, this.#identity, { promoter_id: promoterId });
    return r.count as number;
  }

  async openGateFlagCount(eventIds: readonly string[]): Promise<number> {
    const r = await this.#call('ticket', this.#ticket?.CountOpenGateFlags, this.#ticket, { event_ids: [...eventIds] });
    return r.count as number;
  }

  close(): void {
    this.#payment?.close();
    this.#identity?.close();
    this.#ticket?.close();
  }
}

/**
 * 환경 값으로 원천 셋을 조립한다. 주소가 없는(빈 문자열 포함) 원천은 그 칸만 비고, 셋 다 없으면 sources를 만들지 않는다(ADR-0506 결정 3).
 * missing은 없는 환경 값 이름이고 늘 배열이다(시작 파일이 경고한다). 주소 모양이 틀리면 던진다
 */
export function partnerTodoSourcesFromEnv(env: Record<string, string | undefined>, profile: GrpcLbProfile): { sources?: GrpcPartnerTodoSources; missing: string[] } {
  const names = ['PEAKET_PAYMENT_GRPC_ADDR', 'PEAKET_IDENTITY_GRPC_URL', 'PEAKET_TICKET_GRPC_URL'] as const;
  const missing = names.filter((name) => !env[name]);
  if (missing.length === names.length) return { missing };
  const [payment, identity, ticket] = names.map((name) => env[name]);
  const token = env.PEAKET_INTERNAL_GRPC_TOKEN;
  const sources = new GrpcPartnerTodoSources({ profile, ...(payment ? { payment } : {}), ...(identity ? { identity } : {}), ...(ticket ? { ticket } : {}), ...(token ? { internalToken: token } : {}) });
  return { sources, missing };
}
