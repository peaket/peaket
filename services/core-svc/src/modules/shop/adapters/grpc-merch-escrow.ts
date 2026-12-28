// payment-svc SyncEscrow 클라이언트(ADR-0632). 결제사를 여러 번 부르는 호출이라 결제 경로의 클라이언트(1초 상한)와 따로 둔다. 릴레이만 쓴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { paymentV1Payment } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { hostPort } from '../../catalog/index.js';
import type { EscrowShipment, EscrowSnapshot, MerchEscrowPort } from '../domain/merch-escrow.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 상품마다 결제사를 두 번까지 부른다 [가정] */
const DEADLINE_MS = 30_000;
const STATES: ReadonlySet<string> = new Set(['NOT_USED', 'IN_PROGRESS', 'CANCEL_REQUESTED', 'CONFIRMED', 'CANCELED']);

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

const msOf = (v: unknown): number | undefined => {
  const t = v as { seconds?: number; nanos?: number } | null | undefined;
  return t ? Number(t.seconds ?? 0) * 1_000 + Math.floor(Number(t.nanos ?? 0) / 1_000_000) : undefined;
};

export class GrpcMerchEscrow implements MerchEscrowPort {
  readonly #client: grpc.Client & { SyncEscrow: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service') {
    const def = protoLoader.fromJSON(paymentV1Payment as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: proto-loader가 만든 패키지에는 서비스 타입이 없다
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { payment: { v1: { PaymentService: grpc.ServiceClientConstructor } } } }).peaket.payment.v1;
    const { host, port } = hostPort(address, 'PEAKET_PAYMENT_GRPC_ADDR');
    this.#client = createGrpcClient(pkg.PaymentService, { host, port, profile, dependency: 'payment-svc', timeoutCapMs: DEADLINE_MS }) as unknown as grpc.Client & { SyncEscrow: Unary };
  }

  async sync(orderId: string, shipments: readonly EscrowShipment[]): Promise<EscrowSnapshot> {
    const request = {
      order_id: orderId,
      shipments: shipments.map((s) => ({
        shipment_id: s.itemId,
        product_id: s.productId,
        carrier: s.carrier,
        tracking_number: s.trackingNumber,
        shipped_at: { seconds: Math.floor(s.shippedAtMs / 1_000), nanos: (s.shippedAtMs % 1_000) * 1_000_000 },
      })),
    };
    const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#client.SyncEscrow(request, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, answer) => (e ? reject(e) : resolve(answer ?? {})));
    });
    const state = String(v.state).replace(/^ESCROW_STATE_/, '');
    if (!STATES.has(state)) throw new Error('모르는 예치 상태다');
    const rows = v.shipments as { shipment_id: string; completed_at: unknown; rejected_code: string }[];
    return {
      state: state as EscrowSnapshot['state'],
      confirmedAtMs: msOf(v.confirmed_at),
      shipments: rows.map((r) => ({ itemId: r.shipment_id, completedAtMs: msOf(r.completed_at), rejectedCode: r.rejected_code || undefined })),
    };
  }

  close(): void {
    this.#client.close();
  }
}
