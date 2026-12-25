// ops-svc → purchase-svc·core-svc·ticket-svc RetentionHoldService(ADR-0586). 세 서비스의 계약은 꼴이 같고 대상 종류만 다르다.
// 주소는 PEAKET_PURCHASE_GRPC_ADDR·PEAKET_CORE_GRPC_URL·PEAKET_TICKET_GRPC_URL이고, 부르는 쪽 이름과 내부 토큰은 플랫폼이 싣는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Retentionhold, purchaseV1Retentionhold, ticketV1Retentionhold } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { RetentionTargets, RetentionTargetState } from '../domain/ports.js';
import type { RetentionHoldReason, RetentionHoldTargetKind } from '../domain/retention-hold.js';

const CALL_MS = 2_000;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const STATES: readonly RetentionTargetState[] = ['NOT_FOUND', 'ERASED', 'PRESENT', 'SEPARATED'];
type Reply = Record<string, unknown>;
type Client = grpc.Client & Record<string, (req: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void) => grpc.ClientUnaryCall>;

function clientOf(owner: 'purchase' | 'core' | 'ticket', proto: unknown, setting: string, address: string, token?: string): Client {
  const at = address.lastIndexOf(':');
  const port = Number(address.slice(at + 1));
  if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error(`${setting}은 host:port여야 한다`);
  const root = grpc.loadPackageDefinition(protoLoader.fromJSON(proto as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS)) as unknown as { peaket: Record<string, { v1: { RetentionHoldService: grpc.ServiceClientConstructor } }> };
  return createGrpcClient(root.peaket[owner]!.v1.RetentionHoldService, {
    host: address.slice(0, at),
    port,
    profile: 'service',
    dependency: `${owner}-svc`,
    timeoutCapMs: CALL_MS,
    caller: 'ops-svc',
    ...(token ? { internalToken: token } : {}),
  }) as unknown as Client;
}

const stateOf = (v: unknown): RetentionTargetState => {
  const s = STATES.find((x) => v === `RETENTION_TARGET_STATE_${x}`);
  // 모르는 상태를 '걸렸다'로 읽지 않는다
  if (!s) throw new Error('보전 표시 상태를 읽지 못했다');
  return s;
};

export class GrpcRetentionTargets implements RetentionTargets {
  readonly #clients: Partial<Record<RetentionHoldTargetKind, Client>>;

  constructor(o: { readonly purchaseAddress?: string; readonly coreAddress?: string; readonly ticketAddress?: string; readonly token?: string }) {
    const purchase = o.purchaseAddress ? clientOf('purchase', purchaseV1Retentionhold, 'PEAKET_PURCHASE_GRPC_ADDR', o.purchaseAddress, o.token) : undefined;
    const core = o.coreAddress ? clientOf('core', coreV1Retentionhold, 'PEAKET_CORE_GRPC_URL', o.coreAddress, o.token) : undefined;
    const ticket = o.ticketAddress ? clientOf('ticket', ticketV1Retentionhold, 'PEAKET_TICKET_GRPC_URL', o.ticketAddress, o.token) : undefined;
    this.#clients = { ...(purchase ? { ORDER: purchase } : {}), ...(core ? { MERCH_ORDER: core, APPEAL: core } : {}), ...(ticket ? { ENTRY_RECORD: ticket } : {}) };
  }

  async find(kind: RetentionHoldTargetKind, ref: string): Promise<{ state: RetentionTargetState; targetId: string | null }> {
    const v = await this.#call(kind, 'GetRetentionTarget', { ref });
    return { state: stateOf(v.state), targetId: typeof v.target_id === 'string' && v.target_id !== '' ? v.target_id : null };
  }

  async set(kind: RetentionHoldTargetKind, targetId: string, hold: RetentionHoldReason | null): Promise<RetentionTargetState> {
    const want = `RETENTION_HOLD_REASON_${hold ?? 'UNSPECIFIED'}`;
    const v = await this.#call(kind, 'SetRetentionHold', { target_id: targetId, hold: want });
    const state = stateOf(v.state);
    if (v.hold !== want && state !== 'ERASED' && state !== 'NOT_FOUND') throw new Error('보전 표시가 반영되지 않았다');
    return state;
  }

  close(): void {
    for (const client of new Set(Object.values(this.#clients))) client.close();
  }

  #call(kind: RetentionHoldTargetKind, method: 'GetRetentionTarget' | 'SetRetentionHold', req: object): Promise<Reply> {
    const client = this.#clients[kind];
    if (!client) return Promise.reject(new Error('보전 표시를 보낼 서비스 주소가 없다'));
    return new Promise((resolve, reject) => {
      client[method]!({ ...req, kind: `RETENTION_TARGET_KIND_${kind}` }, new grpc.Metadata(), { deadline: Date.now() + CALL_MS }, (e, v) => (e ? reject(e) : resolve(v ?? {})));
    });
  }
}

/** 주소가 없는 조립. 걸었다고 하지 않고 503으로 닫힌다 */
export class UnavailableRetentionTargets implements RetentionTargets {
  async find(): Promise<never> {
    throw new Error('보전 표시를 보낼 서비스 주소가 없다');
  }
  async set(): Promise<never> {
    throw new Error('보전 표시를 보낼 서비스 주소가 없다');
  }
}

/** ops-svc가 가진 법정 기록은 자기 DB에서, 나머지는 그 서비스에 묻는다 */
export class RoutedRetentionTargets implements RetentionTargets {
  constructor(
    private readonly own: RetentionTargets,
    private readonly remote: RetentionTargets,
  ) {}

  find(kind: RetentionHoldTargetKind, ref: string) {
    return this.#of(kind).find(kind, ref);
  }
  set(kind: RetentionHoldTargetKind, targetId: string, hold: RetentionHoldReason | null) {
    return this.#of(kind).set(kind, targetId, hold);
  }
  #of(kind: RetentionHoldTargetKind): RetentionTargets {
    return kind === 'DATA_REQUEST' || kind === 'NOTICE' ? this.own : this.remote;
  }
}
